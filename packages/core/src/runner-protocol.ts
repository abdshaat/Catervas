import type { AgentEvent, StoredEvent } from "./events.js";
import type { ApprovalPolicy, SignInMethod } from "./agent.js";

/**
 * Messages between the daemon and an agent's runner, one JSON object per line
 * over a Unix socket or a network port, or one in each message over a
 * WebSocket. The version lets a newer daemon talk to an older runner
 * that is still in the middle of a task.
 */
export const RUNNER_PROTOCOL_VERSION = 1;

/**
 * Where an agent's runner can be reached. A local agent uses a Unix socket. An
 * agent in a container uses a network port published to this machine only,
 * and a secret that whoever connects must present first. A WebSocket is
 * guarded by a secret in the same way; it is for a host that can reach a
 * container only over the web.
 */
export type RunnerAddress =
  | { kind: "unix"; path: string }
  | { kind: "tcp"; host: string; port: number; token: string }
  | { kind: "ws"; host: string; port: number; token: string };

/** An MCP server in the form ACP passes to a harness when a conversation opens. */
export type McpServerSpec =
  | { name: string; command: string; args: string[]; env: { name: string; value: string }[] }
  | { type: "http"; name: string; url: string; headers: { name: string; value: string }[] };

/**
 * Stands, in a header of one of the agent's connectors, for the conversation a call comes from. The runner puts
 * the id Catervas gave the conversation in its place when it opens or picks up that conversation, so that a
 * connector of Catervas's own knows exactly which conversation a call belongs to. A connector given to a
 * conversation whose id Catervas did not give goes without that header.
 */
export const CONVERSATION_PLACEHOLDER = "{{catervas-conversation}}";

/**
 * The parts of a connector's address that carry the agent's secret and the conversation's id for a harness whose
 * headers do not reach the program that calls the connector. Goose 1.62.0 on a Claude subscription hands each
 * connector to Claude Code with every header value replaced by a name such as `${GOOSE_CLIENT_SECRET_…}`, which
 * Claude Code cannot fill in, so Catervas's own connectors refused it and Claude Code said they "failed to start".
 * The address reaches Claude Code unchanged, and the daemon reads these parts before the headers.
 */
export const CONNECTOR_SECRET_PARAM = "catervas_key";
export const CONNECTOR_CONVERSATION_PARAM = "catervas_conversation";
/** The harnesses whose connectors also carry the secret and the conversation in their address. */
export const HEADERS_IN_ADDRESS_HARNESSES: readonly string[] = ["goose"];

/** Written by the daemon, read by the runner when it starts. */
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
  /** The agent's connectors, with their secret values filled in. */
  mcpServers: McpServerSpec[];
  /** The note that tells the harness it runs under Catervas, sent with every conversation. */
  systemPrompt?: string;
}

export type RunnerRequest =
  | {
      method: "session.new";
      /**
       * `settings` are the agent's chosen harness options, applied to the new conversation. `conversation` is
       * Catervas's own id for it, put in place of `CONVERSATION_PLACEHOLDER` in its connectors' headers. `plain`
       * opens it with no connectors, no briefing and an empty folder of the runner's, and the answer then carries
       * `plain: true`; a runner from before the word leaves it out.
       */
      params: { cwd?: string; settings?: Record<string, string>; conversation?: string; extraServers?: McpServerSpec[]; plain?: boolean; plainMeta?: Record<string, unknown> };
    }
  | {
      method: "session.load";
      /**
       * Pick up a conversation the harness holds from before it was restarted. `extraServers`, here and when a
       * conversation opens, are connectors this conversation alone is given, on top of the agent's: a job's own.
       */
      params: { sessionId: string; cwd?: string; settings?: Record<string, string>; conversation?: string; extraServers?: McpServerSpec[]; /** Options given even a value the harness does not list, such as the model of a conversation moved to another service. */ force?: string[] };
    }
  | { method: "session.prompt"; params: { sessionId: string; text: string } }
  /**
   * Give a conversation's turn that is going a message, which the harness reads at its next pause and works on
   * without stopping. The answer's `outcome` is "injected" when the harness took it, "idle" when no turn was going
   * (the message was not sent, so the caller sends it as an ordinary message), and "unsupported" when the harness
   * has no way to take one. A runner from before this request refuses it.
   */
  | { method: "session.steer"; params: { sessionId: string; text: string } }
  | { method: "session.cancel"; params: { sessionId: string } }
  | { method: "session.setOption"; params: { sessionId: string; configId: string; value: string } }
  | { method: "permission.resolve"; params: { id: string; optionId: string | null } }
  | {
      method: "harness.signIn";
      /** With `request`, the harness is sent that request instead of ACP's authenticate (see HarnessAdapter.signIns). */
      params: { methodId: string; request?: { method: string; params: Record<string, unknown> } };
    }
  | { method: "status"; params: Record<string, never> }
  | { method: "shutdown"; params: Record<string, never> };

export type DaemonFrame =
  | { t: "auth"; token: string }
  | { t: "attach"; after: number }
  | { t: "ack"; seq: number }
  | ({ t: "req"; id: number } & RunnerRequest);

export interface RunnerStatus {
  ready: boolean;
  harnessPid: number | null;
  lastSeq: number;
  busySessions: string[];
  pendingPermissions: string[];
  /** The ways the harness offers to sign in. */
  signInMethods: SignInMethod[];
  /** Whether the harness can pick up a conversation from before it was restarted. */
  canResume: boolean;
  /** Whether the harness can read a message in the middle of a turn (session.steer). Missing from older runners. */
  canSteer?: boolean;
}

/** What became of a message given to a turn that is going (session.steer). */
export type SteerOutcome = "injected" | "idle" | "unsupported";

export type RunnerFrame =
  | {
      t: "hello";
      protocol: number;
      agentId: string;
      runnerPid: number;
      harnessPid: number | null;
      lastSeq: number;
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
