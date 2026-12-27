import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { programOf } from "./container-end.js";
import { readyPty } from "./pty.js";
import { portsOf, usedBy, type Place, type SystemFiles } from "./container-files.js";
import { removeFolder } from "./remove-folder.js";
import { NODE_COMMAND, type LaunchSpec } from "@catervas/adapters";
import {
  agentPaths,
  type AgentPaths,
  type AgentSpec,
  type RunnerAddress,
  type RunnerLaunch,
} from "@catervas/core";
import { readAgentText, removeAgentPlace, writeAgentFile } from "@catervas/core/agent-files";
import { runnerBundlePath } from "@catervas/runner";
import { keepTail, type AgentTerminal, type AgentUsage, type RunOptions, type RunResult, type RuntimeDriver, type StartOptions, type TerminalOptions } from "./types.js";

/** Where things are inside an agent's container. The same for every agent. */
const HOME = "/home/agent";
const WORKSPACE = "/workspace";
const RUN = "/catervas/run";
const LOGS = "/catervas/logs";
const RUNNER = "/catervas/runner.cjs";
const RUNNER_PORT = 7700;

const BASE_IMAGE = "node:22-slim";
/** What every agent's image has, whatever the harness. */
const BASE_PACKAGES = ["git", "ca-certificates", "curl", "lsof", "procps", "openssh-client"];
const BUILD_TIMEOUT_MS = 20 * 60_000;
const START_TIMEOUT_MS = 30_000;
/** The most programs and threads at once in one container, so that one agent cannot use up those of the whole computer. */
const MOST_PROCESSES = 4096;
/**
 * What every container of an agent is started with. The agent's program is never the container's administrator, so
 * it needs none of the special rights that Docker gives by itself, and nothing it starts can gain any.
 */
const WALLS = ["--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", String(MOST_PROCESSES)];
const PROXY_VARIABLES = ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"];

interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
  /** True when the command was stopped because it ran longer than its time limit. */
  timedOut?: boolean;
}

/** How many bytes one unit of memory is, as Docker writes units ("MiB") and as limits are given ("m"). */
function unitBytes(unit: string): number {
  const scale = "kmgt".indexOf(unit[0]!.toLowerCase());
  return scale < 0 ? 1 : 1024 ** (scale + 1);
}

/** Settings that the docker command itself reads. Its own must stay as they are. */
const READ_BY_DOCKER = /^(HOME|PATH|USER|SHELL|LANG|LC_.*|TERM|TMPDIR|XDG_.*|DOCKER_.*|SSH_.*|SSL_.*|LD_.*|.*_proxy)$/i;

/**
 * Settings for a program in a container. The docker command is given only their names and takes the values from its
 * own environment, because every user of this computer can read the words of a command while it runs, and a value
 * can be a secret. Only what the docker command reads itself is written out; none of it is a secret of an agent.
 */
export function settingsFor(settings: Record<string, string>, own: NodeJS.ProcessEnv = process.env): { args: string[]; env: Record<string, string> } {
  const args: string[] = [];
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(settings)) {
    if (own[name] === value) args.push("-e", name);
    else if (READ_BY_DOCKER.test(name)) args.push("-e", `${name}=${value}`);
    else {
      args.push("-e", name);
      env[name] = value;
    }
  }
  return { args, env };
}

/** Run the docker command. `env` is added to its own environment. */
function docker(args: string[], timeout = 60_000, env: Record<string, string> = {}): Promise<Result> {
  return new Promise((resolve) => {
    execFile("docker", args, { timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...env } }, (error, stdout, stderr) => {
      const code = error ? ((error as { code?: number | string }).code ?? null) : 0;
      const timedOut = error !== null && (error as { killed?: boolean }).killed === true;
      resolve({ code: typeof code === "number" ? code : null, stdout, stderr, ...(timedOut && { timedOut }) });
    });
  });
}

/**
 * The same with something for the command to read, as LocalRuntime.run gives it: `input` whole, and with `reply` the
 * input stays open, and each line that the command prints is answered until `reply` gives null.
 */
function dockerWithInput(args: string[], timeout: number, env: Record<string, string>, input: string, reply?: (line: string) => string | null | undefined): Promise<Result> {
  return new Promise((resolve) => {
    const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...env } });
    // A command that ends before it read everything is no fault of its own.
    child.stdin.on("error", () => undefined);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    if (reply) {
      child.stdin.write(input);
      readline.createInterface({ input: child.stdout }).on("line", (line) => {
        const next = reply(line);
        if (next === null) child.stdin.end();
        else if (next !== undefined) child.stdin.write(next);
      });
    } else child.stdin.end(input);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeout);
    const finish = (code: number | null, more = "") => {
      clearTimeout(timer);
      resolve({ code: timedOut ? null : code, stdout, stderr: stderr + more, ...(timedOut && { timedOut }) });
    };
    child.on("error", (error) => finish(null, error.message));
    child.on("close", (code) => finish(code));
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Whether the agent's runner answers on its published port. Docker accepts a connection on a published port
 * before the program inside listens, and then drops it, so a connection alone proves nothing: the runner is
 * ready once it greets a connection that gave its secret.
 */
function runnerAnswers(port: number, token: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (answered: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(answered);
    };
    const timer = setTimeout(() => done(false), 2_000);
    socket.once("connect", () => socket.write(JSON.stringify({ t: "auth", token }) + "\n"));
    socket.once("data", () => done(true));
    socket.once("error", () => done(false));
    socket.once("close", () => done(false));
  });
}

/**
 * The address of a runner as an older Catervas wrote it into the run folder, which the agent can change. Only an
 * address of the kind that Catervas gives a container counts, so that a changed one leads to no other program's socket.
 */
export function addressFrom(text: string | null): RunnerAddress {
  let found: Partial<Extract<RunnerAddress, { kind: "tcp" }>> | null = null;
  try {
    found = JSON.parse(text ?? "null");
  } catch {
    // Not an address.
  }
  if (found?.kind !== "tcp" || found.host !== "127.0.0.1" || !Number.isInteger(found.port) || found.port! < 1 || found.port! > 65_535 || typeof found.token !== "string") {
    throw new Error("Catervas cannot find the address of the agent's container.");
  }
  return { kind: "tcp", host: found.host, port: found.port!, token: found.token };
}

/** Every port on this machine that one line of `docker ps --format {{.Ports}}` says is published. */
export function publishedPorts(line: string): number[] {
  const ports: number[] = [];
  // Each entry reads like "127.0.0.1:21000-21019->21000-21019/tcp" or "[::]:8080->80/tcp"; the part before "->" is this machine's.
  for (const match of line.matchAll(/:(\d+)(?:-(\d+))?->/g)) {
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    for (let port = start; port <= end; port++) ports.push(port);
  }
  return ports;
}

function isLoopback(url: string): boolean {
  try {
    return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * The range from which an agent's network takes a small block of addresses when
 * Docker's own ranges are used up: 1,024 blocks of 64 addresses each.
 */
const AGENT_RANGE_PREFIX = "10.213";
const BLOCK_SIZE = 64;

/** Whether Docker refused to make a network because its own address ranges are used up. */
export function addressRangesUsedUp(stderr: string): boolean {
  return /non-overlapping ipv4 address pool|all predefined address pools have been fully subnetted/i.test(stderr);
}

function overlaps(a: string, b: string): boolean {
  const parse = (cidr: string): [number, number] | null => {
    const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(cidr.trim());
    if (!match) return null;
    const ip = match.slice(1, 5).reduce((sum, part) => sum * 256 + Number(part), 0);
    const size = 2 ** (32 - Number(match[5]));
    const start = Math.floor(ip / size) * size;
    return [start, start + size];
  };
  const x = parse(a);
  const y = parse(b);
  return !!x && !!y && x[0] < y[1] && y[0] < x[1];
}

/** The first block of Catervas's range that no network on this machine uses, or null when all are taken. */
export function freeSubnet(inUse: string[]): string | null {
  for (let block = 0; block < (256 * 256) / BLOCK_SIZE; block++) {
    const third = Math.floor((block * BLOCK_SIZE) / 256);
    const fourth = (block * BLOCK_SIZE) % 256;
    const subnet = `${AGENT_RANGE_PREFIX}.${third}.${fourth}/26`;
    if (!inUse.some((used) => overlaps(used, subnet))) return subnet;
  }
  return null;
}

/** What to tell the person when Docker would not make an agent's network. */
export function networkError(stderr: string): string {
  if (addressRangesUsedUp(stderr)) {
    return (
      "The agent's container could not start, because Docker has no addresses left for a new network. " +
      "Each agent in a container has a network of its own. Stop agents in containers you do not need, " +
      "or remove networks you no longer use with `docker network prune`, then start the agent again."
    );
  }
  return `The agent's container could not start, because Docker would not make its network: ${stderr.trim() || "no reason given"}`;
}

export interface DockerRuntimeOptions {
  catervasHome: string;
  hostEnv?: NodeJS.ProcessEnv;
  /** Where Linux lists the programs of this computer. A test can name another folder. */
  proc?: string;
  /** Files on this machine that every agent's container is given, read-only, at the same path. */
  mounts?: string[];
  /** Where Linux keeps what it knows of the containers. A test can name other folders. */
  files?: SystemFiles;
}

/**
 * How many containers Docker takes away behind an answer. It closes the ports of one after the other, and starts
 * nothing meanwhile, so an agent started while a large workspace is deleted would wait for each one more.
 */
const MOST_LEAVING = 1;
/** The processor share is counted over at least this long, and over no longer than the page's last few questions. */
const SHARE_LEAST_MS = 150;
const SHARE_MOST_MS = 15_000;

/**
 * Runs each agent in its own container: its own filesystem, its own private
 * network, its own limits on processor and memory. The agent's home folder and
 * workspace live on this machine and are handed to the container, so they
 * outlast it.
 *
 * Containers share this machine's kernel. That is a much stronger wall than a
 * separate home folder, and a weaker one than a separate virtual machine.
 */
export class DockerRuntime implements RuntimeDriver {
  private readonly catervasHome: string;
  private readonly hostEnv: NodeJS.ProcessEnv;
  /**
   * The containers whose programs all ended and that Docker still takes away, by the agent's id. Docker closes each
   * published port after the other, which takes seconds. Until then the name, the ports and the network are not free.
   */
  private readonly leaving = new Map<string, Promise<void>>();
  /** Those among them that an earlier Catervas began with, whose programs possibly still end. */
  private readonly begun = new Set<string>();
  /** The last use of Catervas's own address range. The next one waits for it. */
  private ownRange: Promise<unknown> = Promise.resolve();
  private readonly proc: string;
  private readonly building = new Map<string, Promise<string>>();
  private readonly mounts: string[];
  private readonly files: SystemFiles;
  /**
   * Where the files of an agent's container are on this computer, for each kind of question. Null when they gave no
   * answer: the question goes to Docker, as it always did, until the agent's next start.
   */
  private readonly places = { ports: new Map<string, Place | null>(), usage: new Map<string, Place | null>() };
  /** The last count of the processor time of each agent's container. */
  private readonly counted = new Map<string, { id: string; at: number; cpuMicros: number; cpuPercent: number }>();
  /** The ports that Docker's last answer named. */
  private published = new Set<number>();

  constructor(options: DockerRuntimeOptions) {
    this.catervasHome = options.catervasHome;
    this.proc = options.proc ?? "/proc";
    this.finishLeaving();
    this.hostEnv = options.hostEnv ?? process.env;
    this.mounts = options.mounts ?? [];
    this.files = options.files ?? { proc: "/proc", cgroups: "/sys/fs/cgroup" };
  }

  /**
   * The address on this machine that containers can reach it at, or null where
   * Docker runs inside its own virtual machine and has no such address here.
   */
  static async gateway(): Promise<string | null> {
    const found = await docker([
      "network", "inspect", "bridge", "-f", "{{(index .IPAM.Config 0).Gateway}}",
    ]);
    const address = found.stdout.trim();
    return found.code === 0 && net.isIP(address) !== 0 ? address : null;
  }

  /** Whether Docker is installed and running on this machine. */
  static async available(): Promise<boolean> {
    return (await docker(["info", "--format", "{{.ServerVersion}}"], 8_000)).code === 0;
  }

  private paths(agent: AgentSpec): AgentPaths {
    return agentPaths(agent.id, this.catervasHome);
  }

  private container(agent: AgentSpec): string {
    return `catervas-${agent.id}`;
  }

  private addressFile(agent: AgentSpec): string {
    return path.join(this.paths(agent).kept, "address.json");
  }

  private imageFile(agent: AgentSpec): string {
    return path.join(this.paths(agent).kept, "image");
  }

  /** Write down something about a running agent, where its container does not reach. */
  private keep(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, text, { mode: 0o600 });
  }

  view(): { home: string; workspace: string } {
    return { home: HOME, workspace: WORKSPACE };
  }

  address(agent: AgentSpec): RunnerAddress {
    const file = this.addressFile(agent);
    // A container that an older Catervas started still runs: its address is in the run folder.
    return addressFrom(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : readAgentText(this.paths(agent).run, "address.json"));
  }

  journalPath(agent: AgentSpec): string {
    return this.paths(agent).journal;
  }

  async prepare(agent: AgentSpec): Promise<void> {
    const paths = this.paths(agent);
    fs.mkdirSync(paths.root, { recursive: true, mode: 0o700 });
    for (const dir of [paths.home, paths.workspace, paths.logs, paths.run]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  /** A certificate bundle this machine needs for the internet, for example behind a company proxy. */
  private extraCertificates(): string | null {
    for (const name of ["SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"]) {
      const file = this.hostEnv[name];
      if (file && fs.existsSync(file)) return file;
    }
    return null;
  }

  /**
   * Build the agent's image if it does not exist yet: a base with common tools,
   * then the harness, then any packages this agent asked for. Agents with the
   * same needs share one image.
   */
  private ensureImage(agent: AgentSpec, install: string[]): Promise<string> {
    const certificates = this.extraCertificates();
    const lines = [`FROM ${BASE_IMAGE}`];
    if (certificates) {
      const inside = "/etc/ssl/catervas-extra-ca.crt";
      lines.push(
        `COPY extra-ca.crt ${inside}`,
        `ENV SSL_CERT_FILE=${inside} NODE_EXTRA_CA_CERTS=${inside} GIT_SSL_CAINFO=${inside} CURL_CA_BUNDLE=${inside} REQUESTS_CA_BUNDLE=${inside}`,
      );
    }
    const aptInstall = (packages: string[]) =>
      `RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends ${packages.join(" ")} && rm -rf /var/lib/apt/lists/*`;
    lines.push(aptInstall(BASE_PACKAGES));
    for (const command of install) lines.push(`RUN ${command}`);
    if (agent.runtime.packages.length > 0) lines.push(aptInstall(agent.runtime.packages));
    // The agent runs as this machine's user, whose id the image does not know.
    lines.push(`RUN mkdir -p ${HOME} ${WORKSPACE} /catervas && chmod 777 ${HOME} ${WORKSPACE}`);
    const dockerfile = `${lines.join("\n")}\n`;

    const hash = createHash("sha256")
      .update(dockerfile)
      .update(certificates ? fs.readFileSync(certificates) : "")
      .digest("hex")
      .slice(0, 16);
    const tag = `catervas-agent:${hash}`;

    let pending = this.building.get(tag);
    if (!pending) {
      pending = (async () => {
        if ((await docker(["image", "inspect", tag])).code === 0) return tag;
        const context = path.join(this.catervasHome, "images", hash);
        fs.mkdirSync(context, { recursive: true });
        fs.writeFileSync(path.join(context, "Dockerfile"), dockerfile);
        if (certificates) fs.copyFileSync(certificates, path.join(context, "extra-ca.crt"));

        const args = ["build", "--quiet", "-t", tag];
        let loopbackProxy = false;
        const proxies: Record<string, string> = {};
        for (const name of PROXY_VARIABLES) {
          const value = this.hostEnv[name];
          if (!value) continue;
          // Only the name: every user of this computer can read the words of the command, and a proxy can have a password.
          args.push("--build-arg", name);
          proxies[name] = value;
          if (isLoopback(value)) loopbackProxy = true;
        }
        // A proxy on this machine's own address is only reachable from the machine's own network.
        if (loopbackProxy) args.push("--network", "host");
        const built = await docker([...args, context], BUILD_TIMEOUT_MS, proxies);
        if (built.code !== 0) {
          const reason = built.stderr.trim().split("\n").slice(-3).join(" ");
          throw new Error(`The agent's container image could not be built. ${reason}`);
        }
        return tag;
      })().finally(() => this.building.delete(tag));
      this.building.set(tag, pending);
    }
    return pending;
  }

  /** The image an agent last ran on, or a plain one if it has never run. */
  private async imageFor(agent: AgentSpec): Promise<string> {
    try {
      const file = this.imageFile(agent);
      const tag = (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : (readAgentText(this.paths(agent).run, "image") ?? "")).trim();
      // An older Catervas wrote it into the run folder, which the agent can change, so only an image of Catervas counts.
      if (/^catervas-agent:[0-9a-f]{16}$/.test(tag) && (await docker(["image", "inspect", tag])).code === 0) return tag;
    } catch {
      // Never started.
    }
    return this.ensureImage(agent, []);
  }

  /** What a process inside the agent's container starts with. Nothing comes from this machine's own environment. */
  private containerEnv(agent: AgentSpec): Record<string, string> {
    const env: Record<string, string> = {
      HOME,
      XDG_CONFIG_HOME: `${HOME}/.config`,
      XDG_DATA_HOME: `${HOME}/.local/share`,
      XDG_STATE_HOME: `${HOME}/.local/state`,
      XDG_CACHE_HOME: `${HOME}/.cache`,
      // The agent's own programs come first, such as the `gh` that Catervas signs in as the agent's GitHub account.
      PATH: `${HOME}/.catervas/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
      LANG: "C.UTF-8",
      TERM: "xterm-256color",
      // A server inside a container must listen on every address to be reachable from outside it.
      HOST: "0.0.0.0",
      CATERVAS_AGENT_ID: agent.id,
      CATERVAS_AGENT_NAME: agent.name,
    };
    let viaProxy = false;
    for (const name of PROXY_VARIABLES) {
      const value = this.hostEnv[name];
      // A proxy on this machine's own address cannot be reached from inside a container.
      if (value && !(name.toLowerCase() !== "no_proxy" && isLoopback(value))) {
        env[name] = value;
        viaProxy = true;
      }
    }
    // What the agent says to Catervas itself must never be sent through a proxy.
    if (viaProxy) {
      for (const name of ["NO_PROXY", "no_proxy"]) {
        env[name] = [env[name], "host.docker.internal"].filter(Boolean).join(",");
      }
    }
    return env;
  }

  /** The folders an agent's container is given from this machine. */
  private volumes(agent: AgentSpec): string[] {
    const paths = this.paths(agent);
    return [
      "-v", `${paths.home}:${HOME}`,
      "-v", `${paths.workspace}:${WORKSPACE}`,
      ...this.mounts.flatMap((mount) => ["-v", `${mount}:${mount}:ro`]),
      // The name by which a container reaches this machine.
      "--add-host", "host.docker.internal:host-gateway",
    ];
  }

  private user(): string[] {
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const gid = typeof process.getgid === "function" ? process.getgid() : 0;
    return ["--user", `${uid}:${gid}`];
  }

  private async ensureNetwork(agent: AgentSpec): Promise<string> {
    await this.leaving.get(agent.id);
    const name = this.container(agent);
    for (;;) {
      if ((await docker(["network", "inspect", name])).code === 0) return name;
      let made = await docker(["network", "create", name]);
      // Docker's own address ranges hold only about 30 networks. Once they are used up,
      // each further agent gets a small range of its own from Catervas's range instead.
      if (made.code !== 0 && addressRangesUsedUp(made.stderr)) made = await this.createInOwnRange(name);
      if (made.code === 0) return name;
      // The containers that Docker still takes away can hold the addresses, or keep it from an answer in time.
      if (this.leaving.size === 0) throw new Error(networkError(made.stderr));
      await Promise.all(this.leaving.values());
    }
  }

  /** Make a network in a free block of Catervas's range, for one agent after the other, so that two never pick the same block. */
  private createInOwnRange(name: string): Promise<Result> {
    const made = this.ownRange.then(async () => {
      const refused: string[] = [];
      for (;;) {
        const subnet = freeSubnet([...(await this.subnetsInUse()), ...refused]);
        const result = await docker(["network", "create", ...(subnet ? ["--subnet", subnet] : []), name]);
        // Another program was faster, or Docker still takes a network away that it no longer lists.
        if (result.code === 0 || !subnet || refused.push(subnet) >= 8 || !(/pool overlaps/i.test(result.stderr) || addressRangesUsedUp(result.stderr))) return result;
      }
    });
    this.ownRange = made.catch(() => undefined);
    return made;
  }

  /** The address ranges of every Docker network on this machine. */
  private async subnetsInUse(): Promise<string[]> {
    const ids = (await docker(["network", "ls", "-q"])).stdout.split(/\s+/).filter(Boolean);
    if (ids.length === 0) return [];
    const ranges = await docker(["network", "inspect", "-f", "{{range .IPAM.Config}}{{.Subnet}} {{end}}", ...ids]);
    return ranges.stdout.split(/\s+/).filter(Boolean);
  }

  async start(agent: AgentSpec, launch: LaunchSpec, options: StartOptions): Promise<void> {
    if (await this.isRunning(agent)) return;
    this.forget(agent);
    await this.prepare(agent);
    await this.leaving.get(agent.id);
    const paths = this.paths(agent);
    const image = await this.ensureImage(agent, options.install ?? []);
    this.keep(this.imageFile(agent), image);
    // An older Catervas kept these two in the run folder.
    for (const old of ["address.json", "image"]) removeAgentPlace(paths.run, old);
    writeAgentFile(paths.run, paths.journal, "");

    const token = randomBytes(24).toString("hex");
    const hostPort = await freePort();
    const runnerLaunch: RunnerLaunch = {
      agentId: agent.id,
      harnessId: options.harnessId,
      protocol: options.protocol,
      command: launch.command === NODE_COMMAND ? "node" : launch.command,
      args: launch.args,
      env: pathFirst({ ...this.containerEnv(agent), ...launch.env }, launch.pathFirst),
      cwd: WORKSPACE,
      listen: { kind: "tcp", host: "0.0.0.0", port: RUNNER_PORT, token },
      journal: `${RUN}/journal.jsonl`,
      pidFile: `${RUN}/runner.pid`,
      logDir: LOGS,
      startSeq: options.startSeq,
      approvals: agent.approvals,
      mcpServers: options.mcpServers,
      ...(options.systemPrompt !== undefined && { systemPrompt: options.systemPrompt }),
      ...(options.programSettings !== undefined && { programSettings: options.programSettings }),
      ...(options.programServers !== undefined && { programServers: options.programServers }),
    };
    // The runner reads it and deletes it before it starts the agent's program.
    writeAgentFile(paths.run, paths.launch, JSON.stringify(runnerLaunch), 0o600);
    const address: RunnerAddress = { kind: "tcp", host: "127.0.0.1", port: hostPort, token };
    this.keep(this.addressFile(agent), JSON.stringify(address));

    const name = this.container(agent);
    await docker(["rm", "-f", name]);
    const network = await this.ensureNetwork(agent);
    const args = [
      "run", "-d", "--name", name, "--init",
      ...WALLS,
      ...this.user(),
      "--network", network,
      "--label", `catervas.agent=${agent.id}`,
      "-w", WORKSPACE,
      "-e", `HOME=${HOME}`,
      ...this.volumes(agent),
      "-v", `${paths.run}:${RUN}`,
      "-v", `${paths.logs}:${LOGS}`,
      "-v", `${runnerBundlePath}:${RUNNER}:ro`,
      // Anything else the launch command refers to on this machine, read-only, at the same path.
      ...(launch.mounts ?? []).flatMap((mount) => ["-v", `${mount}:${mount}:ro`]),
      // Published to this machine only, never to the network it is on.
      "-p", `127.0.0.1:${hostPort}:${RUNNER_PORT}`,
    ];
    if (agent.ports) {
      const end = agent.ports.start + agent.ports.count - 1;
      args.push("-p", `127.0.0.1:${agent.ports.start}-${end}:${agent.ports.start}-${end}`);
    }
    if (agent.runtime.cpus !== undefined) args.push("--cpus", String(agent.runtime.cpus));
    if (agent.runtime.memory !== undefined) args.push("--memory", agent.runtime.memory);
    args.push(image, "node", RUNNER, "--launch", `${RUN}/launch.json`);

    const started = await docker(args);
    if (started.code !== 0) {
      removeAgentPlace(paths.run, paths.launch);
      // Docker ends its message with general advice; the reason is the line that names the error.
      const lines = started.stderr.trim().split("\n");
      const reason = lines.find((line) => /error/i.test(line)) ?? lines[0] ?? "";
      throw new Error(`The agent's container could not be started. ${reason.trim()}`);
    }
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (await runnerAnswers(hostPort, token)) return;
      if (!(await this.isRunning(agent))) break;
      await sleep(150);
    }
    const logs = (await docker(["logs", "--tail", "5", name])).stderr.trim();
    await this.stop(agent);
    throw new Error(`The agent's container stopped as soon as it started. ${logs}`);
  }

  async reservedPorts(waitMs?: number): Promise<Set<number>> {
    // Every container on this machine counts, including those of another Catervas or of a test run beside this one.
    const listed = await docker(["ps", "--format", "{{.Ports}}"], waitMs);
    if (listed.code === 0) this.published = new Set(listed.stdout.split("\n").flatMap(publishedPorts));
    else if (waitMs === undefined || !listed.timedOut) return new Set();
    return new Set(this.published);
  }

  /**
   * The answer from the files that this computer has of the agent's container, or null to ask Docker. Docker is asked
   * once where the container is, not for each look: an open page looks every few seconds.
   */
  private async fromFiles<T>(agent: AgentSpec, kind: "ports" | "usage", look: (place: Place) => Promise<T | null>): Promise<T | null> {
    const places = this.places[kind];
    const known = places.get(agent.id);
    if (known === null) return null;
    const answer = known && (await look(known));
    if (answer) return answer;
    // The first look, or the container is another one now.
    const found = await docker(["inspect", "-f", "{{.State.Running}} {{.State.Pid}} {{.Id}}", this.container(agent)]);
    const [running, pid, id = ""] = found.stdout.trim().split(" ");
    if (found.code !== 0 || running !== "true") {
      places.delete(agent.id);
      return null;
    }
    const place = { id, pid: Number(pid) };
    const first = await look(place);
    places.set(agent.id, first === null ? null : place);
    return first;
  }

  async isRunning(agent: AgentSpec): Promise<boolean> {
    // Docker says that it runs until its last port is closed.
    // After an earlier Catervas, an older one can have started the agent again. Docker knows.
    if (this.begun.has(agent.id)) await this.leaving.get(agent.id);
    if (this.leaving.has(agent.id)) return false;
    const state = await docker(["inspect", "-f", "{{.State.Running}}", this.container(agent)]);
    return state.code === 0 && state.stdout.trim() === "true";
  }

  /** Forget where the files of the agent's container were. Its next one is looked for again. */
  private forget(agent: AgentSpec): void {
    this.places.ports.delete(agent.id);
    this.places.usage.delete(agent.id);
    this.counted.delete(agent.id);
  }

  async stop(agent: AgentSpec): Promise<void> {
    this.forget(agent);
    const name = this.container(agent);
    // The answer comes once all of the container's programs ended, and Docker takes the container and its network away
    // behind it. Where the end of the programs cannot be seen, the answer waits for Docker.
    if (this.begun.has(agent.id)) await this.leaving.get(agent.id);
    if (this.leaving.has(agent.id)) return;
    const found = await docker(["inspect", "-f", "{{.State.Running}} {{.State.Pid}} {{.Id}}", name]);
    const [running, pid, id = ""] = found.stdout.trim().split(" ");
    const program = running === "true" ? programOf(this.proc, Number(pid), id) : null;
    if (program) {
      const many = this.leaving.size >= MOST_LEAVING;
      const gone = this.leave(agent.id, name, id);
      await (many ? gone : Promise.race([program.ended, gone]));
      program.leave();
    } else await this.takeAway(name, name);
    fs.rmSync(this.addressFile(agent), { force: true });
  }

  private async takeAway(container: string, network: string): Promise<void> {
    await docker(["stop", "-t", "10", container]);
    await docker(["rm", "-f", container]);
    await docker(["network", "rm", network]);
  }

  /** Where Catervas writes down which containers Docker still takes away, so that the next one finishes it after a kill. */
  private get leavingFolder(): string {
    return path.join(this.catervasHome, "containers-leaving");
  }

  /** Take a container away by its long id, which no later container of the agent has. */
  private leave(agentId: string, name: string, id: string): Promise<void> {
    const file = path.join(this.leavingFolder, id);
    this.keep(file, JSON.stringify({ agentId, name }));
    const before = this.leaving.get(agentId);
    const gone: Promise<void> = this.takeAway(id, name)
      .then(() => before)
      .finally(() => {
        if (this.leaving.get(agentId) === gone) {
          this.leaving.delete(agentId);
          this.begun.delete(agentId);
        }
        try {
          fs.rmSync(file, { force: true });
        } catch {
          // The next start of Catervas finds the note, and nothing left to take away.
        }
      });
    this.leaving.set(agentId, gone);
    return gone;
  }

  /** Finish what a Catervas that was killed began. */
  private finishLeaving(): void {
    let ids: string[] = [];
    try {
      ids = fs.readdirSync(this.leavingFolder);
    } catch {
      // None was ever stopped.
    }
    for (const id of ids) {
      try {
        const { agentId, name } = JSON.parse(fs.readFileSync(path.join(this.leavingFolder, id), "utf8")) as { agentId: string; name: string };
        if (!/^[0-9a-f]{64}$/.test(id) || name !== `catervas-${agentId}`) continue;
        this.begun.add(agentId);
        void this.leave(agentId, name, id);
      } catch {
        // Cut off in the middle. The agent's next start removes a container of its name, as it always did.
      }
    }
  }

  /** Remove the agent's whole folder: its home, its skills, its logs and the files it worked on. */
  async destroy(agent: AgentSpec): Promise<void> {
    await this.stop(agent);
    await removeFolder(this.paths(agent).root);
  }

  /**
   * The ports the agent is serving on. Only ports inside its own block count,
   * because those are the ones published to this machine.
   */
  async listeningPorts(agent: AgentSpec): Promise<number[]> {
    if (agent.ports === null) return [];
    const { start, count } = agent.ports;
    const open = (await this.fromFiles(agent, "ports", (place) => portsOf(this.files, place, RUNNER_PORT))) ?? (await this.portsByLsof(agent));
    const ports = open.filter((port) => port >= start && port < start + count);
    return [...new Set(ports)].sort((a, b) => a - b);
  }

  /** The ports as `lsof` names them in the container, which works wherever Docker runs. */
  private async portsByLsof(agent: AgentSpec): Promise<number[]> {
    if (!(await this.isRunning(agent))) return [];
    const found = await docker([
      "exec", this.container(agent), "lsof", "-iTCP", "-sTCP:LISTEN", "-nP", "-Fn",
    ]);
    return found.stdout
      .split("\n")
      .filter((line) => line.startsWith("n"))
      .map((line) => Number(line.slice(line.lastIndexOf(":") + 1)));
  }

  /** How much processor time and memory the agent's container is using right now. */
  async usage(agent: AgentSpec): Promise<AgentUsage | null> {
    const limit = agent.runtime.memory === undefined ? null : /^(\d+)([kmg])$/i.exec(agent.runtime.memory);
    const memoryLimitBytes = limit ? Number(limit[1]) * unitBytes(`${limit[2]!}iB`) : null;
    const now = (await this.fromFiles(agent, "usage", (place) => this.useNow(agent, place))) ?? (await this.useByStats(agent));
    return now && { ...now, memoryLimitBytes };
  }

  /** The use from the system's files. The processor share is counted since the last question, or over a moment for the first. */
  private async useNow(agent: AgentSpec, place: Place): Promise<Omit<AgentUsage, "memoryLimitBytes"> | null> {
    const count = async () => {
      const used = await usedBy(this.files, place);
      return used && { ...used, at: performance.now() };
    };
    let now = await count();
    if (!now) return null;
    const before = this.counted.get(agent.id);
    let from = before?.id === place.id && now.at - before.at <= SHARE_MOST_MS ? before : null;
    // A second page asked just now: too short a time to count over.
    if (from && now.at - from.at < SHARE_LEAST_MS) return { cpuPercent: from.cpuPercent, memoryBytes: now.memoryBytes };
    if (!from) {
      from = { id: place.id, cpuPercent: 0, ...now };
      await sleep(SHARE_LEAST_MS);
      now = await count();
      if (!now) return null;
    }
    // As `docker stats` counts it: one whole processor is 100.
    const cpuPercent = Math.round(((now.cpuMicros - from.cpuMicros) / (now.at - from.at)) * 10) / 100;
    this.counted.set(agent.id, { id: place.id, at: now.at, cpuMicros: now.cpuMicros, cpuPercent });
    return { cpuPercent, memoryBytes: now.memoryBytes };
  }

  /** The use as `docker stats` says, which takes about two seconds and works wherever Docker runs. */
  private async useByStats(agent: AgentSpec): Promise<Omit<AgentUsage, "memoryLimitBytes"> | null> {
    if (!(await this.isRunning(agent))) return null;
    const result = await docker([
      "stats", "--no-stream", "--format", "{{.CPUPerc}}|{{.MemUsage}}", this.container(agent),
    ]);
    // The answer looks like "1.25%|48.2MiB / 256MiB".
    const [cpu = "", memory = ""] = result.stdout.trim().split("|");
    const used = /^([\d.]+)\s*([kKMGT]?i?B)/.exec(memory.trim());
    if (result.code !== 0 || !used) return null;
    return {
      cpuPercent: Number.parseFloat(cpu) || 0,
      memoryBytes: Math.round(Number(used[1]) * unitBytes(used[2]!)),
    };
  }

  /**
   * Arguments for a short-lived container with the agent's folders, for one command or a terminal. With `install`
   * its image holds the harness, also for an agent that never started. `env` is for the docker command's own environment.
   */
  private async oneOff(agent: AgentSpec, env: Record<string, string>, cwd: string, install?: string[], own?: NodeJS.ProcessEnv): Promise<{ args: string[]; env: Record<string, string> }> {
    await this.prepare(agent);
    const image = install ? await this.ensureImage(agent, install) : await this.imageFor(agent);
    const network = await this.ensureNetwork(agent);
    const settings = settingsFor({ ...this.containerEnv(agent), ...env }, own);
    const args = [
      "run", "--rm", "--init",
      ...WALLS,
      ...this.user(),
      "--network", network,
      "-w", cwd,
      ...settings.args,
      ...this.volumes(agent),
      image,
    ];
    return { args, env: settings.env };
  }

  /** Turn a place on this machine into the same place as the container sees it. */
  private inside(agent: AgentSpec, hostPath: string): string {
    const paths = this.paths(agent);
    if (hostPath.startsWith(paths.workspace)) return WORKSPACE + hostPath.slice(paths.workspace.length);
    if (hostPath.startsWith(paths.home)) return HOME + hostPath.slice(paths.home.length);
    return WORKSPACE;
  }

  async run(agent: AgentSpec, command: string, args: string[], options: RunOptions): Promise<RunResult> {
    const { args: base, env } = await this.oneOff(agent, options.env ?? {}, this.inside(agent, options.cwd), options.install);
    // Named, so that a command that runs too long can be stopped: stopping the docker command alone leaves the
    // container running.
    const name = `catervas-run-${agent.id.toLowerCase().replace(/[^a-z0-9_.-]/g, "")}-${randomBytes(4).toString("hex")}`;
    const limit = options.timeoutMs ?? 10 * 60_000;
    const remove = () => void docker(["rm", "-f", name], 30_000);
    options.signal?.addEventListener("abort", remove, { once: true });
    const result =
      options.input === undefined
        ? await docker([base[0]!, "--name", name, ...base.slice(1), command, ...args], limit, env)
        : // Docker hands the command what it reads only when it is asked to keep the input open.
          await dockerWithInput([base[0]!, "--name", name, "-i", ...base.slice(1), command, ...args], limit, env, options.input, options.reply);
    options.signal?.removeEventListener("abort", remove);
    // Docker passes the stop on to the container, so the command may end with the signal's own code (143) rather
    // than none; the time limit decides either way.
    const timedOut = result.timedOut === true;
    if (timedOut) await docker(["rm", "-f", name], 30_000);
    return {
      code: timedOut ? null : result.code,
      output: keepTail(result.stdout + result.stderr, options.outputLimit),
      ...(timedOut && { timedOut }),
    };
  }

  /**
   * A command line inside the agent's container if it is running, or inside a
   * short-lived one with the same folders if it is not.
   */
  async openTerminal(agent: AgentSpec, options: TerminalOptions): Promise<AgentTerminal> {
    const program = options.run
      ? [options.run.command === NODE_COMMAND ? "node" : options.run.command, ...options.run.args]
      : ["bash"];
    const container = this.container(agent);
    const mark = randomBytes(6).toString("hex");
    // Stopping the docker command on this machine does not stop the program in the container (seen on 24 December
    // 2026: each cancelled sign-in left its program behind). So a closed terminal stops its program by itself: in
    // the agent's container by the number that the program wrote down, and a short-lived container as a whole.
    let stop: () => void;
    let args: string[];
    let env: Record<string, string>;
    if (await this.isRunning(agent)) {
      const pidFile = `/tmp/catervas-terminal-${mark}.pid`;
      const settings = settingsFor({ ...this.containerEnv(agent), ...options.env }, this.hostEnv);
      env = settings.env;
      args = [
        "exec", "-it", "-w", WORKSPACE,
        ...settings.args,
        // The program starts also when its number cannot be written down.
        container, "sh", "-c", 'echo $$ > "$0"; exec "$@"', pidFile, ...program,
      ];
      stop = () => void docker(["exec", container, "sh", "-c", 'kill -HUP "$(cat "$0")" 2>/dev/null; rm -f "$0"', pidFile], 30_000);
    } else {
      const name = `catervas-term-${agent.id.toLowerCase().replace(/[^a-z0-9_.-]/g, "")}-${mark}`;
      const once = await this.oneOff(agent, options.env, WORKSPACE, options.install, this.hostEnv);
      const [run, ...rest] = once.args;
      env = once.env;
      args = [run!, "-it", "--name", name, ...rest, ...program];
      stop = () => void docker(["rm", "-f", name], 30_000);
    }
    const terminal = readyPty().spawn("docker", args, {
      name: "xterm-256color",
      cols: options.cols,
      rows: options.rows,
      env: { ...(this.hostEnv as Record<string, string>), ...env },
    });
    let ended = false;
    const exits: (() => void)[] = [];
    terminal.onExit(() => {
      ended = true;
      for (const listener of exits) listener();
    });
    return {
      write: (data) => terminal.write(data),
      resize: (cols, rows) => terminal.resize(Math.max(cols, 2), Math.max(rows, 2)),
      close: () => {
        // A program that ended by itself left nothing, and its number can belong to another program by now.
        if (!ended) stop();
        try {
          terminal.kill();
        } catch {
          // Already gone.
        }
      },
      onData: (listener) => void terminal.onData(listener),
      onExit: (listener) => void exits.push(listener),
    };
  }
}

/** The environment with these folders first on PATH, each only once. */
function pathFirst(env: Record<string, string>, dirs: string[] | undefined): Record<string, string> {
  if (!dirs || dirs.length === 0) return env;
  const rest = (env.PATH ?? "").split(":").filter((dir) => dir !== "" && !dirs.includes(dir));
  return { ...env, PATH: [...dirs, ...rest].join(":") };
}
