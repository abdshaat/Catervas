import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { CONVERSATION_PLACEHOLDER, onLines, type McpServerSpec } from "@catervas/core";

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
 * As `connector-gate.mjs` does, it asks Catervas before each tool call whether the call may go on, and refuses the
 * call when it cannot ask.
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
  gateUrl: string;
  gateSecret: string;
  prepare: string | undefined;
  prepared: boolean;
  /** Its answers to the opening handshake, by the protocol version asked for. */
  hello: Map<string, any>;
  /** Its answers to the questions of LISTS. */
  lists: Map<string, any>;
  /** The first conversation is learning what it offers now, by protocol version. Others that open meanwhile wait for that. */
  learning: Map<string, Promise<void>>;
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
  /** Calls that wait for Catervas's yes. */
  asking: Map<RpcId, AbortController>;
  kept: string[];
}

const refusal = (id: RpcId, text: string): Message => ({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: true } });
const failure = (id: RpcId | null, message: string, code = -32000): Message => ({ jsonrpc: "2.0", id, error: { code, message } });

/**
 * What Codex gives to a connector's program of its own surroundings (codex-rs/rmcp-client/src/utils.rs, checked on
 * 25 December 2026), beside the connector's own settings. The names from COMSPEC on are for Windows.
 */
const CODEX_GIVES = new Set(
  (
    "HOME LOGNAME PATH SHELL USER __CF_USER_TEXT_ENCODING LANG LC_ALL TERM TMPDIR TZ CODEX_CA_CERTIFICATE SSL_CERT_FILE " +
    "COMSPEC PATHEXT SYSTEMROOT WINDIR SYSTEMDRIVE USERNAME USERDOMAIN USERPROFILE HOMEDRIVE HOMEPATH PROGRAMFILES PROGRAMFILES(X86) " +
    "PROGRAMW6432 PROGRAMDATA LOCALAPPDATA APPDATA TEMP TMP POWERSHELL PWSH"
  ).split(" "),
);

/**
 * The surroundings of a connector's program, the same as when the agent program starts it by itself. Codex keeps the
 * agent's other variables, such as its model key, from connectors. Claude Code gives them all.
 */
export function connectorEnv(harnessId: string, env: Record<string, string>): Record<string, string> {
  if (harnessId !== "codex") return env;
  return Object.fromEntries(Object.entries(env).filter(([name]) => CODEX_GIVES.has(process.platform === "win32" ? name.toUpperCase() : name)));
}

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

  constructor(
    private readonly options: {
      /** The environment and the folder that the agent program runs in, and so its connectors. */
      env: Record<string, string>;
      cwd: string;
      /** Where the connectors' own error messages go. */
      logFile: string;
      times?: Partial<ConnectorHostTimes>;
      /** Told about each program as it starts. */
      onStart?: (pid: number) => void;
    },
  ) {
    this.times = { ...TIMES, ...options.times };
    this.server = http.createServer((request, response) => {
      this.answer(request, response).catch((error: Error) => {
        if (!response.headersSent) this.json(response, 500, failure(null, error.message));
        else response.end();
      });
    });
    // An answer can take as long as the person needs to allow a call.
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

  /** The same connectors, with each program that Catervas checks served from here. Others stay as they are. */
  serve(servers: McpServerSpec[]): McpServerSpec[] {
    if (this.port === 0 || this.closed) return servers;
    return servers.map((server) => {
      if ("type" in server) return server;
      const connector = this.connectorOf(server);
      if (!connector) return server;
      return {
        type: "http",
        name: server.name,
        url: `http://127.0.0.1:${this.port}/connector/${connector.key}`,
        headers: [
          { name: "Authorization", value: `Bearer ${this.token}` },
          { name: "X-Catervas-Conversation", value: CONVERSATION_PLACEHOLDER },
        ],
      };
    });
  }

  private connectorOf(server: Extract<McpServerSpec, { command: string }>): Connector | null {
    const env = Object.fromEntries(server.env.map(({ name, value }) => [name, value]));
    const { CATERVAS_GATE_URL: gateUrl, CATERVAS_GATE_SECRET: gateSecret, CATERVAS_CONNECTOR_PREPARE: prepare, ...own } = env;
    const [gate, command, ...args] = server.args;
    if (!gateUrl || !gateSecret || !command || !gate?.endsWith("connector-gate.mjs")) return null;
    // One of the same name with another key or command, as a job can bring, is another connector.
    const same = JSON.stringify([server.name, command, args, env]);
    const known = this.connectors.get(same);
    if (known) return known;
    const made: Connector = {
      key: randomBytes(9).toString("base64url"),
      name: server.name,
      command,
      args,
      env: own,
      gateUrl,
      gateSecret,
      prepare,
      prepared: false,
      hello: new Map(),
      lists: new Map(),
      learning: new Map(),
    };
    this.connectors.set(same, made);
    return made;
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
    for (const controller of session.asking.values()) controller.abort();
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
      asking: new Map(),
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
    this.json(response, 200, { jsonrpc: "2.0", id: message.id, result: connector.hello.get(version) }, { "mcp-session-id": session.id });
  }

  /** Learn from this conversation's program what the connector is and what it offers. Resolves once it said what it is. */
  private async learn(session: Session, version: string): Promise<void> {
    const { connector } = session;
    const program = this.program(session);
    const lists = program.ready.then(async (hello) => {
      const offers = hello?.capabilities ?? {};
      const asked = [
        ...(offers.tools ? ["tools/list"] : []),
        ...(offers.prompts ? ["prompts/list"] : []),
        ...(offers.resources ? ["resources/list", "resources/templates/list"] : []),
      ];
      await Promise.all(
        asked.map(async (method) => {
          const result = await this.askProgram(program, method, {});
          // A list in several parts is asked of the program each time.
          if (result && result.nextCursor === undefined && !program.changed) connector.lists.set(method, result);
        }).map((each) => each.catch(() => undefined)),
      );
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
    if (message.method === "notifications/cancelled") session.asking.get(message.params?.requestId)?.abort();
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
      if (known) return this.json(response, 200, { jsonrpc: "2.0", id, result: await this.shown(connector, method, known) });
    }
    if (method === "tools/call") {
      const controller = new AbortController();
      session.asking.set(id, controller);
      response.on("close", () => {
        if (session.asking.get(id) === controller) controller.abort();
      });
      // The answer begins now, because the person may need a while to allow the call.
      this.startStream(response);
      session.waiting.set(id, { response, method });
      try {
        const answer = await this.ask(connector, { call: { name: message.params?.name, arguments: message.params?.arguments } }, session.conversation, controller.signal);
        if (answer.allow !== true) return this.settle(session, id, refusal(id, String(answer.message ?? "Catervas did not allow this call.")));
      } catch {
        return this.settle(session, id, refusal(id, "Catervas could not check whether this call is allowed, so it was not made. Nothing was done."));
      } finally {
        session.asking.delete(id);
      }
      // Given up in the moment that Catervas said yes: the call is not made.
      if (controller.signal.aborted || !this.sessions.has(session.id)) return this.settle(session, id, refusal(id, "This call was cancelled. Nothing was done."));
    } else {
      this.startStream(response);
      session.waiting.set(id, { response, method });
    }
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

  // ---- Catervas's check --------------------------------------------------------------------------------------

  private async ask(connector: Connector, body: unknown, conversation?: string, signal?: AbortSignal): Promise<any> {
    const response = await fetch(connector.gateUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${connector.gateSecret}`,
        "content-type": "application/json",
        ...(conversation !== undefined && { "x-catervas-conversation": conversation }),
      },
      body: JSON.stringify(body),
      ...(signal && { signal }),
    });
    if (!response.ok) throw new Error(`Catervas answered ${response.status}`);
    return response.json();
  }

  /** A list as the agent is shown it: Catervas is told the tools, and leaves out those the person denied. */
  private async shown(connector: Connector, method: string, result: any): Promise<any> {
    if (method !== "tools/list" || !Array.isArray(result?.tools)) return result;
    try {
      const answer = await this.ask(connector, { list: { tools: result.tools } });
      return Array.isArray(answer.tools) ? { ...result, tools: answer.tools } : result;
    } catch {
      // The tools are shown as they are; every call is still checked.
      return result;
    }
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
    this.prepare(connector, fd);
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
    if (before !== undefined) this.toAgent(session, JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
  }

  /** What readies a connector, such as the download of a browser, runs beside it, one time for each start of the agent. */
  private prepare(connector: Connector, fd: number | null): void {
    if (!connector.prepare || connector.prepared) return;
    connector.prepared = true;
    try {
      const [run, ...rest] = JSON.parse(connector.prepare) as string[];
      const readying = spawn(run!, rest, {
        cwd: this.options.cwd,
        env: { ...this.options.env, ...connector.env },
        stdio: ["ignore", fd ?? "ignore", fd ?? "ignore"],
        shell: process.platform === "win32",
      });
      readying.on("error", () => (connector.prepared = false));
      readying.on("exit", (code) => {
        if (code !== 0) connector.prepared = false;
      });
      readying.unref();
    } catch {
      // Not a list of words: the connector starts without it.
    }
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
      if (!session.asking.has(id)) this.settle(session, id, method === "tools/call" ? refusal(id, why) : failure(id, why));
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
      const method = session.waiting.get(message.id)?.method;
      if (method === undefined) return;
      if (LISTS.has(method) && message.result) {
        const { id, result } = message;
        void this.shown(session.connector, method, result).then((shown) => this.settle(session, id!, { jsonrpc: "2.0", id, result: shown }));
        return;
      }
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
