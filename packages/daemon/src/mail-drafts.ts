import { randomBytes } from "node:crypto";
import { CatervasError } from "./errors.js";
import type { Operation } from "./mail-provider.js";
import type { Secrets } from "./vault.js";

/*
 * Emails that an agent wrote and the person did not send yet (owner, 22 December 2026). An agent never waits for
 * a yes to a send: agent programs give up on a tool after 60 seconds, and an agent can write many emails at once. It
 * hands each email over as a draft and goes on. One card in the chat holds all drafts of that chat, and only the
 * person sends them. They are kept in the vault, because they hold what the person writes to other people.
 */

type Send = Extract<Operation, { action: "send" }>;
export type MailDraft = Omit<Send, "action" | "draft"> & {
  id: string;
  state: "waiting" | "sending" | "sent" | "failed";
  /** Why it was not sent, or what to check first. */
  problem?: string;
  /** What Google asks before it sends this email. The person's next Send answers it. */
  asks?: string;
  /** The subject of the email it replies to. */
  about?: string;
  /** Goes up at each change of its text, so that a press on Send sends only what its card showed. */
  version: number;
};
/** The drafts of one chat, from the first one until each is sent or discarded. */
export interface DraftBatch {
  id: string;
  thread: string;
  drafts: MailDraft[];
  discarded: number;
}
export interface DraftHost {
  /** The first draft of a chat arrived: the card shows. */
  opened(place: DraftPlace, thread: string, id: string): void;
  /** Each draft is sent or discarded: the card becomes one line. */
  closed(place: DraftPlace, thread: string, id: string, sent: number, total: number): void;
}
/** One mailbox of one agent. */
export interface DraftPlace {
  agent: string;
  group: string;
  person: string;
  provider: "gmail" | "outlook";
}
/** What came of one try to send. */
export type Delivery = { sent: true } | { sent: false; problem: string; asks?: string };

export const DRAFTS_AT_ONCE = 50;
const CUT_OFF = {
  chat: "Catervas stopped while it sent this email. Check Sent before you send it again.",
  mailbox: "Catervas stopped while it saved this email. Check your Drafts folder before you try again.",
};
const CHANGED = "This email changed after your page showed it. Read it again first.";
/** How long an email stays on its card for a person who changes it and does not come back. */
const HOLD_MS = 15 * 60_000;

export class MailDrafts {
  /** The drafts that this run of Catervas is sending now. One that says "sending" and is not here was cut off. */
  private readonly underway = new Set<string>();
  /** The drafts that the person changes on the card now, and until when each is held. */
  private readonly held = new Map<string, number>();

  constructor(
    private readonly vault: Secrets,
    private readonly host: DraftHost,
    /** "mailbox" for emails that go into the Drafts folder as soon as the person allows that. */
    private readonly kind: "chat" | "mailbox" = "chat",
  ) {}

  // Beside the mailbox and not inside it, so that a new connection to the mailbox keeps the drafts.
  private key(p: DraftPlace) {
    return ["agent", p.agent, "mail-drafts", p.group, p.person, p.provider, this.kind].join("/");
  }
  private batches(p: DraftPlace): DraftBatch[] {
    const batches = JSON.parse(this.vault.get(this.key(p)) ?? "[]") as DraftBatch[];
    for (const batch of batches) {
      for (const draft of batch.drafts) {
        // Emails that an earlier version kept have no number.
        draft.version ??= 1;
        if (draft.state === "sending" && !this.underway.has(draft.id)) Object.assign(draft, { state: "failed", problem: CUT_OFF[this.kind] });
      }
    }
    return batches;
  }
  private keep(p: DraftPlace, batches: DraftBatch[]) {
    if (batches.length === 0) this.vault.removePrefix(this.key(p));
    else this.vault.set(this.key(p), JSON.stringify(batches));
  }
  /** Change the drafts of a chat. The card closes when nothing in it waits any more. */
  private change<T>(p: DraftPlace, thread: string, act: (batch: DraftBatch) => T): T {
    const batches = this.batches(p);
    const batch = batches.find((each) => each.thread === thread);
    if (!batch) throw new CatervasError(404, "This chat has no drafts any more.");
    const result = act(batch);
    const open = batch.drafts.some((draft) => draft.state !== "sent");
    this.keep(p, open ? batches : batches.filter((each) => each !== batch));
    if (!open) this.host.closed(p, thread, batch.id, batch.drafts.length, batch.drafts.length + batch.discarded);
    return result;
  }

  of(p: DraftPlace, thread: string): DraftBatch | undefined {
    return this.batches(p).find((each) => each.thread === thread);
  }

  all(p: DraftPlace): DraftBatch[] {
    return this.batches(p);
  }

  /** The person starts or ends a change on the card. Meanwhile nothing takes the email away or writes over it. */
  hold(p: DraftPlace, thread: string, id: string, on: boolean): void {
    if (!on) this.held.delete(id);
    else if (this.of(p, thread)?.drafts.some((each) => each.id === id)) this.held.set(id, Date.now() + HOLD_MS);
  }
  isHeld(id: string): boolean {
    return (this.held.get(id) ?? 0) > Date.now();
  }

  /** The chat is deleted, and what waits in it. Its card goes with the chat. */
  forget(p: DraftPlace, thread: string): void {
    const batches = this.batches(p);
    // Most chats hold no email. Keeping the same drafts again writes the whole file of secrets again.
    if (batches.some((each) => each.thread === thread)) this.keep(p, batches.filter((each) => each.thread !== thread));
  }

  /** Take the drafts out of a chat, to put them in another place. The card of the chat goes away without a word. */
  take(p: DraftPlace, thread: string, ids?: readonly string[]): MailDraft[] {
    const batches = this.batches(p);
    const batch = batches.find((each) => each.thread === thread);
    if (!batch) return [];
    const taken = batch.drafts.filter((each) => (each.state === "waiting" || each.state === "failed") && (!ids || ids.includes(each.id)));
    batch.drafts = batch.drafts.filter((each) => !taken.includes(each));
    const open = batch.drafts.some((each) => each.state !== "sent");
    this.keep(p, open ? batches : batches.filter((each) => each !== batch));
    if (!open) this.host.closed(p, thread, batch.id, batch.drafts.length, batch.drafts.length + batch.discarded);
    return taken;
  }

  /** Keep an email of the agent. With `draft`, it takes the place of that draft, which the person did not send yet. */
  add(p: DraftPlace, thread: string, { draft: replaces, ...email }: Omit<Send, "action">, about?: string, limited = true): { id: string; waiting: number } {
    const batches = this.batches(p);
    let batch = batches.find((each) => each.thread === thread);
    const first = !batch;
    if (!batch) batches.push((batch = { id: randomBytes(8).toString("hex"), thread, drafts: [], discarded: 0 }));
    const next: MailDraft = { ...email, id: replaces ?? `draft_${randomBytes(4).toString("hex")}`, state: "waiting", version: 1, ...(about && { about }) };
    if (replaces !== undefined) {
      const at = batch.drafts.findIndex((each) => each.id === replaces && (each.state === "waiting" || each.state === "failed"));
      if (at < 0) throw new CatervasError(404, "That draft is not here any more: the person sent it or discarded it.");
      if (this.isHeld(replaces)) throw new CatervasError(409, "The person changes this email now, so it stays as it is. Do not write it again.");
      batch.drafts[at] = { ...next, version: batch.drafts[at]!.version + 1 };
    } else {
      if (limited && batch.drafts.filter((each) => each.state !== "sent").length >= DRAFTS_AT_ONCE) throw new CatervasError(409, `This chat holds ${DRAFTS_AT_ONCE} drafts, which is the limit. Ask the person to send or discard some first.`);
      batch.drafts.push(next);
    }
    this.keep(p, batches);
    if (first) this.host.opened(p, thread, batch.id);
    return { id: next.id, waiting: batch.drafts.filter((each) => each.state !== "sent").length };
  }

  /** The person changed the words or the recipients of a draft. `seen` is the version that they changed. */
  edit(p: DraftPlace, thread: string, id: string, email: Pick<Send, "to" | "subject" | "body">, seen?: number): void {
    this.change(p, thread, (batch) => {
      const draft = batch.drafts.find((each) => each.id === id && (each.state === "waiting" || each.state === "failed"));
      if (!draft) throw new CatervasError(409, "This draft cannot change any more.");
      if (seen !== undefined && seen !== draft.version) throw new CatervasError(409, CHANGED);
      Object.assign(draft, email, { state: "waiting", version: draft.version + 1 });
      delete draft.problem;
      delete draft.asks;
    });
    this.held.delete(id);
  }

  discard(p: DraftPlace, thread: string, ids: readonly string[]): void {
    this.change(p, thread, (batch) => {
      const left = batch.drafts.filter((each) => !ids.includes(each.id) || each.state === "sending" || each.state === "sent");
      batch.discarded += batch.drafts.length - left.length;
      batch.drafts = left;
    });
  }

  /**
   * Send these drafts, one after the other. They are marked at once, so that a second press sends nothing twice. Gives
   * the work that goes on after that. `seen` holds the version of each that the card showed: another one is refused.
   */
  send(p: DraftPlace, thread: string, ids: readonly string[], deliver: (draft: MailDraft) => Promise<Delivery>, seen: Record<string, number> = {}): Promise<void> {
    const taken = this.change(p, thread, (batch) => {
      const drafts = batch.drafts.filter((each) => ids.includes(each.id) && (each.state === "waiting" || each.state === "failed"));
      if (drafts.some((draft) => seen[draft.id] !== undefined && seen[draft.id] !== draft.version)) throw new CatervasError(409, CHANGED);
      for (const draft of drafts) {
        this.underway.add(draft.id);
        draft.state = "sending";
      }
      return drafts.map((draft) => ({ ...draft }));
    });
    return (async () => {
      for (const draft of taken) {
        const done = await deliver(draft).catch((error: unknown): Delivery => ({ sent: false, problem: (error as Error).message }));
        this.underway.delete(draft.id);
        // The agent can be deleted while an email goes out. Its drafts are gone then.
        if (!this.of(p, thread)) continue;
        this.change(p, thread, (batch) => {
          const kept = batch.drafts.find((each) => each.id === draft.id);
          if (!kept) return;
          delete kept.problem;
          delete kept.asks;
          if (done.sent) kept.state = "sent";
          else Object.assign(kept, { state: "failed", problem: done.problem, ...(done.asks && { asks: done.asks }) });
        });
      }
    })();
  }
}
