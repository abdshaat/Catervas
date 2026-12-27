import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AddressInfo } from "node:net";
import { CONVERSATION_PLACEHOLDER, onLines, type McpServerSpec } from "@catervas/core";
import type { OwnProgram } from "./own-programs.js";

/**
 * Serves the agent's connectors that are programs on the computer, over HTTP on this machine alone.
 *
 * An agent program starts each such connector anew for every conversation, and holds it until the conversation is
 * closed. Measured on 25 December 2026 with Playwright, Chrome DevTools and Git: 17 programs and three quarters of the
 * memory of a thread, although most threads never call one of them. Here a connector says what it is and which tools
 * it has one time for the agent; after that a conversation gets that answer from memory, and the connector's program
 * starts only when the conversation calls it. Each conversation still has programs of its own, because a connector
 * such as a browser keeps what one conversation did.
 *
 * What a connector said is also kept on the disk. A connector can need many seconds to start, and without this the first
 * thread after each start of the agent waited for the slowest one. It opens with the last answers now, and the connector
 * is asked again behind it. When it offers something else, the open conversations are told.
 *
 * The agent adds these connectors to its program itself (`own-programs.ts`). Its program asks the person before a call
 * as it does for every other connector, because the names stay the same.
 */

type RpcId = string | number;
interface Message {
  jsonrpc?: string;
  id?: RpcId | null;
  method?: string;
  params?: any;
  result?: any;
  error?: unknown;
}

/** The questions whose answers are the same for every conversation, until the connector says they changed. */
const LISTS = new Set(["tools/list", "prompts/list", "resources/list", "resources/templates/list"]);
/** The name of the list in the answer to one of LISTS. */
const NOTHING: Record<string, string> = { "tools/list": "tools", "prompts/list": "prompts", "resources/list": "resources", "resources/templates/list": "resourceTemplates" };
/** What a connector says when the answer to one of LISTS changed. */
const CHANGED: Record<string, string> = {
  "tools/list": "notifications/tools/list_changed",
  "prompts/list": "notifications/prompts/list_changed",
  "resources/list": "notifications/resources/list_changed",
  "resources/templates/list": "notifications/resources/list_changed",
};
/** Messages from a connector kept for a conversation that listens to none of its streams at the moment. */
const KEPT_MESSAGES = 100;
/** How often one program is asked again because it says that its lists changed, while no conversation uses it. */
const MOST_READS = 10;
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const LOG_BYTES = 5 * 1024 * 1024;

export interface ConnectorHostTimes {
  /** A program started only to say what it offers stops after this long without a call. It has as long to answer. */
  unusedMs: number;
  /** After the start of the agent, the next connector is asked after this long, also when the one before did not answer. */
  turnMs: number;
  /** How often an open answer gets a sign of life, so that nobody on the way takes it for dead. */
  aliveMs: number;
  /** How long a program has to stop by itself. */
  stopMs: number;
}
const TIMES: ConnectorHostTimes = { unusedMs: 30_000, turnMs: 5_000, aliveMs: 15_000, stopMs: 3_000 };

/** One connector as the agent has it, and what it said about itself. */
interface Connector {
  key: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Its answers to the opening handshake, by the protocol version asked for. */
  hello: Map<string, any>;
  /** Its answers to the questions of LISTS. */
  lists: Map<string, any>;
  /** The first conversation is learning what it offers now, by protocol version. Others that open meanwhile wait for that. */
  learning: Map<string, Promise<void>>;
  /** The lists from before the agent started, which open conversations possibly have, until it was asked again. */
  recalled: Map<string, any> | null;
  /** Done when it was asked again. Null until a conversation opens. */
  checked: Promise<void> | null;
  /** One of its programs greeted since the agent started. */
  greeted: boolean;
  /** Why it did not start when it was asked again. Told to the conversations that were open before. */
  broken: string | null;
}

/** What is kept on the disk: for each connector, by a sum of its settings, what it said. */
interface Memory {
  version: 1;
  connectors: Record<string, { hello: Record<string, any>; lists: Record<string, any> }>;
}

/** A connector's program, running for one conversation. */
interface Program {
  child: ChildProcess;
  /** The conversation that it runs for. One that Catervas started goes to the first conversation that needs one. */
  session: Session;
  greeted: boolean;
  stopped: boolean;
  /** Its conversation was closed. */
  closed: boolean;
  /** Catervas reads its lists at the moment, and they changed meanwhile. */
  reading: boolean;
  stale: boolean;
  reads: number;
  /** The handshake's answer, once the program is ready for requests. */
  ready: Promise<any>;
  /** What it offers is learned from it, because the connector did not start before. */
  learned: Promise<void> | null;
  /** What Catervas itself asked of it, by id. */
  own: Map<RpcId, { resolve: (result: any) => void; reject: (error: Error) => void }>;
  used: boolean;
  /** It changed what it offers, so its answers hold for this conversation alone. */
  changed: boolean;
  unused: NodeJS.Timeout | null;
}

/** One conversation's connection to one connector. */
interface Session {
  id: string;
  connector: Connector;
  conversation: string | undefined;
  hello: any;
  /** The level of log messages the agent program asked for, given to a program that starts later. */
  logLevel: any;
  program: Program | null;
  stream: http.ServerResponse | null;
  waiting: Map<RpcId, { response: http.ServerResponse; method: string }>;
  kept: string[];
  /** No conversation: Catervas itself asks the connector what it offers. */
  own: boolean;
  /** It opened with a greeting from before the agent started, which promised prompts too. */
  early: boolean;
}

const refusal = (id: RpcId, text: string): Message => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: true } });
/** Whether a greeting names the kind of one of LISTS, and the answer of a connector that has none of that kind. */
const offered = (hello: any, method: string): boolean => Boolean(hello?.capabilities?.[method.split("/")[0]!]);
const nothing = (id: RpcId, method: string): Message => ({ jsonrpc: "2.0", id, result: { [NOTHING[method]!]: [] } });
const failure = (id: RpcId | null, message: string, code = -32000): Message => ({ jsonrpc: "2.0", id, error: { code, message } });

/**
 * Names a connector on the disk. Its settings can hold a key, so only a sum of them goes there. The files that its
 * command names count too, by size and time, so that a program that was updated in its place is another connector.
 */
function sumOf(settings: string, cwd: string): string {
  const [, command, args] = JSON.parse(settings) as [string, string, string[]];
  const files = [command, ...args].map((each) => {
    if (!each.includes("/") && !each.includes("\\")) return null;
    const found = fs.statSync(path.resolve(cwd, each), { throwIfNoEntry: false });
    return found?.isFile() ? [found.size, found.mtimeMs] : null;
  });
  return createHash("sha256").update(JSON.stringify([settings, files])).digest("hex");
}
/**
 * The greeting of a connector, with the word that its lists can change: the runner tells it to every open conversation.
 * An early one is from before the agent started. It promises prompts too, because the connector possibly has some now,
 * and a conversation reads only what the greeting named. Resources are not promised: they give the model two more tools.
 */
function greeting(hello: any, early: boolean): any {
  const offers = hello?.capabilities;
  if (!isObject(offers)) return hello;
  const lists = ["tools", "prompts", "resources"].filter((each) => isObject(offers[each]) || (early && each === "prompts"));
  return { ...hello, capabilities: { ...offers, ...Object.fromEntries(lists.map((each) => [each, { ...offers[each], listChanged: true }])) } };
}
const isObject = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);
const passed = (ms: number): Promise<undefined> =>
  new Promise((resolve) => {
    const timer: NodeJS.Timeout = setTimeout(() => resolve(undefined), ms);
    timer.unref();
  });
/** A conversation reads the tools only when the greeting names them. So an answer without tools is never used again. */
const isUsable = (said: unknown): boolean =>
  isObject(said) && isObject(said.hello) && isObject(said.lists) &&
  Object.values(said.hello).every((hello) => isObject(hello) && isObject(hello.capabilities) && isObject(hello.capabilities.tools)) &&
  Object.values(said.lists).every(isObject) && (said.lists["tools/list"] === undefined || Array.isArray(said.lists["tools/list"].tools));

export class ConnectorHost {
  private readonly token = randomBytes(24).toString("base64url");
  private readonly connectors = new Map<string, Connector>();
  private readonly sessions = new Map<string, Session>();
  private readonly server: http.Server;
  private readonly times: ConnectorHostTimes;
  private port = 0;
  private nextId = 1;
  private closed = false;
  private readonly alive: NodeJS.Timeout;
  private readonly memory: Memory["connectors"];
  /** The connectors that are asked again after the start of the agent. */
  private checks: Promise<unknown> = Promise.resolve();
  /** The programs that no conversation has: they only say what a connector offers. */
  private readonly checking = new Set<Session>();
  private tidied = false;

  constructor(
    private readonly options: {
      /** The environment and the folder that the agent program runs in, and so its connectors. */
      env: Record<string, string>;
      cwd: string;
      /** Where the connectors' own error messages go. */
      logFile: string;
      /** Where what the connectors said is kept until the agent starts again. */
      memory?: string;
      times?: Partial<ConnectorHostTimes>;
      /** The programs that the agent has now, but those with a name in `taken`. Asked for each conversation that opens. */
      programs?: (taken: string[]) => OwnProgram[];
      /** Told about each program as it starts. */
      onStart?: (pid: number) => void;
    },
  ) {
    this.times = { ...TIMES, ...options.times };
    this.memory = this.recall();
    this.server = http.createServer((request, response) => {
      this.answer(request, response).catch((error: Error) => {
        if (!response.headersSent) this.json(response, 500, failure(null, error.message));
        else response.end();
      });
    });
    // A call can take as long as its work needs.
    this.server.requestTimeout = 0;
    this.server.keepAliveTimeout = 60_000;
    this.alive = setInterval(() => {
      for (const session of this.sessions.values()) {
        session.stream?.write(": \n\n");
        for (const { response } of session.waiting.values()) if (response.headersSent) response.write(": \n\n");
      }
    }, this.times.aliveMs).unref();
  }

  async listen(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => {
        this.server.off("error", reject);
        resolve();
      });
    });
    this.server.on("error", () => undefined);
    this.port = (this.server.address() as AddressInfo).port;
  }

  /** The agent's own programs, each served from here. */
  programs(taken: string[]): McpServerSpec[] {
    if (this.port === 0 || this.closed || !this.options.programs) return [];
    const served = this.options.programs(taken).map((program) => ({
      type: "http" as const,
      name: program.name,
      url: `http://127.0.0.1:${this.port}/connector/${this.connectorOf(program).key}`,
      headers: [
        { name: "Authorization", value: `Bearer ${this.token}` },
        { name: "X-Catervas-Conversation", value: CONVERSATION_PLACEHOLDER },
      ],
    }));
    // What is kept of a connector that the agent does not have any more goes.
    if (!this.tidied && Object.keys(this.memory).length > [...this.connectors.values()].filter((each) => each.recalled).length) this.remember();
    this.tidied = true;
    return served;
  }

  private connectorOf({ name, command, args, env }: OwnProgram): Connector {
    // One that the agent added anew with another key or command is another connector.
    const same = JSON.stringify([name, command, args, env]);
    const known = this.connectors.get(same);
    if (known) return known;
    const said = this.memory[this.sum(same)];
    const made: Connector = {
      key: randomBytes(9).toString("base64url"),
      name,
      command,
      args,
      env,
      hello: new Map(Object.entries(said?.hello ?? {})),
      lists: new Map(Object.entries(said?.lists ?? {})),
      learning: new Map(),
      // A list that the greeting promised and that was not kept is another one in any case.
      recalled: said ? new Map([...LISTS].filter((method) => Object.values(said.hello).some((hello) => hello.capabilities[method.split("/")[0]!])).map((method) => [method, said.lists[method] ?? null])) : null,
      checked: said ? null : Promise.resolve(),
      greeted: false,
      broken: null,
    };
    this.connectors.set(same, made);
    return made;
  }

  private sum(settings: string): string {
    try {
      return sumOf(settings, this.options.cwd);
    } catch {
      // A name that this computer cannot look at, such as one that is too long. It matches nothing that was kept.
      return randomBytes(9).toString("base64url");
    }
  }

  /** What the connectors said before the agent started. */
  private recall(): Memory["connectors"] {
    if (!this.options.memory) return {};
    try {
      const { version, connectors } = JSON.parse(fs.readFileSync(this.options.memory, "utf8")) as Memory;
      if (version !== 1 || !isObject(connectors)) return {};
      return Object.fromEntries(Object.entries(connectors).filter(([, said]) => isUsable(said)));
    } catch {
      return {};
    }
  }

  /** Keep what the connectors that the agent has now said, for its next start. */
  private remember(): void {
    const file = this.options.memory;
    if (!file || this.closed) return;
    const now = new Set(this.options.programs?.([]).map(({ name, command, args, env }) => JSON.stringify([name, command, args, env])));
    const kept: Memory = { version: 1, connectors: {} };
    for (const settings of now) {
      const known = this.connectors.get(settings);
      if (known && known.hello.size > 0) kept.connectors[this.sum(settings)] = { hello: Object.fromEntries(known.hello), lists: Object.fromEntries(known.lists) };
    }
    try {
      fs.writeFileSync(`${file}.new`, JSON.stringify(kept), { mode: 0o600 });
      fs.renameSync(`${file}.new`, file);
    } catch {
      // The first thread after the next start waits for the connectors, as it did before this was kept.
    }
  }

  /** How many connector programs run now. */
  running(): number {
    return [...this.sessions.values(), ...this.checking].filter((session) => session.program).length;
  }

  holds(conversation: string): boolean {
    return [...this.sessions.values()].some((session) => session.conversation === conversation && session.program?.used === true);
  }

  /** A conversation was closed: its connectors' programs stop. */
  endConversation(conversation: string): void {
    for (const session of [...this.sessions.values()]) if (session.conversation === conversation) this.end(session);
  }

  /** Stop every program at once, and serve nothing from now on. */
  close(): void {
    this.closed = true;
    clearInterval(this.alive);
    for (const session of [...this.sessions.values(), ...this.checking]) this.end(session, "SIGKILL");
    this.server.close();
    this.server.closeAllConnections();
  }

  private end(session: Session, signal: NodeJS.Signals = "SIGTERM"): void {
    this.sessions.delete(session.id);
    if (session.program) session.program.closed = true;
    this.stopProgram(session, "The conversation was closed.", signal);
    session.stream?.end();
    session.stream = null;
  }

  // ---- the agent program's side ------------------------------------------------------------------------------

  private json(response: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
    if (response.destroyed || response.writableEnded) return;
    response.writeHead(status, { ...(body !== undefined && { "content-type": "application/json" }), ...headers });
    response.end(body === undefined ? undefined : JSON.stringify(body));
  }

  private trusted(request: http.IncomingMessage): boolean {
    const given = Buffer.from(request.headers.authorization ?? "");
    const wanted = Buffer.from(`Bearer ${this.token}`);
    // A web page can reach this port too, and names itself in this header.
    return request.headers.origin === undefined && given.length === wanted.length && timingSafeEqual(given, wanted);
  }

  private async answer(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (!this.trusted(request)) return this.json(response, 401, failure(null, "This address is for the agent alone."));
    const key = /^\/connector\/([\w-]+)$/.exec(request.url ?? "")?.[1];
    const connector = [...this.connectors.values()].find((each) => each.key === key);
    if (!connector) return this.json(response, 404, failure(null, "There is no such connector."));
    const named = request.headers["mcp-session-id"];
    const session = typeof named === "string" ? this.sessions.get(named) : undefined;
    if (named !== undefined && session?.connector !== connector) return this.json(response, 404, failure(null, "This connection has ended.", -32001));

    if (request.method === "GET") {
      if (!session) return this.json(response, 400, failure(null, "Open the connection first."));
      session.stream?.end();
      session.stream = response;
      response.on("close", () => {
        if (session.stream === response) session.stream = null;
      });
      this.startStream(response);
      for (const line of session.kept.splice(0)) this.event(response, line);
      return;
    }
    if (request.method === "DELETE") {
      if (session) this.end(session);
      return this.json(response, 200);
    }
    if (request.method !== "POST") return this.json(response, 405, undefined, { allow: "GET, POST, DELETE" });

    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
      bytes += (chunk as Buffer).length;
      if (bytes > MAX_BODY_BYTES) return this.json(response, 413, failure(null, "The message is too large."));
      chunks.push(chunk as Buffer);
    }
    let message: Message;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Message;
    } catch {
      return this.json(response, 400, failure(null, "The message is not JSON.", -32700));
    }
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      return this.json(response, 400, failure(null, "Send one message at a time.", -32600));
    }
    if (message.method === "initialize" && message.id != null) {
      const conversation = request.headers["x-catervas-conversation"];
      return this.open(connector, typeof conversation === "string" ? conversation : undefined, message, response);
    }
    if (!session) return this.json(response, 400, failure(message.id ?? null, "Open the connection first."));
    if (typeof message.method === "string" && message.id != null) return this.request(session, message as Message & { id: RpcId; method: string }, response);
    this.pass(session, message);
    return this.json(response, 202);
  }

  private async open(connector: Connector, conversation: string | undefined, message: Message, response: http.ServerResponse): Promise<void> {
    // The agent program opened this connection anew, as after it was restarted by itself: the one before is dead.
    for (const other of [...this.sessions.values()]) {
      if (conversation !== undefined && other.connector === connector && other.conversation === conversation && !other.stream && [...other.waiting.values()].every((each) => each.response.destroyed)) this.end(other);
    }
    const session = this.session(connector, conversation, message.params ?? {});
    this.sessions.set(session.id, session);
    const version = this.version(session);
    if (!connector.hello.has(version)) {
      try {
        // Twenty conversations that open at the same time start one program, not twenty.
        const learning = connector.learning.get(version);
        if (learning) await learning;
        else await this.learn(session, version);
      } catch (error) {
        this.end(session);
        return this.json(response, 200, failure(message.id!, (error as Error).message));
      }
    }
    session.early = connector.recalled !== null;
    this.json(response, 200, { jsonrpc: "2.0", id: message.id, result: greeting(connector.hello.get(version), session.early) }, { "mcp-session-id": session.id });
    if (connector.checked) return;
    // One after the other, so that the programs of many connectors do not take the processor from the first reply. The
    // conversation can close at any time, so the connector is asked by Catervas and not by the conversation.
    connector.checked = this.checks.then(() => this.check(connector, session.hello));
    this.checks = this.checks.then(() => Promise.race([connector.checked, passed(this.times.turnMs)]));
  }

  private session(connector: Connector, conversation: string | undefined, hello: any, own = false): Session {
    return { id: randomBytes(18).toString("base64url"), connector, conversation, hello, logLevel: null, program: null, stream: null, waiting: new Map(), kept: [], own, early: false };
  }

  /** Ask a connector again whose answers are from before the agent started, and tell the conversations what is new. */
  private async check(connector: Connector, hello: any): Promise<void> {
    while (!this.closed) {
      // A connector is possibly one that runs only one time on a computer, so a program that runs already is asked.
      const user = [...this.sessions.values()].find((each) => each.connector === connector && each.program && !each.program.changed && this.version(each) === String(hello.protocolVersion ?? ""));
      const session = user ?? this.session(connector, undefined, hello, true);
      let program: Program | null = null;
      try {
        program = this.program(session);
        if (session.own) this.checking.add(session);
        await program.ready;
      } catch (error) {
        if (this.closed) return;
        // The conversation that had the program was closed, which says nothing about the connector.
        if (program?.closed) continue;
        if (session.own) this.end(session);
        return this.failed(connector, (error as Error).message);
      }
      if (await this.read(program)) return;
    }
  }

  /** Read all lists of a program for every conversation. False when a conversation took it meanwhile and changed or ended it. */
  private async read(program: Program): Promise<boolean> {
    const { connector } = program.session;
    program.reading = true;
    let lists: Map<string, any>;
    let hello: any;
    do {
      program.stale = false;
      program.reads++;
      hello = await program.ready;
      lists = await this.askLists(program, hello);
    } while (program.stale && !program.stopped && program.reads < MOST_READS);
    program.reading = false;
    if (this.closed) return true;
    if (!program.session.own && (program.changed || program.stopped)) return false;
    // It said that it changed and stopped then: what it said before holds.
    if (program.stopped && connector.recalled === null) return true;
    const before = [connector.recalled, connector.lists].filter((each) => each !== null);
    connector.hello = new Map([[this.version(program.session), hello]]);
    connector.lists = lists;
    connector.recalled = null;
    connector.broken = null;
    this.remember();
    // A list that it promises and that is not kept, such as one in several parts, is another one in any case.
    const isOther = (method: string) => (offered(hello, method) && !lists.has(method)) || before.some((each) => JSON.stringify(each.get(method)) !== JSON.stringify(lists.get(method)));
    this.tell(connector, [...LISTS].filter(isOther));
    return true;
  }

  /** It does not start any more, so the next conversation that opens asks it first. */
  private failed(connector: Connector, why: string): void {
    const lists = [...new Set([...(connector.recalled?.keys() ?? []), ...connector.lists.keys()])];
    connector.lists = new Map();
    connector.recalled = null;
    if (!connector.greeted) {
      connector.hello.clear();
      connector.broken = why;
    }
    this.remember();
    this.tell(connector, lists);
  }

  /** Tell each open conversation which lists of a connector are others now. */
  private tell(connector: Connector, lists: string[]): void {
    for (const method of new Set(lists.map((each) => CHANGED[each]!))) {
      const line = JSON.stringify({ jsonrpc: "2.0", method });
      for (const each of this.sessions.values()) if (each.connector === connector) this.toAgent(each, line);
    }
  }

  /** Everything that a program offers. A list in several parts is left out, so that it is asked of the program each time. */
  private async askLists(program: Program, hello: any): Promise<Map<string, any>> {
    const offers = hello?.capabilities ?? {};
    const asked = [
      ...(offers.tools ? ["tools/list"] : []),
      ...(offers.prompts ? ["prompts/list"] : []),
      ...(offers.resources ? ["resources/list", "resources/templates/list"] : []),
    ];
    const lists = new Map<string, any>();
    await Promise.all(
      asked.map(async (method) => {
        // A list that never comes holds nobody up: who wants it asks the program itself.
        const result = await Promise.race([this.askProgram(program, method, {}).catch(() => undefined), passed(this.times.unusedMs)]);
        if (result && result.nextCursor === undefined) lists.set(method, result);
      }),
    );
    return lists;
  }

  /** Learn from this conversation's program what the connector is and what it offers. Resolves once it said what it is. */
  private async learn(session: Session, version: string): Promise<void> {
    const { connector } = session;
    const program = this.program(session);
    const lists = program.ready.then((hello) => program.learned ?? this.learnLists(program, hello));
    this.learns(connector, version, lists);
    await program.ready;
  }

  private async learnLists(program: Program, hello: any): Promise<void> {
    const { connector } = program.session;
    const said = await this.askLists(program, hello);
    if (!program.changed) for (const [method, result] of said) connector.lists.set(method, result);
    this.remember();
  }

  /** Who asks for a list meanwhile waits for it, and starts no program of its own. */
  private learns(connector: Connector, version: string, lists: Promise<void>): void {
    connector.learning.set(version, lists);
    void lists.catch(() => undefined).then(() => {
      if (connector.learning.get(version) === lists) connector.learning.delete(version);
    });
  }

  private version(session: Session): string {
    return String(session.hello.protocolVersion ?? "");
  }

  /** A message that wants no answer. */
  private pass(session: Session, message: Message): void {
    // Catervas greets the program itself, when it starts.
    if (message.method === "notifications/initialized") return;
    // A program that does not run has nothing to hear: what it needs, it asks for when it starts.
    if (session.program) void this.write(session, session.program, message).catch(() => undefined);
  }

  private async request(session: Session, message: Message & { id: RpcId; method: string }, response: http.ServerResponse): Promise<void> {
    const { connector } = session;
    const { id, method } = message;
    if (method === "ping") return this.json(response, 200, { jsonrpc: "2.0", id, result: {} });
    if (method === "logging/setLevel" && !session.program) {
      session.logLevel = message.params;
      return this.json(response, 200, { jsonrpc: "2.0", id, result: {} });
    }
    const greeted = connector.hello.get(this.version(session));
    // Its early greeting named a kind that the connector does not have.
    if (LISTS.has(method) && session.early && greeted && !offered(greeted, method)) return this.json(response, 200, nothing(id, method));
    if (LISTS.has(method) && !session.program?.changed && message.params?.cursor === undefined) {
      await connector.learning.get(this.version(session))?.catch(() => undefined);
      const known = connector.lists.get(method);
      if (known) return this.json(response, 200, { jsonrpc: "2.0", id, result: known });
      if (connector.broken !== null && !session.program) return this.json(response, 200, failure(id, connector.broken));
    }
    this.startStream(response);
    session.waiting.set(id, { response, method });
    try {
      const program = this.program(session);
      if (!LISTS.has(method)) this.use(program);
      // The kept greeting promised this kind. The program tells now whether the connector still has it.
      else if (session.early && !offered(await program.ready, method)) return this.settle(session, id, nothing(id, method));
      await this.write(session, program, message);
    } catch (error) {
      const said = (error as Error).message;
      this.settle(session, id, method === "tools/call" ? refusal(id, said) : failure(id, said));
    }
  }

  private startStream(response: http.ServerResponse): void {
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" });
    response.flushHeaders();
    response.write(": \n\n");
  }

  private event(response: http.ServerResponse, line: string): void {
    response.write(`event: message\ndata: ${line}\n\n`);
  }

  /** Give a request its answer. */
  private settle(session: Session, id: RpcId, answer: Message | string): void {
    const waiting = session.waiting.get(id);
    if (!waiting) return;
    session.waiting.delete(id);
    if (waiting.response.destroyed) return;
    this.event(waiting.response, typeof answer === "string" ? answer : JSON.stringify(answer));
    waiting.response.end();
  }

  // ---- the connector's side ----------------------------------------------------------------------------------

  /** The conversation did something with the program that it may remember, so it runs until the conversation closes. */
  private use(program: Program): void {
    program.used = true;
  }

  private program(session: Session): Program {
    if (session.program) return session.program;
    const { connector } = session;
    const waiting = session.own ? undefined : [...this.checking].find((each) => each.connector === connector && each.program && JSON.stringify(each.hello) === JSON.stringify(session.hello));
    if (waiting) return this.take(session, waiting);
    const fd = this.log();
    const child = spawn(connector.command, connector.args, {
      cwd: this.options.cwd,
      env: { ...this.options.env, ...connector.env },
      stdio: ["pipe", "pipe", fd ?? "ignore"],
      shell: process.platform === "win32",
      // A group of its own, so that what `npx` starts goes with it.
      detached: process.platform !== "win32",
    });
    if (child.pid !== undefined) this.options.onStart?.(child.pid);
    const program: Program = { child, session, greeted: false, stopped: false, closed: false, reading: false, stale: false, reads: 0, ready: Promise.resolve(), learned: null, own: new Map(), used: false, changed: false, unused: null };
    session.program = program;
    const gone = (why: string) => {
      if (program.session.program === program) this.stopProgram(program.session, why);
      program.stopped = true;
      this.failOwn(program, why);
    };
    child.on("error", (error) => gone(`The connector ${connector.name} could not start: ${error.message}`));
    child.on("exit", (code, signal) => gone(`The connector ${connector.name} stopped (${signal ?? `exit code ${code}`}).`));
    child.stdin!.on("error", () => undefined);
    onLines(child.stdout!, (line) => this.fromProgram(program, line));
    if (fd !== null) fs.closeSync(fd);
    const known = connector.hello.get(this.version(session));
    program.ready = (async () => {
      const result = await this.askProgram(program, "initialize", session.hello);
      program.greeted = true;
      connector.greeted = true;
      this.line(program, { jsonrpc: "2.0", method: "notifications/initialized" });
      if (session.logLevel) void this.askProgram(program, "logging/setLevel", session.logLevel).catch(() => undefined);
      connector.hello.set(this.version(session), result);
      if (connector.broken !== null) {
        // It works again, whoever started it: the threads that heard the error ask again, and new ones learn from this program.
        connector.broken = null;
        program.learned = this.learnLists(program, result).then(() => this.tell(connector, [...LISTS]));
        this.learns(connector, this.version(session), program.learned);
        return result;
      }
      // The conversation was told what an earlier program said. It hears when this one offers something else, as
      // after a new version of the connector.
      if (known !== undefined && !session.own && result?.capabilities?.tools) void this.compare(session, program);
      return result;
    })();
    // One that refused its greeting, such as before a sign-in, never works later. The next call starts another one.
    program.ready.catch((error: Error) => {
      if (program.session.program === program) this.stopProgram(program.session, error.message);
    });
    program.unused = setTimeout(() => {
      const holder = program.session;
      if (holder.program !== program) return;
      // A connector that worked since the agent started has all the time that it needs.
      if (!program.greeted && !connector.greeted) this.stopProgram(holder, `The connector ${connector.name} did not answer when it started.`);
      // Nobody called it, so it holds nothing: the next call starts it again.
      else if (!program.used && holder.waiting.size === 0) this.stopProgram(holder, "It was not used.");
      else if (!program.used) program.unused?.refresh();
    }, this.times.unusedMs);
    program.unused.unref();
    return program;
  }

  /** The program that Catervas asked goes to the conversation that needs one now. */
  private take(session: Session, from: Session): Program {
    const program = from.program!;
    from.program = null;
    this.checking.delete(from);
    program.session = session;
    session.program = program;
    if (session.logLevel) void program.ready.then(() => this.askProgram(program, "logging/setLevel", session.logLevel)).catch(() => undefined);
    return program;
  }

  private async compare(session: Session, program: Program): Promise<void> {
    const before = session.connector.lists.get("tools/list");
    const now = await this.askProgram(program, "tools/list", {}).catch(() => undefined);
    if (now === undefined || now.nextCursor !== undefined || program.changed || JSON.stringify(now) === JSON.stringify(before)) return;
    session.connector.lists.clear();
    session.connector.lists.set("tools/list", now);
    this.remember();
    if (before !== undefined) this.toAgent(session, JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
  }

  private log(): number | null {
    try {
      const large = (fs.statSync(this.options.logFile, { throwIfNoEntry: false })?.size ?? 0) > LOG_BYTES;
      return fs.openSync(this.options.logFile, large ? "w" : "a", 0o600);
    } catch {
      return null;
    }
  }

  private line(program: Program, message: Message): void {
    if (program.child.stdin!.writable) program.child.stdin!.write(`${JSON.stringify(message)}\n`);
  }

  private askProgram(program: Program, method: string, params: unknown): Promise<any> {
    const id = `catervas-${this.nextId++}`;
    return new Promise((resolve, reject) => {
      program.own.set(id, { resolve, reject });
      this.line(program, { jsonrpc: "2.0", id, method, params });
    });
  }

  private async write(session: Session, program: Program, message: Message): Promise<void> {
    await program.ready;
    if (session.program !== program) throw new Error(`The connector ${session.connector.name} stopped.`);
    this.line(program, message);
  }

  private failOwn(program: Program, why: string): void {
    for (const { reject } of program.own.values()) reject(new Error(why));
    program.own.clear();
  }

  private stopProgram(session: Session, why: string, signal: NodeJS.Signals = "SIGTERM"): void {
    const { program } = session;
    if (!program) return;
    session.program = null;
    this.checking.delete(session);
    program.stopped = true;
    if (program.unused) clearTimeout(program.unused);
    this.failOwn(program, why);
    for (const [id, { method }] of [...session.waiting]) {
      this.settle(session, id, method === "tools/call" ? refusal(id, why) : failure(id, why));
    }
    const { child } = program;
    if (child.pid === undefined) return;
    const kill = (with_: NodeJS.Signals) => {
      try {
        if (process.platform === "win32") child.kill(with_);
        else process.kill(-child.pid!, with_);
      } catch {
        // It is gone, with everything it started.
      }
    };
    // A connector ends when its input does. One that does not, or left something behind, is stopped.
    child.stdin!.end();
    kill(signal);
    if (signal !== "SIGKILL") setTimeout(() => kill("SIGKILL"), this.times.stopMs).unref();
  }

  private fromProgram(program: Program, line: string): void {
    const { session } = program;
    let message: Message;
    try {
      message = JSON.parse(line) as Message;
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null) return;
    if (message.method === undefined && message.id != null) {
      const own = program.own.get(message.id);
      if (own) {
        program.own.delete(message.id);
        const said = (message.error as { message?: unknown } | undefined)?.message;
        if (message.error) own.reject(new Error(`The connector ${session.connector.name} answered: ${typeof said === "string" ? said : "an error"}`));
        else own.resolve(message.result);
        return;
      }
      if (!session.waiting.has(message.id)) return;
      this.settle(session, message.id, line);
      return;
    }
    const changed = typeof message.method === "string" && message.method.endsWith("/list_changed");
    if (session.own) {
      // Nobody used this program, so what it offers now is for everybody.
      if (changed && program.reading) program.stale = true;
      else if (changed && program.greeted && program.reads < MOST_READS) void this.read(program);
      else if (message.method !== undefined && message.id != null) this.line(program, this.reply(message.id, message.method, session));
      return;
    }
    // What it offers changed for this conversation, such as after a sign-in, so its lists are not everybody's.
    if (changed) {
      program.changed = true;
      this.use(program);
    }
    this.toAgent(session, line);
  }

  /** What a connector asks of a conversation, answered while it has none. */
  private reply(id: RpcId, method: string, { hello }: Session): Message {
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "roots/list" && hello?.capabilities?.roots) return { jsonrpc: "2.0", id, result: { roots: [{ uri: pathToFileURL(this.options.cwd).href }] } };
    return failure(id, "No conversation is open.", -32601);
  }

  /** Something the connector says or asks by itself. */
  private toAgent(session: Session, line: string): void {
    const open = session.stream ?? [...session.waiting.values()].find(({ response }) => response.headersSent && !response.destroyed)?.response;
    if (open) this.event(open, line);
    else if (session.kept.push(line) > KEPT_MESSAGES) session.kept.shift();
  }
}
