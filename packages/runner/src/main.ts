#!/usr/bin/env node
/**
 * The runner: one small supervisor process per agent. It starts the harness,
 * holds the conversation with it, and keeps going when the daemon stops, so a
 * long task survives a daemon restart. The daemon connects over a Unix socket,
 * a network port or a WebSocket, and can disconnect and reconnect at any time; events produced meanwhile are
 * kept in a journal and replayed in order.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
// Only the protocol client is taken from the adapters, so that the one-file
// build of the runner does not carry the rest of them.
import { AcpConnection, HarnessRefusal, addedChoices, hiddenChoices } from "@catervas/adapters/acp";
import type { HarnessConnection } from "@catervas/adapters";
import {
  RUNNER_PROTOCOL_VERSION,
  onLines,
  writeLine,
  type AgentEvent,
  type DaemonFrame,
  type RunnerFrame,
  type RunnerLaunch,
  type RunnerPidFile,
  type RunnerStatus,
  type StoredEvent,
} from "@catervas/core";
import { WebSocketServer } from "ws";

const HANDSHAKE_TIMEOUT_MS = 30_000;
const KILL_GRACE_MS = 5_000;
const MAX_EVENTS_IN_MEMORY = 10_000;
const READ_ONLY_KINDS = new Set(["read", "search", "think", "fetch"]);

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) {
    process.stderr.write(`runner: missing ${name}\n`);
    process.exit(2);
  }
  return value;
}

const launch = JSON.parse(fs.readFileSync(argument("--launch"), "utf8")) as RunnerLaunch;
fs.mkdirSync(launch.logDir, { recursive: true });
if (launch.listen.kind === "unix") {
  fs.mkdirSync(path.dirname(launch.listen.path), { recursive: true, mode: 0o700 });
}

function log(message: string): void {
  fs.appendFileSync(
    path.join(launch.logDir, "runner.log"),
    `${new Date().toISOString()} ${message}\n`,
  );
}

let seq = launch.startSeq;
let stopping = false;
let exiting = false;
/** Events not yet acknowledged by the daemon, oldest first. */
let tail: StoredEvent[] = [];
const journal = fs.openSync(launch.journal, "a");
/** One connection from the daemon, whatever carries it: a socket or a WebSocket. */
interface Link {
  send(frame: RunnerFrame): void;
  /** Close once what was sent has gone out. */
  end(): void;
  /** Close at once. */
  drop(): void;
}
const attached = new Set<Link>();
const busy = new Set<string>();

function broadcast(frame: RunnerFrame): void {
  for (const link of attached) link.send(frame);
}

/** The harness's ids of plain conversations, and the tool requests refused in them. */
const plainSessions = new Set<string>();
const plainRefused = new Set<string>();

function emit(sessionId: string | null, event: AgentEvent): void {
  // In a plain conversation nobody is asked and no policy applies. A web search or a page read (the kind "fetch") is
  // allowed once, so that Claude answers with the web as OpenRouter's models do; every other tool request is
  // refused at once. Neither the request nor its answer is kept, so it never reaches a person.
  if (sessionId !== null && plainSessions.has(sessionId)) {
    if (event.type === "permission.request") {
      const web = event.toolKind === "fetch";
      const choice = web
        ? event.options.find((option) => option.kind === "allow_once")
        : (event.options.find((option) => option.kind === "reject_once") ?? event.options.find((option) => option.kind === "reject_always"));
      plainRefused.add(event.id);
      queueMicrotask(() => connection.resolvePermission(event.id, choice?.id ?? null));
      return;
    }
    if (event.type === "permission.resolved" && plainRefused.delete(event.id)) return;
  }
  const stored: StoredEvent = { seq: ++seq, sessionId, ts: Date.now(), event };
  fs.writeSync(journal, JSON.stringify(stored) + "\n");
  tail.push(stored);
  if (tail.length > MAX_EVENTS_IN_MEMORY) tail = tail.slice(-MAX_EVENTS_IN_MEMORY);
  if (sessionId !== null) {
    if (event.type === "turn.start") busy.add(sessionId);
    if (event.type === "turn.end") busy.delete(sessionId);
  }
  broadcast({ t: "event", ...stored });
  if (event.type === "permission.request") autoApprove(event);
}

/** Apply the agent's approval policy without waiting for a person. */
function autoApprove(event: Extract<AgentEvent, { type: "permission.request" }>): void {
  const policy = launch.approvals;
  const readOnly = event.toolKind !== undefined && READ_ONLY_KINDS.has(event.toolKind);
  if (policy === "ask" || (policy === "auto-read" && !readOnly)) return;
  // A change of mode is always left to a person, whatever the policy. Leaving
  // plan mode is where the plan is approved, and its answers also choose how
  // freely the agent works next, so approving it unseen would defeat the plan.
  if (event.toolKind === "switch_mode") return;
  const allow =
    event.options.find((option) => option.kind === "allow_once") ??
    event.options.find((option) => option.kind === "allow_always");
  if (!allow) return;
  queueMicrotask(() => connection.resolvePermission(event.id, allow.id));
}

function eventsAfter(after: number): StoredEvent[] {
  const first = tail[0];
  if (first !== undefined && first.seq <= after + 1) {
    return tail.filter((stored) => stored.seq > after);
  }
  // The daemon is further behind than memory reaches: read the journal file.
  const events: StoredEvent[] = [];
  for (const line of fs.readFileSync(launch.journal, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    const stored = JSON.parse(line) as StoredEvent;
    if (stored.seq > after) events.push(stored);
  }
  return events;
}

log(`starting ${launch.command} ${launch.args.join(" ")}`);
const child: ChildProcess = spawn(launch.command, launch.args, {
  cwd: launch.cwd,
  env: launch.env,
  stdio: ["pipe", "pipe", "pipe"],
  // Its own process group, so stopping the agent stops everything it started.
  detached: true,
});
child.stderr?.pipe(fs.createWriteStream(path.join(launch.logDir, "harness.log"), { flags: "a" }));

const connection: HarnessConnection = new AcpConnection(
  child.stdout!,
  child.stdin!,
  emit,
  launch.harnessId,
  launch.mcpServers ?? [],
  launch.systemPrompt,
  // Claude Code keeps its record of each conversation here. It is read to learn when what a conversation waits on has ended.
  launch.env.CLAUDE_CONFIG_DIR ? path.join(launch.env.CLAUDE_CONFIG_DIR, "projects") : null,
  // Goose on a ChatGPT plan does not offer the models OpenAI refuses there.
  hiddenChoices(launch.harnessId, launch.env),
  // Goose on a ChatGPT plan offers the GPT-6 models, which its own list does not hold yet.
  addedChoices(launch.harnessId, launch.env),
);

function writePidFile(): void {
  const pids: RunnerPidFile = { runnerPid: process.pid, harnessPid: child.pid ?? null };
  fs.writeFileSync(launch.pidFile, JSON.stringify(pids));
}
writePidFile();

function killHarness(signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The process group is already gone.
  }
}

function stop(): void {
  if (stopping) return;
  stopping = true;
  log("stopping");
  if (child.exitCode !== null || child.signalCode !== null) return;
  killHarness("SIGTERM");
  setTimeout(() => killHarness("SIGKILL"), KILL_GRACE_MS).unref();
}

function finish(code: number | null): void {
  if (exiting) return;
  exiting = true;
  const reason = stopping
    ? "The agent was stopped."
    : `The harness stopped unexpectedly (exit code ${code ?? "none"}).`;
  // A turn in progress reports the reason itself when its request is rejected.
  const turnsInProgress = busy.size > 0;
  connection.close(reason);
  // Let the events from the rejected prompts go out before the exit notice.
  setImmediate(() => {
    if (!stopping && !turnsInProgress) emit(null, { type: "error", message: reason });
    // Anything the harness started and left behind goes with it.
    killHarness("SIGKILL");
    broadcast({ t: "exit", code });
    log(`harness exited with code ${code}`);
    for (const link of attached) link.end();
    server.close();
    fs.rmSync(launch.pidFile, { force: true });
    if (launch.listen.kind === "unix") fs.rmSync(launch.listen.path, { force: true });
    setTimeout(() => process.exit(0), 200);
  });
}

child.on("error", (error) => {
  emit(null, { type: "error", message: `The harness could not be started: ${error.message}` });
  finish(null);
});
child.on("exit", (code) => finish(code));

const ready: Promise<boolean> = (async () => {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      connection.start(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("The harness did not answer the opening handshake.")),
          HANDSHAKE_TIMEOUT_MS,
        );
      }),
    ]);
    log("harness ready");
    return true;
  } catch (error) {
    if (!exiting) {
      emit(null, { type: "error", message: (error as Error).message });
      stop();
    }
    return false;
  } finally {
    clearTimeout(timer);
  }
})();

async function requireReady(): Promise<void> {
  if (!(await ready) || exiting) throw new Error("The harness is not running.");
}

/** The empty folder of plain conversations: outside the agent's home and project, so that neither is read. */
function plainFolder(): string {
  const folder = path.join(os.tmpdir(), `catervas-plain-${process.pid}`);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

async function handleRequest(frame: Extract<DaemonFrame, { t: "req" }>): Promise<unknown> {
  switch (frame.method) {
    case "session.new": {
      await requireReady();
      if (frame.params.plain === true) {
        // A plain conversation (Visibility's questions to Claude): no connectors, no briefing, and an empty folder of
        // its own outside the agent's project, so that no project file or memory is read. The answer says it was
        // plain, so that Catervas can tell this runner from an older one, which leaves the word out.
        const cwd = plainFolder();
        const opened = await connection.newSession(cwd, frame.params.settings ?? {}, frame.params.conversation, [], true, frame.params.plainMeta);
        plainSessions.add(opened.sessionId);
        return { ...opened, plain: true };
      }
      return connection.newSession(frame.params.cwd ?? launch.cwd, frame.params.settings ?? {}, frame.params.conversation, frame.params.extraServers ?? []);
    }
    case "session.load": {
      await requireReady();
      return connection.loadSession(
        frame.params.sessionId,
        frame.params.cwd ?? launch.cwd,
        frame.params.settings ?? {},
        frame.params.conversation,
        frame.params.extraServers ?? [],
        false,
        undefined,
        Array.isArray(frame.params.force) ? frame.params.force : [],
      );
    }
    case "session.prompt": {
      await requireReady();
      const { sessionId, text } = frame.params;
      if (busy.has(sessionId)) throw new Error("This session is still working on its last message.");
      busy.add(sessionId);
      void connection.prompt(sessionId, text).finally(() => busy.delete(sessionId));
      return {};
    }
    case "session.steer": {
      await requireReady();
      const { sessionId, text } = frame.params;
      // Only a turn that is going can be steered. Its message to the harness stays the one open request, so the
      // conversation stays busy until the steered work is over too.
      if (!busy.has(sessionId)) return { outcome: "idle" };
      return { outcome: await connection.steer(sessionId, text) };
    }
    case "session.setOption": {
      await requireReady();
      const { sessionId, configId, value } = frame.params;
      return { options: await connection.setOption(sessionId, configId, value) };
    }
    case "session.cancel":
      connection.cancel(frame.params.sessionId);
      return {};
    case "permission.resolve":
      return {
        resolved: connection.resolvePermission(frame.params.id, frame.params.optionId),
      };
    case "harness.signIn":
      await requireReady();
      await connection.signIn(frame.params.methodId, frame.params.request);
      return {};
    case "status": {
      const status: RunnerStatus = {
        ready: (await ready) && !exiting,
        harnessPid: child.pid ?? null,
        lastSeq: seq,
        busySessions: [...busy],
        pendingPermissions: connection.pendingPermissions(),
        signInMethods: connection.signInMethods(),
        canResume: connection.canResume(),
        canSteer: connection.canSteer(),
      };
      return status;
    }
    case "shutdown":
      setImmediate(stop);
      return {};
  }
}

/**
 * Serve one connection from the daemon. Over a network port or a WebSocket,
 * whoever connects must present the secret before anything else. The frames
 * are the same over every kind of connection.
 */
function accept(link: Link): (text: string) => void {
  let trusted = launch.listen.kind === "unix";
  const greet = () =>
    link.send({
      t: "hello",
      protocol: RUNNER_PROTOCOL_VERSION,
      agentId: launch.agentId,
      runnerPid: process.pid,
      harnessPid: child.pid ?? null,
      lastSeq: seq,
    });
  if (trusted) greet();
  return (text) => {
    let frame: DaemonFrame;
    try {
      frame = JSON.parse(text) as DaemonFrame;
    } catch {
      return;
    }
    if (!trusted) {
      if (frame.t === "auth" && launch.listen.kind !== "unix" && frame.token === launch.listen.token) {
        trusted = true;
        greet();
      } else link.drop();
      return;
    }
    if (frame.t === "attach") {
      for (const stored of eventsAfter(frame.after)) link.send({ t: "event", ...stored });
      attached.add(link);
    } else if (frame.t === "ack") {
      const acked = frame.seq;
      tail = tail.filter((stored) => stored.seq > acked);
    } else if (frame.t === "req") {
      const id = frame.id;
      handleRequest(frame).then(
        (result) => link.send({ t: "res", id, ok: true, result }),
        (error: Error) =>
          link.send({
            t: "res",
            id,
            ok: false,
            error: error.message,
            ...(error instanceof HarnessRefusal && { refused: true }),
          }),
      );
    }
  };
}

function serveSockets(): net.Server {
  return net.createServer((socket) => {
    const link: Link = {
      send: (frame) => void writeLine(socket, frame),
      end: () => socket.end(),
      drop: () => socket.destroy(),
    };
    socket.on("error", () => attached.delete(link));
    socket.on("close", () => attached.delete(link));
    onLines(socket, accept(link));
  });
}

/** A WebSocket carries one frame in each message, as a line does over a socket. */
function serveWebSockets(): http.Server {
  const server = http.createServer((_request, response) => {
    response.writeHead(426, { "Content-Type": "text/plain" }).end("This address takes a WebSocket only.\n");
  });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket) => {
    const link: Link = {
      send: (frame) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
      },
      end: () => socket.close(1000),
      drop: () => socket.terminate(),
    };
    socket.on("error", () => attached.delete(link));
    socket.on("close", () => attached.delete(link));
    const receive = accept(link);
    socket.on("message", (data, isBinary) => {
      if (!isBinary) receive(data.toString());
    });
  });
  return server;
}

const server: net.Server = launch.listen.kind === "ws" ? serveWebSockets() : serveSockets();

if (launch.listen.kind === "unix") {
  const socketPath = launch.listen.path;
  fs.rmSync(socketPath, { force: true });
  server.listen(socketPath, () => {
    fs.chmodSync(socketPath, 0o600);
    log(`listening on ${socketPath}`);
  });
} else {
  const { host, port } = launch.listen;
  const kind = launch.listen.kind === "ws" ? "a WebSocket" : "a network port";
  server.listen(port, host, () => log(`listening on ${host}:${port}, for ${kind}`));
}
server.on("error", (error) => {
  log(`socket error: ${error.message}`);
  stop();
});

process.on("SIGTERM", stop);
process.on("SIGINT", stop);
process.on("SIGHUP", () => {
  // The daemon's terminal closing must not take the agent down with it.
});
