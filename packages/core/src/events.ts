import { z } from "zod";
import { ChatAnswer, ChatQuestion } from "./chat-questions.js";

/** What kind of action a tool call performs. Drives the "auto-approve read-only" policy. */
export const ToolKind = z.enum([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  /** A change of the harness's own mode, such as leaving plan mode once the plan is approved. */
  "switch_mode",
  "other",
]);
export type ToolKind = z.infer<typeof ToolKind>;

export const AutomaticMessage = z.enum(["limitReset", "openRequests"]);
export type AutomaticMessage = z.infer<typeof AutomaticMessage>;

export const PermissionOption = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.enum(["allow_once", "allow_always", "reject_once", "reject_always"]),
});
export type PermissionOption = z.infer<typeof PermissionOption>;

export const PlanStep = z.object({
  text: z.string(),
  status: z.enum(["pending", "in_progress", "done"]),
});
export type PlanStep = z.infer<typeof PlanStep>;

/**
 * A command the harness says it understands when typed at the start of a
 * message, such as "/compact". Typing it is all it takes; the harness reads it.
 */
export const SlashCommand = z.object({
  /** As the harness names it, without the slash. */
  name: z.string(),
  description: z.string(),
  /** What may be typed after it, when it takes something, such as "<model>". */
  hint: z.string().nullable(),
});
export type SlashCommand = z.infer<typeof SlashCommand>;

/** One of a harness's own options as it reports it, such as its mode. See HarnessOption. */
export const ReportedOption = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  category: z.string().nullable().optional(),
  value: z.string(),
  choices: z.array(z.object({ value: z.string(), name: z.string(), description: z.string().nullable() })),
});

/** One thing a conversation waits on after the agent's reply ended. */
export const WaitingItem = z.object({
  kind: z.enum(["command", "watch", "wakeup", "agent", "own-turn"]),
  /** The harness's own id for it. */
  id: z.string(),
  /** When it ends by itself at the latest, in milliseconds since 1970, or null when nothing limits it. */
  until: z.number().nullable(),
});
export type WaitingItem = z.infer<typeof WaitingItem>;

/**
 * The one event format every harness is translated into. The dashboard and
 * Discord only ever see these, whatever harness produced them.
 */
export const AgentEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("message.delta"),
    role: z.enum(["assistant", "user"]),
    replyModel: z.string().optional(),
    automatic: AutomaticMessage.optional(),
    text: z.string(),
    /** A person's message that reached the agent in the middle of its work, which it read without stopping. */
    steer: z.literal(true).optional(),
    /**
     * Catervas's own, on a message to the agent: the person did not write it in the chat, so the cards of questions
     * that wait in the conversation stay open. The answers from another card come this way, and so do Catervas's
     * notices. Left out in events from before 25 December 2026, when every message closed the cards.
     */
    keepsQuestions: z.literal(true).optional(),
    /**
     * The id of the tool call that started the subagent that said or did this, when a subagent did: Claude Code marks
     * every step of a subagent with its Agent call. Left out for the main agent.
     */
    parent: z.string().optional(),
  }),
  z.object({ type: z.literal("thought.delta"), text: z.string(), parent: z.string().optional() }),
  z.object({
    type: z.literal("tool.call"),
    id: z.string(),
    name: z.string(),
    kind: ToolKind,
    input: z.unknown().optional(),
    /** The subagent that made the call, as on message.delta. */
    parent: z.string().optional(),
  }),
  z.object({
    type: z.literal("tool.update"),
    id: z.string(),
    status: z.enum(["running", "ok", "failed"]),
    /** A better name for the call, once the harness knows what it is doing. */
    name: z.string().optional(),
    /** What went in, when the harness gives it only after the call began, as Claude Code does. */
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    /** The subagent whose call this is, as on message.delta. */
    parent: z.string().optional(),
    /**
     * For a call that started a subagent in the background: the subagent's id in the conversation's waiting list
     * (waiting.update), which it leaves when the subagent ends. The call itself finishes at once.
     */
    task: z.string().optional(),
    /**
     * For a call that started a subagent: the model the subagent runs on, as the agent program reports it, such as
     * "claude-haiku-5-5". Only conversations from before 21 December 2026 hold it.
     */
    model: z.string().optional(),
  }),
  z.object({ type: z.literal("plan.update"), steps: z.array(PlanStep) }),
  z.object({
    type: z.literal("permission.request"),
    id: z.string(),
    tool: z.string(),
    /**
     * The tool's own name as the harness knows it, when the harness gives it
     * beside the words it shows, such as "mcp__notes__search" for the tool
     * "search" of the connector "notes".
     */
    toolName: z.string().optional(),
    toolKind: ToolKind.optional(),
    toolCallId: z.string().optional(),
    /**
     * What the call was given, when the harness sends it with its question, as Claude Code does. Catervas reads it to
     * tell whether an artifact tool's call is about a design system, which asks nobody (manager.ts).
     */
    input: z.unknown().optional(),
    options: z.array(PermissionOption),
    /**
     * Only in chats from before Personal email left Catervas (27 December 2026): a question about the person's email
     * ("email"), or emails that the agent wrote and that waited for the person ("drafts", answered with
     * "<sent>/<all>"). It has no answers of its own (`options` is empty). Catervas makes no new one.
     */
    review: z.enum(["email", "drafts"]).optional(),
    /**
     * Set when Catervas answers the harness's question itself, as for its own tools and for a connector's tool that it
     * checks itself. The person never saw this question, so the chat does not say that they answered it.
     */
    auto: z.boolean().optional(),
    /**
     * What the person must know before they allow the step, in plain sentences, when Catervas knows of a danger
     * (`dangersOf`). Only Catervas writes it. A step without one is not shown to be safe.
     */
    warnings: z.array(z.string()).optional(),
    /** The files that the step is about, where the program names them beside its question and not in the input, as Codex does. */
    files: z.array(z.string()).optional(),
    /** What the call was given, in plain words, for a tool that Catervas knows (`jobInWords`). Only Catervas writes it. */
    inWords: z.string().optional(),
    /**
     * The call that started the subagent that asks, when a subagent asked in the main conversation. Not
     * `parent`, which would take the question out of the main chat.
     */
    askedBy: z.string().optional(),
  }),
  z.object({
    type: z.literal("permission.resolved"),
    id: z.string(),
    /** The chosen option id, or null when the request was cancelled. */
    choice: z.string().nullable(),
  }),
  /** The model that answered, as the agent program reports it: with its use of tokens, or when it moved to another. */
  z.object({ type: z.literal("model.report"), model: z.string(), source: z.enum(["usage", "reroute"]) }),
  /**
   * What the conversation's model use has cost so far, in US dollars, as the agent program reports it at the end of
   * a reply, as Claude Code's bridge does from Claude Code's own result. A running total for the
   * conversation, which starts again when the program does; Catervas works out each reply's part.
   */
  z.object({ type: z.literal("cost.total"), usd: z.number() }),
  z.object({
    type: z.literal("usage"),
    inputTokens: z.number(),
    outputTokens: z.number(),
    costUsd: z.number().optional(),
  }),
  /**
   * What the conversation is still waiting on after the reply ended, as the harness reported each one: a command
   * left running in the background, a watch on a condition, a wake-up the agent set, a helper agent, or a turn the
   * harness began by itself when one of them ended. Each list replaces the one before; an empty list means nothing.
   *
   * `unfinished` names the subagents that left the list now without finishing their work. Left out where nobody knows
   * how one ended, and in events from before 29 December 2026.
   */
  z.object({ type: z.literal("waiting.update"), items: z.array(WaitingItem), unfinished: z.array(z.string()).optional() }),
  /** The harness's commands, as it lists them now. Each list replaces the one before. */
  z.object({ type: z.literal("commands.update"), commands: z.array(SlashCommand) }),
  /**
   * The harness changed one of its options by itself, such as its mode after a
   * plan was approved. It lists all of them as they now are.
   */
  z.object({ type: z.literal("options.update"), options: z.array(ReportedOption) }),
  /**
   * The harness's own name for the conversation, which it writes once it has
   * read what is being asked. It replaces the title Catervas took from the first message.
   * `own` marks a title of Codex's own making, as opposed to one that repeats a message until Codex made one.
   */
  z.object({ type: z.literal("title.update"), title: z.string(), own: z.boolean().optional() }),
  /**
   * Catervas's own: the agent gave the person a file with give_file. A copy of it is kept in the workspace's
   * files under `fileId`, taken when it was given, and the chat shows it as a card to download.
   */
  z.object({
    type: z.literal("file.given"),
    groupId: z.string(),
    fileId: z.string(),
    name: z.string(),
    bytes: z.number(),
    /** The type the browser is told the file is, such as "application/pdf". */
    fileType: z.string(),
    /** The agent's one line about it, or null. */
    note: z.string().nullable(),
  }),
  /**
   * Catervas's own: the agent asked the person questions inside the chat with ask_in_chat. The chat shows them as
   * a card to answer, and Waiting on you lists them too until they are answered (owner, 26 November 2026).
   */
  z.object({
    type: z.literal("question.asked"),
    id: z.string(),
    questions: z.array(ChatQuestion),
    /** True for a question of ask_the_person, whose answer the page "Decisions" records (threads, 19 December 2026). */
    record: z.literal(true).optional(),
    /** The request Catervas recorded for a question that came with no thread, settled by the answer. */
    request: z.string().optional(),
  }),
  /**
   * Catervas's own: the agent asked the person a question on a card of the board with ask_the_person, from this
   * conversation. The chat shows that card where it was asked, answerable there as on Waiting on you; the card
   * itself stays the one record of the question and its answer.
   */
  z.object({ type: z.literal("card.asked"), groupId: z.string(), cardId: z.string() }),
  /**
   * Catervas's own: the agent made or changed a page or spreadsheet of its workspace with the
   * workspace connection, from this conversation. The chat shows it under the reply as a card that opens it. The
   * name and kind are as they were then, so that the card still reads right after a rename or a deletion.
   */
  z.object({
    type: z.literal("item.changed"),
    groupId: z.string(),
    itemId: z.string(),
    name: z.string(),
    // "slides" and "creative" only in events stored before they left Catervas on 13 December 2026.
    kind: z.enum(["page", "sheet", "whiteboard", "spreadsheet", "slides", "creative"]),
    /** True when the call made the item, false when it changed one that was there. */
    made: z.boolean(),
    /**
     * For a page that was there, the number of its version just before this change, when the change made a new
     * version. Left out for anything else, and in events stored before 6 December 2026.
     */
    versionBefore: z.number().int().positive().optional(),
  }),
  /**
   * Catervas's own: the agent showed the person a page or spreadsheet of its workspace in this
   * conversation with show_in_chat, without changing it, such as when the person asked to see it. The chat shows it
   * under the reply as a card that opens it. It is not something the conversation made or changed, so the panel beside
   * the chat leaves it out.
   */
  z.object({
    type: z.literal("item.shown"),
    groupId: z.string(),
    itemId: z.string(),
    name: z.string(),
    kind: z.enum(["page", "sheet", "whiteboard", "spreadsheet", "slides", "creative"]),
  }),
  /** Catervas's own: the person answered the card. The answers went to the agent as a message. */
  z.object({
    type: z.literal("question.answered"),
    id: z.string(),
    answers: z.array(ChatAnswer),
    personId: z.string().nullable(),
    name: z.string().nullable(),
  }),
  /**
   * Catervas refused a tool call of one of its own connectors because the person set its category to Denied. Those
   * connectors left on 25 December 2026, so this is only in conversations from before. The person sees one quiet line.
   */
  z.object({
    type: z.literal("access.refused"),
    connector: z.string(),
    title: z.string(),
    category: z.string(),
    tool: z.string(),
  }),
  z.object({ type: z.literal("turn.start") }),
  z.object({
    type: z.literal("turn.end"),
    reason: z.enum(["done", "cancelled", "error", "limit"]),
  }),
  z.object({ type: z.literal("error"), message: z.string() }),
  /** Anything the harness emitted that has no slot above. Kept, never dropped. */
  z.object({
    type: z.literal("raw"),
    harness: z.string(),
    payload: z.unknown(),
  }),
]);
export type AgentEvent = z.infer<typeof AgentEvent>;

/** An event as stored: numbered per agent so a reader can ask for "everything after N". */
export const StoredEvent = z.object({
  seq: z.number().int().positive(),
  sessionId: z.string().nullable(),
  ts: z.number(),
  event: AgentEvent,
});
export type StoredEvent = z.infer<typeof StoredEvent>;
