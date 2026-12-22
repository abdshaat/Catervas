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
  return { port: said.port!, token: said.token, version: text(said.version), kind: text(said.kind) as Ready["kind"], newer: text(said.newer), started: said.started === true, took: JSON.stringify(said.took ?? {}).slice(0, 80) };
}

/** The open connection to Catervas. While it is open, Windows keeps Linux awake. */
export class Connection extends EventEmitter<{ lost: []; ready: [Ready] }> {
  private closing = false;

  private constructor(
    private readonly child: ChildProcess,
    private readonly tunnel: Tunnel,
    public ready: Ready,
  ) {
    super();
    // Catervas may start again while the connection stays, such as after an update or when it ended by itself.
    tunnel.on("message", (message) => {
      const said = readHello(message);
      if (said === null || said instanceof Obstacle) return;
      this.ready = said;
      this.emit("ready", said);
    });
    tunnel.once("close", () => {
      this.child.kill();
      if (!this.closing) this.emit("lost");
    });
  }

  /** Start `catervas desktop` there and wait until it says how to reach Catervas. */
  static open(host: Host, archive: Archive): Promise<Connection> {
    const child = host.start(desktopScript(archive));
    const tunnel = new Tunnel((bytes) => void child.stdin!.write(bytes));
    let error = "";
    child.stdout!.on("data", (bytes: Buffer) => tunnel.take(bytes));
    child.stderr!.on("data", (bytes: Buffer) => (error = (error + readable(bytes)).slice(-4_000)));
    child.stdin!.on("error", () => tunnel.close());
    child.once("error", () => tunnel.close());
    child.once("close", () => tunnel.close());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Obstacle("Catervas did not start", "It did not answer in time. Try again.", "again"));
        tunnel.close();
        child.kill();
      }, LIMIT_MS);
      const failed = () => {
        clearTimeout(timer);
        reject(new Obstacle("Catervas did not start", tidy(error) || "It ended before it answered. Try again."));
      };
      tunnel.once("close", failed);
      tunnel.on("message", (message) => {
        const said = readHello(message);
        if (said === null) return;
        clearTimeout(timer);
        tunnel.off("close", failed);
        if (said instanceof Obstacle) {
          reject(said);
          tunnel.close();
          child.kill();
        } else resolve(new Connection(child, tunnel, said));
      });
    });
  }

  reach(port: number): Promise<Duplex> {
    return this.tunnel.open(port);
  }

  /** Put the Catervas that the app carries in the place of the older one that runs. */
  replace(): Promise<Ready> {
    return this.ask({ type: "replace" }, (message) => readHello(message), LIMIT_MS * 2);
  }

  /** Stop Catervas itself, before the app quits. */
  async stop(): Promise<void> {
    await this.ask({ type: "stop" }, (message) => ((message as { type?: unknown }).type === "stopped" ? true : null), 15_000).catch(() => undefined);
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
      const heard = (answer: unknown) => {
        const value = read(answer);
        if (value === null) return;
        done();
        if (value instanceof Obstacle) reject(value);
        else resolve(value);
      };
      const lost = () => {
        done();
        reject(new Error("The connection to Catervas closed."));
      };
      const timer = setTimeout(lost, limitMs);
      this.tunnel.on("message", heard);
      this.tunnel.once("close", lost);
      this.tunnel.send(message);
    });
  }
}
