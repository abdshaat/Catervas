/**
 * `catervas desktop`: the end of the desktop app that runs beside Catervas, on Windows inside Linux.
 *
 * The app starts it and speaks to it over its standard input and output (`@catervas/core/tunnel`). It finds the
 * Catervas that runs, or starts one, says how to reach it, and carries the window's connections to it. While it
 * runs, Windows keeps Linux awake, and with it Catervas and its agents. It ends when the app does; Catervas goes on.
 *
 * The secret of Catervas is said only here, in a message through the pipe between the two programs. It is never in a
 * command line, an address or a log.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { DaemonPaths } from "@catervas/core";
import { Tunnel } from "@catervas/core/tunnel";
import { bootId, bringBack, compareVersions, ownInstall, unprovenUpdate, updateUnderWay, workedVersion, type DaemonInfo, type Install } from "@catervas/daemon";

/** What the app hears first. */
export type DesktopHello =
  | {
      type: "ready";
      port: number;
      /** The secret that lets the window in. */
      token: string;
      /** The version that runs, or null for one from before the desktop app. */
      version: string | null;
      kind: Install["kind"] | null;
      /** The version the app carries, when it is newer than the one that runs. */
      newer: string | null;
      /** True when this command started Catervas, false when it already ran. */
      started: boolean;
      /** True when the version the app carries did not work here, so that the one from before it was started. */
      returned?: boolean;
      /** How long the person's shell took to say its PATH, and the start after it, in milliseconds. */
      took?: { shell: number; start: number };
    }
  /** Said every few seconds while something takes long: the backup before an update and its change of the data, or an update that runs already. */
  | { type: "working"; what: "backup" | "update" }
  | { type: "problem"; text: string; log: string };

const WINDOWS_DIR = /^\/mnt\/[a-z](\/|$)/i;
const DEFAULT_PORT = 4777;
const START_LIMIT_MS = 40_000;
/** The first start of a new version can change much data. Cut off in the middle, that helps nobody. */
const UPDATE_LIMIT_MS = 30 * 60_000;
/** How often a new version that ends by itself is started before the earlier one comes back. */
const TRIES = 3;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * PATH as the person's own terminal has it. The app starts programs without a terminal, so tools that a shell adds
 * when it opens, such as a Node.js from nvm with Claude Code in it, are missing from the PATH it gives. The shell is
 * asked once. What it prints of its own, such as a greeting, is passed over.
 */
export function shellPath(shell: string | null = os.userInfo().shell, limitMs = 4_000): Promise<string | null> {
  if (!shell || !path.isAbsolute(shell)) return Promise.resolve(null);
  const mark = "catervas-path-";
  // fish keeps PATH as a list, so the text is taken from `env`, which every shell passes it to in the usual form.
  const ask = `printf '\\n%s' ${mark}; env | sed -n 's/^PATH=//p' | head -n 1; printf '%s\\n' ${mark}end`;
  return new Promise((resolve) => {
    const child = execFile(shell, ["-ilc", ask], { timeout: limitMs, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 }, (_error, stdout) => {
      const from = stdout.indexOf(`\n${mark}`);
      const line = from < 0 ? "" : (stdout.slice(from + 1 + mark.length).split("\n")[0] ?? "");
      resolve(line.includes("/") ? line : null);
    });
    child.stdin?.end();
  });
}

/**
 * The PATH Catervas starts with: the person's own folders first, then the Node.js that travels with Catervas, so
 * that a computer without Node.js still has `npm`, and the folders of Windows last.
 */
export function joinPath(own: string | null, given: string | undefined, bundled: string): string {
  const seen = new Set<string>();
  const dirs = `${own ?? ""}:${given ?? ""}:/usr/local/bin:/usr/bin:/bin`.split(":").filter((dir) => dir !== "" && !seen.has(dir) && seen.add(dir));
  const windows = (dir: string) => WINDOWS_DIR.test(dir);
  return [...dirs.filter((dir) => !windows(dir) && dir !== bundled), bundled, ...dirs.filter(windows)].join(":");
}

/** Whether Linux itself has the program. One in a folder of Windows does not count. */
export function onPath(program: string, dirs: string): boolean {
  return dirs.split(":").some((dir) => {
    if (WINDOWS_DIR.test(dir)) return false;
    try {
      fs.accessSync(path.join(dir, program), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

/** The first port from `from` on that nothing listens on, so that another program on 4777 does not stop Catervas. */
export async function freePort(from: number, tries = 20): Promise<number> {
  for (let port = from; port < from + tries; port++) {
    const free = await new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
  return from;
}

/** Every folder that a running program was started from, by the full path of the program. */
function programsRunning(): string[] {
  if (fs.existsSync("/proc/self/exe")) {
    return fs.readdirSync("/proc").flatMap((entry) => {
      if (!/^\d+$/.test(entry)) return [];
      try {
        return [fs.readlinkSync(`/proc/${entry}/exe`)];
      } catch {
        // It ended, or it belongs to someone else.
        return [];
      }
    });
  }
  try {
    return execFileSync("ps", ["-axo", "comm="], { encoding: "utf8", timeout: 5_000 }).split("\n").map((line) => line.trim());
  } catch {
    return [];
  }
}

/** The name of a ready-made copy: its version and the start of its archive's SHA-256. */
const COPY_NAME = /^(\d+\.\d+\.\d+[\w.-]*)-[a-f0-9]{12}$/;

/**
 * The ready-made copy of Catervas from before an update, beside the one in `own`: the one of `version` where it is
 * there, and else the newest one. Only a whole copy that is older than `own` counts. Null when there is none.
 */
export function earlierCopy(own: string, version: string | null): string | null {
  const top = path.dirname(own);
  if (path.basename(top) !== "catervas-app" || !fs.existsSync(top)) return null;
  const real = fs.realpathSync(top);
  const mine = COPY_NAME.exec(path.basename(own))?.[1];
  const found = fs
    .readdirSync(real)
    .flatMap((name) => {
      const its = COPY_NAME.exec(name)?.[1];
      const folder = path.join(real, name);
      if (!its || !mine || compareVersions(its, mine) >= 0) return [];
      return fs.existsSync(path.join(folder, ".whole")) && fs.existsSync(path.join(folder, "bin", "catervas")) ? [{ folder, its }] : [];
    })
    .sort((a, b) => compareVersions(b.its, a.its));
  return (found.find((each) => each.its === version) ?? found[0])?.folder ?? null;
}

/**
 * Remove the ready-made copies of Catervas that an update left behind, beside the one in `own`. A copy that an agent
 * still runs from is kept until that agent stops, and so is anything whose name is not that of a copy. Gives the
 * names of what was removed.
 */
export function removeOldCopies(own: string, running: string[] = programsRunning(), now = Date.now()): string[] {
  const top = path.dirname(own);
  if (path.basename(top) !== "catervas-app") return [];
  const real = fs.realpathSync(top);
  const removed: string[] = [];
  for (const name of fs.readdirSync(real)) {
    const folder = path.join(real, name);
    // One that is being unpacked at this moment is left alone. One from an unpacking that was cut short goes.
    const unfinished = /^\.new-[a-f0-9]{12}$/.test(name) && now - fs.statSync(folder).mtimeMs > 3_600_000;
    if (name === path.basename(own) || !(unfinished || COPY_NAME.test(name))) continue;
    if (running.some((program) => program.startsWith(folder + path.sep))) continue;
    fs.rmSync(folder, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

/**
 * Whether the process that daemon.json names is still Catervas. After the power went off the file is still there, and
 * its number can belong to another program by now. `boot` is when the computer started, and `bootName` is Linux's name
 * for that start. The name decides where both have one: after a sleep of the computer the time is wrong in WSL, and
 * the app then started a second Catervas on the data of the first.
 */
export function stillCatervas(info: DaemonInfo, commandLine: string | null, boot: number, bootName: string | null = null): boolean {
  if (info.boot && bootName ? info.boot !== bootName : info.startedAt < boot - 5_000) return false;
  return commandLine === null || /catervas|\/(daemon|cli)\/dist\/main\.js/i.test(commandLine);
}

export function commandLineOf(pid: number): string | null {
  try {
    if (fs.existsSync("/proc/self/cmdline")) return fs.readFileSync(`/proc/${pid}/cmdline`, "latin1").replaceAll("\0", " ");
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 5_000 });
  } catch {
    return null;
  }
}

export interface DesktopOptions {
  paths: DaemonPaths;
  daemonEntry: string;
}

export async function desktop({ paths, daemonEntry }: DesktopOptions): Promise<void> {
  // Standard output carries the connection, so anything a part of Catervas prints goes to standard error.
  console.log = console.error;
  const tunnel = new Tunnel((bytes) => void process.stdout.write(bytes), { reach: true });
  process.stdin.on("data", (bytes: Buffer) => tunnel.take(bytes));
  process.stdin.once("end", () => tunnel.close());
  process.stdout.on("error", () => tunnel.close());
  tunnel.once("close", () => process.exit(0));

  const own = ownInstall();
  const log = path.join(paths.logs, "daemon.log");

  /** The process that was seen to be Catervas, so that it is looked at once. */
  let checked = 0;
  const running = (): DaemonInfo | null => {
    try {
      const info = JSON.parse(fs.readFileSync(paths.info, "utf8")) as DaemonInfo;
      process.kill(info.pid, 0);
      if (checked !== info.pid) {
        if (!stillCatervas(info, commandLineOf(info.pid), Date.now() - os.uptime() * 1_000, bootId())) return null;
        checked = info.pid;
      }
      return info;
    } catch {
      return null;
    }
  };
  const healthy = async (port: number) => {
    try {
      return (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3_000) })).ok;
    } catch {
      return false;
    }
  };

  async function stop(): Promise<boolean> {
    const info = running();
    if (!info) return true;
    process.kill(info.pid, "SIGTERM");
    for (let waited = 0; waited < 12_000 && running(); waited += 50) await sleep(50);
    return running() === null;
  }

  let took: { shell: number; start: number } | undefined;
  /** The person quits. What starts at this moment ends again, or it would go on without the app. */
  let leaving = false;
  /** Start Catervas, or with `copy` the one in that ready-made copy. */
  async function start(copy: string | null = null): Promise<DaemonInfo | null> {
    if (leaving) return null;
    const began = Date.now();
    fs.mkdirSync(paths.logs, { recursive: true, mode: 0o700 });
    const bundled = path.dirname(process.execPath);
    const dirs = joinPath(await shellPath(), process.env.PATH, bundled);
    const asked = Date.now();
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: dirs, CATERVAS_DESKTOP: "1" };
    // Without an npm of the person's own, what Catervas installs for them goes in their own folder, because the
    // folder of the npm that travels with Catervas is replaced with each update.
    if (!onPath("npm", dirs.split(":").filter((dir) => dir !== bundled).join(":"))) env.npm_config_prefix = path.join(os.homedir(), ".local");
    env.CATERVAS_PORT ??= String(await freePort(DEFAULT_PORT));
    const output = fs.openSync(log, "a", 0o600);
    // The home folder, because the folder this command started in may be one of Windows, or gone after an update.
    const [program, args] = copy === null ? [process.execPath, [daemonEntry]] : [path.join(copy, "bin", "catervas"), ["start", "--foreground"]];
    const child = spawn(program, args, { detached: true, cwd: os.homedir(), env, stdio: ["ignore", output, output] });
    fs.closeSync(output);
    let ended = false;
    child.once("exit", () => (ended = true));
    child.once("error", () => (ended = true));
    child.unref();
    let told = Date.now();
    const limit = () => asked + (unprovenUpdate(paths.home) ? UPDATE_LIMIT_MS : START_LIMIT_MS);
    for (; Date.now() < limit() && !ended && !leaving; await sleep(20)) {
      const info = running();
      if (info && (await healthy(info.port))) {
        took = { shell: asked - began, start: Date.now() - asked };
        return info;
      }
      // The app waits only a minute without a word.
      if (Date.now() - told < 5_000) continue;
      told = Date.now();
      if (unprovenUpdate(paths.home)) tunnel.send({ type: "working", what: "backup" } satisfies DesktopHello);
    }
    // One that hangs must not hold the data when the earlier version comes back.
    if (!leaving && !ended && workedVersion(paths.home) !== own?.version) {
      child.kill("SIGKILL");
      while (!ended) await sleep(20);
    }
    if (leaving && !ended) {
      child.kill("SIGTERM");
      for (let waited = 0; waited < 12_000 && !ended; waited += 50) await sleep(50);
    }
    return null;
  }

  /** The folder of this ready-made copy, and the file that names the one that did not work on this data. */
  const mine = own?.kind === "ready" ? path.dirname(own.root) : null;
  const failedFile = path.join(paths.home, "failed-update.json");
  const didNotWork = (): boolean => {
    try {
      return mine !== null && (JSON.parse(fs.readFileSync(failedFile, "utf8")) as { copy?: string }).copy === path.basename(mine);
    } catch {
      return false;
    }
  };
  let returned = false;

  /**
   * The version that the app carries did not work here. Put the data from before it back and start the copy of
   * Catervas that worked. The new one is then tried again only when the person asks, or when a newer app comes.
   */
  async function goBack(): Promise<DaemonInfo | null> {
    if (mine === null || leaving) return null;
    const waiting = unprovenUpdate(paths.home);
    // A version that worked here before fails for another reason, such as a port in use. The earlier one is no help.
    const fresh = !didNotWork();
    if (fresh && !waiting && workedVersion(paths.home) === own!.version) return null;
    const earlier = earlierCopy(mine, waiting?.from ?? workedVersion(paths.home));
    // Without an earlier copy the data stays as it is, and the copy of it too. The app then says what went wrong.
    if (earlier === null) return null;
    if (fresh) {
      console.error(`Catervas ${own!.version} did not work. Catervas goes back to ${path.basename(earlier)}.`);
      const info = running();
      if (info) process.kill(info.pid, "SIGKILL");
      for (let waited = 0; waited < 5_000 && running(); waited += 50) await sleep(50);
      // False for one that ended before it opened the data, which is then as it was.
      bringBack(paths.home);
      fs.writeFileSync(failedFile, JSON.stringify({ copy: path.basename(mine), at: Date.now() }), { mode: 0o600 });
    }
    const back = await start(earlier);
    returned = fresh && back !== null;
    // Where the earlier one does not start either, the reason is not the update, so the next start tries the new one.
    if (back === null) fs.rmSync(failedFile, { force: true });
    return back;
  }

  function hello(info: DaemonInfo, started: boolean): DesktopHello {
    const { token } = JSON.parse(fs.readFileSync(paths.auth, "utf8")) as { token: string };
    const version = info.version ?? null;
    const newer = own && (version === null || compareVersions(own.version, version) > 0) ? own.version : null;
    return { type: "ready", port: info.port, token, version, kind: info.kind ?? null, newer, started, ...(returned && { returned }), ...(started && took && { took }) };
  }

  /** Whether the Catervas that runs belongs to the app, so that the app starts it again when it ends by itself. */
  let ours = false;
  let busy = false;
  /** The person asked for the Catervas of the app. */
  let replacing = false;
  /** One start, update or stop at a time: two at once took each other's port. */
  let turn: Promise<void> = Promise.resolve();
  const inTurn = (work: () => Promise<void>): Promise<void> => (turn = turn.then(work).catch((error: Error) => void (leaving || failed(error))));
  /** The process of the Catervas that the app knows of. */
  let told = 0;
  /**
   * A Catervas of the person's own started again, such as after an update. The app hears its version, because it
   * follows it (desktop/src/app-update.ts).
   */
  async function lookAgain(): Promise<void> {
    if (ours || busy || replacing || leaving || told === 0) return;
    const info = running();
    if (!info || info.pid === told || updateUnderWay(paths.home) || !(await healthy(info.port))) return;
    if (ours || busy || replacing || leaving || running()?.pid !== info.pid) return;
    ours = own?.kind === "ready" && info.kind === "ready";
    tell(info, false);
  }
  const tell = (info: DaemonInfo, started: boolean) => {
    told = info.pid;
    tunnel.send(hello(info, started));
  };

  /** Start Catervas again after it ended without being told to, such as when Linux ran out of memory. */
  async function watch(): Promise<void> {
    // An update of a copy of the repository has Catervas stopped, and starts it again itself.
    if (!ours || busy || running() || updateUnderWay(paths.home)) return;
    busy = true;
    // Its end may be the first half of a restart that someone else asked for.
    await sleep(1_500);
    await inTurn(async () => {
      if (!ours || leaving || running() || updateUnderWay(paths.home)) return;
      console.error("Catervas ended by itself. It starts again.");
      await open(false);
    });
    busy = false;
  }

  /** Stop the agents that run, so that nothing goes on without Catervas after the person quit. */
  async function stopAgents(): Promise<void> {
    const info = running();
    if (!info) return;
    const { token } = JSON.parse(fs.readFileSync(paths.auth, "utf8")) as { token: string };
    const call = (method: string, route: string) => fetch(`http://127.0.0.1:${info.port}${route}`, { method, headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5_000) });
    const agents = (await (await call("GET", "/api/agents")).json()) as { id: string; state: string }[];
    await Promise.allSettled(agents.filter((agent) => agent.state === "running").map((agent) => call("POST", `/api/agents/${agent.id}/stop`)));
  }

  let copying: ChildProcess | null = null;
  async function backup(): Promise<void> {
    // The app waits only so long for an answer, and a copy of much work takes longer. It hears that the work goes on.
    // The copy runs in a process of its own, so that the app's messages are answered meanwhile.
    tunnel.send({ type: "working", what: "backup" } satisfies DesktopHello);
    const beat = setInterval(() => tunnel.send({ type: "working", what: "backup" } satisfies DesktopHello), 5_000);
    try {
      await new Promise<void>((resolve, reject) => {
        copying = execFile(process.execPath, [process.argv[1]!, "backup"], { env: process.env }, (error, _out, said) => (error ? reject(new Error(said.trim().split("\n").pop() || error.message)) : resolve()));
      });
    } finally {
      copying = null;
      clearInterval(beat);
    }
  }

  /** Wait for an update that the person started, because a Catervas started now would use the data in the middle of it. */
  async function updated(): Promise<void> {
    for (let waited = 0; !leaving && updateUnderWay(paths.home); waited += 500) {
      if (waited % 5_000 === 0) tunnel.send({ type: "working", what: "update" } satisfies DesktopHello);
      await sleep(500);
    }
  }

  async function open(replace: boolean): Promise<void> {
    await updated();
    if (leaving) return;
    let info = running();
    if (info && !(await healthy(info.port))) {
      // It may have been told to stop a moment ago, or still be on its way up.
      for (let waited = 0; waited < 5_000 && (info = running()) && !(await healthy(info.port)); waited += 250) await sleep(250);
      if (info && !(await healthy(info.port))) {
        return tunnel.send({ type: "problem", text: `Catervas runs as process ${info.pid}, but it does not answer. Restart the computer, then open Catervas again.`, log } satisfies DesktopHello);
      }
    }
    // A ready-made Catervas belongs to the app, so an older one makes way for the one the app carries now. Any other
    // Catervas was started by the person, and is replaced only when they ask. Its agents keep running either way.
    const older = info !== null && !didNotWork() && own?.kind === "ready" && info.kind === "ready" && info.version !== undefined && compareVersions(own.version, info.version) > 0;
    if (info && (replace || older)) {
      ours = false;
      if (fs.existsSync(paths.db)) await backup();
      if (leaving) return;
      if (!(await stop())) return tunnel.send({ type: "problem", text: "The Catervas that runs did not stop. Restart the computer, then open Catervas again.", log } satisfies DesktopHello);
      info = null;
    }
    if (info) {
      ours = own?.kind === "ready" && info.kind === "ready";
      return tell(info, false);
    }
    if (replace) fs.rmSync(failedFile, { force: true });
    returned = false;
    // A new version that ended a few times before it counted as good is not started once more.
    const update = unprovenUpdate(paths.home);
    const tried = update !== null && update.to === own?.version ? update.tries : 0;
    const started = didNotWork() || tried >= TRIES ? ((await goBack()) ?? (await start())) : ((await start()) ?? (await goBack()));
    if (leaving) return;
    if (started) {
      ours = true;
      return tell(started, true);
    }
    tunnel.send({ type: "problem", text: `Catervas did not start. ${lastLine(log)}`.trim(), log } satisfies DesktopHello);
  }

  tunnel.on("message", (message) => {
    const type = (message as { type?: unknown } | null)?.type;
    if (type === "ping") tunnel.send({ type: "pong" });
    else if (type === "replace") {
      if (replacing) return;
      replacing = true;
      void inTurn(() => open(true)).finally(() => (replacing = false));
    } else if (type === "stop") {
      ours = false;
      leaving = true;
      copying?.kill();
      void turn
        .then(stopAgents)
        .catch(() => undefined)
        .then(stop)
        .then((stopped) => {
          leaving = false;
          tunnel.send({ type: "stopped", stopped });
        });
    }
  });
  const failed = (error: Error) => tunnel.send({ type: "problem", text: `Catervas did not start. ${error.message}`, log } satisfies DesktopHello);
  await inTurn(() => open(false));
  setInterval(() => void lookAgain().then(watch), 2_000).unref();
  if (own?.kind === "ready") {
    setTimeout(() => {
      try {
        // The earlier copy stays until the new version works.
        if (running()?.version === own.version && !unprovenUpdate(paths.home) && !didNotWork()) removeOldCopies(path.dirname(own.root));
      } catch (error) {
        console.error(`Old copies of Catervas stay for now: ${(error as Error).message}`);
      }
    }, 20_000).unref();
  }
}

/** The last line of a log that says something, for the app to show when Catervas did not start. */
function lastLine(file: string): string {
  try {
    const lines = fs.readFileSync(file, "utf8").slice(-8_000).split("\n").map((line) => line.trim());
    const last = lines.filter((line) => /error|cannot|EADDR|not /i.test(line)).pop() ?? "";
    return last.includes("EADDRINUSE") ? "Another program uses its port (EADDRINUSE)." : last.slice(0, 300);
  } catch {
    return "";
  }
}
