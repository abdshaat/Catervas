import type { Readable, Writable } from "node:stream";
import {
  CONNECTOR_CONVERSATION_PARAM,
  CONNECTOR_SECRET_PARAM,
  CONVERSATION_PLACEHOLDER,
  HEADERS_IN_ADDRESS_HARNESSES,
  onLines,
  withoutRecommendedTwin,
  writeLine,
  type AutomaticMessage, type AgentEvent,
  type HarnessOption,
  type McpServerSpec,
  type SignInMethod,
  type SlashCommand,
  type SteerOutcome,
  type ToolKind,
} from "@catervas/core";
import type { EmitFn, HarnessConnection } from "./types.js";
import { GooseHelpers } from "./goose-helpers.js";
import { WaitingTracker } from "./waiting.js";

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
 * The model Goose starts on with a ChatGPT plan. OpenAI names GPT-6.2 Sol its model for everyday work on paid plans,
 * removed gpt-5.6-sol from the Codex picker on 2 December 2026 and moves it to gpt-6.2-sol from 23 December. The
 * owner chose it on 12 December 2026; before that it was gpt-5.6-sol (owner, 8 December 2026).
 */
export const CHATGPT_PLAN_MODEL = "gpt-6.2-sol";

/**
 * The models Goose 1.62.0 lists for a ChatGPT plan that OpenAI refuses there: "The 'gpt-5.5' model is not supported
 * when using Codex with a ChatGPT account." The owner tried each in production on 8 December 2026. gpt-5.6-sol,
 * gpt-5.6-terra and gpt-5.6-luna worked, and these three did not.
 */
export const CHATGPT_PLAN_REFUSED_MODELS = ["gpt-5.6", "gpt-5.5", "gpt-5.4"];

/**
 * The choices of a harness's options that are never offered, by option id, for a harness started with these
 * variables. Goose on a ChatGPT plan does not offer the models OpenAI refuses, so neither a person nor a saved
 * setting can pick one.
 */
export function hiddenChoices(harnessId: string, env: Record<string, string | undefined>): Record<string, string[]> {
  if (harnessId === "goose" && env.GOOSE_PROVIDER === "chatgpt_codex") return { model: CHATGPT_PLAN_REFUSED_MODELS };
  return {};
}

/** A choice that Catervas adds to a harness's option. */
export interface AddedChoice {
  value: string;
  name: string;
  description: string | null;
}

/**
 * The GPT-6 models OpenAI offers in Codex with a ChatGPT sign-in, newest first, as OpenAI's model page
 * (learn.chatgpt.com/docs/models) and Goose's own main branch list them on 12 December 2026. Goose 1.62.0 and 1.63.0
 * list only the GPT-5 models, but goose-acp accepts any model name in session/set_config_option and sends it to
 * OpenAI as it is. Not every plan has every model: OpenAI gives Free and Go plans GPT-6 Luna only.
 */
export const CHATGPT_PLAN_ADDED_MODELS: AddedChoice[] = [
  { value: "gpt-6.3-astra", name: "GPT-6.3 Astra", description: "OpenAI's newest model, for the hardest work" },
  { value: "gpt-6.2-sol", name: "GPT-6.2 Sol", description: "OpenAI's choice for everyday work on paid plans" },
  { value: "gpt-6.2-astra", name: "GPT-6.2 Astra", description: null },
  { value: "gpt-6.1-terra", name: "GPT-6.1 Terra", description: null },
  { value: "gpt-6.1-sol", name: "GPT-6.1 Sol", description: null },
  { value: "gpt-6-astra", name: "GPT-6 Astra", description: null },
  { value: "gpt-6-luna", name: "GPT-6 Luna", description: "For many quick tasks; the model of Free and Go plans" },
];

/**
 * The choices Catervas adds to a harness's options, by option id, for a harness started with these variables. Goose
 * on a ChatGPT plan offers the GPT-6 models, which its own fixed list does not hold yet.
 */
export function addedChoices(harnessId: string, env: Record<string, string | undefined>): Record<string, AddedChoice[]> {
  if (harnessId === "goose" && env.GOOSE_PROVIDER === "chatgpt_codex") return { model: CHATGPT_PLAN_ADDED_MODELS };
  return {};
}

/**
 * Read the options a harness reports, keeping the ones that are a choice from a list, without the choices in
 * `hidden`. The choice in effect is always kept, so that an option never shows a value it does not list. The choices
 * in `added` come first, and a choice the harness reports under the same value is not listed twice.
 */
function readOptions(
  raw: unknown,
  hidden: Record<string, string[]> = {},
  added: Record<string, AddedChoice[]> = {},
): HarnessOption[] {
  if (!Array.isArray(raw)) return [];
  const options: HarnessOption[] = [];
  for (const entry of raw) {
    if (!entry || entry.type !== "select" || typeof entry.id !== "string") continue;
    // Choices may come as a flat list or in named groups.
    const flat = (Array.isArray(entry.options) ? entry.options : []).flatMap((item: any) =>
      Array.isArray(item?.options) ? item.options : [item],
    );
    const current = String(entry.currentValue ?? "");
    const extra = added[entry.id] ?? [];
    const reported = flat
      .filter((item: any) => item && typeof item.value === "string")
      .filter((item: any) => !extra.some((choice) => choice.value === item.value))
      .filter((item: any) => item.value === current || !hidden[entry.id]?.includes(item.value))
      .map((item: any) => ({
        value: item.value as string,
        name: String(item.name ?? item.value),
        description: typeof item.description === "string" ? item.description : null,
      }));
    const choices = [...extra.map((choice) => ({ ...choice })), ...reported];
    if (choices.length === 0) continue;
    options.push(withoutRecommendedTwin({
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

/**
 * A connector of Catervas's own with its secret and conversation id copied into its address, beside the headers.
 * See CONNECTOR_SECRET_PARAM. The headers stay, for a harness that passes them on.
 */
export function withHeadersInAddress(server: McpServerSpec): McpServerSpec {
  if (!("type" in server)) return server;
  const value = (name: string) => server.headers.find((header) => header.name.toLowerCase() === name)?.value;
  const secret = value("authorization")?.replace(/^Bearer\s+/i, "");
  const conversation = value("x-catervas-conversation");
  if (!secret && !conversation) return server;
  let url: URL;
  try {
    url = new URL(server.url);
  } catch {
    return server;
  }
  if (secret) url.searchParams.set(CONNECTOR_SECRET_PARAM, secret);
  if (conversation) url.searchParams.set(CONNECTOR_CONVERSATION_PARAM, conversation);
  return { ...server, url: url.toString() };
}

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
  /** Conversations being picked up again right now, whose playback is not recorded. */
  private readonly replaying = new Set<string>();
  /** How each conversation was opened or picked up, to pick it up again after the harness forgot it. */
  private readonly opened = new Map<
    string,
    { cwd: string; settings: Record<string, string>; conversation?: string; extraServers: McpServerSpec[] }
  >();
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
  /** What each conversation still waits on once its reply has ended. */
  private readonly waiting: WaitingTracker;
  /**
   * How the harness takes a message in the middle of a turn, if it can. "standard" is the request `_session/steering`,
   * which claude-agent-acp 0.102.0 and codex-acp 2.6.0 offer and announce at the handshake. "goose" is goose-acp
   * 1.62.0's own request `_goose/unstable/session/steer`, which names the turn by the run id Goose tells as it starts.
   */
  private steering: "standard" | "goose" | null = null;
  /** The run id of each conversation's turn that is going, as Goose tells it. */
  private readonly runs = new Map<string, string>();
  /** Cato's helpers that are working, followed through Goose's record of each (card kcard_f47c6ac7d5). */
  private readonly helpers = new GooseHelpers(
    (method, params) => this.request(method, params),
    (sessionId, event) => this.emit(sessionId, event),
  );

  constructor(
    input: Readable,
    private readonly output: Writable,
    private readonly emit: EmitFn,
    private readonly harnessId: string,
    /** The agent's connectors, handed to the harness when a conversation opens. */
    private readonly mcpServers: McpServerSpec[] = [],
    /** The note that tells the harness it runs under Catervas, added to its own system prompt. */
    private readonly systemPrompt?: string,
    /** The folder where the harness keeps its records of conversations, to learn when what they wait on has ended. */
    recordsDir: string | null = null,
    /** The choices of the harness's options that are never offered, by option id. See hiddenChoices. */
    private readonly hidden: Record<string, string[]> = {},
    /** The choices Catervas adds to the harness's options, by option id. See addedChoices. */
    private readonly added: Record<string, AddedChoice[]> = {},
  ) {
    this.waiting = new WaitingTracker((sessionId, items) => this.emit(sessionId, { type: "waiting.update", items }), recordsDir);
    onLines(input, (line) => this.onLine(line));
  }

  async start(): Promise<void> {
    const result = await this.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        // Goose tells the start and end of a helper only to a client that takes its own notices.
        ...(this.harnessId === "goose" && { _meta: { goose: { customNotifications: true } } }),
      },
      clientInfo: { name: "catervas", version: "0.0.0" },
    });
    this.supportsHttpMcp = result?.agentCapabilities?.mcpCapabilities?.http === true;
    this.canLoad = result?.agentCapabilities?.loadSession === true;
    // Goose announces nothing; it names itself, and its steering request is its own.
    if (result?._meta?.steering?.supported === true) this.steering = "standard";
    else if (result?.agentInfo?.name === "goose") this.steering = "goose";
    const sessionCapabilities = result?.agentCapabilities?.sessionCapabilities;
    this.supportsSystemPrompt =
      typeof sessionCapabilities === "object" && sessionCapabilities !== null && "systemPrompt" in sessionCapabilities;
    const methods = Array.isArray(result?.authMethods) ? result.authMethods : [];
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

  async signIn(methodId: string, request?: { method: string; params: Record<string, unknown> }): Promise<void> {
    if (!request) {
      await this.request("authenticate", { methodId });
      return;
    }
    // A harness's own sign-in request, such as Goose's, which answers when the sign-in has ended. Goose says whether
    // the service is set up afterwards, and one that is not counts as a failed sign-in.
    const answer = await this.request(request.method, request.params);
    if (answer?.status?.isConfigured === false) throw new Error("The sign-in did not finish.");
  }

  canResume(): boolean {
    return this.canLoad;
  }

  /**
   * The agent's connectors, less those the harness has no way to reach, as one conversation is given them: a
   * header that stands for the conversation carries `conversation`, Catervas's own id for it, or is left out.
   */
  private usableServers(conversation: string | undefined, extra: McpServerSpec[] = []): McpServerSpec[] {
    // A conversation's own connectors come after the agent's, and one of the same name as the agent's is left out.
    const own = extra.filter((server) => !this.mcpServers.some((each) => each.name === server.name));
    // A harness that cannot reach servers over the network is not given any.
    return [...this.mcpServers, ...own]
      .filter((server) => !("type" in server) || this.supportsHttpMcp)
      .map((server) => {
        if (!("type" in server) || !server.headers.some((header) => header.value === CONVERSATION_PLACEHOLDER)) return server;
        const headers = server.headers.flatMap((header) =>
          header.value !== CONVERSATION_PLACEHOLDER ? [header] : conversation ? [{ name: header.name, value: conversation }] : [],
        );
        return { ...server, headers };
      })
      .map((server) => (HEADERS_IN_ADDRESS_HARNESSES.includes(this.harnessId) ? withHeadersInAddress(server) : server));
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
   * `forwardSubagentText` (claude-agent-acp 0.102.0). Without it the person sees a subagent's steps and never its words
   * (card kcard_e92066c12f). Each piece comes marked with the subagent's Agent call, so it is kept out of the main reply.
   */
  private subagentTextParams(): { _meta?: { claudeCode: { options: { forwardSubagentText: true } } } } {
    return this.harnessId === "claude-code" ? { _meta: { claudeCode: { options: { forwardSubagentText: true } } } } : {};
  }

  /** Open a conversation. */
  async newSession(
    cwd: string,
    settings: Record<string, string>,
    conversation?: string,
    extraServers: McpServerSpec[] = [],
  ): Promise<{ sessionId: string; options: HarnessOption[] }> {
    const result = await this.request("session/new", {
      cwd,
      mcpServers: this.usableServers(conversation, extraServers),
      ...this.systemPromptParams(),
      ...this.subagentTextParams(),
    });
    if (!result || typeof result.sessionId !== "string") {
      throw new Error("The harness did not return a session id.");
    }
    const sessionId: string = result.sessionId;
    this.opened.set(sessionId, { cwd, settings, ...(conversation !== undefined && { conversation }), extraServers });
    return { sessionId, options: this.remember(sessionId, await this.applySettings(sessionId, result.configOptions, settings)) };
  }

  /**
   * Pick up a conversation the harness still holds from before it was
   * restarted. While it loads, the harness plays the whole conversation back;
   * that is already in the agent's history, so it is not recorded a second time.
   */
  async loadSession(
    sessionId: string,
    cwd: string,
    settings: Record<string, string>,
    conversation?: string,
    extraServers: McpServerSpec[] = [],
    force: readonly string[] = [],
  ): Promise<{ sessionId: string; options: HarnessOption[] }> {
    if (!this.canLoad) throw new HarnessRefusal("This harness cannot pick a conversation up again.");
    this.replaying.add(sessionId);
    let result: any;
    try {
      result = await this.request("session/load", {
        sessionId,
        cwd,
        mcpServers: this.usableServers(conversation, extraServers),
        ...this.systemPromptParams(),
        ...this.subagentTextParams(),
      });
    } finally {
      this.replaying.delete(sessionId);
    }
    this.opened.set(sessionId, { cwd, settings, ...(conversation !== undefined && { conversation }), extraServers });
    return {
      sessionId,
      options: this.remember(sessionId, await this.applySettings(sessionId, result?.configOptions, settings, force)),
    };
  }

  /** Apply the agent's chosen options to a conversation, and report the options as they then are. */
  private async applySettings(
    sessionId: string,
    reported: unknown,
    settings: Record<string, string>,
    force: readonly string[] = [],
  ): Promise<HarnessOption[]> {
    let options = readOptions(reported, this.hidden, this.added);
    // Apply the agent's chosen options where the harness offers that choice. Each option is read again from the
    // latest list, because one choice can change another's: Goose's model choices follow its service, so a
    // conversation moved to another service is given a model of that service.
    for (const id of options.map((each) => each.id)) {
      const option = options.find((each) => each.id === id);
      if (!option) continue;
      const wanted = settings[option.id];
      if (wanted === undefined || wanted === option.value) continue;
      // An option in `force` is given even a value it does not list: a conversation moved to another service takes
      // that service's model, which Goose's fixed list may not hold, and Goose accepts any model name.
      if (!option.choices.some((choice) => choice.value === wanted) && !force.includes(option.id)) continue;
      try {
        const changed = await this.request("session/set_config_option", {
          sessionId,
          configId: option.id,
          value: wanted,
        });
        const updated = readOptions(changed?.configOptions, this.hidden, this.added);
        if (updated.length > 0) options = updated;
      } catch (error) {
        this.emit(sessionId, {
          type: "error",
          message: `The setting "${option.name}" could not be applied: ${(error as Error).message}`,
        });
      }
    }
    return options;
  }

  /** Change one option in an open conversation, and report the options as they then are. */
  async setOption(sessionId: string, configId: string, value: string): Promise<HarnessOption[]> {
    const changed = await this.request("session/set_config_option", { sessionId, configId, value });
    return this.remember(sessionId, readOptions(changed?.configOptions, this.hidden, this.added));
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
    if (sessionId === null) return;
    const before = this.known.get(sessionId) ?? [];
    let after: HarnessOption[];
    if (update.sessionUpdate === "config_option_update") {
      after = readOptions(update.configOptions, this.hidden, this.added);
    } else {
      const mode = typeof update.currentModeId === "string" ? update.currentModeId : null;
      if (mode === null) return;
      after = before.map((option) =>
        option.category === "mode" && option.choices.some((choice) => choice.value === mode)
          ? { ...option, value: mode }
          : option,
      );
    }
    if (after.length === 0 || JSON.stringify(after) === JSON.stringify(before)) return;
    this.known.set(sessionId, after);
    this.emit(sessionId, { type: "options.update", options: after });
  }

  async prompt(sessionId: string, text: string, automatic?: AutomaticMessage): Promise<void> {
    this.emit(sessionId, { type: "message.delta", role: "user", text, ...(automatic && { automatic }) });
    this.emit(sessionId, { type: "turn.start" });
    this.prompting.add(sessionId);
    try {
      const result = await this.promptOrPickUp(sessionId, text);
      this.prompting.delete(sessionId);
      await this.helpers.turnEnded(sessionId);
      this.waiting.cycleEnded(sessionId);
      // A turn Catervas ended because the usage limit refused it ends as a failure, not as the person's own stop.
      const limited = this.limited.delete(sessionId);
      this.emit(sessionId, { type: "turn.end", reason: limited ? "error" : stopReason(result?.stopReason) });
    } catch (error) {
      this.prompting.delete(sessionId);
      await this.helpers.turnEnded(sessionId);
      // The limit was already said; Claude Code's own words for the same refusal would say it twice.
      const limited = this.limited.delete(sessionId);
      this.waiting.cycleEnded(sessionId);
      if (!limited) this.emit(sessionId, { type: "error", message: (error as Error).message });
      this.emit(sessionId, { type: "turn.end", reason: "error" });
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
    const send = () => this.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
    try {
      return await send();
    } catch (error) {
      const opened = this.opened.get(sessionId);
      if (!this.canLoad || !opened || !FORGOTTEN.test((error as Error).message)) throw error;
      try {
        await this.loadSession(sessionId, opened.cwd, opened.settings, opened.conversation, opened.extraServers);
      } catch (loadError) {
        throw new Error(`This conversation was cut off, because the program behind it stopped, and it could not be picked up again: ${(loadError as Error).message}. Start a new conversation.`);
      }
      this.emit(sessionId, {
        type: "error",
        message: "This conversation was cut off, because the program behind it stopped. Catervas picked it up again from its record and sent your message again. Anything it was in the middle of before then was lost, so ask again if it is still needed.",
      });
      return send();
    }
  }

  canSteer(): boolean {
    return this.steering !== null;
  }

  /**
   * Give the turn that is going a message, which the harness reads at its next pause, such as after a tool has
   * finished, and works on without stopping. The turn stays one turn: the harness answers the message that began it
   * only once the steered work is over too. A turn that ended on the way answers "idle", with nothing sent.
   */
  async steer(sessionId: string, text: string): Promise<SteerOutcome> {
    if (this.steering === null) return "unsupported";
    if (!this.prompting.has(sessionId)) return "idle";
    const prompt = [{ type: "text", text }];
    if (this.steering === "standard") {
      // With "promptRequired", a harness whose turn has just ended hands the message back instead of starting a turn
      // of its own, which Catervas would not know of.
      const result = await this.request("_session/steering", { sessionId, prompt, _meta: { steering: { idleBehavior: "promptRequired" } } });
      if (result?.outcome === "promptRequired") return "idle";
      if (result?.outcome !== "injected") throw new HarnessRefusal(`The agent program did not take the message (it answered "${String(result?.outcome)}").`);
    } else {
      const run = this.runs.get(sessionId);
      // Goose tells the run id as the turn starts, so for a moment after a message is sent it is not known yet.
      if (run === undefined) throw new HarnessRefusal("The agent is only beginning its work. Try again in a moment.");
      try {
        await this.request("_goose/unstable/session/steer", { sessionId, prompt, expectedRunId: run });
      } catch (error) {
        if (error instanceof HarnessRefusal && /no active run/i.test(error.message)) return "idle";
        throw error;
      }
    }
    this.emit(sessionId, { type: "message.delta", role: "user", text, steer: true });
    return "injected";
  }

  /**
   * What fills a conversation's context, part by part, with Goose's own count of each part's tokens (goose-acp
   * 1.62.0's request `_goose/unstable/context/report`). Goose makes no call to the model for it. Other programs do not
   * know the request and refuse it.
   */
  async contextReport(sessionId: string): Promise<unknown> {
    return this.request("_goose/unstable/context/report", { sessionId });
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

  pendingPermissions(): string[] {
    return [...this.permissions.keys()];
  }

  close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.helpers.close();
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
      // Goose gives the reason as the data itself, such as "no active run to steer", or as its "message".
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
      const permissionId = `perm_${this.nextPermission++}`;
      this.permissions.set(permissionId, { rpcId: id, sessionId });
      const options = Array.isArray(params.options) ? params.options : [];
      void this.askerOf(sessionId, toolCall).then((askedBy) => this.emit(sessionId, {
        type: "permission.request",
        id: permissionId,
        tool: String(toolCall.title ?? toolCall.toolCallId ?? "tool"),
        // Claude Code shows a title made for reading and gives the tool's own name beside it.
        ...(typeof toolCall._meta?.claudeCode?.toolName === "string" && { toolName: toolCall._meta.claudeCode.toolName as string }),
        toolKind: toolKind(toolCall.kind),
        toolCallId: typeof toolCall.toolCallId === "string" ? toolCall.toolCallId : undefined,
        ...(toolCall.rawInput !== undefined && toolCall.rawInput !== null && { input: toolCall.rawInput }),
        options: options.map((option: any) => ({
          id: String(option.optionId),
          label: String(option.name ?? option.optionId),
          kind: ["allow_once", "allow_always", "reject_once", "reject_always"].includes(
            option.kind,
          )
            ? option.kind
            : "allow_once",
        })),
        ...(askedBy !== null && { askedBy }),
      }));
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

  /**
   * The helper of Cato's that asks a permission, by its delegate call, or null when the main agent asks. A call the
   * main agent made is known by its id; a helper's question comes under an id of its own (goose-acp 1.62.0).
   */
  private async askerOf(sessionId: string | null, toolCall: any): Promise<string | null> {
    if (this.harnessId !== "goose" || sessionId === null) return null;
    const id = typeof toolCall?.toolCallId === "string" ? toolCall.toolCallId : null;
    if (id !== null && (this.statusKnown.has(id) || this.inputKnown.has(id))) return null;
    return this.helpers.askedBy(sessionId, toolCall?.rawInput);
  }

  private onNotification(message: RpcMessage): void {
    if (message.method === "_goose/unstable/session/update") {
      this.onGooseUpdate(message);
      return;
    }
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
      this.emit(sessionId, { type: "commands.update", commands: readCommands(update.availableCommands) });
      return;
    }
    // The harness's own title for the conversation. Claude Code's bridge sends it
    // a few seconds into the first answer, and again when a conversation is picked up.
    if (update.sessionUpdate === "session_info_update") {
      // Goose tells the run id of the turn that is going, and null once it has ended.
      const goose = update._meta?.goose;
      if (sessionId !== null && goose && typeof goose === "object" && "activeRunId" in goose) {
        if (typeof goose.activeRunId === "string") this.runs.set(sessionId, goose.activeRunId);
        else this.runs.delete(sessionId);
      }
      const title = typeof update.title === "string" ? update.title.replace(/\s+/g, " ").trim() : "";
      if (title !== "") this.emit(sessionId, { type: "title.update", title });
      return;
    }
    // A conversation being picked up again is played back by the harness. It is
    // already recorded, and the options it ends up with come with the answer to the load.
    if (sessionId !== null && this.replaying.has(sessionId)) return;
    if (update.sessionUpdate === "config_option_update" || update.sessionUpdate === "current_mode_update") {
      this.optionsChanged(sessionId, update);
      return;
    }
    if (sessionId !== null) this.noteWaiting(sessionId, update);
    if (sessionId !== null) this.noteRateLimit(sessionId, update);
    const events = this.withParent(update, this.translate(update, sessionId));
    if (events.length === 0) this.raw(sessionId, update);
    for (const event of events) this.emit(sessionId, event);
  }

  /**
   * Goose's own notices, which it sends because Catervas declares them at the handshake. A helper's start and end are
   * used. Its counts of tokens, which come after every call to the model, are not kept: the cost comes in the
   * standard usage update as well.
   */
  private onGooseUpdate(message: RpcMessage): void {
    const update = message.params?.update ?? {};
    if (update.sessionUpdate === "usage_update" || update.sessionUpdate === "message_usage") return;
    if (update.sessionUpdate === "status_message" && typeof update.status?.message === "string") {
      if (this.helpers.notice(update.status.message)) return;
      if (update.status.type === "progress") return;
    }
    this.raw(typeof message.params?.sessionId === "string" ? message.params.sessionId : null, message);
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
    if (kind === "tool_call_update" && claudeCode?.toolResponse !== undefined && typeof claudeCode.parentToolUseId !== "string") {
      this.waiting.toolResult(sessionId, typeof claudeCode.toolName === "string" ? claudeCode.toolName : null, claudeCode.toolResponse, update.rawInput ?? null);
    }
    if (kind === "agent_message_chunk" || kind === "agent_thought_chunk" || kind === "tool_call") {
      this.waiting.activity(sessionId, this.prompting.has(sessionId));
    }
    // A compaction the bridge starts by itself, when a conversation has been left long enough for Claude's memory
    // of it to run out, is a turn of its own with no cost at its end: it is over once its step has finished.
    if (
      (kind === "tool_call" || kind === "tool_call_update") &&
      claudeCode?.toolName === "compact" &&
      (update.status === "completed" || update.status === "failed") &&
      !this.prompting.has(sessionId)
    ) {
      this.waiting.cycleEnded(sessionId);
    }
    if (kind === "usage_update" && update.cost !== undefined) {
      const origin = update._meta?.["_claude/origin"];
      if (origin?.kind === "peer" && origin.handback === true && typeof origin.senderTaskId === "string") {
        this.waiting.handedBack(sessionId, origin.senderTaskId);
      }
      if (!this.prompting.has(sessionId)) this.waiting.cycleEnded(sessionId);
    }
  }

  /** Conversations whose open turn Catervas cancelled because the usage limit refused it. */
  private limited = new Set<string>();

  /**
   * Claude Code's bridge says in a usage update when the person's usage limit refuses the model's calls
   * (`_meta["_claude/rateLimit"].status` "rejected"). The bridge keeps the turn open while a helper still works
   * in the background, so the chat showed "working" when no model call could succeed (card kcard_713cfb9efa).
   * Catervas says that the limit was reached, with when it resets, and cancels the turn, which then ends as a failure.
   */
  private noteRateLimit(sessionId: string, update: any): void {
    if (update.sessionUpdate !== "usage_update") return;
    const limit = update._meta?.["_claude/rateLimit"];
    if (!limit || limit.status !== "rejected") return;
    // An account that pays for extra usage goes on working past its plan's limit.
    if (limit.isUsingOverage === true || limit.overageInUse === true || limit.overageStatus === "allowed" || limit.overageStatus === "allowed_warning") return;
    if (!this.prompting.has(sessionId) || this.limited.has(sessionId)) return;
    this.limited.add(sessionId);
    const resets = typeof limit.resetsAt === "number" && Number.isFinite(limit.resetsAt) ? new Date(limit.resetsAt * 1000) : null;
    const when = resets && !Number.isNaN(resets.getTime()) ? ` It resets at ${resets.toISOString().slice(0, 16).replace("T", " ")} UTC.` : "";
    this.emit(sessionId, { type: "error", message: `Usage limit reached: the model refuses more work for now.${when}` });
    this.cancel(sessionId);
  }

  /** The input last passed on for each tool call still going, so that the same input is not passed on with every update. */
  private inputKnown = new Map<string, string>();

  /**
   * The status last passed on for each tool call. An update may leave its status out, which means it did not
   * change: the bridge sends a compaction's token counts in an update after the one that finished it.
   */
  private statusKnown = new Map<string, "running" | "ok" | "failed">();

  /** The status an update gives its tool call, or the one it had when the update leaves it out. */
  private statusOf(id: string, status: unknown): "running" | "ok" | "failed" {
    const now = status === undefined || status === null ? (this.statusKnown.get(id) ?? "running") : toolStatus(status);
    this.statusKnown.delete(id);
    this.statusKnown.set(id, now);
    // Kept for the most recent calls only, so that a conversation that goes on for days does not grow it without end.
    if (this.statusKnown.size > STATUSES_KEPT) this.statusKnown.delete(this.statusKnown.keys().next().value!);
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
    if (finished) this.inputKnown.delete(id);
    else if (now !== undefined) this.inputKnown.set(id, now);
    return now === undefined || now === known ? undefined : input;
  }

  private translate(update: any, sessionId: string | null = null): AgentEvent[] {
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const text = contentText(update.content);
        return text === null ? [] : [{ type: "message.delta", role: "assistant", text }];
      }
      case "user_message_chunk": {
        // Goose shows a steered message again when it reads it. Catervas showed it already, when it was taken.
        if (update._meta?.goose?.steer === true) return [];
        const text = contentText(update.content);
        return text === null ? [] : [{ type: "message.delta", role: "user", text }];
      }
      case "agent_thought_chunk": {
        const text = contentText(update.content);
        return text === null ? [] : [{ type: "thought.delta", text }];
      }
      case "tool_call": {
        const id = String(update.toolCallId);
        if (hasInput(update.rawInput)) this.inputKnown.set(id, JSON.stringify(update.rawInput));
        const events: AgentEvent[] = [
          {
            type: "tool.call",
            id,
            name: String(update.title ?? id),
            kind: toolKind(update.kind),
            input: update.rawInput,
          },
        ];
        if (update.status && update.status !== "pending") {
          events.push({ type: "tool.update", id, status: this.statusOf(id, update.status) });
        }
        return events;
      }
      case "tool_call_update": {
        const output =
          update.content !== undefined || update.rawOutput !== undefined
            ? { content: update.content, raw: update.rawOutput }
            : undefined;
        // Cato's helper: the delegate call finishes at once, but the helper works on, so the call stays running until
        // the helper ends (goose-helpers.ts), and Goose's "Delegated to subagent …" is not the helper's answer.
        const child = update._meta?.goose?.subagentSessionId;
        if (typeof child === "string" && child !== "" && sessionId !== null && update.status === "completed") {
          this.helpers.started(sessionId, String(update.toolCallId), child);
          return [{ type: "tool.update", id: String(update.toolCallId), status: this.statusOf(String(update.toolCallId), "in_progress") }];
        }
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
      // What the conversation has cost so far, where the program says so in dollars (card kcard_b5862c31bc).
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

/** Whether a tool's input says something: not missing and not an empty object. */
function hasInput(input: unknown): boolean {
  if (input === undefined || input === null) return false;
  return typeof input !== "object" || Object.keys(input).length > 0;
}
