import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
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
/** What a connector says when the answer to one of LISTS changed. */
const CHANGED: Record<string, string> = {
  "tools/list": "notifications/tools/list_changed",
  "prompts/list": "notifications/prompts/list_changed",
  "resources/list": "notifications/resources/list_changed",
  "resources/templates/list": "notifications/resources/list_changed",
};
/** Messages from a connector kept for a conversation that listens to none of its streams at the moment. */
const KEPT_MESSAGES = 100;
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const LOG_BYTES = 5 * 1024 * 1024;

export interface ConnectorHostTimes {
  /** A program started only to say what it offers stops after this long without a call. */
  unusedMs: number;
  /** How often an open answer gets a sign of life, so that nobody on the way takes it for dead. */
  aliveMs: number;
  /** How long a program has to stop by itself. */
  stopMs: number;
}
const TIMES: ConnectorHostTimes = { unusedMs: 30_000, aliveMs: 15_000, stopMs: 3_000 };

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
  /** Its answers are from before the agent started, and nobody asked it since. */
  remembered: boolean;
}

/** What is kept on the disk: for each connector, by a sum of its settings, what it said. */
interface Memory {
  version: 1;
  connectors: Record<string, { hello: Record<string, any>; lists: Record<string, any> }>;
}

/** A connector's program, running for one conversation. */
interface Program {
  child: ChildProcess;
  /** The handshake's answer, once the program is ready for requests. */
  ready: Promise<any>;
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
}

const refusal = (id: RpcId, text: string): Message => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: true } });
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
/** The greeting of a connector, with the word that its lists can change: the runner tells it to every open conversation. */
function greeting(hello: any): any {
  const offers = hello?.capabilities;
  if (!isObject(offers)) return hello;
  const lists = ["tools", "prompts", "resources"].filter((each) => isObject(offers[each]));
  return { ...hello, capabilities: { ...offers, ...Object.fromEntries(lists.map((each) => [each, { ...offers[each], listChanged: true }])) } };
}
const isObject = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);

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
  private checks: Promise<void> = Promise.resolve();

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
    return this.options.programs(taken).map((program) => ({
      type: "http",
      name: program.name,
      url: `http://127.0.0.1:${this.port}/connector/${this.connectorOf(program).key}`,
      headers: [
        { name: "Authorization", value: `Bearer ${this.token}` },
        { name: "X-Catervas-Conversation", value: CONVERSATION_PLACEHOLDER },
      ],
    }));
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
      remembered: said !== undefined,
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
      return Object.fromEntries(Object.entries(connectors).filter(([, said]) => isObject(said) && isObject(said.hello) && isObject(said.lists)));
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
    return [...this.sessions.values()].filter((session) => session.program).length;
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
    for (const session of [...this.sessions.values()]) this.end(session, "SIGKILL");
    this.server.close();
    this.server.closeAllConnections();
  }

  private end(session: Session, signal: NodeJS.Signals = "SIGTERM"): void {
    this.sessions.delete(session.id);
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
    const session: Session = {
      id: randomBytes(18).toString("base64url"),
      connector,
      conversation,
      hello: message.params ?? {},
      logLevel: null,
      program: null,
      stream: null,
      waiting: new Map(),
      kept: [],
    };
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
    this.json(response, 200, { jsonrpc: "2.0", id: message.id, result: greeting(connector.hello.get(version)) }, { "mcp-session-id": session.id });
    if (!connector.remembered) return;
    // One after the other, so that the programs of many connectors do not take the processor from the first reply.
    connector.remembered = false;
    this.checks = this.checks.then(() => this.check(session));
  }

  /** Ask a connector again whose answers are from before the agent started, and tell the conversations what is new. */
  private async check(session: Session): Promise<void> {
    const { connector } = session;
    if (!this.sessions.has(session.id)) return void (connector.remembered = true);
    const before = new Map(connector.lists);
    try {
      const program = this.program(session);
      const now = await this.askLists(program, await program.ready);
      if (program.changed) return;
      connector.lists = now;
    } catch {
      // The conversation was closed before the connector answered: the next one asks it. Any other end is the connector's.
      if (!this.sessions.has(session.id)) return void (connector.remembered = true);
      connector.hello.clear();
      connector.lists.clear();
    }
    this.remember();
    const changed = [...LISTS].filter((method) => JSON.stringify(before.get(method)) !== JSON.stringify(connector.lists.get(method)));
    for (const method of new Set(changed.map((each) => CHANGED[each]!))) {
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
        const result = await this.askProgram(program, method, {}).catch(() => undefined);
        if (result && result.nextCursor === undefined) lists.set(method, result);
      }),
    );
    return lists;
  }

  /** Learn from this conversation's program what the connector is and what it offers. Resolves once it said what it is. */
  private async learn(session: Session, version: string): Promise<void> {
    const { connector } = session;
    const program = this.program(session);
    const lists = program.ready.then(async (hello) => {
      const said = await this.askLists(program, hello);
      if (!program.changed) for (const [method, result] of said) connector.lists.set(method, result);
      this.remember();
    });
    connector.learning.set(version, lists);
    void lists.catch(() => undefined).then(() => connector.learning.delete(version));
    await program.ready;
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
    if (LISTS.has(method) && !session.program?.changed && message.params?.cursor === undefined) {
      await connector.learning.get(this.version(session))?.catch(() => undefined);
      const known = connector.lists.get(method);
      if (known) return this.json(response, 200, { jsonrpc: "2.0", id, result: known });
    }
    this.startStream(response);
    session.waiting.set(id, { response, method });
    try {
      const program = this.program(session);
      if (!LISTS.has(method)) this.use(program);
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
    if (program.unused) clearTimeout(program.unused);
    program.unused = null;
  }

  private program(session: Session): Program {
    if (session.program) return session.program;
    const { connector } = session;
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
    const program: Program = { child, ready: Promise.resolve(), own: new Map(), used: false, changed: false, unused: null };
    session.program = program;
    const gone = (why: string) => {
      if (session.program === program) this.stopProgram(session, why);
      this.failOwn(program, why);
    };
    child.on("error", (error) => gone(`The connector ${connector.name} could not start: ${error.message}`));
    child.on("exit", (code, signal) => gone(`The connector ${connector.name} stopped (${signal ?? `exit code ${code}`}).`));
    child.stdin!.on("error", () => undefined);
    onLines(child.stdout!, (line) => this.fromProgram(session, program, line));
    if (fd !== null) fs.closeSync(fd);
    const known = connector.hello.get(this.version(session));
    program.ready = (async () => {
      const result = await this.askProgram(program, "initialize", session.hello);
      this.line(program, { jsonrpc: "2.0", method: "notifications/initialized" });
      if (session.logLevel) void this.askProgram(program, "logging/setLevel", session.logLevel).catch(() => undefined);
      connector.hello.set(this.version(session), result);
      // The conversation was told what an earlier program said. It hears when this one offers something else, as
      // after a new version of the connector.
      if (known !== undefined && result?.capabilities?.tools) void this.compare(session, program);
      return result;
    })();
    program.ready.catch(() => undefined);
    program.unused = setTimeout(() => {
      // Nobody called it, so it holds nothing: the next call starts it again.
      if (session.program === program && !program.used && session.waiting.size === 0) this.stopProgram(session, "It was not used.");
      else if (!program.used) program.unused?.refresh();
    }, this.times.unusedMs);
    program.unused.unref();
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

  private fromProgram(session: Session, program: Program, line: string): void {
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
    // What it offers changed for this conversation, such as after a sign-in, so its lists are not everybody's.
    if (typeof message.method === "string" && message.method.endsWith("/list_changed")) {
      program.changed = true;
      this.use(program);
    }
    this.toAgent(session, line);
  }

  /** Something the connector says or asks by itself. */
  private toAgent(session: Session, line: string): void {
    const open = session.stream ?? [...session.waiting.values()].find(({ response }) => response.headersSent && !response.destroyed)?.response;
    if (open) this.event(open, line);
    else if (session.kept.push(line) > KEPT_MESSAGES) session.kept.shift();
  }
}
