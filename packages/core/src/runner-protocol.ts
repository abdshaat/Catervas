import type { AutomaticMessage, AgentEvent, StoredEvent } from "./events.js";
import type { ApprovalPolicy, SignInMethod } from "./agent.js";

/**
 * Messages between the daemon and an agent's runner, one JSON object per line
 * over a Unix socket or a network port. The version lets a newer daemon talk
 * to an older runner that is still in the middle of a task.
 */
export const RUNNER_PROTOCOL_VERSION = 1;

/**
 * Where an agent's runner can be reached. A local agent uses a Unix socket. An
 * agent in a container uses a network port published to this machine only.
 * Whoever connects must present a secret first. A Unix socket without a
 * secret is one of a runner that started before sockets asked for it, and
 * still runs.
 */
export type RunnerAddress =
  | { kind: "unix"; path: string; token?: string }
  | { kind: "tcp"; host: string; port: number; token: string };

/** An MCP server in the form ACP passes to a harness when a conversation opens. */
export type McpServerSpec =
  | { name: string; command: string; args: string[]; env: { name: string; value: string }[] }
  | { type: "http"; name: string; url: string; headers: { name: string; value: string }[] };

/**
 * Stands, in a header of one of Catervas's own tools for the agent, for the conversation a call comes from. The runner puts
 * the id Catervas gave the conversation in its place when it opens or picks up that conversation, so that a
 * tool of Catervas's own knows exactly which conversation a call belongs to. In a
 * conversation whose id Catervas did not give, the call goes without that header.
 */
export const CONVERSATION_PLACEHOLDER = "{{catervas-conversation}}";

/** Written by the daemon, read by the runner when it starts. The runner then deletes it, because it holds secrets. */
export interface RunnerLaunch {
  agentId: string;
  harnessId: string;
  protocol: "acp";
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  listen: RunnerAddress;
  journal: string;
  pidFile: string;
  logDir: string;
  /** The runner numbers its events from here, continuing the agent's history. */
  startSeq: number;
  approvals: ApprovalPolicy;
  /** Catervas's own tools for the agent, with their secret values filled in. */
  mcpServers: McpServerSpec[];
  /** The note that tells the harness it runs under Catervas, sent with every conversation. */
  systemPrompt?: string;
  /** Settings of the program itself, given with every conversation. Only Claude Code's helper takes them. */
  programSettings?: Record<string, unknown>;
  /** Connections that the program makes with the person's own account with its maker, in the program's own form. */
  programServers?: Record<string, unknown>;
  /** The mark of the four values above, as LiveConfig has it. Missing in a file that an older Catervas wrote. */
  configHash?: string;
}

/**
 * What a conversation is given when it opens or is picked up again, apart from its own settings. Catervas gives it to
 * a runner at its start, and again when it changes while the agent runs (connection.configure), so that a change of
 * connectors needs no new start of the agent's program. `hash` is a mark that differs when any other value differs.
 */
export interface LiveConfig {
  hash: string;
  mcpServers: McpServerSpec[];
  systemPrompt?: string;
  programSettings?: Record<string, unknown>;
  programServers?: Record<string, unknown>;
}

export type RunnerRequest =
  | {
      method: "session.new";
      /**
       * `settings` are the agent's chosen harness options, applied to the new conversation. `conversation` is
       * Catervas's own id for it, put in place of `CONVERSATION_PLACEHOLDER` in the headers of Catervas's own tools.
       */
      params: { cwd?: string; settings?: Record<string, string>; conversation?: string };
    }
  | {
      method: "session.load";
      /**
       * Pick up a conversation the harness holds from before it was restarted.
       */
      params: { sessionId: string; cwd?: string; settings?: Record<string, string>; conversation?: string; /** Whether an event `title.update` with `own` was saved for it. */ titled?: boolean };
    }
  | { method: "session.prompt"; params: { sessionId: string; text: string; automatic?: AutomaticMessage } }
  /**
   * Give a conversation's turn that is going a message, which the harness reads at its next pause and works on
   * without stopping. The answer's `outcome` is "injected" when the harness took it, "idle" when no turn was going
   * (the message was not sent, so the caller sends it as an ordinary message), and "unsupported" when the harness
   * has no way to take one. A runner from before this request refuses it.
   */
  | { method: "session.steer"; params: { sessionId: string; text: string } }
  /**
   * Close a conversation in which nothing goes on, to give its memory back. The answer's `outcome` is a RestOutcome. A
   * runner from before this request does not answer it, so it is sent only where the status says `canRest`. With
   * `gently`, a conversation whose connectors hold something, such as an open browser, stays open too ("holding").
   */
  | { method: "session.rest"; params: { sessionId: string; gently?: boolean } }
  /**
   * Replace what conversations are given when they open, while the agent's program runs. A conversation that opens or
   * is picked up from now on gets the new values. The answer's `stale` names the conversations that are open with
   * other values, by the program's ids: each one takes the new values when it was closed (session.rest) and is picked
   * up again. A runner from before this request answers it with nothing.
   */
  | { method: "connection.configure"; params: LiveConfig }
  | { method: "session.cancel"; params: { sessionId: string } }
  | { method: "session.setOption"; params: { sessionId: string; configId: string; value: string } }
  | { method: "permission.resolve"; params: { id: string; optionId: string | null } }
  | { method: "harness.signIn"; params: { methodId: string } }
  | { method: "status"; params: Record<string, never> }
  | { method: "shutdown"; params: Record<string, never> };

export type DaemonFrame =
  | { t: "auth"; token: string }
  | { t: "attach"; after: number }
  | { t: "ack"; seq: number }
  | ({ t: "req"; id: number } & RunnerRequest);

export interface RunnerStatus {
  ready: boolean;
  /** The ways the harness offers to sign in. */
  signInMethods: SignInMethod[];
  /** Whether the harness can pick up a conversation from before it was restarted. */
  canResume: boolean;
  /** Whether the harness can read a message in the middle of a turn (session.steer). Missing from older runners. */
  canSteer?: boolean;
  /** Whether a conversation can be closed and picked up again later (session.rest). Missing from older runners. */
  canRest?: boolean;
  /** The open conversations that hold an older configuration than the runner (connection.configure). Missing from older runners. */
  stale?: string[];
}

/** What became of a request to close a conversation for now (session.rest). */
export type RestOutcome = "rested" | "busy" | "holding" | "unsupported";

/** What became of a message given to a turn that is going (session.steer). */
export type SteerOutcome = "injected" | "idle" | "unsupported";

export type RunnerFrame =
  | {
      t: "hello";
      protocol: number;
      agentId: string;
    }
  | ({ t: "event" } & StoredEvent)
  | { t: "res"; id: number; ok: true; result: unknown }
  /** `refused` is set when the harness itself answered the request with a refusal, rather than the request failing on the way. */
  | { t: "res"; id: number; ok: false; error: string; refused?: boolean }
  | { t: "exit"; code: number | null };

export interface RunnerPidFile {
  runnerPid: number;
  harnessPid: number | null;
}

export type { AgentEvent, StoredEvent };
