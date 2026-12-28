import type { LaunchSpec } from "@catervas/adapters";
import type { AgentSpec, McpServerSpec, RunnerAddress } from "@catervas/core";

export interface StartOptions {
  harnessId: string;
  protocol: "acp";
  /** The agent's events continue from this number. */
  startSeq: number;
  /** Catervas's own tools for the agent, with their secret values filled in. */
  mcpServers: McpServerSpec[];
  /** The note that tells the harness it runs under Catervas, for a harness that takes it as a system prompt. */
  systemPrompt?: string;
  /** Settings of the program itself, given with every conversation (see RunnerLaunch.programSettings). */
  programSettings?: Record<string, unknown>;
  /** See RunnerLaunch.programServers. */
  programServers?: Record<string, unknown>;
  /** For a container: the commands that install the harness into the agent's image. */
  install?: string[];
}

/** A command line running inside an agent's environment. */
export interface AgentTerminal {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
  onData(listener: (data: string) => void): void;
  onExit(listener: () => void): void;
}

/** Where an agent's processes run. The daemon only ever talks to this interface. */
/** What an agent is using of the machine right now. */
export interface AgentUsage {
  /** Processor time in use, where 100 means one whole processor. */
  cpuPercent: number;
  memoryBytes: number;
  /** The most memory it may use, or null when it has no limit. */
  memoryLimitBytes: number | null;
}

/** What a terminal in an agent's environment is opened with. */
export interface TerminalOptions {
  cols: number;
  rows: number;
  env: Record<string, string>;
  /**
   * One program to run in place of a command line, such as a harness's own
   * setup. The terminal ends when the program does. The command may be NODE_COMMAND.
   */
  run?: { command: string; args: string[] };
  /**
   * For a container: the commands that install the harness into the agent's image, for a program of the harness
   * that must run before the agent's first start. Without them, the terminal has the image the agent last ran on.
   */
  install?: string[];
}

/** How a command is run in an agent's environment. */
export interface RunOptions {
  cwd: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  outputLimit?: number;
  /** What the command reads, whole. Without it, it has nothing to read. */
  input?: string;
  /**
   * Keeps the input open after `input`, for a command that answers line by line: called with each line it prints, it
   * gives what to write next, null to end the input, or undefined to wait for more.
   */
  reply?: (line: string) => string | null | undefined;
  /** For a container: see TerminalOptions.install. */
  install?: string[];
  /** Stops the command and everything it started, as the time limit does. */
  signal?: AbortSignal;
}

/** How a command run in an agent's environment ended: its exit code, or null when it was stopped, and what it printed. */
export interface RunResult {
  code: number | null;
  output: string;
  timedOut?: boolean;
}

/** Keep the last `limit` characters of a command's output, or all of it without a limit. */
export function keepTail(text: string, limit: number | undefined): string {
  return limit !== undefined && text.length > limit ? text.slice(text.length - limit) : text;
}

/** The environment with these folders first on PATH, each only once. */
export function pathFirst(env: Record<string, string>, dirs: string[] | undefined): Record<string, string> {
  if (!dirs || dirs.length === 0) return env;
  const rest = (env.PATH ?? "").split(":").filter((dir) => dir !== "" && !dirs.includes(dir));
  return { ...env, PATH: [...dirs, ...rest].join(":") };
}

export interface RuntimeDriver {
  /** Create whatever the agent needs before it can start. Safe to call again. */
  prepare(agent: AgentSpec): Promise<void>;
  /** Start the agent's runner and harness. Resolves once the runner accepts connections. */
  start(agent: AgentSpec, launch: LaunchSpec, options: StartOptions): Promise<void>;
  /** Stop the runner and everything the harness started. */
  stop(agent: AgentSpec): Promise<void>;
  isRunning(agent: AgentSpec): Promise<boolean>;
  /** The agent's home folder and workspace as its own processes see them. */
  view(agent: AgentSpec): { home: string; workspace: string };
  /** The address the daemon connects to in order to reach the agent's runner. */
  address(agent: AgentSpec): RunnerAddress;
  /** The journal a runner leaves behind, holding events the daemon may not have seen. */
  journalPath(agent: AgentSpec): string;
  destroy(agent: AgentSpec): Promise<void>;
  /** Open a command line inside the agent's own environment. */
  openTerminal(agent: AgentSpec, options: TerminalOptions): AgentTerminal | Promise<AgentTerminal>;
  /** The network ports the agent's processes are accepting connections on right now. */
  listeningPorts(agent: AgentSpec): Promise<number[]>;
  /**
   * The ports on this machine that this runtime has set aside for any of its programs, whoever started them,
   * where a check for a program listening there cannot see it. Docker reserves the ports it publishes for a
   * container without always listening on them, so such a port looks free and yet Docker refuses to publish it
   * again for a second container. With `waitMs`, a Docker that gives no answer in that time counts as in its last answer.
   */
  reservedPorts?(waitMs?: number): Promise<Set<number>>;
  /** What the agent is using right now, where the runtime can tell. Otherwise null. */
  usage(agent: AgentSpec): Promise<AgentUsage | null>;
  /**
   * Run one command in the agent's own environment and wait for it to finish. With `timeoutMs`, the command and
   * everything it started are stopped once it has run that long, and `timedOut` says so. With `outputLimit`, only
   * the last that many characters of what it printed are kept. `signal` stops it early.
   */
  run(
    agent: AgentSpec,
    command: string,
    args: string[],
    options: RunOptions,
  ): Promise<RunResult>;
}
