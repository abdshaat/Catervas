import { readAttachmentNote, type AttachmentGroup } from "@catervas/core";
import { CatervasError, ModeNotTaken, TooLittleMemory } from "./errors.js";
import type { Store } from "./store.js";

/**
 * The messages that a person wrote while an agent worked. Each waits here, with its files, and goes out when the agent
 * is free. Until December 2026 the open page kept them, so a message of a closed browser never went, and another
 * window or a phone did not show it.
 *
 * A message goes once. It is marked as taken up before it is given to the agent's program, with the number of the
 * agent's newest event. When Catervas goes down in between, the history tells at the next look whether the agent has it.
 */

export interface WaitingFile {
  id: string;
  name: string;
  bytes: number;
  group: AttachmentGroup;
}

/** A model or an effort that the person chose for a message that waits. */
export interface WaitingChoice {
  option: string;
  value: string;
}

export interface WaitingRow {
  /** Given by the page that wrote it, so that a page that did not get the answer can ask again. */
  id: string;
  agentId: string;
  sessionId: string;
  text: string;
  files: WaitingFile[];
  choices: WaitingChoice[];
  /** One that went, or that the person took back, stays for a week without its words, so that it never comes again. */
  state: "waiting" | "sending" | "sent" | "removed";
  /** The number of the agent's newest event when the message was taken up. Null for one that surely did not arrive. */
  claimedSeq: number | null;
  /** Why it did not go, in words for the person. It then waits until the agent did other work, or until they send it. */
  problem: string | null;
  at: number;
}

/** A waiting message as the dashboards show it. */
export interface WaitingMessageView {
  id: string;
  sessionId: string;
  /** The words, or the start of long ones: `takeBack` gives all of them. */
  text: string;
  files: WaitingFile[];
  at: number;
  problem: string | null;
  choices: WaitingChoice[];
  /** It is on its way to the agent now. */
  sending?: true;
}

export interface WaitingHost {
  /** Why nothing can go in this thread now: the agent is at work or away, or a usage limit ended its last reply. */
  held(agentId: string, sessionId: string): "wait" | "limit" | null;
  /** Whether the agent works in the thread. */
  busy(agentId: string, sessionId: string): boolean;
  /** Whether the history holds all that the agent did until now, because Catervas is connected to it or it is not running. */
  caughtUp(agentId: string): boolean;
  /** Whether Catervas lost the agent's program, so that only the history can tell what arrived. */
  lost(agentId: string): boolean;
  /** Start an agent that does not run. */
  start(agentId: string): Promise<void>;
  prompt(row: WaitingRow): Promise<void>;
  steer(row: WaitingRow): Promise<"steered" | "sent">;
  choose(agentId: string, sessionId: string, choice: WaitingChoice): Promise<void>;
  claimFiles(agentId: string, ids: readonly string[]): WaitingFile[];
  /** Keep files that no message names any more for one more day. */
  renewFiles(ids: readonly string[]): void;
  forgetFiles(ids: readonly string[]): void;
  /** Show in the thread that something went wrong. */
  problem(agentId: string, sessionId: string, message: string): void;
  changed(agentId: string): void;
  name(agentId: string): string;
}

/** The status of a refusal because the agent works in the thread. */
const STILL_WORKING_STATUS = 423;
/** The status of a refusal because the person must choose a model first. The thread shows its own card for that. */
const MODEL_STATUS = 412;
const MOST_WAITING = 50;
/** How much of a long message every page is sent with each change of its agent. */
const SHOWN_LETTERS = 2_000;
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

const LIMIT_WORDS = "The agent reached its usage limit. Send the message when the limit has ended.";

const words = (text: string) => readAttachmentNote(text).body.trim();

export class WaitingMessages {
  /** The threads in which Catervas looks now, and whether it must look once more. */
  private readonly looks = new Map<string, { again: boolean; done: Promise<void> }>();
  /** The messages that this Catervas gives to an agent now. */
  private readonly going = new Set<string>();
  /** The messages that the person sends although something holds them, each once. */
  private readonly now = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly host: WaitingHost,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Keep a message for a thread. The same message given again changes nothing, also after it went or was taken back. */
  add(agentId: string, sessionId: string, message: { id: string; text: string; uploads: readonly string[]; choices: WaitingChoice[] }): void {
    if (this.store.waitingMessage(agentId, message.id)) return;
    const before = this.store.waitingMessages(agentId, sessionId);
    if (before.length >= MOST_WAITING) throw new CatervasError(409, `${MOST_WAITING} messages wait in this thread already. Take one back, or wait until ${this.host.name(agentId)} has read them.`);
    this.store.forgetWaitingMessages(this.clock() - KEPT_MS);
    const files = this.host.claimFiles(agentId, message.uploads);
    this.store.addWaitingMessage({ id: message.id, agentId, sessionId, text: message.text, files, choices: message.choices, state: "waiting", claimedSeq: null, problem: null, at: this.clock() });
    // With a new message the person says to go on. The one that waits longest tries again, also at a usage limit.
    if (!this.host.busy(agentId, sessionId) && before.some((row) => row.problem !== null)) {
      this.clearProblems(agentId, sessionId);
      const oldest = before.find((row) => !possiblyThere(row));
      if (oldest) this.now.add(oldest.id);
    }
    this.host.changed(agentId);
    this.look(agentId, sessionId);
  }

  /** Give a message back to the person, who changes it or lets it go. Its files wait as uploads again. */
  takeBack(agentId: string, sessionId: string, id: string): { text: string; files: WaitingFile[]; choices: WaitingChoice[] } {
    const row = this.waiting(agentId, sessionId, id);
    this.store.endWaitingMessage(agentId, id, "removed");
    this.now.delete(id);
    this.host.renewFiles(row.files.map((file) => file.id));
    this.host.changed(agentId);
    // The one behind it can be free to go.
    this.look(agentId, sessionId);
    return { text: row.text, files: row.files, choices: row.choices };
  }

  /** Send one message now: into the work that goes on, or as the next message, also when something held it. */
  async sendNow(agentId: string, sessionId: string, id: string): Promise<"steered" | "sent"> {
    this.waiting(agentId, sessionId, id);
    if (!this.host.busy(agentId, sessionId)) {
      this.now.add(id);
      try {
        if (this.host.lost(agentId)) await this.host.start(agentId);
        await this.go(agentId, sessionId);
      } finally {
        this.now.delete(id);
      }
      const row = this.store.waitingMessage(agentId, id);
      if (row?.state !== "waiting") return "sent";
      if (row.problem !== null || !this.host.busy(agentId, sessionId)) throw new CatervasError(409, row.problem ?? `${this.host.name(agentId)} cannot take the message now. It waits.`);
    }
    const row = this.waiting(agentId, sessionId, id);
    this.claim(row);
    try {
      const outcome = await this.host.steer(row);
      // A model chosen for it cannot change the reply that goes on. It is kept, and holds from the next message on.
      this.store.endWaitingMessage(agentId, id, "sent", row.choices);
      return outcome;
    } catch (error) {
      if (!this.arrived(row)) {
        const refused = error instanceof CatervasError;
        // Without its program, only what the history holds after the next start tells whether the agent has the message.
        if (refused || !this.host.lost(agentId)) this.back(row, refused ? null : unsure((error as Error).message), !refused);
        throw error;
      }
      this.store.endWaitingMessage(agentId, id, "sent", row.choices);
      return "steered";
    } finally {
      this.going.delete(id);
      this.host.changed(agentId);
    }
  }

  /** Keep a model or an effort that the person chose while a message waits. It is set just before the message goes. */
  choose(agentId: string, sessionId: string, choice: WaitingChoice): void {
    const first = this.store.waitingMessages(agentId, sessionId).find((row) => row.state === "waiting");
    if (!first) throw new CatervasError(409, "No message waits in this thread.");
    this.store.changeWaitingMessage(agentId, first.id, { choices: [...first.choices.filter((each) => each.option !== choice.option), choice] });
    this.host.changed(agentId);
  }

  /** What waits for an agent, oldest first. */
  list(agentId: string): WaitingMessageView[] {
    return this.store.waitingMessages(agentId).map(({ id, sessionId, text, files, at, problem, choices, state }) => ({
      id,
      sessionId,
      text: text.length > SHOWN_LETTERS ? `${text.slice(0, SHOWN_LETTERS)}…` : text,
      files,
      at,
      problem,
      choices,
      ...(state === "sending" && { sending: true as const }),
    }));
  }

  /** Whether something waits in a thread. */
  has(agentId: string, sessionId: string): boolean {
    return this.store.waitingMessages(agentId, sessionId).length > 0;
  }

  /** Whether a message of this agent goes by itself, as soon as nothing holds it. */
  goes(agentId: string): boolean {
    return this.store.waitingMessages(agentId).some((row) => row.problem === null);
  }

  /** The files that wait with a message, which the clearing of unused uploads leaves. */
  files(): Set<string> {
    return new Set(this.store.filesOfWaitingMessages());
  }

  /** The thread, or the whole agent, is deleted, and what waits goes with it. */
  forget(agentId: string, sessionId?: string): void {
    this.host.forgetFiles(this.store.waitingMessages(agentId, sessionId).flatMap((row) => row.files.map((file) => file.id)));
    this.store.deleteWaitingMessages(agentId, sessionId);
  }

  /** The agent started or stopped, or a reply ended: what did not go before can go now. */
  retry(agentId: string, sessionId?: string): void {
    for (const thread of sessionId === undefined ? this.threads(agentId) : [sessionId]) {
      this.clearProblems(agentId, thread);
      this.look(agentId, thread);
    }
  }

  /** Look in every thread in which something waits. A message that waited for memory, for example, goes with this. */
  tick(): void {
    for (const { agentId, sessionId } of this.store.threadsWithWaitingMessages()) this.look(agentId, sessionId);
  }

  /** Look soon whether the next message of a thread can go. */
  look(agentId: string, sessionId: string): void {
    // After what goes on now has ended, such as the start of the agent that calls this.
    setImmediate(() => {
      void this.go(agentId, sessionId).catch((error: unknown) => console.error(`The waiting messages of thread ${sessionId} could not be sent: ${(error as Error).message}`));
    });
  }

  private threads(agentId: string): string[] {
    return [...new Set(this.store.threadsWithWaitingMessages().flatMap((each) => (each.agentId === agentId ? [each.sessionId] : [])))];
  }

  private clearProblems(agentId: string, sessionId: string): void {
    // One that possibly arrived is only for the person to send again.
    for (const row of this.store.waitingMessages(agentId, sessionId)) if (row.problem !== null && !possiblyThere(row)) this.store.changeWaitingMessage(agentId, row.id, { problem: null });
  }

  /** The message, when it still waits. */
  private waiting(agentId: string, sessionId: string, id: string): WaitingRow {
    const row = this.store.waitingMessage(agentId, id);
    if (row?.state === "sending") throw new CatervasError(409, `The message is on its way to ${this.host.name(agentId)}.`);
    if (row?.state === "waiting" && row.sessionId === sessionId) return row;
    // The page took it back before the message itself arrived here. It must not come after that.
    if (!row) {
      this.store.addWaitingMessage({ id, agentId, sessionId, text: "", files: [], choices: [], state: "removed", claimedSeq: null, problem: null, at: this.clock() });
      throw new CatervasError(404, "This message does not wait here.");
    }
    throw new CatervasError(409, `The message no longer waits. ${this.host.name(agentId)} has it already, or it was taken back.`);
  }

  /** Send what can go in a thread. One look at a time: a second one waits for the first, which then looks once more. */
  private go(agentId: string, sessionId: string): Promise<void> {
    const key = `${agentId}/${sessionId}`;
    const goes = this.looks.get(key);
    if (goes) {
      goes.again = true;
      return goes.done;
    }
    const look = { again: false, done: Promise.resolve() };
    this.looks.set(key, look);
    look.done = (async () => {
      try {
        do {
          look.again = false;
          while (await this.next(agentId, sessionId));
        } while (look.again);
      } finally {
        this.looks.delete(key);
      }
    })();
    return look.done;
  }

  /** Send the next message of a thread. True when it went and one more can follow. */
  private async next(agentId: string, sessionId: string): Promise<boolean> {
    if (this.host.caughtUp(agentId)) this.recover(agentId, sessionId);
    const rows = this.store.waitingMessages(agentId, sessionId).filter((row) => row.state === "waiting");
    const asked = rows.find((row) => this.now.has(row.id));
    // One that possibly arrived holds up nothing: the person decides about it, and the others go on.
    const row = asked ?? rows.find((each) => !possiblyThere(each));
    const held = this.host.held(agentId, sessionId);
    if (held === "wait") return false;
    if (!row) {
      await this.setChoices(agentId, sessionId, this.store.choicesOwed(agentId, sessionId));
      return false;
    }
    if (!asked) {
      if (held === "limit") {
        if (row.problem !== LIMIT_WORDS) this.back(row, LIMIT_WORDS);
        return false;
      }
      if (row.problem !== null) return false;
    }
    this.now.delete(row.id);
    this.claim(row);
    try {
      await this.setChoices(agentId, sessionId, [...this.store.choicesOwed(agentId, sessionId), ...row.choices]);
      if (row.choices.length > 0) this.store.changeWaitingMessage(agentId, row.id, { choices: [] });
      await this.host.prompt(row);
      this.store.endWaitingMessage(agentId, row.id, "sent");
      return true;
    } catch (error) {
      return this.failed(row, error as Error);
    } finally {
      this.going.delete(row.id);
      this.host.changed(agentId);
    }
  }

  /** A message did not go, as far as Catervas knows. True when it went after all. */
  private failed(row: WaitingRow, error: Error): boolean {
    if (this.arrived(row)) {
      this.store.endWaitingMessage(row.agentId, row.id, "sent");
      this.host.forgetFiles(row.files.map((file) => file.id));
      return true;
    }
    const refused = error instanceof CatervasError;
    // Without its program, only what the history holds after the next start tells whether the agent has the message.
    if (!refused && this.host.lost(row.agentId)) return false;
    // The mode is the person's to choose, and only the reason on the message tells them so.
    const chooses = error instanceof ModeNotTaken;
    // An agent that stopped meanwhile, such as during a long copy of its repository, gets it after its next start.
    const waits = refused && !chooses && (error instanceof TooLittleMemory || error.status === STILL_WORKING_STATUS || error.status === MODEL_STATUS || this.host.held(row.agentId, row.sessionId) === "wait");
    this.back(row, waits ? null : refused ? error.message : unsure(error.message), !refused);
    return false;
  }

  /** Decide what became of messages that were taken up by a Catervas, or for a program, that went away meanwhile. */
  private recover(agentId: string, sessionId: string): void {
    for (const row of this.store.waitingMessages(agentId, sessionId)) {
      if (row.claimedSeq === null || this.going.has(row.id)) continue;
      if (this.arrived(row)) {
        this.store.endWaitingMessage(agentId, row.id, "sent");
        this.host.forgetFiles(row.files.map((file) => file.id));
        this.host.changed(agentId);
      } else if (row.state === "sending") this.back(row, null);
    }
  }

  /** Whether the agent's history holds this message after it was taken up. */
  private arrived(row: WaitingRow): boolean {
    const own = words(row.text);
    return this.store.personWordsAfter(row.agentId, row.sessionId, row.claimedSeq ?? 0).some((said) => {
      const { body, files } = readAttachmentNote(said);
      return body.trim() === own && files.length === row.files.length;
    });
  }

  private claim(row: WaitingRow): void {
    row.claimedSeq = this.store.maxSeq(row.agentId);
    this.going.add(row.id);
    this.store.changeWaitingMessage(row.agentId, row.id, { state: "sending", claimedSeq: row.claimedSeq, problem: null });
    this.host.changed(row.agentId);
  }

  /** The message waits again. With `unsure`, a later look in the history can still find that it arrived. */
  private back(row: WaitingRow, problem: string | null, unsure = false): void {
    this.store.changeWaitingMessage(row.agentId, row.id, { state: "waiting", claimedSeq: unsure ? row.claimedSeq : null, problem });
    this.host.changed(row.agentId);
  }

  /** Set the model and the effort for the next message. One that is not on offer any more holds no message back. */
  private async setChoices(agentId: string, sessionId: string, choices: WaitingChoice[]): Promise<void> {
    if (choices.length === 0) return;
    this.store.clearChoicesOwed(agentId, sessionId);
    for (const choice of choices) {
      await this.host.choose(agentId, sessionId, choice).catch((error: Error) => this.host.problem(agentId, sessionId, `Your choice for the next message was not made: ${error.message}`));
    }
  }
}

/** Whether the agent possibly has this message, which only the person can tell from the thread. */
const possiblyThere = (row: WaitingRow) => row.state === "waiting" && row.problem !== null && row.claimedSeq !== null;

const unsure = (reason: string) => `Catervas does not know whether the message arrived: ${reason} Read the end of the thread, then send the message or take it back.`;
