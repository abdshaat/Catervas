import type { AutomaticMessage, AgentEvent, AgentPaths, AgentSpec, HarnessOption, McpServerSpec, ModelSourceKind, RestOutcome, SignInMethod, SteerOutcome } from "@catervas/core";
import type { ContextSummary } from "./context.js";

/**
 * Stands for "the Node.js program" in a launch command. Where that program is
 * differs between this machine and a container, so the runtime fills it in.
 */
export const NODE_COMMAND = "<node>";

/** How to start a harness for one agent. Produced by an adapter, carried out by a runtime. */
export interface LaunchSpec {
  /** A program to run, or NODE_COMMAND. */
  command: string;
  args: string[];
  /** Added on top of the environment the runtime builds for the agent. */
  env: Record<string, string>;
  cwd: string;
  /**
   * Files and folders on this machine that the command refers to. A container
   * is given each of them, read-only, at the same path.
   */
  mounts?: string[];
  /** Folders to put first on the harness's PATH, before the folders the runtime gives it, such as a helper's programs. */
  pathFirst?: string[];
}

/** The real user's environment and home folder, where installed harnesses are looked for. */
export interface HostInfo {
  env: NodeJS.ProcessEnv;
  home: string;
}

/** A harness found on the machine. */
export interface DetectedHarness {
  path: string;
  version: string | null;
}

export interface MaterializeContext {
  agent: AgentSpec;
  paths: AgentPaths;
  catervasHome: string;
  detected: DetectedHarness;
  /**
   * The same places as the harness itself will see them, when that differs from
   * this machine's view: inside a container, the agent's home is /home/agent.
   */
  target?: { home: string; workspace: string; bin: string };
}

/** Everything Catervas knows about one harness. */
/** One of a harness's own text files inside an agent's profile, which a person may read or change. */
export interface HarnessFile {
  id: string;
  /** What to call it, such as "Instructions". */
  label: string;
  /** What the file is for, in a sentence. */
  description: string;
  /** Where it is on this machine. */
  path: string;
  /**
   * "text" is writing, such as instructions. "json", "toml" and "yaml" are
   * settings files: they are shown in a plain editor and checked before they are
   * saved, so a typing mistake cannot stop the harness.
   */
  format: "text" | "json" | "toml" | "yaml";
  /**
   * For a "json" file: the settings the dashboard shows as ordinary controls.
   * The form changes only these keys; every other key in the file is kept.
   */
  form?: FormField[];
}

/** One setting in a settings file, shown as a control in the dashboard. */
export interface FormField {
  /** The top-level key in the file, such as "effortLevel". */
  key: string;
  label: string;
  /** One short line about it. */
  hint?: string;
  /**
   * "toggle" is true or false; "choice" one of a list; "text" a line of text;
   * "pairs" an object of names and text values, such as environment variables.
   */
  kind: "toggle" | "choice" | "text" | "pairs";
  /** For "choice": the values, each with what to call it. */
  choices?: { value: string; label: string }[];
}

/**
 * One kind of key a harness takes, told apart by how the key begins, such as Claude's long-lived sign-in
 * ("sk-ant-oat…") beside its pay-as-you-go key.
 */
export interface HarnessKeyKind {
  prefix: string;
  /** The variable the key goes in. */
  env: string;
  /**
   * Variables set beside this kind of key, in place of the harness's `keyExtraEnv`, such as the variable
   * that names the service this kind of key belongs to.
   */
  extraEnv?: Record<string, string>;
  /**
   * Programs this kind of key needs beside the harness, which Catervas installs in its own folder with
   * `ensureBridge` at the agent's start. The folder of each one's programs goes first on PATH, and `env`, when
   * given, names a variable that is set to the path of its program.
   */
  helpers?: { package: string; version: string; optional?: boolean; setup?: string; env?: string }[];
}

/**
 * How one kind of key or subscription of a workspace's Model center reaches this harness at an agent's start. A key
 * goes in `env`, with `extraEnv` beside it and `helpers` installed as for `HarnessKeyKind`. A sign-in that the
 * harness keeps in a file of its own, such as a ChatGPT plan, names that sign-in in `signIn`: Catervas writes
 * the saved file into the agent's profile and sets the sign-in's own variables.
 */
export type ModelKindLaunch = (
  | { env: string; extraEnv?: Record<string, string>; helpers?: HarnessKeyKind["helpers"] }
  | { signIn: string }
) & {
  /**
   * The models a person can choose for this kind in the chat's model list, the first being the one it starts on
   * when none is chosen. Left out, the kind is listed as one entry, on the harness's own model.
   */
  models?: ModelChoice[];
  /**
   * Kinds whose keys must not be at hand while this kind is in use, because the program would read them in place of
   * this kind's own. Claude Code takes ANTHROPIC_API_KEY before CLAUDE_CODE_OAUTH_TOKEN.
   */
  notWith?: ModelSourceKind[];
  /**
   * How calls of this kind reach the maker through Catervas, so that the agent never holds the real key (owner,
   * 13 December 2026). The agent gets a stand-in key in `env` and Catervas's address in `hostEnv`. Catervas checks
   * the stand-in, puts the real key in the request and passes it on to `upstream`. Left out, the real key goes in `env`.
   */
  proxy?: ModelProxyWay;
};

/** See ModelKindLaunch.proxy. */
export interface ModelProxyWay {
  /** The variable that holds the address the program calls, such as Claude Code's ANTHROPIC_BASE_URL. */
  hostEnv: string;
  /** The maker's own address, which the program's paths are added to, such as https://api.anthropic.com. */
  upstream: string;
  /** Where the key travels in a request: Anthropic's header, a bearer token, or Google's header. */
  auth: "x-api-key" | "bearer" | "x-goog-api-key";
  /** How the stand-in key begins, so that it looks like a key of the kind to the program, such as sk-ant-api03-. */
  keyStart: string;
}

/** One model of a kind of model access, as the chat's model list shows it. */
export interface ModelChoice {
  /** The model's name as the harness takes it, such as claude-sonnet-5-5. */
  value: string;
  /** Its name for people, such as Claude Sonnet 5.5. */
  name: string;
}

export interface HarnessAdapter {
  id: string;
  displayName: string;
  /** One sentence on what the harness is, shown beside its name. */
  description?: string;
  /** The wire protocol the harness speaks once it is running. */
  protocol: "acp";
  /** Not offered to users. Used for the test harness. */
  hidden?: boolean;
  /** Set when agents cannot be created on this harness yet; says why, in plain words. */
  unsupported?: string;
  /** How to install it on this machine when it is not found: a fixed command and the makers' page about it. */
  install?: { command: string; docs: string };
  /** Look for a copy of the harness already installed on this machine. */
  detect(host: HostInfo): Promise<DetectedHarness | null>;
  /** Whether the person is signed in to this harness on this computer. Only yes or no is learned, never who. */
  signedIn?(detected: DetectedHarness, host: HostInfo): Promise<boolean>;
  /** The helper program that connects Catervas to this harness, for a host that fetches it before it is needed. */
  helper?: { package: string; version: string };
  /** The fixed command that brings a copy that is too old for Catervas up to date, or null when it is new enough. */
  update?(detected: DetectedHarness): string | null;
  /**
   * Write the harness's own config for this agent into its profile and say how
   * to launch it.
   */
  materialize(ctx: MaterializeContext): Promise<LaunchSpec>;
  /**
   * The variables that point this harness at an agent's own profile. Used when
   * the harness is run by hand, in the agent's terminal.
   */
  profileEnv?(paths: AgentPaths, detected: DetectedHarness): Record<string, string>;
  /** The folder inside the agent's profile where this harness looks for skills, if it has one. */
  skillsDir?(paths: AgentPaths): string;
  /** Other folders there where it looks for skills, and where Catervas never puts any; the agent may make its own there. */
  moreSkillsDirs?(paths: AgentPaths): string[];
  /** The harness's own instructions and settings files for an agent, for editing in the dashboard. */
  files?(paths: AgentPaths): HarnessFile[];
  /**
   * The folder inside the agent's profile where the harness reads every
   * Markdown file as more instructions, such as Claude Code's `.claude/rules`.
   * A person adds files there, such as RULES.md, from the Customize tab. A
   * harness without such a folder is offered no added files, because nothing
   * would read them.
   */
  extraFilesDir?(paths: AgentPaths): string;
  /**
   * Other variables for other kinds of key, told apart by how the key begins.
   * A long-lived sign-in and a pay-as-you-go key often go in different variables.
   */
  keyEnvFor?: HarnessKeyKind[];
  /**
   * The kinds of the workspace's Model center that this harness can think with, and how each reaches it. An agent
   * whose harness has none of these, or that has a key or sign-in of its own, does not use the Model center.
   */
  modelKinds?: Partial<Record<ModelSourceKind, ModelKindLaunch>>;
  /**
   * The variable that names the model the harness starts on. With it, a model chosen in
   * the chat's model list from the Model center is put there at the start; a choice on another kind of access starts
   * the harness again on that access.
   */
  modelEnv?: string;
  /**
   * The harness's own options that a conversation started on another kind of model access is moved with when it is
   * picked up again, each with the start variable that holds its new value. It is for a harness that keeps the
   * service and the model in each conversation, such as { provider: "SAMPLE_SERVICE", model: "SAMPLE_MODEL" }.
   */
  reopenOptions?: Record<string, string>;
  /**
   * Start variables for an agent whose Model center has another key or subscription to move to at a limit. A
   * harness can wait as long as a refusal's retry-after says before it reports the limit, so that the move would wait
   * as long; such a variable makes it report the refusal at once.
   */
  fallbackEnv?: Record<string, string>;
  /** A sentence telling a person where to get a key for this harness. */
  keyHelp?: string;
  /**
   * Variables set beside a key, such as one that says which service the key is for. A kind of key
   * in `keyEnvFor` with its own `extraEnv` gets those in place of these.
   */
  keyExtraEnv?: Record<string, string>;
  /**
   * The ways to sign in that Catervas offers for this harness, in place of the ones the harness lists itself, such as when
   * the harness lists only a setup in a terminal.
   */
  signIns?: HarnessSignIn[];
  /**
   * Whether this harness is Claude Code, which can sign in to a person's Claude account and use the connectors of
   * that account (`claude auth`). Its agents then have the tab Claude Connectors.
   */
  claudeAccount?: true;
  /**
   * Set where this harness is Codex, which can use the connectors and plugins of a person's ChatGPT account. Its agents
   * then have the tab ChatGPT Connectors. `program` is the start variable that names the program to run, so that
   * Catervas can start it with what the person switched on.
   */
  chatgptAccount?: { program: string };
  /**
   * The harness's own options that the dashboard does not show, such as a choice of service that follows
   * the sign-in instead.
   */
  hideOptions?: string[];
  /** The variable through which this harness accepts a key, for those who use one instead of signing in. */
  keyEnv?: string;
  /**
   * The harness's own option that decides whether it asks before acting, and
   * the choice that makes it ask. Some harnesses decide by themselves unless
   * told otherwise, which would leave an agent set to "ask" never asking.
   * `neverAsks` names the choices of that option in which the harness acts
   * without asking anyone, so the dashboard can warn when one is picked.
   */
  askMode?: { option: string; value: string; neverAsks?: string[] };
  /**
   * The effort levels a job's run can be given, each with its plain name, in
   * order from least to most. The harness must offer the same values in its
   * own option of the kind "thought_level" when a conversation opens. Absent
   * when the harness has no effort to choose: its jobs then run as it is set.
   */
  effort?: { value: string; label: string }[];
  /**
   * How the harness is told that it runs under Catervas. "session": the note goes
   * with every conversation as a system prompt, which the harness must accept
   * when a conversation opens. "instructions" (the default): the note is
   * written at the top of the harness's instructions file at every start.
   */
  briefing?: "session" | "instructions";
  /** What a container needs in order to run this harness. Absent when it cannot run in one. */
  docker?: {
    /** Commands that install the harness into the agent's image. */
    install(version: string | null): string[];
    /** Where the harness's program is inside the image. */
    bin: string;
  };
  /** The user's own existing setup of this harness, which a new agent can be given a copy of. */
  context?: {
    inspect(host: HostInfo): ContextSummary;
    import(host: HostInfo, paths: AgentPaths): void;
  };
}

export type EmitFn = (sessionId: string | null, event: AgentEvent) => void;

/** Serves the agent's connectors that are programs on the computer, one place for all conversations (the runner's connector host). */
export interface ConnectorServing {
  /**
   * The programs that the agent added to its harness itself, as the harness reaches them there. The harness takes one
   * given with a conversation in place of its own of the same name. `taken` names what the conversation has already.
   */
  programs(taken: string[]): McpServerSpec[];
  /** A conversation was closed: its connectors' programs stop. */
  endConversation(conversation: string): void;
  /** Whether a connector's program that the conversation used still runs, such as an open browser. */
  holds(conversation: string): boolean;
}

/** A live conversation channel to a running harness. Lives inside the runner. */
export interface HarnessConnection {
  /** Perform the opening handshake. */
  start(): Promise<void>;
  /**
   * Open a conversation, apply the agent's chosen harness options to it, and
   * report the options the harness offers.
   */
  newSession(
    cwd: string,
    settings: Record<string, string>,
    /** Catervas's own id for the conversation, given to Catervas's own tools in place of `CONVERSATION_PLACEHOLDER`. */
    conversation?: string,
  ): Promise<{ sessionId: string; options: HarnessOption[] }>;
  /** Whether the harness can pick up a conversation from before it was restarted. */
  canResume(): boolean;
  /** Pick such a conversation up again, and apply the agent's chosen options to it. */
  loadSession(
    sessionId: string,
    cwd: string,
    settings: Record<string, string>,
    conversation?: string,
    /** Options given even a value the harness does not list, such as the model of a conversation moved to another service. */
    force?: readonly string[],
    /** Whether Catervas saved a title of the harness's own making for it, a `title.update` with `own`. */
    titled?: boolean,
  ): Promise<{ sessionId: string; options: HarnessOption[]; /** Whether it has such a title, and Catervas did not say so. */ ownTitle?: true }>;
  /** Change one option in an open conversation, from its next message on. */
  setOption(sessionId: string, configId: string, value: string): Promise<HarnessOption[]>;
  /** Resolves when the turn has ended, however it ended. */
  prompt(sessionId: string, text: string, automatic?: AutomaticMessage): Promise<void>;
  /** Whether the harness can read a message in the middle of a turn. */
  canSteer(): boolean;
  /**
   * Give the turn that is going in a conversation a message, which the harness reads at its next pause and works
   * on without stopping. "idle" means no turn was going and nothing was sent.
   */
  steer(sessionId: string, text: string): Promise<SteerOutcome>;
  cancel(sessionId: string): void;
  /** Whether the harness can close a conversation that it can pick up again later. */
  canRest(): boolean;
  /**
   * Close a conversation in which nothing goes on, so that its programs stop and give their memory back. It is picked
   * up again as after a restart. "busy" means something still goes on in it, and nothing was closed.
   */
  rest(sessionId: string, gently?: boolean): Promise<RestOutcome>;
  /** Answer a pending permission request. Returns false if it is not pending. */
  resolvePermission(id: string, optionId: string | null): boolean;
  pendingPermissions(): string[];
  /** The ways the harness offers to sign in to the account behind it. */
  signInMethods(): SignInMethod[];
  /** Sign in by one of those ways. Resolves once the harness says it is done. */
  /** Sign in by one of the harness's ways, or, with `request`, by sending the harness that request of its own. */
  signIn(methodId: string, request?: { method: string; params: Record<string, unknown> }): Promise<void>;
  close(reason: string): void;
}

/**
 * A way to sign a harness in that Catervas offers itself. "harness": Catervas sends the harness one request and the
 * harness runs the sign-in, opening a browser through the program in the BROWSER variable, which Catervas sets so
 * that the sign-in page reaches the dashboard. "openrouter": Catervas runs OpenRouter's own sign-in and saves the key
 * it gives as an account of this harness, which goes in through `keyEnv`.
 */
export type HarnessSignIn =
  | {
      id: string;
      name: string;
      description: string;
      via: "harness";
      /** The request, and its parameters, that make the harness run the sign-in. */
      request: { method: string; params: Record<string, unknown> };
      /** The only address the sign-in page may have, so that nothing else is shown to the person as a sign-in. */
      pageOrigin: string;
      /** A file inside the agent's profile ({{profile}}) that exists while the harness is signed in this way. */
      signedInFile: string;
      /** Variables set at start while that file exists and no key is given, such as the service to use. */
      env: Record<string, string>;
      /** A fixed port on the agent's own computer that the sign-in waits on, so that only one runs at a time. */
      port?: number;
    }
  | { id: string; name: string; description: string; via: "openrouter" };

