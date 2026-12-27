import { execFile, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { NODE_COMMAND, type LaunchSpec } from "@catervas/adapters";
import {
  agentPaths,
  SOCKET_PATH_LIMIT,
  type AgentPaths,
  type AgentSpec,
  type RunnerAddress,
  type RunnerLaunch,
  type RunnerPidFile,
} from "@catervas/core";
import { runnerEntryPath } from "@catervas/runner";
import { readyPty } from "./pty.js";
import { detectToolchains, type Toolchain } from "./toolchains.js";
import { removeFolder } from "./remove-folder.js";
import { keepTail, type AgentTerminal, type RunOptions, type RunResult, type RuntimeDriver, type StartOptions, type TerminalOptions } from "./types.js";

const SSH_MARKER = "# Written by Catervas. It is replaced whenever the agent starts.";

/** A text made safe to place inside single quotes in a shell script. */
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

const START_TIMEOUT_MS = 15_000;
const STOP_TIMEOUT_MS = 10_000;
/** How long a program the agent left running is given to stop when asked, before it is made to. */
const LEFTOVER_TIMEOUT_MS = 3_000;
/** How long one look at an agent's ports answers for every tab, on a computer that does not list its sockets in a file. */
const PORTS_KEPT_MS = 3_000;

/**
 * Host variables an agent is allowed to inherit. Everything else is left out on
 * purpose: a key or token sitting in the user's own environment must not reach
 * an agent that was not given it.
 */
const INHERITED = [
  "PATH",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TZ",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "REQUESTS_CA_BUNDLE",
  "CURL_CA_BUNDLE",
];

export interface LocalRuntimeOptions {
  catervasHome: string;
  /** The real user's environment and home. Overridable for tests. */
  hostEnv?: NodeJS.ProcessEnv;
  realHome?: string;
  /** The folder of the computer's own lists of sockets, `tcp` and `tcp6`. Overridable for tests. */
  socketTables?: string;
}

/** What a look at an agent's ports found, kept while `sockets` is still what listens in its block and `until` is not over. */
interface PortsLook {
  sockets: string;
  until: number;
  ports: Promise<number[]>;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** How often a stop looks whether a program has ended. A look asks the system about one number, so it costs next to nothing. */
const LOOK_MS = 5;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch {
    // Already gone.
  }
}

/**
 * The command line a process was started with, or null if there is no such
 * process or it cannot be read.
 */
function commandLine(pid: number): string | null {
  try {
    if (fs.existsSync("/proc/self/cmdline")) {
      return fs.readFileSync(`/proc/${pid}/cmdline`, "latin1").split("\0").join(" ");
    }
    const text = execFileSync("ps", ["-o", "command=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
    }).trim();
    return text === "" ? null : text;
  } catch {
    return null;
  }
}

function canConnect(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

/**
 * A socket whose usual path is too long is in a folder under the computer's temporary folder, where every user of the
 * computer can make a folder of that name first and then answer in the runner's place. So that folder must be a real
 * one, of this user, that nobody else can open. `make` makes it where it is not there yet.
 */
export function checkSocketFolder(folder: string, make = false): void {
  if (make) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const found = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (!found) return;
  const mine = typeof process.getuid !== "function" || found.uid === process.getuid();
  if (!found.isDirectory() || !mine) {
    throw new Error(`Catervas cannot use the folder ${folder}, because another user of this computer made it. Remove it, or choose another folder with TMPDIR, then restart Catervas.`);
  }
  if ((found.mode & 0o077) !== 0) fs.chmodSync(folder, 0o700);
}

/**
 * Every socket that listens on this computer, with its port and a name that no other socket has, read from the lists
 * that Linux keeps. Null where there are no lists, as on macOS. It is also null when they name no listening socket at
 * all: Catervas itself listens on one, so such a list does not tell the truth, as in the first version of WSL.
 */
async function listeningSockets(folder: string): Promise<{ port: number; name: string }[] | null> {
  const read = (file: string) => fs.promises.readFile(path.join(folder, file), "latin1").catch(() => "");
  const found: { port: number; name: string }[] = [];
  for (const table of await Promise.all([read("tcp"), read("tcp6")])) {
    for (const line of table.split("\n")) {
      // The columns: number, own address, other address, state (0A is listening), five more, and the socket's inode.
      const [, address = "", , state, , , , , , inode] = line.trim().split(/\s+/);
      if (state === "0A") found.push({ port: Number.parseInt(address.slice(address.lastIndexOf(":") + 1), 16), name: `${address}/${inode}` });
    }
  }
  return found.length > 0 ? found : null;
}

/** Runs agents as ordinary processes on this machine, each with its own profile. */
export class LocalRuntime implements RuntimeDriver {
  private readonly catervasHome: string;
  private readonly hostEnv: NodeJS.ProcessEnv;
  private readonly realHome: string;
  private readonly socketTables: string;
  /** The last look at the ports of each agent, by the agent's id. */
  private readonly looks = new Map<string, PortsLook>();

  constructor(options: LocalRuntimeOptions) {
    this.catervasHome = options.catervasHome;
    this.hostEnv = options.hostEnv ?? process.env;
    this.realHome = options.realHome ?? os.homedir();
    this.socketTables = options.socketTables ?? "/proc/net";
  }

  paths(agent: AgentSpec): AgentPaths {
    return agentPaths(agent.id, this.catervasHome);
  }

  address(agent: AgentSpec): RunnerAddress {
    const paths = this.paths(agent);
    if (path.dirname(paths.socket) !== paths.run) checkSocketFolder(path.dirname(paths.socket));
    let token: string | undefined;
    try {
      token = (JSON.parse(fs.readFileSync(path.join(paths.kept, "address.json"), "utf8")) as { token?: string }).token;
    } catch {
      // An older Catervas started this runner, which asks for no secret.
    }
    return { kind: "unix", path: paths.socket, ...(token !== undefined && { token }) };
  }

  journalPath(agent: AgentSpec): string {
    return this.paths(agent).journal;
  }

  toolchains(): Toolchain[] {
    return detectToolchains(this.realHome, this.hostEnv);
  }

  async prepare(agent: AgentSpec): Promise<void> {
    const paths = this.paths(agent);
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
    for (const dir of [paths.home, paths.workspace, paths.logs, paths.run]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.writeSshFiles(agent);
  }

  /** The folder that holds the agent's own `ssh` program, which comes first on its path. */
  private sshWrapperDir(agent: AgentSpec): string {
    return path.join(this.paths(agent).home, ".catervas", "bin");
  }

  /**
   * The ssh program ignores HOME and looks for the person's keys, settings and
   * known hosts in the account's real home folder. So every agent gets its own
   * folder for them, and its own `ssh` program that comes first on its path.
   * That program starts the real one with options that name only the agent's
   * own files, and tell it to ignore any key agent on the machine. The same
   * program is given to git, so that cloning over ssh follows the same rules.
   */
  private writeSshFiles(agent: AgentSpec): void {
    const home = this.paths(agent).home;
    const dir = path.join(home, ".ssh");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    const config = path.join(dir, "config");
    const written = [
      SSH_MARKER,
      "Host *",
      // The key is named in full, so that ssh does not add the keys it looks for by default.
      `\tIdentityFile ${path.join(dir, "id_ed25519")}`,
      "\tIdentitiesOnly yes",
      "\tIdentityAgent none",
      `\tUserKnownHostsFile ${path.join(dir, "known_hosts")}`,
      "\tStrictHostKeyChecking accept-new",
      "",
    ].join("\n");
    // A file the agent has made its own is left alone.
    const current = fs.existsSync(config) ? fs.readFileSync(config, "utf8") : null;
    if (current === null || (current.startsWith(SSH_MARKER) && current !== written)) {
      fs.writeFileSync(config, written);
    }

    const binDir = this.sshWrapperDir(agent);
    fs.mkdirSync(binDir, { recursive: true });
    const wrapper = [
      "#!/bin/sh",
      SSH_MARKER,
      `own=${quoted(binDir)}`,
      "real=",
      "old=$IFS",
      "IFS=:",
      'for dir in $PATH; do',
      '  if [ -n "$dir" ] && [ "$dir" != "$own" ] && [ -x "$dir/ssh" ] && [ ! -d "$dir/ssh" ]; then',
      '    real="$dir/ssh"',
      "    break",
      "  fi",
      "done",
      "IFS=$old",
      'if [ -z "$real" ]; then',
      '  echo "The ssh program is not installed on this machine." >&2',
      "  exit 127",
      "fi",
      "exec \"$real\" \\",
      `  -F ${quoted(config)} \\`,
      "  -o IdentitiesOnly=yes \\",
      "  -o IdentityAgent=none \\",
      `  -o IdentityFile=${quoted(path.join(dir, "id_ed25519"))} \\`,
      `  -o UserKnownHostsFile=${quoted(path.join(dir, "known_hosts"))} \\`,
      '  "$@"',
      "",
    ].join("\n");
    const target = path.join(binDir, "ssh");
    if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== wrapper) {
      fs.writeFileSync(target, wrapper, { mode: 0o755 });
    }
  }

  /**
   * The environment a local agent runs in. HOME and the XDG directories point
   * into the agent's own profile, so every tool finds a private world without
   * knowing anything changed.
   */
  buildEnv(agent: AgentSpec): Record<string, string> {
    const paths = this.paths(agent);
    const env: Record<string, string> = {};
    for (const name of INHERITED) {
      const value = this.hostEnv[name];
      if (value !== undefined) env[name] = value;
    }
    env.PATH ??= "/usr/local/bin:/usr/bin:/bin";
    // The agent's own ssh comes first, so that a plain `ssh` typed by a harness uses only the agent's own keys.
    this.writeSshFiles(agent);
    const wrapperDir = this.sshWrapperDir(agent);
    env.PATH = [wrapperDir, ...env.PATH.split(":").filter((dir) => dir !== wrapperDir)].join(":");
    env.GIT_SSH_COMMAND = quoted(path.join(wrapperDir, "ssh"));
    // Git reads no settings or credential helper from the machine itself, only the agent's own.
    env.GIT_CONFIG_NOSYSTEM = "1";
    env.HOME = paths.home;
    env.XDG_CONFIG_HOME = path.join(paths.home, ".config");
    env.XDG_DATA_HOME = path.join(paths.home, ".local", "share");
    env.XDG_STATE_HOME = path.join(paths.home, ".local", "state");
    env.XDG_CACHE_HOME = path.join(paths.home, ".cache");
    for (const toolchain of this.toolchains()) {
      if (agent.toolchains === null || agent.toolchains.includes(toolchain.id)) {
        Object.assign(env, toolchain.env);
      }
    }
    env.CATERVAS_AGENT_ID = agent.id;
    env.CATERVAS_AGENT_NAME = agent.name;
    return env;
  }

  async start(agent: AgentSpec, launch: LaunchSpec, options: StartOptions): Promise<void> {
    if (this.alive(agent)) return;
    const paths = this.paths(agent);
    if (Buffer.byteLength(paths.socket) > SOCKET_PATH_LIMIT) {
      throw new Error("Catervas cannot start this agent because the temporary folder path is too long. Choose a shorter path for TMPDIR, then restart Catervas.");
    }
    await this.prepare(agent);
    if (path.dirname(paths.socket) !== paths.run) checkSocketFolder(path.dirname(paths.socket), true);
    const token = randomBytes(24).toString("hex");
    fs.mkdirSync(paths.kept, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(paths.kept, "address.json"), JSON.stringify({ kind: "unix", path: paths.socket, token }), { mode: 0o600 });
    // A fresh journal for this run. The daemon has already taken in the old one.
    fs.writeFileSync(paths.journal, "");
    const runnerLaunch: RunnerLaunch = {
      agentId: agent.id,
      harnessId: options.harnessId,
      protocol: options.protocol,
      command: launch.command === NODE_COMMAND ? process.execPath : launch.command,
      args: launch.args,
      env: pathFirst({ ...this.buildEnv(agent), ...launch.env }, launch.pathFirst),
      cwd: launch.cwd,
      listen: { kind: "unix", path: paths.socket, token },
      journal: paths.journal,
      pidFile: paths.pid,
      logDir: paths.logs,
      startSeq: options.startSeq,
      approvals: agent.approvals,
      mcpServers: options.mcpServers,
      ...(options.systemPrompt !== undefined && { systemPrompt: options.systemPrompt }),
      ...(options.programSettings !== undefined && { programSettings: options.programSettings }),
      ...(options.programServers !== undefined && { programServers: options.programServers }),
    };
    fs.writeFileSync(paths.launch, JSON.stringify(runnerLaunch), { mode: 0o600 });

    const output = fs.openSync(path.join(paths.logs, "runner.out"), "a");
    const runner = spawn(process.execPath, [runnerEntryPath, "--launch", paths.launch], {
      // Detached, so the runner outlives the daemon.
      detached: true,
      stdio: ["ignore", output, output],
    });
    runner.unref();
    fs.closeSync(output);

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (await canConnect(paths.socket)) return;
      if (runner.exitCode !== null) break;
      await sleep(50);
    }
    throw new Error(`The agent's runner did not start. See ${paths.logs} for details.`);
  }

  private readPids(agent: AgentSpec): RunnerPidFile | null {
    try {
      return JSON.parse(fs.readFileSync(this.paths(agent).pid, "utf8")) as RunnerPidFile;
    } catch {
      return null;
    }
  }

  /**
   * The processes the pid file names, but only if the runner among them really
   * is this agent's runner. After a crash or a reboot the file can name numbers
   * that now belong to unrelated programs, and those must never be trusted or
   * signalled. The runner is recognised by the agent's own launch file in its
   * command line. A file that fails the check is out of date: it is removed,
   * and the agent counts as not running.
   */
  private confirmedPids(agent: AgentSpec): RunnerPidFile | null {
    const pids = this.readPids(agent);
    if (pids === null) return null;
    const paths = this.paths(agent);
    if (isAlive(pids.runnerPid) && commandLine(pids.runnerPid)?.includes(paths.launch)) return pids;
    fs.rmSync(paths.pid, { force: true });
    return null;
  }

  private alive(agent: AgentSpec): boolean {
    return this.confirmedPids(agent) !== null;
  }

  async isRunning(agent: AgentSpec): Promise<boolean> {
    return this.alive(agent);
  }

  view(agent: AgentSpec): { home: string; workspace: string } {
    const paths = this.paths(agent);
    return { home: paths.home, workspace: paths.workspace };
  }

  async stop(agent: AgentSpec): Promise<void> {
    const pids = this.confirmedPids(agent);
    const paths = this.paths(agent);
    if (pids !== null) {
      signal(pids.runnerPid, "SIGTERM");
      const deadline = Date.now() + STOP_TIMEOUT_MS;
      while (Date.now() < deadline && isAlive(pids.runnerPid)) await sleep(LOOK_MS);
    }
    if (pids !== null && isAlive(pids.runnerPid)) {
      // The runner did not stop on request. Remove it and the harness's whole
      // group. The runner was confirmed above, so the group is its own.
      signal(pids.runnerPid, "SIGKILL");
      if (pids.harnessPid !== null) signal(-pids.harnessPid, "SIGKILL");
    }
    // A harness can start programs that cut themselves loose from it, such as
    // a web server left running in the background. Those are stopped as well,
    // so that stopping an agent stops everything it started.
    const leftovers = this.agentPids(agent);
    for (const pid of leftovers) signal(pid, "SIGTERM");
    const patience = Date.now() + LEFTOVER_TIMEOUT_MS;
    while (Date.now() < patience && leftovers.some(isAlive)) await sleep(LOOK_MS);
    for (const pid of leftovers) if (isAlive(pid)) signal(pid, "SIGKILL");
    fs.rmSync(paths.pid, { force: true });
    fs.rmSync(paths.socket, { force: true });
    fs.rmSync(path.join(paths.kept, "address.json"), { force: true });
    this.looks.delete(agent.id);
  }

  /**
   * Every process the agent's harness started, wherever it has ended up.
   * Each one carries the agent's id in its environment, and that is how it is
   * recognised: a program that detaches itself leaves the harness's group, but
   * keeps the environment it was started with. What the person runs by hand
   * in the agent's Terminal tab is left out.
   */
  private agentPids(agent: AgentSpec): number[] {
    const marker = `CATERVAS_AGENT_ID=${agent.id}`;
    const mine = (variables: string[]) => variables.includes(marker) && !variables.includes("CATERVAS_TERMINAL=1");
    const pids: number[] = [];
    if (fs.existsSync("/proc/self/environ")) {
      for (const entry of fs.readdirSync("/proc")) {
        if (!/^\d+$/.test(entry)) continue;
        try {
          if (mine(fs.readFileSync(`/proc/${entry}/environ`, "latin1").split("\0"))) {
            pids.push(Number(entry));
          }
        } catch {
          // The process has gone, or is not ours to read.
        }
      }
    } else {
      // Where there is no /proc, as on macOS, ps can show each process's environment.
      try {
        const listing = execFileSync("ps", ["axeww", "-o", "pid=,command="], {
          encoding: "utf8",
          timeout: 5_000,
          maxBuffer: 64 * 1024 * 1024,
        });
        for (const line of listing.split("\n")) {
          const [pid = "", ...words] = line.trim().split(/\s+/);
          if (/^\d+$/.test(pid) && mine(words)) pids.push(Number(pid));
        }
      } catch {
        // Without ps, only the harness's own group is known.
      }
    }
    return pids.filter((pid) => pid !== process.pid);
  }

  /**
   * A command line in the agent's own environment: its HOME, its workspace, and
   * nothing from the user's own environment beyond the short inherited list.
   */
  openTerminal(agent: AgentSpec, options: TerminalOptions): AgentTerminal {
    const paths = this.paths(agent);
    fs.mkdirSync(paths.workspace, { recursive: true });
    const wanted = this.hostEnv.SHELL;
    const shell = wanted && fs.existsSync(wanted) ? wanted : fs.existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";
    const program = options.run
      ? options.run.command === NODE_COMMAND
        ? process.execPath
        : options.run.command
      : shell;
    const terminal = readyPty().spawn(program, options.run?.args ?? [], {
      name: "xterm-256color",
      cols: options.cols,
      rows: options.rows,
      cwd: paths.workspace,
      // Marked, so that what the person runs here by hand is not taken for the agent's own work.
      env: { ...this.buildEnv(agent), ...options.env, TERM: "xterm-256color", CATERVAS_TERMINAL: "1" },
    });
    return {
      write: (data) => terminal.write(data),
      resize: (cols, rows) => terminal.resize(Math.max(cols, 2), Math.max(rows, 2)),
      close: () => {
        try {
          terminal.kill();
        } catch {
          // Already gone.
        }
      },
      onData: (listener) => void terminal.onData(listener),
      onExit: (listener) => void terminal.onExit(() => listener()),
    };
  }

  /** Agents that run directly on the machine have no limits, and their use is not measured. */
  async usage(): Promise<null> {
    return null;
  }

  /**
   * The ports the agent is serving on. Every open chat asks this every few
   * seconds, and a full look is expensive, so one is made only when what
   * listens in the agent's block changed. Where the computer keeps no list of
   * its sockets to tell that, one look answers for a few seconds.
   */
  async listeningPorts(agent: AgentSpec): Promise<number[]> {
    if (agent.ports === null) return [];
    const { start, count } = agent.ports;
    // Read before the look, so that a server that starts or stops during the look is a change for the next question.
    const table = await listeningSockets(this.socketTables);
    const inBlock = table?.filter(({ port }) => port >= start && port < start + count);
    if (inBlock && (inBlock.length === 0 || !this.alive(agent))) return [];
    const sockets = inBlock ? inBlock.map(({ name }) => name).sort().join(" ") : "";
    const kept = this.looks.get(agent.id);
    if (kept?.sockets === sockets && performance.now() < kept.until) return kept.ports;

    const look: PortsLook = { sockets, until: Infinity, ports: this.lookAtPorts(agent) };
    this.looks.set(agent.id, look);
    const ports = await look.ports.catch((error: unknown) => {
      this.looks.delete(agent.id);
      throw error;
    });
    if (!inBlock) look.until = performance.now() + PORTS_KEPT_MS;
    // A port that listens and was not found can answer a moment later, so this look does not count for the next question.
    else if (inBlock.some(({ port }) => !ports.includes(port))) look.until = 0;
    return ports;
  }

  /**
   * A full look at the ports the agent is serving on. Only ports inside its
   * own block count, as in a container. Dev tools also open ports of their
   * own, such as a debugger's or a helper's, and those are not something to
   * preview. Two questions are asked and the answers joined: which ports in
   * the agent's own block the agent's own processes are listening on, and
   * which of them answer. The second catches a server whose process cannot be
   * recognised as the agent's.
   */
  private async lookAtPorts(agent: AgentSpec): Promise<number[]> {
    const pids = this.confirmedPids(agent);
    if (pids === null || pids.harnessPid === null || agent.ports === null) return [];
    const { start, count } = agent.ports;
    const range = Array.from({ length: count }, (_, index) => start + index);
    /** Every program that listens in the block, with its process and its group. */
    const listeners = new Promise<{ pid: number; group: number; port: number }[]>((resolve) => {
      execFile(
        "lsof",
        ["-a", `-iTCP:${start}-${start + count - 1}`, "-sTCP:LISTEN", "-nP", "-Fpgn"],
        { timeout: 5_000 },
        (_error, stdout) => {
          // lsof exits with an error when it finds nothing, which is a normal
          // answer, and is simply absent on some machines.
          const found: { pid: number; group: number; port: number }[] = [];
          let pid = 0;
          let group = 0;
          for (const line of (stdout ?? "").split("\n")) {
            if (line.startsWith("p")) pid = Number(line.slice(1));
            else if (line.startsWith("g")) group = Number(line.slice(1));
            else if (line.startsWith("n")) found.push({ pid, group, port: Number(line.slice(line.lastIndexOf(":") + 1)) });
          }
          resolve(found);
        },
      );
    });
    const answers = (port: number, host: string) =>
      new Promise<boolean>((resolve) => {
        const socket = net.connect({ port, host });
        socket.setTimeout(1_000, () => {
          socket.destroy();
          resolve(false);
        });
        socket.once("connect", () => {
          socket.destroy();
          resolve(true);
        });
        socket.once("error", () => resolve(false));
      });
    const [listening, answering] = await Promise.all([
      listeners,
      // A server may listen on the older kind of address, the newer kind, or both.
      Promise.all(range.map(async (port) => (await answers(port, "127.0.0.1")) || (await answers(port, "::1")))),
    ]);
    const ports = new Set(range.filter((_, index) => answering[index]));
    for (const { group, port } of listening) if (group === pids.harnessPid) ports.add(port);
    // Reading every process's environment is the expensive part, so it is done only for a port still in doubt.
    const doubtful = listening.filter(({ port }) => !ports.has(port));
    if (doubtful.length > 0) {
      const owned = new Set(this.agentPids(agent));
      for (const { pid, port } of doubtful) if (owned.has(pid)) ports.add(port);
    }
    return range.filter((port) => ports.has(port));
  }

  run(agent: AgentSpec, command: string, args: string[], options: RunOptions): Promise<RunResult> {
    return new Promise((resolve) => {
      // In a group of its own, so that a time limit stops whatever the command started too.
      const child = spawn(command, args, {
        cwd: options.cwd,
        env: { ...this.buildEnv(agent), ...options.env },
        stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
        detached: options.timeoutMs !== undefined || options.signal !== undefined,
      });
      // A command that ends before it read everything is no fault of its own.
      child.stdin?.on("error", () => undefined);
      const { reply } = options;
      if (reply && options.input !== undefined) {
        child.stdin?.write(options.input);
        if (child.stdout) {
          readline.createInterface({ input: child.stdout }).on("line", (line) => {
            const next = reply(line);
            if (next === null) child.stdin?.end();
            else if (next !== undefined) child.stdin?.write(next);
          });
        }
      } else child.stdin?.end(options.input);
      let output = "";
      let timedOut = false;
      // Twice the limit is held before it is cut, so that a command that prints a lot is not cut on every chunk.
      const hold = (chunk: Buffer) => {
        output += chunk.toString();
        if (options.outputLimit !== undefined && output.length > 2 * options.outputLimit) output = keepTail(output, options.outputLimit);
      };
      child.stdout?.on("data", hold);
      child.stderr?.on("data", hold);
      const kill = () => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      const timer =
        options.timeoutMs === undefined
          ? null
          : setTimeout(() => {
              timedOut = true;
              kill();
            }, options.timeoutMs);
      // A command run with a limit or a stop is a job's code: when it ends, whatever it left running in the background
      // is stopped too, a moment later, so that nothing outlives it and the step does not wait for its output.
      if (options.timeoutMs !== undefined || options.signal !== undefined) child.on("exit", () => setTimeout(kill, 1000).unref());
      options.signal?.addEventListener("abort", kill, { once: true });
      if (options.signal?.aborted) kill();
      const finish = (result: RunResult) => {
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener("abort", kill);
        resolve({ ...result, output: keepTail(result.output, options.outputLimit), ...(timedOut && { timedOut }) });
      };
      child.on("error", (error) => finish({ code: null, output: error.message }));
      child.on("close", (code) => finish({ code: timedOut || options.signal?.aborted ? null : code, output }));
    });
  }

  /** Remove the agent's whole folder: its home, its skills, its logs and the files it worked on. */
  async destroy(agent: AgentSpec): Promise<void> {
    await this.stop(agent);
    await removeFolder(this.paths(agent).root);
  }
}

/** The environment with these folders first on PATH, each only once. */
function pathFirst(env: Record<string, string>, dirs: string[] | undefined): Record<string, string> {
  if (!dirs || dirs.length === 0) return env;
  const rest = (env.PATH ?? "").split(":").filter((dir) => dir !== "" && !dirs.includes(dir));
  return { ...env, PATH: [...dirs, ...rest].join(":") };
}
