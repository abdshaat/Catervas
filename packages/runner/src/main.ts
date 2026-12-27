#!/usr/bin/env node
/**
 * The runner: one small supervisor process per agent. It starts the harness,
 * holds the conversation with it, and keeps going when the daemon stops, so a
 * long task survives a daemon restart. The daemon connects over a Unix socket,
 * a network port or a WebSocket, and can disconnect and reconnect at any time; events produced meanwhile are
 * kept in a journal and replayed in order.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
// Only the protocol client is taken from the adapters, so that the one-file
// build of the runner does not carry the rest of them.
import { AcpConnection, HarnessRefusal } from "@catervas/adapters/acp";
import type { HarnessConnection } from "@catervas/adapters";
import { ConnectorHost } from "./connector-host.js";
import { claudePrograms, codexFirstAlone } from "./own-programs.js";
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
import { LARGE_JOURNAL, journalLines, numberOfLine } from "@catervas/core/event-journal";
import { WebSocketServer } from "ws";

const HANDSHAKE_TIMEOUT_MS = 30_000;
const KILL_GRACE_MS = 5_000;
const MAX_EVENTS_IN_MEMORY = 10_000;
/** What "Allow reading" allows by itself. A page of the web is not in it: its address can carry out what the agent read. */
const READ_ONLY_KINDS = new Set(["read", "search", "think"]);

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) {
    process.stderr.write(`runner: missing ${name}\n`);
    process.exit(2);
  }
  return value;
}

const launchFile = argument("--launch");
const launch = JSON.parse(fs.readFileSync(launchFile, "utf8")) as RunnerLaunch;
// It holds the secret that lets Catervas answer the agent's questions. The agent's program runs as the same user, so the
// file must be gone before that program starts, or the program could answer its own questions.
fs.rmSync(launchFile, { force: true });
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
  /** Send what `work` sends as one write, where the connection can. */
  together(work: () => void): void;
  /** Wait until what was sent has gone out. False when the connection has closed. */
  sent(): Promise<boolean>;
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

/** How long a piece of a reply may wait for others to go out with it. */
const TOGETHER_MS = 10;
/** The pieces that many threads write at once go out in groups, as each write costs Catervas a save to the disk. */
let waiting: StoredEvent[] = [];
let waitingTimer: NodeJS.Timeout | null = null;
let sentAt = 0;

/** Write the events that wait to the journal, and send them. */
function sendWaiting(): void {
  if (waitingTimer) clearTimeout(waitingTimer);
  waitingTimer = null;
  if (waiting.length === 0) return;
  const events = waiting;
  waiting = [];
  sentAt = performance.now();
  fs.writeSync(journal, events.map((stored) => JSON.stringify(stored) + "\n").join(""));
  for (const link of attached) {
    link.together(() => {
      for (const stored of events) link.send({ t: "event", ...stored });
    });
  }
}
process.on("exit", sendWaiting);

function emit(sessionId: string | null, event: AgentEvent): void {
  const stored: StoredEvent = { seq: ++seq, sessionId, ts: Date.now(), event };
  waiting.push(stored);
  tail.push(stored);
  // A quarter more before the oldest go, so that a full list is not copied for each event.
  if (tail.length > MAX_EVENTS_IN_MEMORY * 1.25) tail = tail.slice(-MAX_EVENTS_IN_MEMORY);
  if (sessionId !== null) {
    if (event.type === "turn.start") busy.add(sessionId);
    if (event.type === "turn.end") busy.delete(sessionId);
  }
  // Only a piece of a reply waits, and only when another went out just before it.
  const mayWait = event.type === "message.delta" || event.type === "thought.delta";
  if (!mayWait || performance.now() - sentAt >= TOGETHER_MS) sendWaiting();
  else waitingTimer ??= setTimeout(sendWaiting, TOGETHER_MS);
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

/** The events after a number, or null when they are in a journal that is too large to read whole. */
function eventsAfter(after: number): StoredEvent[] | null {
  // Most often Catervas has every event, and then the journal holds nothing for it.
  if (after >= seq) return [];
  const first = tail[0];
  if (first !== undefined && first.seq <= after + 1) {
    return tail.filter((stored) => stored.seq > after);
  }
  // The daemon is further behind than memory reaches: read the journal file.
  if (fs.statSync(launch.journal).size > LARGE_JOURNAL) return null;
  const events: StoredEvent[] = [];
  for (const line of fs.readFileSync(launch.journal, "utf8").split("\n")) {
    const stored = eventOfLine(line);
    if (stored && stored.seq > after) events.push(stored);
  }
  return events;
}

function eventOfLine(line: string): StoredEvent | null {
  if (line.trim() === "") return null;
  try {
    return JSON.parse(line) as StoredEvent | null;
  } catch {
    // Such as a line that was cut off when the disk was full.
    log("a line of the journal could not be read");
    return null;
  }
}

/**
 * Send the events after a number from a journal that is too large to read whole, with a wait after each piece until it
 * has gone out, so that they do not fill the memory. Events that come meanwhile are in the journal too. `atEnd` runs in
 * the same step in which the journal ends, so that a link attached there misses nothing and gets nothing twice.
 */
async function sendLargeJournal(link: Link, after: number, atEnd: () => void): Promise<boolean> {
  const opened = fs.openSync(launch.journal, "r");
  try {
    for (const line of journalLines(opened)) {
      if (line.length === 0) {
        if (!(await link.sent())) return false;
        continue;
      }
      const number = numberOfLine(line);
      if (number !== null && number <= after) continue;
      const stored = eventOfLine(line.toString("utf8"));
      if (stored && stored.seq > after) link.send({ t: "event", ...stored });
    }
    atEnd();
    return true;
  } finally {
    fs.closeSync(opened);
  }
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

/**
 * When the computer runs out of memory, Linux stops the program with the highest number here and leaves the others.
 * A connector starts again at its next call and a conversation is picked up again, so they go before the runner and
 * Catervas itself, whose end would stop every conversation.
 */
function firstToGo(pid: number | undefined, score: number): void {
  if (process.platform !== "linux" || pid === undefined) return;
  try {
    fs.writeFileSync(`/proc/${pid}/oom_score_adj`, String(score));
  } catch {
    // The system does not allow it, and decides as it always did.
  }
}
firstToGo(child.pid, 300);

const connectors = new ConnectorHost({
  env: launch.env,
  cwd: launch.cwd,
  logFile: path.join(launch.logDir, "connectors.log"),
  memory: path.join(path.dirname(launch.journal), "connectors.json"),
  ...(launch.harnessId === "claude-code" && { programs: (taken: string[]) => claudePrograms(launch.env, launch.cwd, taken) }),
  onStart: (pid) => firstToGo(pid, 600),
});
const listening = connectors.listen().catch((error: Error) => log(`connectors are started by the harness itself: ${error.message}`));

const connection: HarnessConnection = new AcpConnection(
  child.stdout!,
  child.stdin!,
  emit,
  launch.harnessId,
  launch.mcpServers ?? [],
  launch.systemPrompt,
  // Claude Code keeps its record of each conversation here. It is read to learn when what a conversation waits on has ended.
  launch.env.CLAUDE_CONFIG_DIR ? path.join(launch.env.CLAUDE_CONFIG_DIR, "projects") : null,
  launch.programSettings,
  launch.programServers,
  connectors,
  launch.harnessId === "codex" ? () => codexFirstAlone(launch.env, launch.cwd) : undefined,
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
    connectors.close();
    sendWaiting();
    broadcast({ t: "exit", code });
    log(`harness exited with code ${code}`);
    for (const link of attached) link.end();
    // The server is closed once each connection has ended, which it does when its reader has read everything. A reader
    // that is too slow does not hold the end up.
    server.close(() => process.exit(0));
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
    await listening;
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

async function handleRequest(frame: Extract<DaemonFrame, { t: "req" }>): Promise<unknown> {
  switch (frame.method) {
    case "session.new": {
      await requireReady();
      return connection.newSession(frame.params.cwd ?? launch.cwd, frame.params.settings ?? {}, frame.params.conversation);
    }
    case "session.load": {
      await requireReady();
      return connection.loadSession(
        frame.params.sessionId,
        frame.params.cwd ?? launch.cwd,
        frame.params.settings ?? {},
        frame.params.conversation,
        Array.isArray(frame.params.force) ? frame.params.force : [],
        frame.params.titled === true,
      );
    }
    case "session.prompt": {
      await requireReady();
      const { sessionId, text } = frame.params;
      if (busy.has(sessionId)) throw new Error("This session is still working on its last message.");
      busy.add(sessionId);
      void connection.prompt(sessionId, text, frame.params.automatic).finally(() => busy.delete(sessionId));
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
    case "session.rest": {
      await requireReady();
      const { sessionId } = frame.params;
      if (busy.has(sessionId)) return { outcome: "busy" };
      return { outcome: await connection.rest(sessionId, frame.params.gently) };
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
        canRest: connection.canRest(),
      };
      return status;
    }
    case "shutdown":
      setImmediate(stop);
      return {};
  }
}

/**
 * Whether this is the secret, found in the same time for every wrong one.
 */
function isSecret(given: unknown): boolean {
  const { token } = launch.listen;
  if (typeof given !== "string" || token === undefined) return false;
  const mark = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(mark(given), mark(token));
}

/**
 * Serve one connection from the daemon. Whoever connects must present the
 * secret before anything else. The frames are the same over every kind of
 * connection.
 */
function accept(link: Link): (text: string) => void {
  // Only a Catervas from before sockets had a secret starts a runner without one.
  let trusted = launch.listen.kind === "unix" && launch.listen.token === undefined;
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
  /** What arrives while a large journal goes out, which is dealt with after it, in its order. */
  let held: string[] | null = null;
  const receive = (text: string): void => {
    if (held) {
      held.push(text);
      return;
    }
    let frame: DaemonFrame;
    try {
      frame = JSON.parse(text) as DaemonFrame;
    } catch {
      return;
    }
    if (!trusted) {
      if (frame?.t === "auth" && isSecret(frame.token)) {
        trusted = true;
        greet();
      } else link.drop();
      return;
    }
    // What an answer follows goes out before it.
    if (frame.t === "attach") {
      sendWaiting();
      const events = eventsAfter(frame.after);
      if (events) {
        for (const stored of events) link.send({ t: "event", ...stored });
        attached.add(link);
        return;
      }
      held = [];
      sendLargeJournal(link, frame.after, () => attached.add(link)).then(
        (whole) => {
          const waited = held ?? [];
          held = null;
          if (whole) for (const each of waited) receive(each);
        },
        (error: Error) => {
          log(`the journal could not be sent: ${error.message}`);
          link.drop();
        },
      );
    } else if (frame.t === "ack") {
      const acked = frame.seq;
      // The events are in the order of their numbers, and most often every one of them is stored by now.
      const kept = tail.findIndex((stored) => stored.seq > acked);
      tail = kept < 0 ? [] : kept === 0 ? tail : tail.slice(kept);
    } else if (frame.t === "req") {
      const id = frame.id;
      handleRequest(frame).then(
        (result) => {
          sendWaiting();
          link.send({ t: "res", id, ok: true, result });
        },
        (error: Error) => {
          sendWaiting();
          link.send({
            t: "res",
            id,
            ok: false,
            error: error.message,
            ...(error instanceof HarnessRefusal && { refused: true }),
          });
        },
      );
    }
  };
  return receive;
}

function serveSockets(): net.Server {
  return net.createServer((socket) => {
    // As at the other end (runner-client.ts): each small answer goes at once.
    if (launch.listen.kind !== "unix") socket.setNoDelay(true);
    const link: Link = {
      send: (frame) => void writeLine(socket, frame),
      together: (work) => {
        socket.cork();
        work();
        socket.uncork();
      },
      sent: () =>
        new Promise((resolve) => {
          const done = () => {
            socket.off("drain", done).off("close", done);
            resolve(!socket.destroyed);
          };
          if (socket.destroyed || !socket.writableNeedDrain) setImmediate(done);
          else socket.once("drain", done).once("close", done);
        }),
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
      together: (work) => work(),
      sent: async () => {
        while (socket.readyState === socket.OPEN && socket.bufferedAmount > 0) await new Promise((resolve) => setTimeout(resolve, 2));
        return socket.readyState === socket.OPEN;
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
