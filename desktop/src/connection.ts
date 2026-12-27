import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import type { Duplex } from "node:stream";
import { Tunnel } from "@catervas/core/tunnel";
import { readable, type Host } from "./host.js";
import { desktopScript, Obstacle, tidy, type Archive } from "./runtime.js";

/** What `catervas desktop` says first (packages/cli/src/desktop.ts). */
export interface Ready {
  port: number;
  /** The secret of Catervas. It stays in this process. */
  token: string;
  version: string | null;
  kind: "clone" | "package" | "ready" | null;
  newer: string | null;
  started: boolean;
  /** The Catervas that the app carries did not work here, so the one from before it was started. */
  returned: boolean;
  /** How long the start took, for the app's log. */
  took: string;
}

/** How long Catervas has to start. The program inside has a limit of its own that is shorter. */
const LIMIT_MS = 60_000;

/** Check what arrived, because everything the window does rests on it. */
export function readHello(message: unknown): Ready | Obstacle | null {
  const said = message as Partial<Ready> & { type?: unknown; text?: unknown };
  if (typeof said !== "object" || said === null) return null;
  if (said.type === "problem") return new Obstacle("Catervas did not start", tidy(String(said.text ?? "")) || "Try again.");
  if (said.type !== "ready") return null;
  if (!Number.isInteger(said.port) || said.port! < 1 || said.port! > 65_535 || typeof said.token !== "string" || !/^[a-f0-9]{32,}$/.test(said.token)) return null;
  const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 40) : null);
  return { port: said.port!, token: said.token, version: text(said.version), kind: text(said.kind) as Ready["kind"], newer: text(said.newer), started: said.started === true, returned: said.returned === true, took: JSON.stringify(said.took ?? {}).slice(0, 80) };
}

/** Whether Catervas says that it is still at work, such as on the data before a new version opens it. */
export const isWorking = (message: unknown): boolean => (message as { type?: unknown } | null)?.type === "working";

/** Whether it waits for an update that the person started, and not for the data to be ready. */
const isUpdate = (message: unknown): boolean => (message as { what?: unknown } | null)?.what === "update";

/** How often the app asks whether the other end is still there, and how long it may take to answer. */
const PING_MS = 30_000;
const PONG_MS = 15_000;

/** The open connection to Catervas. While it is open, Windows keeps Linux awake. */
export class Connection extends EventEmitter<{ lost: []; ready: [Ready] }> {
  private closing = false;
  private pinging: NodeJS.Timeout;
  private silent: NodeJS.Timeout | undefined;

  private constructor(
    private readonly child: ChildProcess,
    private readonly tunnel: Tunnel,
    public ready: Ready,
  ) {
    super();
    // Catervas may start again while the connection stays, such as after an update or when it ended by itself.
    tunnel.on("message", (message) => {
      clearTimeout(this.silent);
      this.silent = undefined;
      const said = readHello(message);
      if (said === null || said instanceof Obstacle) return;
      this.ready = said;
      this.emit("ready", said);
    });
    this.pinging = setInterval(() => this.ping(), PING_MS);
    tunnel.once("close", () => {
      clearInterval(this.pinging);
      clearTimeout(this.silent);
      this.child.kill();
      if (!this.closing) this.emit("lost");
    });
  }

  /**
   * Make sure that the other end is there. After the computer slept, the pipe can stay open with nothing behind it.
   * Without an answer the connection counts as lost, and a new one is opened.
   */
  ping(limitMs = PONG_MS): void {
    if (this.silent !== undefined) return;
    this.silent = setTimeout(() => this.tunnel.close(), limitMs);
    this.tunnel.send({ type: "ping" });
  }

  /**
   * Start `catervas desktop` there and wait until it says how to reach Catervas. `onWorking` is told when it needs
   * longer for a reason, which also gives it more time.
   */
  static open(host: Host, archive: Archive, onWorking: (what: "backup" | "update") => void = () => undefined): Promise<Connection> {
    const child = host.start(desktopScript(archive));
    const tunnel = new Tunnel((bytes) => void child.stdin!.write(bytes));
    let error = "";
    child.stdout!.on("data", (bytes: Buffer) => tunnel.take(bytes));
    child.stderr!.on("data", (bytes: Buffer) => (error = (error + readable(bytes)).slice(-4_000)));
    child.stdin!.on("error", () => tunnel.close());
    child.once("error", () => tunnel.close());
    child.once("close", () => tunnel.close());
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        tunnel.off("close", failed);
        tunnel.off("message", heard);
      };
      const give = (problem: Obstacle) => {
        done();
        reject(problem);
        tunnel.close();
        child.kill();
      };
      const late = () => give(new Obstacle("Catervas did not start", "It did not answer in time. Try again."));
      const failed = () => give(new Obstacle("Catervas did not start", tidy(error) || "It ended before it answered. Try again."));
      const heard = (message: unknown) => {
        if (isWorking(message)) {
          clearTimeout(timer);
          timer = setTimeout(late, LIMIT_MS);
          return onWorking(isUpdate(message) ? "update" : "backup");
        }
        const said = readHello(message);
        if (said === null) return;
        if (said instanceof Obstacle) return give(said);
        done();
        resolve(new Connection(child, tunnel, said));
      };
      let timer = setTimeout(late, LIMIT_MS);
      tunnel.once("close", failed);
      tunnel.on("message", heard);
    });
  }

  reach(port: number): Promise<Duplex> {
    return this.tunnel.open(port);
  }

  /** Put the Catervas that the app carries in the place of the older one that runs. */
  replace(): Promise<Ready> {
    return this.ask({ type: "replace" }, (message) => readHello(message), LIMIT_MS);
  }

  /** Stop Catervas and its agents. Gives whether they stopped. */
  async stop(): Promise<boolean> {
    return this.ask({ type: "stop" }, (message) => {
      const said = message as { type?: unknown; stopped?: unknown } | null;
      return said?.type === "stopped" ? { stopped: said.stopped === true } : null;
    }, 15_000).then(({ stopped }) => stopped, () => false);
  }

  close(): void {
    this.closing = true;
    this.tunnel.close();
    this.child.stdin!.end();
  }

  private ask<T>(message: unknown, read: (answer: unknown) => T | Obstacle | null, limitMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        this.tunnel.off("message", heard);
        this.tunnel.off("close", lost);
      };
      const lost = () => {
        done();
        reject(new Error("The connection to Catervas closed."));
      };
      const heard = (answer: unknown) => {
        if (isWorking(answer)) {
          clearTimeout(timer);
          timer = setTimeout(lost, limitMs);
          return;
        }
        const value = read(answer);
        if (value === null) return;
        done();
        if (value instanceof Obstacle) reject(value);
        else resolve(value);
      };
      let timer = setTimeout(lost, limitMs);
      this.tunnel.on("message", heard);
      this.tunnel.once("close", lost);
      this.tunnel.send(message);
    });
  }
}
