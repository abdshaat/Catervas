import type { LaunchSpec } from "../../adapters/src/types.js";
import type { AgentSpec, RunnerAddress, RunnerLaunch } from "@catervas/core";
import type { AgentTerminal, AgentUsage, RuntimeDriver, StartOptions, TerminalOptions } from "../../runtimes/src/types.js";
import { CatervasError } from "../../daemon/src/errors.js";
import type { AgentBox, BoxStart } from "./agent-box.js";

/** Where things are inside every agent's container on Cloudflare, the same for each. */
export const IN_BOX = {
  home: "/home/agent",
  project: "/workspace",
  run: "/catervas/run",
  logs: "/catervas/logs",
  runnerPort: 7700,
} as const;

/** What the program holding a container says of it. */
export interface BoxStats {
  image: string;
  /**
   * `programsBytes` is the memory every program holds; `catervasBytes` that of Catervas's own programs (the box
   * program, the runner and the harness) and `workBytes` that of the commands, where the container splits them.
   */
  memory: { usedBytes: number | null; programsBytes: number | null; catervasBytes?: number | null; workBytes?: number | null; limitBytes: number | null };
  /** Programs the kernel stopped for want of memory, outside the commands' work group. */
  oomKills: number;
  /** Commands the kernel stopped because the work group used all the memory it may use. */
  workOomKills?: number;
  /** The room the container keeps to save: its groups of programs and its swap file (box program of card kcard_20487e4db8). */
  room?: { groups: boolean; reserveBytes: number | null; workLimitBytes: number | null; swapBytes: number; swapUsedBytes: number; paused: boolean; problems: string[] };
  disk: { usedBytes: number | null; totalBytes: number | null };
  commands: { pid: number; cmd: string }[];
  runner: boolean;
}

/**
 * The share of the container's memory that its programs hold when it counts as full. A container whose programs hold
 * this much for `memoryFullMs` moves up a size, though no program was killed: on 9 December 2026 an agent's tests held
 * the whole 1 GiB of the smallest size for more than 45 minutes, the container grew too slow to answer, and nothing was
 * ever killed, so the agent never moved up.
 */
export const MEMORY_FULL_SHARE = 0.85;

/** Whether the programs in a container hold nearly all its memory, from its own figures. */
export function memoryIsFull(stats: BoxStats): boolean {
  // Only Catervas's own programs count where the container splits them: the commands have a limit of their own.
  const { limitBytes } = stats.memory;
  const programsBytes = stats.memory.catervasBytes ?? stats.memory.programsBytes;
  return programsBytes !== null && !!limitBytes && programsBytes / limitBytes >= MEMORY_FULL_SHARE;
}

/**
 * Where an agent's processes run on Cloudflare: a container of its own, held by the program `container/box.mjs`.
 * It is the third `RuntimeDriver`, beside `local.ts` and `docker.ts` in `packages/runtimes`. It runs inside the
 * agent's object, which owns the container, so there is one driver for each agent and it is given the agent's
 * container rather than finding it by the agent's id.
 *
 * A container on Cloudflare starts from an empty disk every time, so starting it is two steps: `boot` brings the
 * container up at a size, and `start` starts the runner and the harness once the agent's object has brought its
 * files back. `start` boots the container first when it is not up yet.
 */
export class CloudflareDriver implements RuntimeDriver {
  private token: string | null = null;

  constructor(
    private readonly box: AgentBox,
    private readonly bootMs = 90_000,
  ) {}

  /** Nothing is made ahead: the image is shared, and the disk is empty until the container starts. */
  async prepare(): Promise<void> {}

  /** Bring the container up at a size, and wait until the program that holds it answers. */
  async boot(options: BoxStart): Promise<void> {
    if (!this.box.running) await this.box.start(options);
    const deadline = Date.now() + this.bootMs;
    let last = "";
    while (Date.now() < deadline) {
      try {
        const answer = await this.box.call("/health");
        if (answer.ok) return;
        last = `it answered ${answer.status}`;
      } catch (error) {
        last = (error as Error).message;
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    throw new Error(`The agent's container did not come up (${last}).`);
  }

  /**
   * Start the runner. `skills` names the ready-made skills the agent has: the box program copies each from the image
   * into the agent's own skills folder first, and takes out one it copied before that the agent no longer has.
   * `files` are written before the runner starts, such as an instructions file the person changed while the agent
   * slept.
   */
  async start(
    agent: AgentSpec,
    launch: LaunchSpec,
    options: StartOptions & { token?: string; env?: Record<string, string>; skills?: string[]; files?: { path: string; content: string }[] },
  ): Promise<void> {
    if (!this.box.running) await this.boot({ size: "standard-1", env: options.env ?? {}, labels: { "catervas-agent": agent.id } });
    const token = options.token ?? crypto.randomUUID().replace(/-/g, "");
    const runnerLaunch: RunnerLaunch = {
      agentId: agent.id,
      harnessId: options.harnessId,
      protocol: options.protocol,
      command: launch.command,
      args: launch.args,
      env: { ...launch.env, ...options.env, HOME: IN_BOX.home },
      cwd: IN_BOX.project,
      listen: { kind: "ws", host: "0.0.0.0", port: IN_BOX.runnerPort, token },
      journal: this.journalPath(),
      pidFile: `${IN_BOX.run}/runner.pid`,
      logDir: IN_BOX.logs,
      startSeq: options.startSeq,
      approvals: agent.approvals,
      mcpServers: options.mcpServers,
      ...(options.systemPrompt !== undefined && { systemPrompt: options.systemPrompt }),
    };
    await this.post("/launch", { launch: runnerLaunch, skills: options.skills ?? [], ...(options.files && { files: options.files }) });
    this.token = token;
  }

  async stop(): Promise<void> {
    await this.box.destroy();
  }

  async isRunning(): Promise<boolean> {
    return this.box.running;
  }

  view(): { home: string; workspace: string } {
    return { home: IN_BOX.home, workspace: IN_BOX.project };
  }

  /**
   * The runner's address inside the container. Nothing outside reaches it by this address: the agent's object
   * opens the connection through its container's own port, with `box.openRunner`.
   */
  address(): RunnerAddress {
    return { kind: "ws", host: "127.0.0.1", port: IN_BOX.runnerPort, token: this.token ?? "" };
  }

  journalPath(): string {
    return `${IN_BOX.run}/journal.jsonl`;
  }

  async destroy(): Promise<void> {
    await this.box.destroy();
  }

  openTerminal(_agent: AgentSpec, _options: TerminalOptions): AgentTerminal {
    throw new Error("A command line in an agent's container in the cloud comes in a later part of stage 3.");
  }

  async listeningPorts(): Promise<number[]> {
    if (!this.box.running) return [];
    return ((await this.get("/ports")) as { ports: number[] }).ports;
  }

  async usage(): Promise<AgentUsage | null> {
    if (!this.box.running) return null;
    const stats = await this.stats();
    return { cpuPercent: 0, memoryBytes: stats.memory.programsBytes ?? stats.memory.usedBytes ?? 0, memoryLimitBytes: stats.memory.limitBytes };
  }

  /** The text of the harness's instructions file in the container, from the home folder, such as ~/.claude/CLAUDE.md. */
  async readInstructions(file = "~/.claude/CLAUDE.md"): Promise<string> {
    return String(((await this.get(`/instructions?file=${encodeURIComponent(file)}`)) as { content?: unknown }).content ?? "");
  }

  async writeInstructions(content: string, file = "~/.claude/CLAUDE.md"): Promise<void> {
    await this.post(`/instructions?file=${encodeURIComponent(file)}`, { content });
  }

  /** Write a person's attached file at `relative` (attachments/<folder>/<name>) in the project folder. */
  async attachFile(relative: string, bytes: Uint8Array): Promise<{ relative?: string; bytes?: number; problem?: string }> {
    const answer = await this.box.call(`/attach?path=${encodeURIComponent(relative)}`, {
      method: "POST",
      body: bytes,
      headers: { "content-type": "application/octet-stream" },
    });
    return (await this.read(answer)) as { relative?: string; bytes?: number; problem?: string };
  }

  /** A file the agent named in its project folder, or why it cannot be given. */
  async readProjectFile(file: string, most: number): Promise<{ name: string; bytes: Uint8Array } | { problem: string }> {
    const answer = await this.box.call(`/file?path=${encodeURIComponent(file)}&most=${most}`);
    if (!answer.ok) return (await this.read(answer)) as { problem: string };
    if ((answer.headers.get("content-type") ?? "").startsWith("application/json")) return (await answer.json()) as { problem: string };
    return { name: decodeURIComponent(answer.headers.get("x-catervas-name") ?? "file"), bytes: new Uint8Array(await answer.arrayBuffer()) };
  }

  async run(_agent: AgentSpec, command: string, args: string[], options: { cwd: string; env?: Record<string, string> }): Promise<{ code: number | null; output: string }> {
    return (await this.post("/run", { command, args, cwd: options.cwd, env: options.env ?? {} })) as { code: number | null; output: string };
  }

  /**
   * The code map's read of one commit (box program's POST /codemap): GitHub's tarball goes in as it arrives, and the
   * slim read comes back as JSON (daemon context/codemap/read.ts). A refusal keeps the status the reader gave.
   */
  async codemap(tarball: ReadableStream<Uint8Array>): Promise<unknown> {
    const answer = await this.box.call("/codemap", { method: "POST", body: tarball, headers: { "content-type": "application/gzip" } });
    const read = (await answer.json().catch(() => null)) as { error?: string; status?: number } | null;
    if (!answer.ok) throw new CatervasError(read?.status ?? answer.status, read?.error ?? `The container answered ${answer.status} to the code map.`);
    return read;
  }

  /** How the container stands: memory, the out-of-memory counter, the disk and the commands running. */
  async stats(): Promise<BoxStats> {
    return (await this.get("/stats")) as BoxStats;
  }

  /** Ask the program holding the container to do something, and give its answer. */
  async post(path: string, body?: unknown): Promise<unknown> {
    const answer = await this.box.call(path, body === undefined ? { method: "POST" } : { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    return this.read(answer);
  }

  private async get(path: string): Promise<unknown> {
    return this.read(await this.box.call(path));
  }

  private async read(answer: Response): Promise<unknown> {
    const read = (await answer.json().catch(() => ({}))) as { error?: string };
    if (!answer.ok) throw new Error(read.error ?? `The container answered ${answer.status}.`);
    return read;
  }
}
