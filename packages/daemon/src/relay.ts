import { createHash } from "node:crypto";
import { catervasOpening, questionsInWords, readAttachmentNote, withoutWorkspaceNote, type PermissionOption, type StoredEvent } from "@catervas/core";
import { askedText } from "./asked-text.js";
import { givenFile, givenInstead, takeIncoming, type GivenEvent, type IncomingFile, type OutgoingFile } from "./bridge-files.js";
import { updateLast } from "./bridge-retry.js";
import { deliver, deliveryNote, WaitingMessages, type Delivery } from "./bridge-steer.js";
import { CatervasError } from "./errors.js";
import type { AgentManager, AgentView } from "./manager.js";
import { askedInput, type PendingPermission } from "./manager-shared.js";

/**
 * Carries one agent's conversation to and from one chat thread on a chat
 * service: what is typed there goes to the agent, and what the agent says,
 * does and asks comes back. The chat service itself is behind `RelayTarget`
 * and its way of writing text behind `RelayStyle`, so the same relay serves
 * any service. Slack uses it; Discord has its own copy of the same rules.
 */

/** One message as the relay wants it shown. */
export interface RelayMessage {
  /** The text, already written in the chat service's own way. */
  content: string;
  buttons?: { id: string; label: string; tone: "allow" | "reject" }[];
}

/** Where the messages go. */
export interface RelayTarget {
  /** Post a message and return its id. */
  send(message: RelayMessage): Promise<string>;
  edit(messageId: string, message: RelayMessage): Promise<void>;
  /**
   * Post a file the agent gave, as an ordinary upload with the agent's note as its text. Gives null once it is
   * posted, or a sentence saying why the service cannot take it, such as a permission the app was never given.
   */
  upload(file: OutgoingFile): Promise<string | null>;
}

/** How the chat service writes things. */
export interface RelayStyle {
  /** The service's name, as a sentence names it, such as "Slack". */
  service: string;
  /** The longest piece of text one message may hold. */
  limit: number;
  /** Cut a long text into pieces of at most `limit`. */
  split(text: string, limit: number): string[];
  /** A quiet line, such as "Using: read a file". */
  note(text: string): string;
  strong(text: string): string;
  /**
   * Any text about to be sent, as the service shows it: the agent's Markdown
   * turned into the service's own way of writing, and characters the service
   * treats specially made safe. It must leave what `note` and `strong` wrote alone.
   */
  render(text: string): string;
}

/** How often a reply that is still being written is updated in the chat. */
const EDIT_INTERVAL_MS = 1500;
/** How long a line about a tool call waits, in case a question about the same call follows. */
const TOOL_LINE_DELAY_MS = 700;
/** An approval that is answered by itself within this time is never shown. */
const APPROVAL_DELAY_MS = 400;
/** Follows a question that has no answers here, such as one about the person's email. */
export const OPEN_CATERVAS = "\nOpen Catervas to answer.";

const STATE_WORDS: Record<AgentView["state"], string> = {
  provisioning: "being set up",
  stopped: "stopped",
  starting: "starting",
  running: "running",
  stopping: "stopping",
  error: "stopped by an error",
};

/** What an agent is doing, in words. */
export function describe(agent: AgentView): string {
  if (agent.state !== "running") return STATE_WORDS[agent.state];
  if (agent.activity === "awaiting-approval") return "waiting for your approval";
  if (agent.activity === "busy") return agent.waitingForResult ? "working: waiting for a result" : "working";
  return "running, with nothing to do";
}

/** A button's id. It can be worked out again after a restart, so old buttons keep working. */
export function buttonId(agentId: string, permissionId: string, index: number): string {
  const digest = createHash("sha256").update(`${agentId}\n${permissionId}`).digest("hex");
  return `catervas:${digest.slice(0, 24)}:${index}`;
}

/** Shorten a text to `max` characters, ending it with `tail`. */
export function shorten(text: string, tail: string, max: number): string {
  return text.length <= max ? text : text.slice(0, Math.max(0, max - tail.length)) + tail;
}

/** One line of text, for naming a tool. */
export function oneLine(text: string, max = 300): string {
  return shorten(text.replace(/\s+/g, " ").trim(), "…", max);
}

interface Draft {
  messageId: string | null;
  text: string;
  /** What the chat currently shows for it. */
  shown: string;
  /** An update of it waits for its turn, and will show everything written until then. */
  waits: boolean;
  /** How many full messages of `text` are there already, when an update failed after them. They are not sent again. */
  done: number;
}
const emptyDraft = (): Draft => ({ messageId: null, text: "", shown: "", waits: false, done: 0 });

export class Relay {
  /** The conversation this thread is following. */
  sessionId: string | null = null;
  private draft: Draft = emptyDraft();
  private timer: NodeJS.Timeout | null = null;
  /** Writes happen one after another, in the order they were asked for. */
  private queue: Promise<void> = Promise.resolve();
  private readonly tools = new Map<string, { name: string; written: boolean; timer: NodeJS.Timeout | null }>();
  private readonly approvals = new Map<string, { messageId: string; tool: string; options: PermissionOption[] }>();
  private readonly approvalTimers = new Map<string, NodeJS.Timeout>();
  /** Messages typed in the chat, which must not be shown there a second time. */
  private readonly typedHere: string[] = [];
  /** Messages from the chat are handled one at a time, in the order they came. */
  private inbox: Promise<unknown> = Promise.resolve();
  /** Messages typed while the agent worked, which its program could not take then: they go when the reply ends. */
  private readonly waiting = new WaitingMessages();
  private closed = false;
  /** Ends the new tries of an update for good, once Catervas leaves the chat. */
  private readonly left = new AbortController();

  constructor(
    private readonly manager: AgentManager,
    readonly agentId: string,
    private readonly target: RelayTarget,
    private readonly style: RelayStyle,
    private readonly onProblem: (text: string) => void,
  ) {}

  private get name(): string {
    try {
      return this.manager.get(this.agentId).name;
    } catch {
      return "The agent";
    }
  }

  close(): void {
    this.closed = true;
    this.left.abort();
    if (this.timer) clearTimeout(this.timer);
    for (const timer of this.approvalTimers.values()) clearTimeout(timer);
    for (const tool of this.tools.values()) if (tool.timer) clearTimeout(tool.timer);
  }

  /** Ask again the questions that were already waiting, as when the thread is first connected. */
  askWaiting(): void {
    for (const permission of this.manager.get(this.agentId).pendingPermissions) {
      this.askApproval(permission);
    }
  }

  // ---- from the agent to the chat -----------------------------------------

  onEvent(stored: StoredEvent): void {
    if (this.closed) return;
    const { event, sessionId } = stored;
    const style = this.style;

    // The messages that waited for the end of this reply go now, after the events of the reply itself.
    if (event.type === "turn.end" && this.waiting.waitsFor(sessionId)) setTimeout(() => this.sendWaiting(), 0);

    // A question is shown whichever conversation it comes from, because the agent cannot go on without an answer.
    if (event.type === "permission.request") {
      const tool = event.toolCallId === undefined ? undefined : this.tools.get(event.toolCallId);
      if (tool) {
        if (tool.timer) clearTimeout(tool.timer);
        tool.timer = null;
        tool.written = true;
      }
      const timer = setTimeout(() => {
        this.approvalTimers.delete(event.id);
        this.askApproval({ id: event.id, tool: event.tool, toolKind: event.toolKind, warnings: event.warnings, options: event.options, askedBy: event.askedBy, ...askedInput(event) });
      }, APPROVAL_DELAY_MS);
      this.approvalTimers.set(event.id, timer);
      return;
    }
    if (event.type === "permission.resolved") {
      const timer = this.approvalTimers.get(event.id);
      if (timer) {
        clearTimeout(timer);
        this.approvalTimers.delete(event.id);
        return;
      }
      this.enqueue(async () => {
        const asked = this.approvals.get(event.id);
        if (!asked) return;
        this.approvals.delete(event.id);
        const chosen = asked.options.find((option) => option.id === event.choice);
        await this.edit(asked.messageId, {
          content: `${style.strong(`${shorten(this.name, "…", 200)} asked to:`)} ${asked.tool}\n${style.note(
            chosen ? `Answered: ${chosen.label}` : "No longer waiting for an answer.",
          )}`,
        });
      });
      return;
    }

    // What a subagent says and does is shown only in the dashboard, beside the chat; here only the main agent speaks.
    if ("parent" in event && event.parent !== undefined) return;
    // The thread follows whichever conversation was written in last.
    if (event.type === "message.delta" && event.role === "user") {
      if (this.sessionId !== sessionId) {
        this.finishDraft();
        this.sessionId = sessionId;
      }
      // A message that carried files reaches the agent with a note naming them under what was typed.
      const typed = this.typedHere.indexOf(readAttachmentNote(event.text).body.trim());
      if (typed >= 0) {
        this.typedHere.splice(typed, 1);
        return;
      }
      this.finishDraft();
      // What Catervas told the agent, such as a card it was given, was not written by the person in the dashboard.
      const heading = catervasOpening(event.text) ? "From Catervas:" : "Written in the dashboard:";
      // The note on what is going on in the workspace was for the agent, not part of the message.
      this.post({ content: `${style.note(heading)}\n${shorten(withoutWorkspaceNote(event.text).body, "…", style.limit - 100)}` });
      return;
    }
    if (sessionId !== null && sessionId !== this.sessionId) return;

    switch (event.type) {
      case "message.delta":
        this.write(event.text);
        break;
      case "tool.call":
        this.tools.set(event.id, { name: event.name, written: false, timer: null });
        break;
      case "tool.update": {
        const tool = this.tools.get(event.id) ?? { name: "a tool", written: false, timer: null };
        if (event.name !== undefined) tool.name = event.name;
        if (event.status === "running") {
          // The line waits for the settled name, and a moment longer in case a question about this very call follows.
          if (event.name !== undefined && !tool.written && tool.timer === null) {
            tool.timer = setTimeout(() => {
              tool.timer = null;
              tool.written = true;
              this.writeLine(style.note(`Using: ${oneLine(tool.name)}`));
            }, TOOL_LINE_DELAY_MS);
          }
          this.tools.set(event.id, tool);
          break;
        }
        if (tool.timer) clearTimeout(tool.timer);
        if (event.status === "failed") this.writeLine(style.note(`Did not succeed: ${oneLine(tool.name)}`));
        else if (!tool.written) this.writeLine(style.note(`Used: ${oneLine(tool.name)}`));
        this.tools.delete(event.id);
        break;
      }
      case "error":
        this.writeLine(`${style.strong("Something went wrong:")} ${event.message}`);
        this.flush();
        break;
      case "question.asked":
        // The service shows no card, so the questions are written out, to be answered in words.
        this.writeLine(questionsInWords(event.questions, (words) => style.strong(words)));
        this.flush();
        break;
      case "file.given":
        // The file goes after what the reply has said so far, as in the chat.
        this.finishDraft();
        this.giveFile(event);
        break;
      case "turn.end":
        if (event.reason === "cancelled") this.writeLine(style.note("Stopped."));
        if (event.reason === "limit") this.writeLine(style.note("The reply ended because the harness reached its limit."));
        for (const tool of this.tools.values()) if (tool.timer) clearTimeout(tool.timer);
        this.tools.clear();
        this.finishDraft();
        break;
      default:
        break;
    }
  }

  /** Post a file the agent gave, or say where to download it when the service cannot take it. */
  private giveFile(event: GivenEvent): void {
    this.enqueue(async () => {
      let why: string | null;
      try {
        why = await this.target.upload(await givenFile(this.manager, event));
      } catch (error) {
        why = `It could not be posted in ${this.style.service}: ${(error as Error).message}`;
      }
      if (why !== null) await this.send({ content: givenInstead(this.name, event, why) });
    });
  }

  private askApproval(asked: Pick<PendingPermission, "id" | "tool" | "input" | "inputCut" | "warnings" | "options" | "askedBy"> & { toolKind?: PendingPermission["toolKind"] | undefined }): void {
    this.finishDraft();
    const { id: permissionId, options } = asked;
    // A harness may name a whole shell command here; a message that is too long would never appear.
    const { before, tool } = askedText(asked);
    this.enqueue(async () => {
      if (before !== null) {
        const text = `${this.style.strong(`${shorten(this.name, "…", 200)} asks for your approval of this step:`)}\n${before}`;
        for (const content of this.style.split(text, this.style.limit)) await this.send({ content });
      }
      const messageId = await this.send({
        content: `${this.style.strong(`${asked.askedBy === undefined ? "" : "A subagent of "}${shorten(this.name, "…", 200)} asks to:`)} ${tool}${options.length === 0 ? OPEN_CATERVAS : ""}`,
        buttons: options.slice(0, 5).map((option, index) => ({
          id: buttonId(this.agentId, permissionId, index),
          label: option.label.slice(0, 75),
          tone: option.kind.startsWith("allow") ? "allow" : "reject",
        })),
      });
      this.approvals.set(permissionId, { messageId, tool, options });
    });
  }

  private write(text: string): void {
    this.draft.text += text;
    if (this.draft.text.length > this.style.limit) this.flush();
    else if (!this.timer) this.timer = setTimeout(() => this.flush(), EDIT_INTERVAL_MS);
  }

  private writeLine(line: string): void {
    const text = this.draft.text;
    this.write(`${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`);
  }

  /**
   * Bring the chat up to date with what has been written so far. One update that waits is enough, because it shows
   * what is there when its turn comes. With one for each word, a long reply was still being updated long after its end.
   */
  private flush(last = false): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const draft = this.draft;
    if (draft.waits && !last) return;
    draft.waits = true;
    this.queue = this.queue.then(() => void (draft.waits = false));
    this.enqueue(() => this.show(draft, last));
  }

  /**
   * The last update of a message always goes, and is tried again when it fails, because no update after it would make
   * it good. What is written later waits meanwhile, so the order stays.
   */
  private finishDraft(): void {
    this.flush(true);
    this.draft = emptyDraft();
  }

  private async show(draft: Draft, final: boolean): Promise<void> {
    const text = draft.text;
    const pieces = this.style.split(text, this.style.limit);
    for (const [index, piece] of pieces.entries()) {
      if (index < draft.done) continue;
      // Catervas can leave the chat while the piece before is on its way.
      if (this.closed) return;
      const last = index === pieces.length - 1;
      const content = piece.trimEnd();
      if (content !== "" && content !== draft.shown) {
        const id = draft.messageId;
        const update = async () => {
          if (id === null) draft.messageId = await this.send({ content });
          else await this.edit(id, { content });
        };
        // A new message can be there although the service answered with an error, so it is never sent again.
        await (final && id !== null ? updateLast(update, this.left.signal) : update());
        draft.shown = content;
      }
      if (!last) {
        draft.messageId = null;
        draft.shown = "";
        draft.done = index + 1;
      }
    }
    draft.done = 0;
    draft.text = pieces[pieces.length - 1]! + draft.text.slice(text.length);
  }

  post(message: RelayMessage): void {
    this.enqueue(async () => {
      await this.send(message);
    });
  }

  /** Every message goes out in the service's own way of writing. */
  private send(message: RelayMessage): Promise<string> {
    return this.target.send({ ...message, content: this.style.render(message.content) });
  }

  private edit(messageId: string, message: RelayMessage): Promise<void> {
    return this.target.edit(messageId, { ...message, content: this.style.render(message.content) });
  }

  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(async () => {
      if (this.closed) return;
      try {
        await task();
      } catch (error) {
        this.onProblem(`A message from ${this.name} could not be shown: ${(error as Error).message}`);
      }
    });
  }

  /** Waits until everything asked for so far has been written. For tests and for closing tidily. */
  settled(): Promise<void> {
    return this.queue;
  }

  // ---- from the chat to the agent -----------------------------------------

  /**
   * A message typed in the chat, with the files attached to it. Returns a reply to show, if there is one, such as
   * a sentence for each file that was not passed on.
   */
  receive(text: string, files: readonly IncomingFile[] = []): Promise<string | null> {
    if (text.trim() === "" && files.length === 0) return Promise.resolve(null);
    // Two messages close together are handled in turn, so they cannot both begin a new conversation.
    const handled = this.inbox.then(() => this.handle(text, files));
    this.inbox = handled.catch(() => undefined);
    return handled;
  }

  private async sessionFor(): Promise<string> {
    const sessions = this.manager.sessions(this.agentId).filter((session) => session.live || session.resumable);
    const following = sessions.find((session) => session.id === this.sessionId);
    if (following) return following.id;
    const newest = sessions.sort((a, b) => b.createdAt - a.createdAt)[0];
    return newest ? newest.id : (await this.manager.newSession(this.agentId)).id;
  }

  private async handle(text: string, files: readonly IncomingFile[]): Promise<string | null> {
    const agent = this.manager.get(this.agentId);
    if (agent.state !== "running") return `${agent.name} is ${describe(agent)}. Send !start to start it, then write again.`;
    // The files go through the same checks as in the chat; any refused is named in the answer.
    const { ids, refused } = await takeIncoming(this.manager, this.agentId, files, this.style.service);
    const refusals = refused.length === 0 ? null : refused.join("\n");
    if (text.trim() === "" && ids.length === 0) return refusals;
    const send = async (sessionId: string): Promise<Delivery> => {
      if (this.sessionId !== sessionId) this.finishDraft();
      this.sessionId = sessionId;
      return this.deliverHere(sessionId, text, ids);
    };
    let delivery: Delivery = "sent";
    try {
      const sessionId = await this.sessionFor();
      try {
        delivery = await send(sessionId);
      } catch (error) {
        // A conversation from before a restart that could not be picked up again: the message begins a new one.
        if (!(error instanceof CatervasError) || error.status !== 409) throw error;
        const open = this.manager.sessions(this.agentId).find((each) => each.id === sessionId);
        if (open?.live) throw error;
        this.post({ content: this.style.note("The earlier conversation could not be picked up again, so this message begins a new one.") });
        delivery = await send((await this.manager.newSession(this.agentId, { inPlaceOf: sessionId })).id);
      }
      const note = deliveryNote(delivery, agent.name);
      return [note === null ? null : this.style.note(note), refusals].filter((line) => line !== null).join("\n") || null;
    } catch (error) {
      return (error as Error).message;
    }
  }

  /**
   * Hand a message from the chat to the agent: into its work while it is busy, where its program can take one, or
   * else kept until the reply ends. What was typed here is noted, so that it is not shown here a second time.
   */
  private async deliverHere(sessionId: string, text: string, ids: readonly string[]): Promise<Delivery> {
    this.typedHere.push(text.trim());
    let delivery: Delivery;
    try {
      delivery = await deliver(this.manager, this.agentId, sessionId, text, ids);
    } catch (error) {
      this.typedHere.splice(this.typedHere.indexOf(text.trim()), 1);
      throw error;
    }
    if (delivery !== "waits") return delivery;
    this.typedHere.splice(this.typedHere.indexOf(text.trim()), 1);
    this.waiting.add(sessionId, text, ids);
    // The reply may have ended while the message was on its way.
    if (!this.manager.busyIn(this.agentId, sessionId)) setTimeout(() => this.sendWaiting(), 0);
    return "waits";
  }

  /** Send the messages that waited for the end of the agent's reply, as one, in the order they came. */
  private sendWaiting(): void {
    const handled = this.inbox.then(async () => {
      if (this.closed) return;
      const taken = this.waiting.take();
      if (!taken) return;
      try {
        await this.deliverHere(taken.sessionId, taken.text, taken.uploads);
      } catch (error) {
        this.post({ content: `The waiting message did not reach ${this.name}: ${(error as Error).message}` });
      }
    });
    this.inbox = handled.catch(() => undefined);
  }

  /** A button pressed in the chat. Returns a reply to show, if there is one. */
  async press(buttonIdPressed: string): Promise<string | null> {
    const agent = this.manager.get(this.agentId);
    for (const permission of agent.pendingPermissions) {
      const index = permission.options.findIndex((_option, at) => buttonId(this.agentId, permission.id, at) === buttonIdPressed);
      if (index < 0) continue;
      try {
        await this.manager.resolvePermission(this.agentId, permission.id, permission.options[index]!.id);
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    }
    return "That question is no longer waiting for an answer.";
  }

  /** A command typed in the chat, such as "status". */
  async command(name: string): Promise<string> {
    const id = this.agentId;
    const style = this.style;
    try {
      switch (name) {
        case "status": {
          const agent = this.manager.get(id);
          const waiting = agent.pendingPermissions.length;
          return [
            `${style.strong(agent.name)} is ${describe(agent)}.`,
            waiting > 0 ? `It has ${waiting} ${waiting === 1 ? "question" : "questions"} waiting for you.` : "",
            agent.error ? `The last problem was: ${agent.error}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        }
        case "start":
          return `${(await this.manager.start(id)).name} is running.`;
        case "stop":
          return `${(await this.manager.stop(id)).name} is stopped.`;
        case "restart":
          return `${(await this.manager.restart(id)).name} has been restarted.`;
        case "new": {
          const session = await this.manager.newSession(id);
          this.finishDraft();
          this.sessionId = session.id;
          return `A new conversation with ${this.name} has begun. Your next message starts it.`;
        }
        case "cancel": {
          const agent = this.manager.get(id);
          if (this.sessionId === null || agent.activity === "idle" || agent.state !== "running") {
            return `${agent.name} is not working on anything.`;
          }
          await this.manager.cancel(id, this.sessionId);
          return `${agent.name} has been asked to stop.`;
        }
        default:
          return "That command is not known. Send !help to see the ones there are.";
      }
    } catch (error) {
      return (error as Error).message;
    }
  }
}
