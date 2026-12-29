import { catervasOpening, isCommandText, withoutWorkspaceNote, notionLinks, type AutomaticMessage, type OutsideLink, type CatervasOpening, type ChatAnswer, type ChatQuestion, readAttachmentNote, type NotedAttachment, type PermissionOption, type PlanStep, type StoredEvent, type ToolKind } from "@catervas/core";
import { startsSubagent, unprovenClaims, type OtherAgent, type TakenStep } from "./claims";
import { commandName, notDone, resultMissing, savedBy, type EndedStep } from "./failedTools";
import { changesIn, type FileChange } from "./fileChangesLogic";
import { readNewJobMessage } from "./newJobChatLogic";

/** One thing shown in a conversation. Built from the stream of events for one session. */
export type ChatItem =
  | {
      kind: "user";
      key: number;
      text: string;
      /** Set once the message has ended, when Catervas wrote it for the agent and the person did not type it. */
      automatic?: AutomaticMessage;
      fromCatervas?: CatervasOpening;
      /** What Catervas added under a person's message for the agent, such as what goes on in the workspace. */
      note?: string;
      /** The files the person attached, as Catervas noted them under the message. */
      files?: NotedAttachment[];
      /** For a message New job on the Schedule page sent, the job's settings Catervas wrote above the person's words. */
      jobSettings?: string;
      /** A message that reached the agent in the middle of its work, which it read without stopping. */
      steered?: true;
    }
  | { kind: "assistant"; key: number; text: string; replyModel?: string }
  | { kind: "thought"; key: number; text: string }
  | {
      kind: "tool";
      key: number;
      id: string;
      name: string;
      toolKind: ToolKind;
      status: "waiting" | "running" | "ok" | "failed" | "unfinished";
      input?: unknown;
      output?: unknown;
      /** The files that it changes, when the agent's program tells the change. */
      changes?: FileChange[];
      /** What the person answered when the step asked for their yes. */
      answer?: "yes" | "no";
    }
  | {
      kind: "permission";
      key: number;
      id: string;
      tool: string;
      toolKind?: ToolKind;
      options: PermissionOption[];
      /** What the person must know before they allow it. */
      warnings?: string[];
      /** A question about an email from before Personal email left Catervas, which mailHistory.ts puts in words. */
      review?: "email" | "drafts";
      /**
       * For a request to change the harness's mode, such as leaving plan mode:
       * the text that comes with it, which is the plan to be approved.
       */
      detail?: string;
      /** The change of files that waits for the answer. */
      changes?: FileChange[];
      /** undefined while it waits; the chosen option id, or null if it was withdrawn. */
      choice?: string | null;
      /** The call that started the subagent that asks, when a subagent asks. */
      askedBy?: string;
      /** The row of its step holds the answer, so the chat needs no second line for it. */
      told?: true;
    }
  | { kind: "plan"; key: number; steps: PlanStep[] }
  | {
      kind: "error";
      key: number;
      message: string;
      /** The harness refused because it was not signed in. */
      signIn: boolean;
      /** The agent replied after it, so the problem has been dealt with since. */
      resolved: boolean;
    }
  /** A line of Catervas. With `warn`, something that the reply above can say was done did not happen (failedTools.ts). */
  | { kind: "notice"; key: number; text: string; warn?: true }
  /**
   * A file the agent gave the person with give_file, shown as a card to download under the agent's reply. A
   * picture is also shown in the card itself, so that the person sees it without downloading it.
   */
  | { kind: "file"; key: number; groupId: string; fileId: string; name: string; bytes: number; note: string | null; picture: boolean }
  /**
   * A question the agent put on Waiting on you with ask_the_person from this conversation, shown here too under
   * its reply. The board's card held the question and its answer; the board left, so an old conversation only says
   * that a question was asked.
   */
  | { kind: "asked-card"; key: number; groupId: string; cardId: string }
  /**
   * A page of the workspace the agent made or changed during its reply, shown under the reply as a card
   * that opens it. Slides and creatives left Catervas on 13 December 2026, but an older conversation still names them. One card for each item in a reply, however often it was changed.
   */
  | { kind: "item"; key: number; groupId: string; itemId: string; name: string; itemKind: "page" | "sheet" | "whiteboard" | "spreadsheet" | "slides" | "creative"; made: boolean; shown?: boolean }
  /** A page in another service, such as Notion, that the agent made or changed with a connector during its reply. */
  | { kind: "outside"; key: number; link: OutsideLink }
  /**
   * Questions the agent asked inside the chat with ask_in_chat, shown as a card to answer under its reply.
   * Waiting on you lists them too until they are answered.
   */
  | {
      kind: "questions";
      key: number;
      id: string;
      questions: ChatQuestion[];
      /** undefined while the card waits for its answers. */
      answers?: ChatAnswer[];
      /** True once the person wrote in the chat after it without using the card, which then takes no answer. */
      passed?: boolean;
    };

export interface Transcript {
  items: ChatItem[];
  /** True while the agent is in the middle of a turn in this conversation. */
  busy: boolean;
  /** When the turn that goes on now began, or null. */
  since: number | null;
}

/** Which model wrote a reply, or that nobody knows. */
export function answeredBy(model: string | undefined): string {
  return model ? `Answered by ${model}` : "The agent program did not say which model answered";
}

/** Whether an error says the harness is not signed in. */
export function isSignInError(message: string): boolean {
  return /authentication|not (signed|logged) in|log ?in/i.test(message);
}

/**
 * Whether the agent's program last refused a message because it is not signed in, that is, its workspace's Model
 * center gave it no key it could use. A reply after the refusal means it has a model again.
 */
export function needsSignIn(events: StoredEvent[]): boolean {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const { event } = events[index]!;
    if (event.type === "message.delta" && event.role === "assistant") return false;
    if (event.type === "error") return isSignInError(event.message);
  }
  return false;
}

/** What an agent names in a message that the person took from its thread to another one (answerFor in betweenAgentsLogic.ts). */
const QUOTED = /^(.+) wrote in the thread “/m;

/**
 * The lines of a reply that is over, by its last event. The transcript is made anew for each new event, and reading the
 * words of each reply again was most of the work in a long thread.
 */
const claimsOf = new WeakMap<object, { from: string; lines: string[] }>();

/** The line for a subagent that ended without finishing. */
const notFinished = (name: string) => (startsSubagent(name) || name.trim() === "" ? "A subagent did not finish its work." : `The subagent “${name.trim()}” did not finish its work.`);

/**
 * Turn a session's events into what the chat shows: pieces of a message are
 * joined into one message, a tool call and its later updates become one row,
 * and an approval request carries its answer.
 *
 * With `subagent`, the thread of that subagent only: what it said and did, without the turns of the main agent, whose
 * end does not end a subagent that works in the background. Without it, the main conversation, which leaves out what
 * a subagent said and did; an approval a subagent needs stays here, where the person answers it.
 *
 * `others` are the other agents of the workspace, for a line under a reply that says that one of them did something
 * (claims.ts). Left out while they are not known.
 */
export function buildTranscript(events: StoredEvent[], sessionId: string, subagent?: string, others: readonly OtherAgent[] = []): Transcript {
  const items: ChatItem[] = [];
  const tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  const permissions = new Map<string, Extract<ChatItem, { kind: "permission" }>>();
  const modeRequests: { permission: Extract<ChatItem, { kind: "permission" }>; toolCallId: string }[] = [];
  // By the call, those of subagents too: a subagent's own steps are not in the main chat, but its approvals are.
  const changes = new Map<string, FileChange[]>();
  // The errors no reply came after yet. Only these are walked for a piece of a reply, not every item: a reply has
  // hundreds of pieces, so in a long thread that walk was most of the work.
  let unresolved: Extract<ChatItem, { kind: "error" }>[] = [];
  let busy = false;
  let since: number | null = null;
  let turnStart = 0;
  // A turn beginning or ending starts a new bubble, so that two messages from
  // the person, with an agent turn between them that said nothing, are not
  // shown glued together as one.
  let newBubble = false;
  // The person who wrote the next message, as Catervas noted just before it was sent.
  // Files the agent gave during its reply. They are shown together under the reply, once it has been written,
  // and not in the middle of it where the call happened to be made.
  let given: Extract<ChatItem, { kind: "file" | "questions" | "asked-card" | "item" | "outside" }>[] = [];
  const cards = new Map<string, Extract<ChatItem, { kind: "questions" }>>();
  // The steps of the reply under way that ended, the calls whose permission was refused, and the tools of Catervas
  // that went through in the whole conversation.
  let ended: EndedStep[] = [];
  const asksFor = new Map<string, { call: string; options: PermissionOption[] }>();
  const refused = new Set<string>();
  const saved = new Set<string>();
  let endedWell = false;
  // For the lines about what a reply claims: its steps, whether an earlier one did something, and what the thread shows
  // of artifacts and of work given to other agents.
  let taken: TakenStep[] = [];
  let worked = false;
  let artifact = false;
  const gaveWork: string[] = [];
  const claims = new Set<ChatItem>();
  // The first name of each call, and the subagents that work in the background, by their id in the waiting list.
  const firstNames = new Map<string, string>();
  const background = new Map<string, string>();
  const stoppedAgents = new Set<string>();
  const warn = (texts: Iterable<string>, seq: number, from = 0) => {
    // Each line needs a key of its own, between this event's and the next one's.
    let at = from;
    for (const text of texts) items.push({ kind: "notice", key: seq + (at += 1) / 100, text, warn: true });
    return at;
  };
  const showGiven = () => {
    items.push(...given);
    given = [];
  };

  for (const stored of events) {
    if (stored.sessionId !== sessionId) continue;
    const { event, seq } = stored;
    const changed = event.type === "tool.update" ? changesIn(event.output) : null;
    if (changed && event.type === "tool.update") changes.set(event.id, changed);
    const parent = "parent" in event ? event.parent : undefined;
    if (subagent === undefined ? parent !== undefined : parent !== subagent) continue;
    // In a subagent's thread only its words, thoughts and steps are shown.
    if (subagent !== undefined && !(event.type === "message.delta" || event.type === "thought.delta" || event.type === "tool.call" || event.type === "tool.update")) continue;
    const last = items[items.length - 1];
    switch (event.type) {
      case "message.delta":
        // A reply from the agent shows that any earlier error has been dealt with,
        // such as signing the harness in after it said authentication was required.
        if (event.role === "assistant") {
          for (const error of unresolved) error.resolved = true;
          unresolved = [];
          // All that is held of a reply in a thread that was let go (withoutAway).
          if (event.text === "" && !event.replyModel) break;
        }
        if (event.role === "user") gaveWork.push(/^From Catervas: (.+) finished the work you handed over/m.exec(event.text)?.[1] ?? "", QUOTED.exec(event.text)?.[1] ?? "");
        // A message from the person begins after the files the agent gave before it.
        if (event.role === "user" && given.length > 0) showGiven();
        // A card the person did not use before writing in the chat is passed by: an old click would answer a
        // conversation that has moved on. Answers from another card and notices of Catervas leave it open.
        if (event.role === "user" && !event.keepsQuestions) for (const card of cards.values()) if (card.answers === undefined) card.passed = true;
        const latest = items[items.length - 1];
        // A message sent into the agent's work arrives whole, and is never part of the message before it.
        if (event.role === "user" && event.automatic) {
          items.push({ kind: "user", key: seq, text: event.text, automatic: event.automatic });
          newBubble = true;
          break;
        }
        if (event.role === "user" && event.steer) {
          items.push({ kind: "user", key: seq, text: event.text, steered: true });
          // What the agent says next is a new bubble below it, not the end of the one above.
          newBubble = true;
          break;
        }
        if (latest && latest.kind === event.role && !newBubble) {
          latest.text += event.text;
          if (latest.kind === "assistant" && event.replyModel) latest.replyModel = event.replyModel;
        }
        else items.push({ kind: event.role, key: seq, text: event.text, ...(event.replyModel && { replyModel: event.replyModel }) });
        newBubble = false;
        break;
      case "thought.delta":
        if (last && last.kind === "thought") last.text += event.text;
        else items.push({ kind: "thought", key: seq, text: event.text });
        break;
      case "tool.call": {
        const tool: Extract<ChatItem, { kind: "tool" }> = {
          kind: "tool",
          key: seq,
          id: event.id,
          name: event.name,
          toolKind: event.kind,
          status: "waiting",
          input: event.input,
        };
        tools.set(event.id, tool);
        firstNames.set(event.id, event.name);
        items.push(tool);
        break;
      }
      case "tool.update": {
        const tool = tools.get(event.id);
        if (!tool) break;
        tool.status = event.status;
        if (event.name !== undefined) tool.name = event.name;
        if (event.input !== undefined) tool.input = event.input;
        if (event.output !== undefined) tool.output = event.output;
        if (changed) tool.changes = changed;
        if (event.task !== undefined) background.set(event.task, tool.name);
        if (event.status !== "running") {
          const first = firstNames.get(event.id)!;
          taken.push({ name: tool.name, first, kind: tool.toolKind, ok: event.status === "ok" });
          if (startsSubagent(first) && event.status === "ok") stoppedAgents.delete(notFinished(tool.name));
          else if (startsSubagent(first) && !refused.has(event.id)) stoppedAgents.add(notFinished(tool.name));
          const own = event.status === "ok" ? savedBy(tool.name) : null;
          if (own) saved.add(own);
          if (own === "hand_to_agent") gaveWork.push(answerOf(tool.output) ?? "");
          const command = tool.toolKind === "execute";
          ended.push({ name: command ? commandName(tool.name, tool.input) : tool.name, command, ok: event.status === "ok", answer: answerOf(tool.output), refused: refused.has(event.id) });
        }
        // A Notion page the call made or changed is shown under the reply, as a Catervas page is.
        if (event.status === "ok" && event.output !== undefined) {
          for (const link of notionLinks(tool.name, event.output, tool.input)) {
            if (!given.some((each) => each.kind === "outside" && each.link.url === link.url)) given.push({ kind: "outside", key: seq, link });
          }
        }
        break;
      }
      case "plan.update": {
        const existing = items.find((item) => item.kind === "plan");
        if (existing && existing.kind === "plan") existing.steps = event.steps;
        else items.push({ kind: "plan", key: seq, steps: event.steps });
        break;
      }
      case "permission.request": {
        // Catervas answered this one itself, at once. The person never saw it, so nothing says that they allowed it.
        if (event.auto) break;
        const permission: Extract<ChatItem, { kind: "permission" }> = {
          kind: "permission",
          key: seq,
          id: event.id,
          tool: event.tool,
          ...(event.toolKind !== undefined && { toolKind: event.toolKind }),
          options: event.options,
          ...(event.warnings && { warnings: event.warnings }),
          ...(event.review && { review: event.review }),
          ...(event.askedBy !== undefined && { askedBy: event.askedBy }),
        };
        if (event.toolCallId !== undefined) asksFor.set(event.id, { call: event.toolCallId, options: event.options });
        const asked = event.toolCallId === undefined ? undefined : changes.get(event.toolCallId);
        if (asked) permission.changes = asked;
        if (event.toolKind === "switch_mode" && event.toolCallId !== undefined) {
          modeRequests.push({ permission, toolCallId: event.toolCallId });
        }
        permissions.set(event.id, permission);
        items.push(permission);
        break;
      }
      case "permission.resolved": {
        const permission = permissions.get(event.id);
        if (permission) permission.choice = event.choice;
        permissions.delete(event.id);
        const asks = asksFor.get(event.id);
        if (!asks) break;
        const chosen = asks.options.find((option) => option.id === event.choice);
        const yes = chosen?.kind.startsWith("allow") ?? false;
        if (!yes) refused.add(asks.call);
        // The row of the step says it, so that the person does not read each step two times.
        const row = tools.get(asks.call);
        if (chosen && row && permission) {
          row.answer = yes ? "yes" : "no";
          permission.told = true;
        }
        break;
      }
      case "question.asked": {
        // Shown under the reply, as a given file is, since the agent asks at the end of what it says.
        const card: Extract<ChatItem, { kind: "questions" }> = { kind: "questions", key: seq, id: event.id, questions: event.questions };
        cards.set(event.id, card);
        given.push(card);
        break;
      }
      case "card.asked":
        // Under the reply, as for ask_in_chat: the agent asks at the end of what it says.
        given.push({ kind: "asked-card", key: seq, groupId: event.groupId, cardId: event.cardId });
        break;
      case "question.answered": {
        const card = cards.get(event.id);
        if (card) card.answers = event.answers;
        break;
      }
      case "item.changed": {
        artifact = true;
        // Under the reply, once for each item: an item made and then changed in the same reply was made.
        const shown = given.find((each) => each.kind === "item" && each.itemId === event.itemId);
        if (shown && shown.kind === "item") {
          shown.name = event.name;
          shown.made ||= event.made;
          // An item shown and then changed in the same reply was changed.
          shown.shown = false;
        } else {
          given.push({ kind: "item", key: seq, groupId: event.groupId, itemId: event.itemId, name: event.name, itemKind: event.kind, made: event.made });
        }
        break;
      }
      case "item.shown": {
        artifact = true;
        // Under the reply, as for a change: a card that opens an item the agent showed the person with show_in_chat.
        // An item already shown or changed in the same reply keeps its one card.
        if (!given.some((each) => each.kind === "item" && each.itemId === event.itemId)) {
          given.push({ kind: "item", key: seq, groupId: event.groupId, itemId: event.itemId, name: event.name, itemKind: event.kind, made: false, shown: true });
        }
        break;
      }
      case "model.report":
        // A routing notice alone cannot verify who answered. Usage belongs to this turn only.
        if (event.source === "usage" && busy) {
          for (let index = items.length - 1; index >= turnStart; index--) {
            const reply = items[index]!;
            if (reply.kind === "assistant") {
              reply.replyModel ??= event.model;
              break;
            }
          }
        }
        break;
      case "turn.start":
        turnStart = items.length;
        ended = [];
        taken = [];
        busy = true;
        since = stored.ts;
        newBubble = true;
        break;
      case "file.given":
        given.push({
          kind: "file",
          key: seq,
          groupId: event.groupId,
          fileId: event.fileId,
          name: event.name,
          bytes: event.bytes,
          note: event.note,
          // Catervas keeps a given file only when its bytes match a kind it accepts, so a picture here is a
          // checked PNG, JPEG, WebP or GIF, never a drawing that could hold a script.
          picture: event.fileType.startsWith("image/"),
        });
        break;
      case "turn.end": {
        busy = false;
        newBubble = true;
        showGiven();
        // A tool still waiting or running when its turn is over will not finish.
        for (const tool of tools.values()) {
          if (tool.status === "waiting" || tool.status === "running") tool.status = "unfinished";
        }
        if (event.reason === "cancelled") {
          items.push({ kind: "notice", key: seq, text: "Stopped." });
        } else if (event.reason === "limit") {
          items.push({
            kind: "notice",
            key: seq,
            text: "The agent reached its limit for one turn. Send another message to continue.",
          });
        } else if (event.reason === "done") {
          // Some commands, such as /rename in Codex, do their work with no words. Without a line they look lost.
          const asked = items[items.length - 1];
          if (asked?.kind === "user" && !asked.automatic && isCommandText(asked.text)) items.push({ kind: "notice", key: seq, text: "Done." });
        }
        endedWell = event.reason === "done";
        const failures = endedWell ? notDone(ended) : [];
        const lines = warn([...failures, ...stoppedAgents], seq);
        if (since !== null && endedWell && failures.length === 0) {
          const reply = items.slice(turnStart);
          let at = turnStart - 1;
          while (at >= 0 && items[at]!.kind !== "user" && items[at]!.kind !== "assistant") at -= 1;
          const asked = items[at];
          const said = reply.flatMap((item) => (item.kind === "assistant" ? [item.text] : [])).join("\n\n");
          if (asked?.kind === "user" && !asked.automatic && said !== "") {
            const known = others.map((each) => ({ name: each.name, handed: each.handed || gaveWork.some((answer) => answer.includes(each.name)) }));
            const from = JSON.stringify([asked.text.length, said.length, taken.length, worked, artifact, known]);
            let read = claimsOf.get(event);
            if (read?.from !== from) claimsOf.set(event, (read = { from, lines: unprovenClaims({ asked: asked.text, said, steps: taken, worked, artifact, others: known }) }));
            const before = items.length;
            warn(read.lines, seq, lines);
            for (const line of items.slice(before)) claims.add(line);
          }
        }
        worked ||= taken.some((step) => step.ok && step.kind !== "read" && step.kind !== "search");
        stoppedAgents.clear();
        since = null;
        break;
      }
      case "waiting.update": {
        // A subagent in the background that ended without finishing. During a reply, its line comes below that reply.
        const names = (event.unfinished ?? []).map((id) => notFinished(background.get(id) ?? ""));
        if (busy) for (const name of names) stoppedAgents.add(name);
        else warn(names, seq);
        break;
      }
      case "error": {
        const error: Extract<ChatItem, { kind: "error" }> = {
          kind: "error",
          key: seq,
          message: event.message,
          signIn: isSignInError(event.message),
          resolved: false,
        };
        unresolved.push(error);
        items.push(error);
        break;
      }
      case "usage":
      case "raw":
      // The harness's list of commands is offered in the message box, not shown here.
      case "title.update":
      case "commands.update":
        break;
    }
  }
  showGiven();
  // A conversation that Catervas opened to make a job or a loop, whose agent ended without one and did not ask anything.
  const [first] = items;
  const latest = items.at(-1);
  if (!busy && endedWell && first?.kind === "user" && latest && !(latest.kind === "notice" && latest.warn && !claims.has(latest)) && latest.kind !== "questions") {
    const missing = resultMissing(first.text, saved);
    if (missing) items.push({ kind: "notice", key: latest.key + 0.5, text: missing, warn: true });
  }
  // A message Catervas wrote for the agent, such as that it was given a card, is told apart from what the person typed.
  for (const item of items) {
    if (item.kind !== "user") continue;
    // The note on what is going on in the workspace, which Catervas adds to a conversation's first message, is for the
    // agent: it is taken off before anything else reads the message.
    const workspace = withoutWorkspaceNote(item.text);
    item.text = workspace.body;
    const fromCatervas = catervasOpening(item.text);
    if (fromCatervas) {
      // A message Catervas wrote shows what it added for the agent under it, the workspace note included.
      if (workspace.note) fromCatervas.note = [fromCatervas.note, workspace.note].filter((each) => each !== "").join("\n\n");
      item.fromCatervas = fromCatervas;
    }
    if (workspace.note) item.note = workspace.note;
    // New job's message shows the person's words, with the settings written for the agent folded under them.
    const newJob = fromCatervas ? null : readNewJobMessage(item.text);
    if (newJob) {
      item.text = newJob.words;
      item.jobSettings = newJob.settings;
    }
    // The note naming the attached files is for the agent; the chat shows each file as a chip instead.
    if (!fromCatervas) {
      const noted = readAttachmentNote(item.text);
      if (noted.files.length > 0) {
        item.text = noted.body;
        item.files = noted.files;
      }
    }
  }
  // The plan comes with the tool call the request belongs to, in what went in or what came back.
  for (const { permission, toolCallId } of modeRequests) {
    const tool = tools.get(toolCallId);
    const detail = tool ? (textOf(tool.input) ?? textOf(tool.output)) : null;
    if (detail) permission.detail = detail;
  }
  return { items, busy, since };
}

/**
 * Whether two items show the same. The transcript is made anew for each event, so its items are new objects each
 * time; the chat draws an item again only when this says that something in it changed. A value that is itself made
 * anew, such as the files of a message, counts as changed, which costs a drawing and never hides anything.
 */
export function sameItem(before: ChatItem, after: ChatItem): boolean {
  if (before === after) return true;
  const was = before as unknown as Record<string, unknown>;
  const now = after as unknown as Record<string, unknown>;
  const names = Object.keys(now);
  return names.length === Object.keys(was).length && names.every((name) => name in was && was[name] === now[name]);
}

/** The words that a tool answered with, also from a program that gives only the answer as the tool sent it. */
function answerOf(output: unknown): string | null {
  const raw = (output as { raw?: unknown } | null | undefined)?.raw;
  return textOf(output) ?? (typeof raw === "string" ? raw : textOf(raw));
}

/** The readable text in a tool's input or output: a plan given as text, or the text blocks of its content. */
function textOf(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { plan?: unknown; content?: unknown };
  if (typeof record.plan === "string" && record.plan.trim() !== "") return record.plan;
  if (!Array.isArray(record.content)) return null;
  const texts: string[] = [];
  for (const entry of record.content as unknown[]) {
    const block = (entry as { type?: string; content?: unknown })?.type === "content"
      ? (entry as { content?: unknown }).content
      : entry;
    const text = (block as { type?: string; text?: unknown })?.type === "text" ? (block as { text?: unknown }).text : null;
    if (typeof text === "string" && text.trim() !== "") texts.push(text);
  }
  return texts.length > 0 ? texts.join("\n\n") : null;
}

/** Conversations are listed under these headings, newest first. */
export const BANDS = ["Today", "Yesterday", "This week", "Earlier"] as const;

/** Which heading a conversation started at `time` goes under, seen from `now`, by the calendar days of this computer. */
export function bandOf(time: number, now: Date): (typeof BANDS)[number] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOf = (daysAgo: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
  if (time >= startOfToday) return "Today";
  if (time >= startOf(1)) return "Yesterday";
  if (time >= startOf(6)) return "This week";
  return "Earlier";
}

/**
 * The last message the person sent, if the harness refused it: the conversation
 * ends with that message followed only by errors, with no reply and no work done.
 * This is how a harness that is not signed in answers, after Catervas has accepted the message.
 */
export function refusedMessage(items: ChatItem[]): string | null {
  let index = items.length - 1;
  let errors = 0;
  while (index >= 0 && (items[index]!.kind === "error" || items[index]!.kind === "notice")) {
    if (items[index]!.kind === "error") errors += 1;
    index -= 1;
  }
  const sent = items[index];
  return errors > 0 && sent?.kind === "user" ? sent.text : null;
}

/**
 * Whether the agent has taken up the last message the person sent: it replied,
 * thought, used a tool or asked for permission after it. Once it has, the
 * message got through and is never put back in the message box.
 */
export function answeredMessage(items: ChatItem[]): string | null {
  let index = items.length - 1;
  let answered = false;
  while (index >= 0 && items[index]!.kind !== "user") {
    if (items[index]!.kind !== "error" && items[index]!.kind !== "notice") answered = true;
    index -= 1;
  }
  const sent = items[index];
  return answered && sent?.kind === "user" ? sent.text : null;
}

/**
 * What the message box holds after a message could not be sent. The message
 * goes back in, so it need not be typed again. If the person has already started
 * typing something new, the unsent message is put before it, and nothing is lost.
 */
export function afterFailedSend(unsent: string, current: string): string {
  if (current.trim() === "") return unsent;
  return `${unsent}\n${current}`;
}
