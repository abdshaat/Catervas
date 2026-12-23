import type { Duplex } from "node:stream";
import { Connection, type Ready } from "./connection.js";
import { LinuxInWindows, ThisComputer, type Host } from "./host.js";
import { look, obstacle, Obstacle, remove, tidy, unpack, type Archive } from "./runtime.js";
import type { Progress } from "./setup/words.js";
import { chooseSystem, hasWsl, installLinux, installWsl, linuxSystems, wsl } from "./wsl.js";

export interface CatervasOptions {
  archive: Archive;
  /** "win32" where Catervas runs inside Linux. */
  platform: NodeJS.Platform;
  /** The Linux system the person chose before. */
  chosen: () => string | null;
  onProgress: (progress: Progress) => void;
  /** Told when a Catervas answers, also when the connection was lost and is back. */
  onReady: (ready: Ready) => void;
}

/** The names of the agents that quitting would stop in their work. One that waits for an answer is in the middle of it too. */
export function agentsAtWork(agents: { name: string; activity: string }[]): string[] {
  return agents.filter((agent) => agent.activity !== "idle").map((agent) => agent.name);
}

/** Finds, copies and starts Catervas, and keeps the connection to it open until the app quits. */
export class Catervas {
  private connection: Connection | null = null;
  private opening: Promise<void> | null = null;
  private closed = false;
  /** The Linux system in use, or null on a Mac. */
  system: string | null = null;

  constructor(private readonly options: CatervasOptions) {}

  get ready(): Ready | null {
    return this.connection?.ready ?? null;
  }

  /** Connect to a port on Catervas's side. A connection that is coming back is waited for. */
  async reach(port: number): Promise<Duplex> {
    if (this.connection === null && this.opening) await this.opening;
    if (this.connection === null) throw new Error("There is no connection to Catervas.");
    return this.connection.reach(port);
  }

  /** Open Catervas. What stands in the way is told as progress, and this then ends without a connection. */
  open(): Promise<void> {
    this.opening ??= this.connect()
      .catch((error: Error) => {
        const problem = error instanceof Obstacle ? error : new Obstacle("Catervas did not start", error.message);
        this.options.onProgress({ at: "problem", title: problem.title, text: problem.message, help: problem.help });
      })
      .finally(() => (this.opening = null));
    return this.opening;
  }

  private async host(): Promise<Host> {
    if (this.options.platform !== "win32") return new ThisComputer();
    const systems = await linuxSystems();
    if (systems === null) throw new Obstacle("Linux for Windows did not answer", "Windows is possibly still busy with its start. Wait a moment, then try again.");
    const system = chooseSystem(systems, this.options.chosen());
    if (system === null) {
      if (await hasWsl()) throw new Obstacle("One step first", "Catervas runs in Ubuntu, a free Linux system. The app installs it for you, inside Windows. It needs about 2 GB.", "install-linux");
      throw new Obstacle("One step first", "Catervas runs in Linux for Windows (WSL), a free part of Windows from Microsoft. Windows asks for your permission to install it.", "install-wsl");
    }
    this.system = system.name;
    if (system.version !== 2) throw new Obstacle(`${system.name} uses an old version of WSL`, "Catervas needs WSL 2. The change keeps your files and can take a few minutes.", "upgrade-wsl");
    return new LinuxInWindows(system.name);
  }

  private async connect(): Promise<void> {
    const { archive, onProgress, onReady } = this.options;
    const host = await this.host();
    onProgress({ at: "linux", host: host.name });
    const seen = await look(host, archive);
    const stop = obstacle(seen, archive, host.name);
    if (stop) throw stop;
    if (!seen.ready) {
      onProgress({ at: "copy", host: host.name, part: 0 });
      let last = 0;
      await unpack(host, archive, (part) => {
        if (part - last < 0.02 && part < 1) return;
        last = part;
        onProgress({ at: "copy", host: host.name, part });
      });
    }
    onProgress({ at: "start", first: !seen.ready });
    const connection = await Connection.open(host, archive, (what) => onProgress({ at: what }));
    this.connection = connection;
    connection.once("lost", () => {
      this.connection = null;
      if (!this.closed) void this.comeBack();
    });
    if (this.closed) return;
    connection.on("ready", onReady);
    onReady(connection.ready);
  }

  /** Linux was stopped, or the computer slept too long. The window stays, and the connection is opened again. */
  private async comeBack(): Promise<void> {
    for (const wait of [250, 1_000, 3_000, 6_000]) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (this.closed || this.connection) return;
      if (wait === 6_000) return this.open();
      this.opening ??= this.connect().finally(() => (this.opening = null));
      const back = await this.opening.then(
        () => true,
        () => false,
      );
      if (back) return;
    }
  }

  async replace(): Promise<void> {
    await this.connection?.replace();
  }

  /** Install the part of Windows that runs Linux. Windows asks for permission, and must start again after it. */
  async installWsl(): Promise<void> {
    const { onProgress } = this.options;
    onProgress({ at: "permission" });
    if (await installWsl()) onProgress({ at: "problem", title: "Restart Windows one time", text: "Windows finishes the installation when it starts again. Then open Catervas, and it goes on from here.", help: "restart" });
    else onProgress({ at: "problem", title: "Linux for Windows is not installed", text: "Windows did not install it. Try again, and choose Yes when Windows asks for permission.", help: "install-wsl" });
  }

  /** Install Ubuntu, and open Catervas in it. */
  async installLinux(): Promise<void> {
    const { onProgress } = this.options;
    const { userInfo } = await import("node:os");
    const answer = await installLinux(userInfo().username, (part) => onProgress({ at: "ubuntu", part }));
    if (answer.done) return this.open();
    onProgress({ at: "problem", title: "Ubuntu is not installed", text: tidy(answer.said) || "Windows did not install it. Make sure that the computer is on the internet, then try again.", help: "install-linux" });
  }

  async upgradeWsl(): Promise<void> {
    if (this.system === null) return;
    this.options.onProgress({ at: "linux", host: `${this.system} on WSL 2` });
    await wsl(["--set-version", this.system, "2"], 20 * 60_000);
    await this.open();
  }

  /** Make sure of the connection at once, after the computer slept. */
  check(): void {
    this.connection?.ping(8_000);
  }

  /** Close the connection when the app quits. A Catervas that belongs to the app stops with it, and so do its agents. */
  async quit(): Promise<void> {
    this.closed = true;
    // One that is on its way up is waited for, or it would go on without the app.
    await this.opening?.catch(() => undefined);
    const connection = this.connection;
    this.connection = null;
    if (!connection) return;
    if (connection.ready.kind === "ready") await connection.stop();
    connection.close();
  }

  /**
   * Take the app's Catervas out of the system before the person removes the app, with their workspaces when they asked
   * for that. Nothing is deleted while it still runs, and a Catervas that the person started themselves is not touched.
   */
  async remove(work: boolean): Promise<void> {
    const connection = this.connection;
    if (!connection) throw new Error("Catervas did not answer.");
    if (connection.ready.kind !== "ready") throw new Error("The Catervas that runs does not belong to the app.");
    const host = await this.host();
    this.closed = true;
    if (!(await connection.stop())) {
      this.closed = false;
      throw new Error("Catervas did not stop. Nothing was deleted. Try again.");
    }
    this.connection = null;
    connection.close();
    await remove(host, work);
  }

  /** How many agents are at work now, for the question before the app quits. */
  async busyAgents(): Promise<string[]> {
    const ready = this.ready;
    if (!ready) return [];
    const { request } = await import("node:http");
    const stream = await this.reach(ready.port).catch(() => null);
    if (!stream) return [];
    return new Promise((resolve) => {
      const asked = request(
        { host: "127.0.0.1", port: ready.port, path: "/api/agents", headers: { host: `127.0.0.1:${ready.port}`, authorization: `Bearer ${ready.token}`, connection: "close" }, createConnection: () => stream as never, timeout: 3_000 },
        (answer) => {
          let text = "";
          answer.on("data", (part) => (text += part));
          answer.on("end", () => {
            try {
              resolve(agentsAtWork(JSON.parse(text)));
            } catch {
              resolve([]);
            }
          });
        },
      );
      asked.on("timeout", () => asked.destroy());
      asked.on("error", () => resolve([]));
      asked.end();
    });
  }
}
