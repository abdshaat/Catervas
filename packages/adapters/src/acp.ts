import type { Readable, Writable } from "node:stream";
import {
  CONVERSATION_PLACEHOLDER,
  isCommandText,
  onLines,
  withAutomaticModel,
  writeLine,
  type AutomaticMessage, type AgentEvent,
  type HarnessOption,
  type LiveConfig,
  type McpServerSpec,
  type SignInMethod,
  type SlashCommand,
  type RestOutcome,
  type SteerOutcome,
  type ToolKind,
} from "@catervas/core";
import type { ConnectorServing, EmitFn, HarnessConnection } from "./types.js";
import { LEFT_MS, WaitingTracker } from "./waiting.js";

/**
 * A client for the Agent Client Protocol, version 1: JSON-RPC messages, one per
 * line, over the harness's standard input and output. It turns what the harness
 * says into AgentEvents.
 */

type RpcId = number | string;

interface RpcMessage {
  jsonrpc?: string;
  id?: RpcId | null;
  method?: string;
  params?: any;
  result?: any;
  error?: { code?: number; message?: string };
}

interface PendingPermission {
  rpcId: RpcId;
  sessionId: string | null;
}

/** A piece of text at least this long is a whole answer, and not one of the short pieces a reply is written in. */
const WHOLE_ANSWER = 80;

const TOOL_KINDS = new Set<string>([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
]);

function toolKind(kind: unknown): ToolKind {
  return typeof kind === "string" && TOOL_KINDS.has(kind) ? (kind as ToolKind) : "other";
}

/** The marks under which codex-acp 2.6.0 sends a piece of what a running command prints or reads. Catervas shows none of them. */
const OUTPUT_PIECES = new Set(["terminal_output", "terminal_output_delta", "terminal_input", "mcp_output_delta"]);

/** The fields of an update that carries such a piece and nothing else. */
const PIECE_FIELDS = new Set(["sessionUpdate", "toolCallId", "status", "_meta"]);

/**
 * How long a call may print before one piece is passed on again, in milliseconds. A command can go on after its reply,
 * and Catervas closes a thread that sends nothing for a while: these events keep it open, as every piece did before.
 */
const PIECE_EVERY_MS = 5_000;

/**
 * Antigravity CLI starts a turn by itself when a command of an earlier turn ended, and sends no sign that the turn
 * is over (1.6.5: `tool_call_update` with `completed`, then `agent_message_chunk`, then nothing). Such a turn counts
 * as over when the program did nothing more for this long. While the mark stays, a restart tells the thread to carry
 * on with what it waited for, so the time is short.
 */
const OWN_TURN_QUIET_MS = 10_000;

/**
 * How long Antigravity CLI gets for the first words of such a turn, from the end of the command. It covers the
 * model's wait, because closing the conversation in that wait would cancel the turn.
 */
const OWN_TURN_STARTS_MS = 30_000;

/** How many tool calls' statuses are remembered, for updates that leave the status out. */
const STATUSES_KEPT = 1000;

function toolStatus(status: unknown): "running" | "ok" | "failed" {
  if (status === "completed") return "ok";
  if (status === "failed") return "failed";
  return "running";
}

function stopReason(reason: unknown): "done" | "cancelled" | "error" | "limit" {
  switch (reason) {
    case "end_turn":
      return "done";
    case "cancelled":
      return "cancelled";
    case "max_tokens":
    case "max_turn_requests":
      return "limit";
    default:
      return "error";
  }
}

function contentText(content: any): string | null {
  if (content && content.type === "text" && typeof content.text === "string") {
    return content.text;
  }
  return null;
}

/**
 * Read the options a harness reports, keeping the ones that are a choice from a list.
 */
function readOptions(raw: unknown): HarnessOption[] {
  if (!Array.isArray(raw)) return [];
  const options: HarnessOption[] = [];
  for (const entry of raw) {
    if (!entry || entry.type !== "select" || typeof entry.id !== "string") continue;
    // Choices may come as a flat list or in named groups.
    const flat = (Array.isArray(entry.options) ? entry.options : []).flatMap((item: any) =>
      Array.isArray(item?.options) ? item.options : [item],
    );
    const current = String(entry.currentValue ?? "");
    const choices = flat
      .filter((item: any) => item && typeof item.value === "string")
      .map((item: any) => ({
        value: item.value as string,
        name: String(item.name ?? item.value),
        description: typeof item.description === "string" ? item.description : null,
      }));
    if (choices.length === 0) continue;
    options.push(withAutomaticModel({
      id: entry.id,
      name: String(entry.name ?? entry.id),
      description: typeof entry.description === "string" ? entry.description : null,
      category: typeof entry.category === "string" ? entry.category : null,
      value: current,
      choices,
    }));
  }
  return options;
}

/** Read the commands a harness lists, keeping the ones that have a name. */
export function readCommands(raw: unknown): SlashCommand[] {
  if (!Array.isArray(raw)) return [];
  const commands: SlashCommand[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry.name !== "string") continue;
    const name = entry.name.replace(/^\//, "").trim();
    if (name === "") continue;
    const hint = typeof entry.input?.hint === "string" && entry.input.hint !== "" ? entry.input.hint : null;
    commands.push({
      name,
      description: typeof entry.description === "string" ? entry.description : "",
      hint,
    });
  }
  return commands;
}

/** The harness itself answered a request by refusing it, as opposed to the request failing on the way. */
export class HarnessRefusal extends Error {}

/** Claude Code's own words when a plan's limit refuses a call: "You've hit your 5-hour limit · resets 4pm". */
const LIMIT_WORDS = /^\s*You['’]ve hit your (?:[\w'-]+ ){0,3}limit\b/i;

/** How a harness says that it no longer holds a conversation. claude-agent-acp says "Resource not found". */
const FORGOTTEN = /^(Resource|Session) not found\b/i;

export class AcpConnection implements HarnessConnection {
  private nextId = 1;
  private nextPermission = 1;
  private closed = false;
  private supportsHttpMcp = false;
  /** Whether the harness accepts a system prompt when a conversation opens. */
  private supportsSystemPrompt = false;
  /** Whether the harness can pick up a conversation from before it was restarted. */
  private canLoad = false;
  /** Whether the harness can also pick one up without playing it back, with the request `session/resume`. */
  private resuming = false;
  /**
   * Conversations that this connection saw from their start, or from their playback on, with no task list in them.
   * Claude Code's helper (claude-agent-acp 0.116.0) keeps the task list of a conversation in its memory and builds it
   * again only from the playback: without it, a later change of one task sends a list without the others.
   */
  private readonly withoutTasks = new Set<string>();
  /**
   * Conversations of Codex that have a title of its own making. Its helper (codex-acp 2.6.0) makes the title after a whole
   * reply, but never in a conversation that was picked up without its playback, so one that waits for its title is loaded.
   */
  private readonly titled = new Set<string>();
  /** The start of the last message sent in each conversation. Until Codex made a title, its helper gives this as one. */
  private readonly lastAsked = new Map<string, string>();
  /** The title given at the start of a playback, until the first message played back shows whether it only repeats that. */
  private readonly playedTitle = new Map<string, string>();
  /** Conversations being picked up again right now, whose playback is not recorded. */
  private readonly replaying = new Set<string>();
  /** How each conversation was opened or picked up, to pick it up again after the harness forgot it. */
  private readonly opened = new Map<
    string,
    { cwd: string; settings: Record<string, string>; conversation?: string; /** The configuration it was given. */ hash: string }
  >();
  /** The mark of the configuration that conversations are given now. See `configure`. */
  private configHash = "";
  /** The options each conversation was last known to have. */
  private readonly known = new Map<string, HarnessOption[]>();
  private methods: SignInMethod[] = [];
  private readonly pending = new Map<
    RpcId,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >();
  private readonly permissions = new Map<string, PendingPermission>();
  /** Conversations in which a message from Catervas is being answered now. */
  private readonly prompting = new Set<string>();
  /**
   * The conversations whose turn began with a command and has said nothing yet but, at most, one whole answer. Claude
   * Code's bridge (claude-agent-acp 0.116.0) sends the answer of a command such as /context two times, one after the
   * other, and the second, which differs only in the empty lines at its end, must not show. Any other step of the turn
   * ends the watch.
   */
  private readonly commandAnswers = new Map<string, string | null>();
  /** What each conversation still waits on once its reply has ended. */
  private readonly waiting: WaitingTracker;
  /**
   * Whether the harness takes a message in the middle of a turn, with the request `_session/steering`, which
   * claude-agent-acp 0.102.0 and codex-acp 2.6.0 offer and announce at the handshake.
   */
  private steering = false;
  /** Whether the harness can close one conversation and give its memory back. */
  private closing = false;
  /** Schedules a conversation set inside the program, which live only while the conversation is open. */
  private readonly schedules = new Map<string, Set<string>>();

  constructor(
    input: Readable,
    private readonly output: Writable,
    private readonly emit: EmitFn,
    private readonly harnessId: string,
    /** Catervas's own tools for the agent, handed to the harness when a conversation opens. */
    private mcpServers: McpServerSpec[] = [],
    /** The note that tells the harness it runs under Catervas, added to its own system prompt. */
    private systemPrompt?: string,
    /** The folder where the harness keeps its records of conversations, to learn when what they wait on has ended. */
    recordsDir: string | null = null,
    /** Settings of the program itself, which its helper joins to those in its settings files. */
    private programSettings?: Record<string, unknown>,
    /** Connections of the person's own account with the program's maker, which only the program itself can make. */
    private programServers: Record<string, unknown> = {},
    /** Where connectors that are programs on the computer are served from, for a harness that takes them over HTTP. */
    private readonly connectors: ConnectorServing | null = null,
    /** For how long the first conversation after a start stays the only one, in milliseconds. Asked when it opens. */
    private readonly firstAlone: () => number = () => 0,
  ) {
    this.waiting = new WaitingTracker((sessionId, items, unfinished) => this.emit(sessionId, { type: "waiting.update", items, ...(unfinished && { unfinished }) }), recordsDir);
    onLines(input, (line) => this.onLine(line));
  }

  async start(): Promise<void> {
    const result = await this.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        ...(this.harnessId === "codex" && { session: { notices: {} } }),
      },
      clientInfo: { name: "catervas", version: "0.0.0" },
    });
    this.supportsHttpMcp = result?.agentCapabilities?.mcpCapabilities?.http === true;
    this.canLoad = result?.agentCapabilities?.loadSession === true;
    this.steering = result?._meta?.steering?.supported === true;
    const sessionCapabilities = result?.agentCapabilities?.sessionCapabilities;
    this.closing = typeof sessionCapabilities?.close === "object" && sessionCapabilities.close !== null;
    this.resuming = typeof sessionCapabilities?.resume === "object" && sessionCapabilities.resume !== null;
    this.supportsSystemPrompt =
      typeof sessionCapabilities === "object" && sessionCapabilities !== null && "systemPrompt" in sessionCapabilities;
    const methods = Array.isArray(result?.authMethods) ? result.authMethods : [];
    if (this.harnessId === "gemini") {
      if (!methods.some((method: any) => method?.id === "gemini-api-key")) {
        throw new Error("Update Antigravity CLI to a version that supports Gemini API keys over ACP.");
      }
      // Never offer a personal account or let the daemon retry a rejected key with another method.
      await this.request("authenticate", { methodId: "gemini-api-key" });
      return;
    }
    this.methods = methods
      .filter((method: any) => method && typeof method.id === "string")
      .map((method: any) => ({
        id: method.id as string,
        name: String(method.name ?? method.id),
        description: typeof method.description === "string" ? method.description : null,
        // A setup the harness runs in a terminal names what to add to its own command.
        ...(method.type === "terminal" && {
          terminal: (Array.isArray(method.args) ? method.args : []).filter(
            (arg: unknown): arg is string => typeof arg === "string",
          ),
        }),
      }));
  }

  signInMethods(): SignInMethod[] {
    return this.methods;
  }

  async signIn(methodId: string): Promise<void> {
    if (this.harnessId === "gemini") throw new Error("Use the Gemini API key in the Model center.");
    await this.request("authenticate", { methodId });
  }

  canResume(): boolean {
    return this.canLoad;
  }

  /**
   * Catervas's own tools, less those the harness has no way to reach, as one conversation is given them: a
   * header that stands for the conversation carries `conversation`, Catervas's own id for it, or is left out.
   */
  private usableServers(conversation: string | undefined): McpServerSpec[] {
    // A harness that cannot reach servers over the network is not given any.
    const own = this.supportsHttpMcp && this.connectors ? this.connectors.programs(this.mcpServers.map((server) => server.name)) : [];
    return [...this.mcpServers, ...own]
      .filter((server) => !("type" in server) || this.supportsHttpMcp)
      .map((server) => {
        if (!("type" in server) || !server.headers.some((header) => header.value === CONVERSATION_PLACEHOLDER)) return server;
        const headers = server.headers.flatMap((header) =>
          header.value !== CONVERSATION_PLACEHOLDER ? [header] : conversation ? [{ name: header.name, value: conversation }] : [],
        );
        return { ...server, headers };
      });
  }

  /**
   * The system prompt to send when a conversation opens or is picked up again,
   * added after the harness's own. Only a harness that says it accepts one is sent one.
   */
  private systemPromptParams(): { systemPrompt?: { mode: "append"; content: { type: "text"; text: string }[] } } {
    if (!this.supportsSystemPrompt || !this.systemPrompt) return {};
    return { systemPrompt: { mode: "append", content: [{ type: "text", text: this.systemPrompt }] } };
  }

  /**
   * Claude Code's helper passes on what a subagent says only when asked to, with the session option
   * `forwardSubagentText` (claude-agent-acp 0.102.0). Without it the person sees a subagent's steps and never its words.
   * Each piece comes marked with the subagent's Agent call, so it is kept out of the main reply.
   * The session option `settings` carries what Catervas sets for this agent, so that nothing is written into the
   * program's own settings file, and `mcpServers` the connections of the person's Claude account that are on for it.
   * The model of the conversation is one of these settings (see `modelToOpenOn`).
   */
  private claudeCodeParams(settings: Record<string, string> = {}): { _meta?: { claudeCode: { options: Record<string, unknown> } } } {
    const model = this.modelToOpenOn(settings);
    const options = {
      ...(this.harnessId === "claude-code" && { forwardSubagentText: true }),
      ...((this.programSettings || model !== undefined) && { settings: { ...this.programSettings, ...(model !== undefined && { model }) } }),
      ...(Object.keys(this.programServers).length > 0 && { mcpServers: this.programServers }),
    };
    return Object.keys(options).length > 0 ? { _meta: { claudeCode: { options } } } : {};
  }

  /** The models that the program listed in this run. Only one of them can be part of the opening of a conversation. */
  private readonly listedModels = new Set<string>();

  private noteListedModels(options: readonly HarnessOption[]): void {
    for (const option of options) {
      if (option.id === "model" || option.category === "model") for (const choice of option.choices) this.listedModels.add(choice.value);
    }
  }

  /** Whether the program reads the model of a conversation from the settings of its opening: Claude Code and its like. */
  private opensOnModel(): boolean {
    return this.harnessId === "claude-code" || this.programSettings !== undefined;
  }

  /**
   * The model that a conversation of Claude Code is opened or picked up on, as a setting of that conversation alone.
   * Without it the conversation begins on the start model of the program, which follows the account and can change
   * from one day to the next, and it gets its own model only with a later command (owner's report of 24 December
   * 2026: Fable answered in threads that showed Opus). Measured on 30 December 2026 with claude-agent-acp 0.116.0:
   * with this setting the first request already names the model, and a conversation that is picked up again comes
   * back on it. The bridge takes any name without a word, so only a name that the program itself listed in this run
   * is given. The first conversation of a run gets its model with the command alone, and `applySettings` still asks
   * the program to confirm the model of every conversation.
   */
  private modelToOpenOn(settings: Record<string, string>): string | undefined {
    if (!this.opensOnModel()) return undefined;
    const model = settings.model;
    return model !== undefined && model !== "default" && this.listedModels.has(model) ? model : undefined;
  }

  /** The first conversation after the start: true once the others may open, false when it did not open. */
  private first: Promise<boolean> | null = null;

  /**
   * Codex starts the agent's connectors for each conversation, until it has learned their tools from one of them. After
   * that a conversation starts a connector only when it calls it. Measured on 25 December 2026 with Codex 0.180.0 and
   * three connectors: 41 conversations opened together took 7.7 GB, and with the first one a second ahead 0.5 GB.
   */
  private async inTurn<T>(open: () => Promise<T>): Promise<T> {
    while (this.first) if (await this.first) return open();
    const alone = this.firstAlone();
    if (alone <= 0) return open();
    const opened = open();
    this.first = opened.then(
      () => new Promise<boolean>((resolve) => setTimeout(resolve, alone, true).unref()),
      () => {
        this.first = null;
        return false;
      },
    );
    return opened;
  }

  /** Open a conversation. */
  async newSession(
    cwd: string,
    settings: Record<string, string>,
    conversation?: string,
  ): Promise<{ sessionId: string; options: HarnessOption[] }> {
    // The configuration can change while the opening waits for its turn. The mark is that of the values that were sent.
    let hash = this.configHash;
    const result = await this.inTurn(() => {
      hash = this.configHash;
      return this.request("session/new", {
        cwd,
        mcpServers: this.usableServers(conversation),
        ...this.systemPromptParams(),
        ...this.claudeCodeParams(settings),
      });
    });
    if (!result || typeof result.sessionId !== "string") {
      throw new Error("The harness did not return a session id.");
    }
    const sessionId: string = result.sessionId;
    this.withoutTasks.add(sessionId);
    this.opened.set(sessionId, { cwd, settings, hash, ...(conversation !== undefined && { conversation }) });
    const options = await this.applySettings(sessionId, result.configOptions, settings);
    this.dropUnofferedModel(sessionId, options);
    return { sessionId, options: this.remember(sessionId, options) };
  }

  /**
   * A model that the program did not offer when the conversation opened is not owed when the conversation is picked
   * up again. The model that a thread starts on comes from the list that the agent last showed, and the program can
   * list other models now. The conversation never was on such a model, so a pick-up must not wait for it.
   */
  private dropUnofferedModel(sessionId: string, options: readonly HarnessOption[]): void {
    const opened = this.opened.get(sessionId);
    const model = options.find((option) => option.id === "model" || option.category === "model");
    if (!opened || !model || !this.opensOnModel()) return;
    const wanted = opened.settings[model.id];
    if (wanted === undefined || wanted === "default" || model.choices.some((choice) => choice.value === wanted)) return;
    const { [model.id]: _unoffered, ...kept } = opened.settings;
    opened.settings = kept;
  }

  /**
   * Pick up a conversation the harness still holds from before it rested or was
   * restarted. While it loads, the harness plays the whole conversation back;
   * that is already in the agent's history, so it is not recorded a second time.
   * Where nothing is lost without the playback, the harness is asked for none.
   * `titled` says that Catervas knows of a title of the program's own making for it. The answer's `ownTitle` tells
   * Catervas of one that it did not know of. An event sent during the load could not: it comes before Catervas knows
   * which of its threads this is.
   */
  async loadSession(
    sessionId: string,
    cwd: string,
    settings: Record<string, string>,
    conversation?: string,
    titled = false,
  ): Promise<{ sessionId: string; options: HarnessOption[]; ownTitle?: true }> {
    if (titled) this.titled.add(sessionId);
    if (!this.canLoad) throw new HarnessRefusal("This harness cannot pick a conversation up again.");
    await this.goingToClose.get(sessionId)?.catch(() => undefined);
    this.settling.add(sessionId);
    this.owedMode.delete(sessionId);
    try {
      return await this.load(sessionId, cwd, settings, conversation, titled);
    } finally {
      this.settling.delete(sessionId);
    }
  }

  /** The conversations that are being picked up now, whose options are not settled yet. */
  private readonly settling = new Set<string>();

  private async load(sessionId: string, cwd: string, settings: Record<string, string>, conversation: string | undefined, titled: boolean): Promise<{ sessionId: string; options: HarnessOption[]; ownTitle?: true }> {
    this.replaying.add(sessionId);
    let result: any;
    let hash = this.configHash;
    try {
      result = await this.inTurn(async () => {
        hash = this.configHash;
        const params = {
          sessionId,
          cwd,
          mcpServers: this.usableServers(conversation),
          ...this.systemPromptParams(),
          ...this.claudeCodeParams(settings),
        };
        if (this.needsNoPlayback(sessionId)) {
          const resumed = await this.request("session/resume", params).catch(() => null);
          if (Array.isArray(resumed?.configOptions)) return resumed;
        }
        this.withoutTasks.add(sessionId);
        return this.request("session/load", params).catch((error) => {
          this.withoutTasks.delete(sessionId);
          throw error;
        });
      });
    } finally {
      this.replaying.delete(sessionId);
      this.playedTitle.delete(sessionId);
    }
    this.opened.set(sessionId, { cwd, settings, hash, ...(conversation !== undefined && { conversation }) });
    return {
      sessionId,
      options: this.remember(sessionId, await this.applySettings(sessionId, result?.configOptions, settings)),
      ...(!titled && this.titled.has(sessionId) && { ownTitle: true as const }),
    };
  }

  /** Whether a conversation can be picked up without its playback. Only for the helpers whose code was read for this. */
  private needsNoPlayback(sessionId: string): boolean {
    if (!this.resuming) return false;
    if (this.harnessId === "codex") return this.titled.has(sessionId);
    // Antigravity CLI 1.6.5 keeps the history, the model and the effort of a conversation that it resumes, and answers
    // in 3 to 5 ms (measured on 31 December 2026). Its mode returns to the default, and is sent again like every choice
    // of the thread. Catervas reads nothing from its playback. A resume that fails is followed by `session/load`.
    if (this.harnessId === "gemini") return true;
    return this.harnessId === "claude-code" && this.withoutTasks.has(sessionId);
  }

  /** Whether a title that Codex gives is of its own making, and not the start of the person's message. Unsure is no. */
  private ownTitle(sessionId: string | null, title: string): boolean {
    if (this.harnessId !== "codex" || sessionId === null) return false;
    if (this.replaying.has(sessionId)) {
      this.playedTitle.set(sessionId, title);
      return false;
    }
    const asked = this.lastAsked.get(sessionId);
    if (asked === undefined || repeats(title, asked)) return false;
    this.titled.add(sessionId);
    return true;
  }

  /** Compare the title given at the start of a playback with the message that follows it, which must be the first one. */
  private comparePlayedTitle(sessionId: string, update: any): void {
    const title = this.playedTitle.get(sessionId);
    if (title === undefined) return;
    this.playedTitle.delete(sessionId);
    const first = update.sessionUpdate === "user_message_chunk" ? contentText(update.content) : null;
    if (first !== null && !repeats(title, first)) this.titled.add(sessionId);
  }

  /** Apply the same Gemini restriction to new, restored and asynchronously updated model lists. */
  private options(raw: unknown): HarnessOption[] {
    const options = readOptions(raw);
    if (this.harnessId !== "gemini") return options;
    for (const option of options) {
      if (option.id === "thought_level") option.category = "thought_level";
      if (option.id !== "model" && option.category !== "model") continue;
      option.category = "model";
      option.choices = option.choices.filter(({ value }) => /^(?:models\/)?gemini[-.\d]/i.test(value));
    }
    return options;
  }

  private checkModel(options: HarnessOption[], wanted?: string): void {
    if (this.harnessId !== "gemini") return;
    const model = options.find(option => option.id === "model");
    if (!model || !model.choices.some(choice => choice.value === (wanted ?? model.value))) {
      throw new Error("This Gemini model is unavailable. Choose another Gemini model in the thread.");
    }
  }

  // Codex offers only named models. Automatic means the model Codex supplied at open or resume.
  // Keep this per session and translate only at the protocol boundary.
  private readonly openingModel = new Map<string, string>();

  private modelValue(sessionId: string, id: string, value: string): string {
    return id === "model" && value === "default" ? this.openingModel.get(sessionId) ?? value : value;
  }

  private withOpeningChoice(sessionId: string, options: HarnessOption[], wanted?: string): HarnessOption[] {
    const opening = this.openingModel.get(sessionId);
    if (!opening) return options;
    return options.map(option => option.id !== "model" ? option : {
      ...option,
      value: wanted === "default" && option.value === opening ? "default" : option.value,
      choices: [
        { value: "default", name: "Default (automatic)", description: "Use the model that Codex chose when this thread opened." },
        ...option.choices.filter(choice => choice.value !== "default"),
      ],
    });
  }

  /** Apply the agent's chosen options to a conversation, and report the options as they then are. */
  private async applySettings(
    sessionId: string,
    reported: unknown,
    settings: Record<string, string>,
  ): Promise<HarnessOption[]> {
    let options = this.options(reported);
    this.noteListedModels(options);
    this.checkModel(options, settings.model);
    if (this.harnessId === "codex") {
      const model = options.find(option => option.id === "model");
      this.openingModel.delete(sessionId);
      if (model?.value && !model.choices.some(choice => choice.value === "default")) {
        this.openingModel.set(sessionId, model.value);
      }
    }
    // Apply the agent's chosen options where the harness offers that choice. Each option is read again from the
    // latest list, because one choice can change another's, such as the effort levels, which follow the model.
    for (const id of options.map((each) => each.id)) {
      const option = options.find((each) => each.id === id);
      if (!option) continue;
      const saved = settings[option.id];
      const wanted = saved === undefined ? undefined : this.modelValue(sessionId, option.id, saved);
      const model = option.category === "model" || option.id === "model";
      if (wanted === undefined || (!model && wanted === option.value)) continue;
      if (!option.choices.some((choice) => choice.value === wanted)) continue;
      try {
        const changed = await this.request("session/set_config_option", {
          sessionId,
          configId: option.id,
          value: wanted,
        });
        const updated = this.options(changed?.configOptions);
        if (updated.length > 0) options = updated;
      } catch (error) {
        this.emit(sessionId, {
          type: "error",
          message: `The setting "${option.name}" could not be applied: ${(error as Error).message}`,
        });
      }
    }
    this.checkModel(options);
    if (this.harnessId === "gemini" && settings.model && !options.some(o => o.id === "model" && o.value === settings.model)) {
      throw new Error("Antigravity CLI did not confirm the selected Gemini model.");
    }
    return this.withOpeningChoice(sessionId, options, settings.model ?? "default");
  }

  /** Change one option in an open conversation, and report the options as they then are. */
  async setOption(sessionId: string, configId: string, value: string): Promise<HarnessOption[]> {
    if (this.harnessId === "gemini") {
      const option = this.known.get(sessionId)?.find(each => each.id === configId);
      if (!option?.choices.some(choice => choice.value === value)) throw new Error("Choose an available Gemini option.");
    }
    // The program checks the model before a message, so it can be the first to say that it forgot the conversation.
    const changed = await this.orPickUp(sessionId, "", () => this.request("session/set_config_option", {
      sessionId, configId, value: this.modelValue(sessionId, configId, value),
    }));
    // Read after the request: a pick-up on the way made a new record of the opening, and the choice belongs in that one.
    const opened = this.opened.get(sessionId);
    const wanted = configId === "model" ? value : opened?.settings.model ?? "default";
    const options = this.withOpeningChoice(sessionId, this.options(changed?.configOptions), wanted);
    if (this.harnessId === "gemini") {
      this.known.set(sessionId, options);
      this.checkModel(options);
    }
    if (opened && options.some(option => option.id === configId && option.value === value)) {
      opened.settings = { ...opened.settings, [configId]: value };
      if (this.owedMode.get(sessionId)?.id === configId) this.owedMode.delete(sessionId);
    }
    return this.remember(sessionId, options);
  }

  /** Keep the options a conversation was last known to have, so a change the harness makes itself can be told apart. */
  private remember(sessionId: string, options: HarnessOption[]): HarnessOption[] {
    if (options.length > 0) this.known.set(sessionId, options);
    return options;
  }

  /**
   * The harness changed an option by itself, such as leaving plan mode once a
   * plan was approved. Claude Code and Codex report it twice, once as the new
   * mode and once as the whole list, so it is passed on only when it changes something.
   */
  private optionsChanged(sessionId: string | null, update: any): void {
    // While a conversation opens, the program starts in a mode of its own and gets the thread's after that. The first
    // one is nobody's choice, and the answer to the load says how it ended.
    if (sessionId === null || this.settling.has(sessionId)) return;
    const before = this.known.get(sessionId) ?? [];
    let after: HarnessOption[];
    if (update.sessionUpdate === "config_option_update") {
      after = this.withOpeningChoice(sessionId, this.options(update.configOptions), this.opened.get(sessionId)?.settings.model ?? "default");
    } else {
      const mode = typeof update.currentModeId === "string" ? update.currentModeId : null;
      if (mode === null) return;
      after = before.map((option) =>
        option.category === "mode" && option.choices.some((choice) => choice.value === mode)
          ? { ...option, value: mode }
          : option,
      );
    }
    if ((after.length === 0 && this.harnessId !== "gemini") || JSON.stringify(after) === JSON.stringify(before)) return;
    this.known.set(sessionId, after);
    this.emit(sessionId, { type: "options.update", options: after });
  }

  async prompt(sessionId: string, text: string, automatic?: AutomaticMessage): Promise<void> {
    this.emit(sessionId, { type: "message.delta", role: "user", text, ...(automatic && { automatic }) });
    this.emit(sessionId, { type: "turn.start" });
    this.prompting.add(sessionId);
    if (this.harnessId === "codex") this.lastAsked.set(sessionId, oneLine(text).slice(0, 300));
    this.ownTurns.delete(sessionId);
    if (isCommandText(text)) this.commandAnswers.set(sessionId, null);
    try {
      this.checkModel(this.known.get(sessionId) ?? []);
      const result = await this.promptOrPickUp(sessionId, text);
      this.prompting.delete(sessionId);
      this.waiting.cycleEnded(sessionId);
      // A turn Catervas ended because the usage limit refused it ends as a failure, not as the person's own stop.
      const limited = this.limited.delete(sessionId);
      this.emit(sessionId, { type: "turn.end", reason: limited ? "error" : stopReason(result?.stopReason) });
    } catch (error) {
      this.prompting.delete(sessionId);
      // The limit was already said; Claude Code's own words for the same refusal would say it twice.
      const limited = this.limited.delete(sessionId);
      this.waiting.cycleEnded(sessionId);
      if (!limited) this.emit(sessionId, { type: "error", message: (error as Error).message });
      this.emit(sessionId, { type: "turn.end", reason: "error" });
    } finally {
      this.commandAnswers.delete(sessionId);
    }
  }

  /**
   * Send a message. A harness that no longer holds the conversation, as when the program behind it died while the
   * harness itself kept running, answers "Resource not found" (found on 25 November 2026, when the system stopped
   * four Claude Code programs at once and every later message to their conversations was refused). The
   * conversation is then picked up again from its record, the chat is told it was cut off, and the message is sent
   * again, once.
   */
  private async promptOrPickUp(sessionId: string, text: string): Promise<any> {
    const owed = this.owedMode.get(sessionId);
    if (owed) this.checkOwedMode(sessionId, await this.setOption(sessionId, owed.id, owed.value));
    return this.orPickUp(sessionId, " and sent your message again", () =>
      this.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }));
  }

  /** The mode that a conversation has to be in again, from when its program forgot it until the program says so. */
  private readonly owedMode = new Map<string, { id: string; value: string }>();

  private checkOwedMode(sessionId: string, options: readonly HarnessOption[]): void {
    const owed = this.owedMode.get(sessionId);
    if (owed && !options.some((option) => option.id === owed.id && option.value === owed.value)) {
      throw new Error("The program did not confirm the mode of this thread.");
    }
    this.owedMode.delete(sessionId);
  }

  private async orPickUp(sessionId: string, then: string, send: () => Promise<any>): Promise<any> {
    try {
      return await send();
    } catch (error) {
      const opened = this.opened.get(sessionId);
      if (!this.canLoad || !opened || !FORGOTTEN.test((error as Error).message)) throw error;
      try {
        const model = this.known.get(sessionId)?.find(option => option.category === "model" || option.id === "model");
        // In the mode it was in, which the program can have changed since it opened. In another one, the message could
        // do without a question what the person wants to be asked about.
        const mode = this.owedMode.get(sessionId) ?? this.known.get(sessionId)?.find((option) => option.category === "mode");
        const settings = { ...opened.settings, ...(mode && { [mode.id]: mode.value }) };
        const loaded = await this.loadSession(sessionId, opened.cwd, settings, opened.conversation);
        // What the program had left running went with the conversation that it lost.
        this.commandsGoing.delete(sessionId);
        if (mode) this.owedMode.set(sessionId, { id: mode.id, value: mode.value });
        this.checkOwedMode(sessionId, loaded.options);
        if (model && opened.settings[model.id] && !loaded.options.some(option =>
          option.id === model.id && option.value === opened.settings[model.id])) {
          throw new Error("The program did not confirm the selected model.");
        }
      } catch (loadError) {
        throw new Error(`This conversation was cut off, because the program behind it stopped, and it could not be picked up again: ${(loadError as Error).message}. Start a new conversation.`);
      }
      this.emit(sessionId, {
        type: "error",
        message: `This conversation was cut off, because the program behind it stopped. Catervas picked it up again from its record${then}. Anything it was in the middle of before then was lost, so ask again if it is still needed.`,
      });
      return send();
    }
  }

  /** The list of commands that was recorded last. */
  private commandsSaid = "";

  canRest(): boolean {
    return this.closing && this.canLoad;
  }

  async rest(sessionId: string, gently = false): Promise<RestOutcome> {
    if (!this.canRest()) return "unsupported";
    const opened = this.opened.get(sessionId);
    const asked = [...this.permissions.values()].some((permission) => permission.sessionId === sessionId);
    // What the program itself left running, such as a command in the background, would stop with the conversation.
    if (this.prompting.has(sessionId) || asked || this.waiting.running(sessionId) || this.commandGoes(sessionId) || (this.schedules.get(sessionId)?.size ?? 0) > 0) return "busy";
    if (gently && opened?.conversation !== undefined && this.connectors?.holds(opened.conversation)) return "holding";
    const closing = this.request("session/close", { sessionId }).then(() => {
      this.schedules.delete(sessionId);
      this.commandsGoing.delete(sessionId);
      this.opened.delete(sessionId);
      this.known.delete(sessionId);
      this.refusing.delete(sessionId);
      this.ownTurns.delete(sessionId);
      this.lastAsked.delete(sessionId);
      // A thread has two conversations open for a moment when a change gave it a new one. Its connector programs
      // serve the new one, so they stop only with the last.
      const shared = [...this.opened.values()].some((other) => other.conversation === opened?.conversation);
      if (opened?.conversation !== undefined && !shared) this.connectors?.endConversation(opened.conversation);
    });
    this.goingToClose.set(sessionId, closing);
    try {
      await closing;
    } finally {
      this.goingToClose.delete(sessionId);
    }
    return "rested";
  }

  /**
   * The values that conversations are given when they open changed while the program runs, such as the agent's
   * connectors (owner, 30 December 2026: such a change must not start the agent's program again). A conversation that
   * opens or is picked up from now on gets them. One that is open keeps what it was given: Codex gives a conversation
   * its connectors only when the conversation opens, and Antigravity CLI ends a turn that runs when its conversation is
   * loaded again (both measured on 30 December 2026). So nothing is done to an open conversation here. It is named in
   * the answer, and Catervas lets it rest when nothing goes on in it.
   */
  configure(config: LiveConfig): string[] {
    this.mcpServers = config.mcpServers;
    this.systemPrompt = config.systemPrompt;
    this.programSettings = config.programSettings;
    this.programServers = config.programServers ?? {};
    this.configHash = config.hash;
    return this.staleSessions();
  }

  staleSessions(): string[] {
    return [...this.opened].filter(([, opened]) => opened.hash !== this.configHash).map(([sessionId]) => sessionId);
  }

  /** The conversations that the program closes now. A slow one must not end after it was opened again. */
  private readonly goingToClose = new Map<string, Promise<void>>();

  canSteer(): boolean {
    return this.steering;
  }

  /**
   * Give the turn that is going a message, which the harness reads at its next pause, such as after a tool has
   * finished, and works on without stopping. The turn stays one turn: the harness answers the message that began it
   * only once the steered work is over too. A turn that ended on the way answers "idle", with nothing sent.
   */
  async steer(sessionId: string, text: string): Promise<SteerOutcome> {
    if (!this.steering) return "unsupported";
    if (!this.prompting.has(sessionId)) return "idle";
    const prompt = [{ type: "text", text }];
    // With "promptRequired", a harness whose turn has just ended hands the message back instead of starting a turn
    // of its own, which Catervas would not know of.
    const result = await this.request("_session/steering", { sessionId, prompt, _meta: { steering: { idleBehavior: "promptRequired" } } });
    if (result?.outcome === "promptRequired") return "idle";
    if (result?.outcome !== "injected") throw new HarnessRefusal(`The agent program did not take the message (it answered "${String(result?.outcome)}").`);
    this.emit(sessionId, { type: "message.delta", role: "user", text, steer: true });
    return "injected";
  }

  cancel(sessionId: string): void {
    // A cancelled turn must not be left waiting on a question nobody will answer.
    for (const [id, permission] of this.permissions) {
      if (permission.sessionId === sessionId) this.resolvePermission(id, null);
    }
    this.notify("session/cancel", { sessionId });
    this.waiting.clear(sessionId);
  }

  resolvePermission(id: string, optionId: string | null): boolean {
    const permission = this.permissions.get(id);
    if (!permission) return false;
    this.permissions.delete(id);
    this.send({
      jsonrpc: "2.0",
      id: permission.rpcId,
      result: {
        outcome:
          optionId === null ? { outcome: "cancelled" } : { outcome: "selected", optionId },
      },
    });
    this.emit(permission.sessionId, { type: "permission.resolved", id, choice: optionId });
    return true;
  }

  close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject } of this.pending.values()) reject(new Error(reason));
    this.pending.clear();
    this.permissions.clear();
  }

  private send(message: RpcMessage): void {
    writeLine(this.output, message);
  }

  private notify(method: string, params: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  private request(method: string, params: unknown): Promise<any> {
    if (this.closed) return Promise.reject(new Error("The harness is not running."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  private raw(sessionId: string | null, payload: unknown): void {
    this.emit(sessionId, { type: "raw", harness: this.harnessId, payload });
  }

  private onLine(line: string): void {
    let message: RpcMessage;
    try {
      message = JSON.parse(line) as RpcMessage;
    } catch {
      this.raw(null, { unparsed: line });
      return;
    }
    if (typeof message.method === "string") {
      if (message.id !== undefined && message.id !== null) this.onRequest(message);
      else this.onNotification(message);
      return;
    }
    if (message.id === undefined || message.id === null) return;
    const waiting = this.pending.get(message.id);
    if (!waiting) return;
    this.pending.delete(message.id);
    if (message.error) {
      // Some harnesses say only "Internal error" and put the reason beside it.
      const said = message.error.message ?? "The harness reported an error.";
      const data = (message.error as { data?: unknown }).data;
      const details = (data as { details?: unknown } | undefined)?.details ?? (data as { message?: unknown } | undefined)?.message;
      // Some give the reason as the data itself, or as its "message".
      const reason = typeof details === "string" && details !== "" ? details : typeof data === "string" && data !== "" ? data : null;
      waiting.reject(new HarnessRefusal(reason !== null ? `${said}: ${reason}` : said));
    } else {
      waiting.resolve(message.result);
    }
  }

  private onRequest(message: RpcMessage): void {
    const id = message.id as RpcId;
    if (message.method === "session/request_permission") {
      const params = message.params ?? {};
      const sessionId = typeof params.sessionId === "string" ? params.sessionId : null;
      const toolCall = params.toolCall ?? {};
      // Codex asks about the tool of a service with the id of the call alone. What it calls, it said when the call began.
      const callId = typeof toolCall.toolCallId === "string" ? toolCall.toolCallId : undefined;
      const known = callId === undefined ? undefined : this.inputKnown.get(callId);
      const input = toolCall.rawInput ?? (known !== undefined && toolKind(toolCall.kind) !== "edit" ? JSON.parse(known) : undefined);
      // Claude Code marks what a subagent asks. A question without the mark goes with the call that it is about.
      const mark = toolCall._meta?.claudeCode?.parentToolUseId;
      const askedBy = typeof mark === "string" && mark !== "" ? mark : callId === undefined ? undefined : this.parentOf.get(callId);
      // Codex names the files of a change here, and not in its question or in an input.
      const files = (Array.isArray(toolCall.locations) ? toolCall.locations : []).flatMap((each: any) => (typeof each?.path === "string" && each.path !== "" ? [each.path as string] : []));
      const permissionId = `perm_${this.nextPermission++}`;
      this.permissions.set(permissionId, { rpcId: id, sessionId });
      const options = Array.isArray(params.options) ? params.options : [];
      this.emit(sessionId, {
        type: "permission.request",
        id: permissionId,
        tool: String(toolCall.title ?? (callId !== undefined ? this.nameKnown.get(callId) : undefined) ?? toolCall.toolCallId ?? "tool"),
        // Claude Code shows a title made for reading and gives the tool's own name beside it.
        ...(typeof toolCall._meta?.claudeCode?.toolName === "string" && { toolName: toolCall._meta.claudeCode.toolName as string }),
        toolKind: toolKind(toolCall.kind),
        toolCallId: callId,
        ...(input !== undefined && input !== null && { input }),
        ...(files.length > 0 && { files }),
        ...(askedBy !== undefined && { askedBy }),
        options: options.map((option: any) => ({
          id: String(option.optionId),
          label: String(option.name ?? option.optionId),
          kind: ["allow_once", "allow_always", "reject_once", "reject_always"].includes(
            option.kind,
          )
            ? option.kind
            : "allow_once",
        })),
      });
      return;
    }
    // File and terminal requests are declined: Catervas told the harness at the
    // handshake that it does not offer them.
    this.send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not supported: ${message.method}` },
    });
  }

  private onNotification(message: RpcMessage): void {
    if (message.method !== "session/update") {
      this.raw(null, message);
      return;
    }
    const params = message.params ?? {};
    const sessionId = typeof params.sessionId === "string" ? params.sessionId : null;
    const update = params.update ?? {};
    // The list of commands is not part of what was said, and Codex sends it while
    // a conversation is being picked up again, so it is kept even then.
    if (update.sessionUpdate === "available_commands_update") {
      // The harness says the same list, of 14 KB in Claude Code, up to three times for each conversation. It is the
      // agent's list, so it is recorded for the agent, and only when it changed.
      const commands = readCommands(update.availableCommands);
      const said = JSON.stringify(commands);
      if (said === this.commandsSaid) return;
      this.commandsSaid = said;
      this.emit(null, { type: "commands.update", commands });
      return;
    }
    // The harness's own title for the conversation. Claude Code's bridge sends it
    // a few seconds into the first answer, and again when a conversation is picked up.
    if (update.sessionUpdate === "session_info_update") {
      const title = typeof update.title === "string" ? oneLine(update.title) : "";
      if (title !== "") this.emit(sessionId, { type: "title.update", title, ...(this.ownTitle(sessionId, title) && { own: true }) });
      return;
    }
    if (sessionId !== null && update.sessionUpdate === "plan") this.withoutTasks.delete(sessionId);
    // A conversation being picked up again is played back by the harness. It is
    // already recorded, and the options it ends up with come with the answer to the load.
    if (sessionId !== null && this.replaying.has(sessionId)) {
      this.comparePlayedTitle(sessionId, update);
      return;
    }
    if (update.sessionUpdate === "config_option_update" || update.sessionUpdate === "current_mode_update") {
      this.optionsChanged(sessionId, update);
      return;
    }
    // Claude's bridge can compact an idle conversation on its own. It can abandon the call without a
    // final update, so it must not open a chat step or a turn. Keep late results for a prompted /compact.
    if (sessionId !== null && update._meta?.claudeCode?.toolName === "compact") {
      if (update.sessionUpdate === "tool_call" && !this.prompting.has(sessionId)) return;
      if (update.sessionUpdate === "tool_call_update" && !this.statusKnown.has(String(update.toolCallId))) return;
    }
    // Claude Code 0.116.0 identifies the main reply in the final usage report. The quota
    // breakdown also counts subagents and cannot identify the model that answered.
    if (sessionId && this.prompting.has(sessionId) && !update._meta?.claudeCode?.parentToolUseId) {
      const model = update._meta?.["_claude/model"];
      if (update.sessionUpdate === "usage_update" && update.cost && typeof model === "string" && model.length > 0 && model.length <= 200) {
        this.emit(sessionId, { type: "model.report", model, source: "usage" });
      }
    }
    if (sessionId && update.sessionUpdate === "notice") {
      // codex-acp 2.6.0 sends this structured notice only to clients that request notices.
      // Never parse the assistant's words as evidence of a switch.
      const description = typeof update.description === "string" ? update.description : "";
      const switched = update.title === "Model rerouted" && /^Switched from [^ ]+ to ([^ ]+) \(/.exec(description);
      if (switched && switched[1] && this.prompting.has(sessionId)) {
        this.emit(sessionId, { type: "model.report", model: switched[1], source: "reroute" });
      }
      this.emit(sessionId, { type: "thought.delta", text: [update.title, description].filter(Boolean).join(" · ") });
      return;
    }
    if (sessionId !== null && this.repeatsAnswer(sessionId, update)) return;
    if (sessionId !== null) this.noteWaiting(sessionId, update);
    if (sessionId !== null) this.noteRateLimit(sessionId, update);
    if (this.onlyOutputPiece(update)) return;
    const events = this.withParent(update, this.translate(update));
    if (events.length === 0) this.raw(sessionId, update);
    for (const event of events) this.emit(sessionId, event);
    if (sessionId !== null) this.noteOwnTurnLimit(sessionId, update);
  }

  /** Whether an update is a command's whole answer, sent a second time. */
  private repeatsAnswer(sessionId: string, update: any): boolean {
    const answer = this.commandAnswers.get(sessionId);
    if (answer === undefined) return false;
    const said = update.sessionUpdate === "agent_message_chunk" && typeof update.content?.text === "string" ? (update.content.text as string) : null;
    if (said === null) {
      // The cost of a turn is no step of it.
      if (update.sessionUpdate !== "usage_update") this.commandAnswers.delete(sessionId);
      return false;
    }
    if (answer === null && said.length >= WHOLE_ANSWER) {
      this.commandAnswers.set(sessionId, said.trim());
      return false;
    }
    this.commandAnswers.delete(sessionId);
    return answer === said.trim();
  }

  /** The subagent that made each tool call, by the call's id, for the most recent calls. */
  private parentOf = new Map<string, string>();

  /**
   * Mark what a subagent said or did with the tool call that started it. Claude Code's helper marks each update of a
   * subagent with `_meta.claudeCode.parentToolUseId`; a later update of a call can lose the mark, so an update goes
   * with its call. A subagent's to-do list would take the place of the main agent's, and its instructions are in its Agent call, so
   * both are kept only as raw.
   */
  private withParent(update: any, events: AgentEvent[]): AgentEvent[] {
    const marked = update?._meta?.claudeCode?.parentToolUseId;
    const mark = typeof marked === "string" && marked !== "" ? marked : undefined;
    const out: AgentEvent[] = [];
    for (const event of events) {
      if (event.type === "tool.call") {
        if (mark !== undefined) {
          this.parentOf.delete(event.id);
          this.parentOf.set(event.id, mark);
          if (this.parentOf.size > STATUSES_KEPT) this.parentOf.delete(this.parentOf.keys().next().value!);
        }
        out.push(mark !== undefined ? { ...event, parent: mark } : event);
      } else if (event.type === "tool.update") {
        const parent = mark ?? this.parentOf.get(event.id);
        out.push(parent !== undefined ? { ...event, parent } : event);
      } else if (event.type === "message.delta" || event.type === "thought.delta") {
        // A subagent's own instructions are in its Agent call already, and a message from the person in the middle of
        // the conversation would begin a new turn wherever the conversation is read by its messages.
        if (event.type === "message.delta" && event.role === "user" && mark !== undefined) continue;
        out.push(mark !== undefined ? { ...event, parent: mark } : event);
      } else if (event.type === "plan.update" && mark !== undefined) {
        continue;
      } else out.push(event);
    }
    return out;
  }

  /**
   * Learn from an update what the conversation is left waiting on. Claude Code
   * gives a tool's own result beside the update, which names a command that
   * went to the background, a watch, a wake-up or a helper agent. A turn's
   * cost comes once each model turn is over.
   */
  private noteWaiting(sessionId: string, update: any): void {
    const claudeCode = update?._meta?.claudeCode;
    const kind = update.sessionUpdate;
    const over = this.noteCommand(sessionId, update);
    if (kind === "tool_call_update" && claudeCode?.toolResponse !== undefined && typeof claudeCode.parentToolUseId !== "string") {
      this.waiting.toolResult(sessionId, typeof claudeCode.toolName === "string" ? claudeCode.toolName : null, claudeCode.toolResponse, update.rawInput ?? null);
    } else if (kind === "tool_call_update" && typeof claudeCode?.toolResponse?.backgroundTaskId === "string") {
      // A subagent started it. The conversation does not wait on it, but it ends when the conversation closes.
      this.waiting.left(sessionId, claudeCode.toolResponse.backgroundTaskId);
    }
    if (kind === "tool_call_update" && claudeCode?.toolResponse) this.noteSchedule(sessionId, claudeCode.toolName, claudeCode.toolResponse, update.rawInput);
    // A notice that the bridge writes itself (`_meta.claudeCode.kind`: "informational" for a warning of Claude Code,
    // "mcpServerStatus" for a connector) is chat text with no model turn. It can come after the bridge compacted an idle
    // conversation, and no usage update with a cost follows it, so nothing would end a turn that it opened.
    const notice = kind === "agent_message_chunk" && typeof claudeCode?.kind === "string";
    // Antigravity CLI begins its own turn when a command that it left running is over, and a tool of that turn reports.
    // A report of another command that still runs is no sign of the turn.
    const itsTool = kind === "tool_call_update" && this.waiting.inOwnTurn(sessionId) && !this.commandsGoing.get(sessionId)?.has(String(update.toolCallId));
    const itsOwn = this.harnessId === "gemini" && (over || itsTool);
    if ((kind === "agent_message_chunk" && !notice) || kind === "agent_thought_chunk" || kind === "tool_call" || itsOwn) {
      const endsAfter = this.harnessId !== "gemini" ? null : over ? OWN_TURN_STARTS_MS : OWN_TURN_QUIET_MS;
      this.waiting.activity(sessionId, this.prompting.has(sessionId), endsAfter);
    }
    if (kind === "usage_update" && update.cost !== undefined) {
      const origin = update._meta?.["_claude/origin"];
      if (origin?.kind === "peer" && origin.handback === true && typeof origin.senderTaskId === "string") {
        this.waiting.handedBack(sessionId, origin.senderTaskId);
      }
      if (!this.prompting.has(sessionId)) this.waiting.cycleEnded(sessionId);
    }
  }

  /** The commands that Codex or Antigravity CLI still runs for each conversation, by tool call, and since when. */
  private readonly commandsGoing = new Map<string, Map<string, number>>();

  /**
   * Codex and Antigravity CLI name no command that they left running. They leave its tool call open: a call of kind
   * `execute` stays `in_progress` when its turn ends, also after `session/cancel` in Codex, and an update with
   * `completed` or `failed` comes when the command is over, with no turn open (codex-acp 2.6.0, Antigravity CLI 1.6.5).
   * Both programs end such a command when its conversation closes, so `rest` leaves the conversation open. A report
   * of the command's output has no status.
   *
   * The command is no waiting item: Catervas reads one as the program's promise to go on with the conversation by
   * itself, which Codex does not do. Answers true when a command that was left running ended by itself.
   */
  private noteCommand(sessionId: string, update: any): boolean {
    if (this.harnessId !== "codex" && this.harnessId !== "gemini") return false;
    const kind = update.sessionUpdate;
    if (kind !== "tool_call" && kind !== "tool_call_update") return false;
    const id = String(update.toolCallId);
    const going = this.commandsGoing.get(sessionId);
    if (update.status === "completed" || update.status === "failed") return (going?.delete(id) ?? false) && update.status === "completed";
    if (update.kind === "execute" && (kind === "tool_call" || update.status === "in_progress")) {
      this.commandsGoing.set(sessionId, (going ?? new Map<string, number>()).set(id, Date.now()));
    }
    return false;
  }

  /** Whether a command of the conversation possibly still runs. One whose end was never told stops counting after six hours. */
  private commandGoes(sessionId: string): boolean {
    const going = this.commandsGoing.get(sessionId);
    if (!going) return false;
    for (const [id, since] of going) if (Date.now() - since >= LEFT_MS) going.delete(id);
    return going.size > 0;
  }

  /** Claude Code's CronCreate starts a turn at set times, with no word of it in between, and only in an open conversation. */
  private noteSchedule(sessionId: string, tool: unknown, response: any, input: any): void {
    const id = String(response.id ?? input?.id ?? "");
    if (tool === "CronDelete") this.schedules.get(sessionId)?.delete(id);
    if (tool !== "CronCreate") return;
    const known = this.schedules.get(sessionId) ?? new Set();
    this.schedules.set(sessionId, known.add(id));
  }

  /** Conversations whose open turn Catervas cancelled because the usage limit refused it. */
  private limited = new Set<string>();

  /**
   * Claude Code's bridge says in a usage update when the person's usage limit refuses the model's calls
   * (`_meta["_claude/rateLimit"].status` "rejected"). The bridge keeps the turn open while a helper still works
   * in the background, so the chat showed "working" when no model call could succeed.
   * Catervas says that the limit was reached, with when it resets, and cancels the turn, which then ends as a failure.
   */
  private noteRateLimit(sessionId: string, update: any): void {
    if (update.sessionUpdate !== "usage_update") return;
    const limit = update._meta?.["_claude/rateLimit"];
    if (!limit) return;
    // An account that pays for extra usage goes on working past its plan's limit.
    const paysMore = limit.isUsingOverage === true || limit.overageInUse === true || limit.overageStatus === "allowed" || limit.overageStatus === "allowed_warning";
    if (limit.status !== "rejected" || paysMore) {
      this.refusing.delete(sessionId);
      this.ownTurns.delete(sessionId);
      return;
    }
    const resets = typeof limit.resetsAt === "number" && Number.isFinite(limit.resetsAt) ? new Date(limit.resetsAt * 1000) : null;
    const when = resets && !Number.isNaN(resets.getTime()) ? ` It resets at ${resets.toISOString().slice(0, 16).replace("T", " ")} UTC.` : "";
    this.refusing.set(sessionId, `Usage limit reached: the model refuses more work for now.${when}`);
    if (!this.prompting.has(sessionId) || this.limited.has(sessionId)) return;
    this.limited.add(sessionId);
    this.emit(sessionId, { type: "error", message: this.refusing.get(sessionId)! });
    this.cancel(sessionId);
  }

  /** What Catervas says of the usage limit that refuses each conversation's calls, from the bridge's last word on it. */
  private refusing = new Map<string, string>();

  /** Conversations whose own turn was refused, and whether Catervas said so already. */
  private ownTurns = new Map<string, "refused" | "said">();

  /**
   * Claude Code also starts turns by itself, such as when a subagent in the background ends. A limit that refuses
   * such a turn answers no message, so no reply fails: Claude Code only says its words, and the turn is over. Until
   * 26 December 2026 Catervas noted nothing then, so the conversation did not continue after the reset.
   * The words alone are no proof, because a model can write them, and neither is the limit alone, because it can
   * refuse only a subagent on another model. It is said once the turn is over and the conversation is at rest.
   */
  private noteOwnTurnLimit(sessionId: string, update: any): void {
    if (this.prompting.has(sessionId)) return;
    if (update.sessionUpdate === "agent_message_chunk") {
      const main = update._meta?.claudeCode?.parentToolUseId === undefined;
      if (main && !this.ownTurns.has(sessionId) && LIMIT_WORDS.test(contentText(update.content) ?? "")) this.ownTurns.set(sessionId, "refused");
      return;
    }
    if (update.sessionUpdate !== "usage_update" || update.cost === undefined || this.ownTurns.get(sessionId) !== "refused") return;
    const message = this.refusing.get(sessionId);
    if (message === undefined) {
      this.ownTurns.delete(sessionId);
      return;
    }
    this.ownTurns.set(sessionId, "said");
    this.emit(sessionId, { type: "error", message });
  }

  /** The input last passed on for each tool call still going, so that the same input is not passed on with every update. */
  private inputKnown = new Map<string, string>();
  /** The name last given to each tool call still going, for a question that gives only the call's id. */
  private nameKnown = new Map<string, string>();

  /**
   * The status last passed on for each tool call. An update may leave its status out, which means it did not
   * change: the bridge sends a compaction's token counts in an update after the one that finished it.
   */
  private statusKnown = new Map<string, "running" | "ok" | "failed">();

  /** The tool calls whose last passed-on status is "running", and when it was passed on. */
  private readonly saidRunning = new Map<string, number>();

  /**
   * Whether an update only carries a piece of a running command's output. Codex sends one for each piece, thousands for
   * a command that prints much, and each became an event that says "running" once more and nothing else.
   * An update with any other field or mark, or with another status, is passed on, and so is one piece every few seconds.
   */
  private onlyOutputPiece(update: any): boolean {
    if (update.sessionUpdate !== "tool_call_update") return false;
    const since = Date.now() - (this.saidRunning.get(String(update.toolCallId)) ?? -Infinity);
    // Below zero, the clock of the computer was set back.
    if (since < 0 || since >= PIECE_EVERY_MS) return false;
    if (update.status !== undefined && update.status !== "in_progress") return false;
    const marks = typeof update._meta === "object" && update._meta !== null ? Object.keys(update._meta) : [];
    return marks.length > 0 && marks.every((mark) => OUTPUT_PIECES.has(mark)) && Object.keys(update).every((field) => PIECE_FIELDS.has(field));
  }

  /** The status an update gives its tool call, or the one it had when the update leaves it out. */
  private statusOf(id: string, status: unknown): "running" | "ok" | "failed" {
    const now = status === undefined || status === null ? (this.statusKnown.get(id) ?? "running") : toolStatus(status);
    this.statusKnown.delete(id);
    this.statusKnown.set(id, now);
    if (now === "running") this.saidRunning.set(id, Date.now());
    else this.saidRunning.delete(id);
    // Kept for the most recent calls only, so that a conversation that goes on for days does not grow it without end.
    if (this.statusKnown.size > STATUSES_KEPT) {
      const oldest = this.statusKnown.keys().next().value!;
      this.statusKnown.delete(oldest);
      this.saidRunning.delete(oldest);
    }
    return now;
  }

  /**
   * The input an update carries that was not passed on yet, or undefined. Claude Code names a call before its input
   * is known and gives the input with a later update, sometimes again, fuller, with the update that finishes it; the
   * chat needs it to tell, for example, which Notion page a call changed.
   */
  private lateInput(id: string, input: unknown, status: unknown): unknown {
    const finished = status === "completed" || status === "failed";
    const known = this.inputKnown.get(id);
    const now = hasInput(input) ? JSON.stringify(input) : undefined;
    if (finished) this.nameKnown.delete(id);
    if (finished) this.inputKnown.delete(id);
    else if (now !== undefined) this.inputKnown.set(id, now);
    return now === undefined || now === known ? undefined : input;
  }

  private translate(update: any): AgentEvent[] {
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const text = contentText(update.content);
        // Only structured evidence on this reply counts. Never infer a model from text or a menu.
        const id = update._meta?.modelId ?? update._meta?.claudeCode?.modelId ?? update._meta?.codex?.modelId;
        const replyModel = typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,199}$/.test(id) ? id : null;
        return text === null ? [] : [{ type: "message.delta", role: "assistant", text, ...(replyModel && { replyModel }) }];
      }
      case "user_message_chunk": {
        const text = contentText(update.content);
        return text === null ? [] : [{ type: "message.delta", role: "user", text }];
      }
      case "agent_thought_chunk": {
        const text = contentText(update.content);
        return text === null ? [] : [{ type: "thought.delta", text }];
      }
      case "tool_call": {
        const id = String(update.toolCallId);
        this.saidRunning.delete(id);
        if (hasInput(update.rawInput)) this.inputKnown.set(id, JSON.stringify(update.rawInput));
        if (typeof update.title === "string" && update.title !== "") this.nameKnown.set(id, update.title);
        const events: AgentEvent[] = [
          {
            type: "tool.call",
            id,
            name: String(update.title ?? id),
            kind: toolKind(update.kind),
            input: update.rawInput,
          },
        ];
        // Codex tells the change of a file with the call itself, before it asks, and not again when the call ends.
        const change = Array.isArray(update.content) && update.content.some((block: any) => block?.type === "diff");
        if (change || (update.status && update.status !== "pending")) {
          events.push({ type: "tool.update", id, status: this.statusOf(id, update.status), ...(change && { output: { content: update.content, raw: update.rawOutput } }) });
        }
        return events;
      }
      case "tool_call_update": {
        if (typeof update.title === "string" && update.title !== "" && this.nameKnown.has(String(update.toolCallId))) this.nameKnown.set(String(update.toolCallId), update.title);
        const output =
          update.content !== undefined || update.rawOutput !== undefined
            ? { content: update.content, raw: update.rawOutput }
            : undefined;
        // A subagent started in the background: its id in the waiting list, which it leaves when it ends.
        const response = update._meta?.claudeCode?.toolResponse;
        const task = response && response.isAsync === true && typeof response.agentId === "string" && response.agentId !== "" ? (response.agentId as string) : undefined;
        return [
          {
            type: "tool.update",
            id: String(update.toolCallId),
            status: this.statusOf(String(update.toolCallId), update.status),
            ...(task !== undefined && { task }),
            // A harness often names a call before it knows the details, then corrects the name.
            ...(typeof update.title === "string" && update.title !== "" && { name: update.title }),
            ...(this.lateInput(String(update.toolCallId), update.rawInput, update.status) !== undefined && { input: update.rawInput }),
            output,
          },
        ];
      }
      case "plan": {
        const entries = Array.isArray(update.entries) ? update.entries : [];
        return [
          {
            type: "plan.update",
            steps: entries.map((entry: any) => ({
              text: String(entry.content ?? ""),
              status:
                entry.status === "completed"
                  ? "done"
                  : entry.status === "in_progress"
                    ? "in_progress"
                    : "pending",
            })),
          },
        ];
      }
      // What the conversation has cost so far, where the program says so in dollars.
      case "usage_update": {
        const amount = update.cost?.amount;
        const currency = typeof update.cost?.currency === "string" ? update.cost.currency.toUpperCase() : "USD";
        return typeof amount === "number" && Number.isFinite(amount) && amount >= 0 && currency === "USD" ? [{ type: "cost.total", usd: amount }] : [];
      }
      default:
        return [];
    }
  }
}

/** A text on one line, as a title is. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Whether a title, which can be cut at its end, is the start of a message, or the message the start of it. */
function repeats(title: string, message: string): boolean {
  const start = title.replace(/…$/, "").trim();
  const said = oneLine(message);
  return said.startsWith(start) || start.startsWith(said);
}

/** Whether a tool's input says something: not missing and not an empty object. */
function hasInput(input: unknown): boolean {
  if (input === undefined || input === null) return false;
  return typeof input !== "object" || Object.keys(input).length > 0;
}
