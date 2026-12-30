/*
 * The messages of a chat for the message tree beside it and its search: the person's messages and the agent's texts, one
 * for each message that the chat draws. The tree itself leaves out the agent's texts, and adds what `eventMark` names. The dashboard holds only the latest turns of a long chat, so the service reads the
 * earlier ones with this, and it must split them as `buildTranscript` in the dashboard does (messageTree.test.ts).
 */
import { readAttachmentNote } from "./attachments.js";
import type { StoredEvent } from "./events.js";
import { catervasOpening } from "./goal.js";
import { readNewJobMessage } from "./new-job-message.js";
import { withoutWorkspaceNote } from "./workspace-note.js";

export type ChatWriter = "person" | "agent" | "catervas";

export interface ChatMessage {
  /** The number of the message's first event, which is also the key of the message in the chat. */
  key: number;
  who: ChatWriter;
  text: string;
}

/** What a line of the message tree stands for: a message, or something important that happened in the chat. */
export type ChatMarkKind = ChatWriter | "pull" | "question" | "file" | "artifact";

/** One line of the message tree: its place, what it stands for and its first words. */
export interface ChatMark {
  key: number;
  kind: ChatMarkKind;
  words: string;
  /** The address of a pull request. */
  url?: string;
}

/** What a person reads of a message of the person's side: without the notes that Catervas wrote for the agent. */
export function shownMessage(sent: string): { who: "person" | "catervas"; text: string } {
  const body = withoutWorkspaceNote(sent).body;
  const fromCatervas = catervasOpening(body);
  if (fromCatervas) return { who: "catervas", text: fromCatervas.body };
  const newJob = readNewJobMessage(body);
  const noted = readAttachmentNote(newJob ? newJob.words : body);
  return { who: "person", text: noted.body || noted.files.map((file) => file.name).join(", ") };
}

/** A text without the marks of Markdown that the chat does not show. */
export function plainWords(text: string): string {
  return text
    // The words of a link end at the next bracket, and its address before the next link. So each letter is read once, also
    // in a text of only brackets, which took minutes. The
    // brackets inside an address have a limit, because each one costs memory.
    .replace(/!?\[([^[\]\n]*)\]\([^)\n\]]*(?:\](?!\()[^)\n\]]*){0,10000}\)/g, "$1")
    .replace(/^[ \t]*(#{1,6}|>|[-*+])[ \t]+/gm, "")
    .replace(/\*+|`+|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const FIRST_WORDS = 60;

export function firstWords(text: string): string {
  // Only the start is read, because a reply can be very long.
  const plain = plainWords(text.slice(0, FIRST_WORDS * 8));
  return plain.length > FIRST_WORDS ? `${plain.slice(0, FIRST_WORDS).trimEnd()}…` : plain;
}

/** The mark of an event that is important by itself: a question to the person, a file for them, or a new artifact. */
export function eventMark({ seq, event }: StoredEvent): ChatMark | null {
  switch (event.type) {
    case "question.asked":
      return { key: seq, kind: "question", words: firstWords(event.questions[0]?.question ?? "") };
    case "file.given":
      return { key: seq, kind: "file", words: event.name };
    case "item.changed":
      return event.made ? { key: seq, kind: "artifact", words: event.name } : null;
    default:
      return null;
  }
}

/** Whether a message holds the words that the person typed. Capital letters do not count. */
export function holdsWords(text: string, words: string): boolean {
  const wanted = plainWords(words).toLowerCase();
  return wanted !== "" && plainWords(text).toLowerCase().includes(wanted);
}

/** Reads the events of one conversation, in order, into its messages. */
export class ChatMessageReader {
  private readonly all: (ChatMessage & { sent: string })[] = [];
  /** What the chat drew last: a message of one side, or something else, which ends a message. */
  private last: "user" | "assistant" | "other" = "other";
  private newBubble = false;
  private planned = false;

  add({ seq, event }: StoredEvent): void {
    if ("parent" in event && event.parent !== undefined) return;
    switch (event.type) {
      case "message.delta": {
        if (event.role === "user" && event.automatic) {
          // The chat draws a line of Catervas in its place, which is not a message of the tree.
          this.last = "user";
          this.newBubble = true;
          return;
        }
        const steered = event.role === "user" && event.steer === true;
        const latest = this.all[this.all.length - 1];
        if (!steered && latest && this.last === event.role && !this.newBubble) latest.sent += event.text;
        else this.all.push({ key: seq, who: event.role === "user" ? "person" : "agent", sent: event.text, text: "" });
        this.last = event.role;
        this.newBubble = steered;
        return;
      }
      case "turn.start":
      case "turn.end":
        this.newBubble = true;
        if (event.type === "turn.end" && (event.reason === "cancelled" || event.reason === "limit")) this.last = "other";
        return;
      case "plan.update":
        // The chat has one plan for a conversation, so only the first of them stands between two messages.
        if (!this.planned) this.last = "other";
        this.planned = true;
        return;
      case "permission.request":
        if (!event.auto) this.last = "other";
        return;
      case "thought.delta":
      case "tool.call":
      case "error":
        this.last = "other";
        return;
    }
  }

  get messages(): ChatMessage[] {
    return this.all.map(({ sent, key, who }) => {
      const shown = who === "agent" ? { who, text: sent } : shownMessage(sent);
      return { key, who: shown.who, text: shown.text };
    });
  }
}

const LINE_BEFORE = 32;
const LINE = 110;

/** The part of a message that holds the words, for a list of what a search found. */
export function lineAround(text: string, words: string): string {
  const plain = plainWords(text);
  const at = plain.toLowerCase().indexOf(plainWords(words).toLowerCase());
  let from = Math.max(0, at - LINE_BEFORE);
  // A line starts at a word, when one starts before the words that were searched.
  if (from > 0) {
    const space = plain.indexOf(" ", from);
    if (space !== -1 && space < at) from = space + 1;
  }
  const line = plain.slice(from, from + LINE).trimEnd();
  return `${from > 0 ? "…" : ""}${line}${from + LINE < plain.length ? "…" : ""}`;
}

/** A thread whose messages hold the words of a search, with the newest of these messages. */
export interface MessageHit {
  agentId: string;
  sessionId: string;
  /** The place of that message in its chat, as the message tree names it. */
  key: number;
  who: ChatWriter;
  line: string;
  /** How many messages of the thread hold the words. */
  count: number;
}
