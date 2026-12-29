import { createHash, timingSafeEqual } from "node:crypto";
import { askedLine, catervasOpening, questionsInWords, readAttachmentNote, withoutWorkspaceNote, type StoredEvent } from "@catervas/core";
import { z } from "zod";
import { deliver, WaitingMessages, type Delivery } from "./bridge-steer.js";
import { CatervasError } from "./errors.js";
import type { AgentManager } from "./manager.js";
import type { RouteTable } from "./routes.js";

/**
 * The chat of one agent for another program on this computer, such as a dashboard that the person made (owner,
 * 25 December 2026). Such a program must never hold Catervas's own token, which opens every agent.
 *
 * The program makes a key and tells only its fingerprint to the agent, over the agent's own connection to that
 * program. The agent asks Catervas with the fingerprint, and Catervas asks the person. So the agent never knows the
 * key, and cannot write in the person's name with it. The key sends messages to this one agent, reads the threads
 * that it started and stops their work. It opens nothing else.
 */

/** A key as the person sees it in the agent's settings. */
export interface ChatKeyView {
  id: string;
  /** The program's name, as it gave it. */
  name: string;
  /** When the person allowed it, in milliseconds. */
  at: number;
}

/** One line of the conversation as another program shows it. */
export interface OutsideMessage {
  /** The number of the event that began it. */
  seq: number;
  at: number;
  from: "person" | "agent" | "catervas" | "step" | "problem";
  text: string;
}

/** A thread as another program reads it. */
export interface OutsideChatView {
  agent: { name: string; state: string };
  busy: boolean;
  /** What the agent asks for before it goes on. The person answers in Catervas. */
  waits: string | null;
  /** The number of the newest event. */
  last: number;
  /** The latest turns, left out when nothing came after the number that the program gave. */
  messages?: OutsideMessage[];
  /** Whether the thread has earlier turns, which only Catervas shows. */
  more?: boolean;
}

interface KeptKey extends ChatKeyView {
  fingerprint: string;
  /** The threads that this key started. */
  threads: string[];
  /** The newest messages that Catervas took, so that a message sent again is not said again. */
  taken: { id: string; thread: string }[];
}

/** How many keys one agent has at most, and how many threads and messages Catervas remembers of each. */
const MOST_KEYS = 5;
const THREADS_KEPT = 200;
const MESSAGES_KEPT = 50;

const AskBody = z.object({
  name: z.string().trim().min(1, "Give the program's name.").max(60).regex(/^[^\p{C}]+$/u, "Write the name on one line."),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/, "The fingerprint is the SHA-256 of the key, in 64 characters."),
});
const SayBody = z.object({
  id: z.string().min(1).max(100),
  text: z.string().trim().min(1, "Write a message.").max(20_000, "The message is too long."),
  thread: z.string().max(100).optional(),
});

const settingOf = (agentId: string) => `outside-chat/${agentId}`;

export class OutsideChat {
  /** The question that waits for the person, for each agent. */
  private readonly asking = new Map<string, string>();
  /** The fingerprints that the person refused, until the program heard of it. */
  private readonly refused = new Set<string>();
  /** The messages of each thread that wait for the end of the reply. */
  private readonly waiting = new Map<string, WaitingMessages>();
  /** The messages of one key go one after another, so that two cannot start two threads. */
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(
    private readonly manager: AgentManager,
    private readonly settings: { get(key: string): string | null; set(key: string, value: string): void },
  ) {
    manager.on("event", (agentId, stored) => this.onEvent(agentId, stored));
    manager.on("removed", (agentId) => this.settings.set(settingOf(agentId), ""));
  }

  private keys(agentId: string): KeptKey[] {
    return JSON.parse(this.settings.get(settingOf(agentId)) || "[]") as KeptKey[];
  }

  private keep(agentId: string, keys: KeptKey[]): void {
    this.settings.set(settingOf(agentId), keys.length === 0 ? "" : JSON.stringify(keys));
  }

  /** Change one key as it is now, because another message can have changed it since it was read. */
  private change(agentId: string, id: string, edit: (key: KeptKey) => void): void {
    const keys = this.keys(agentId);
    const key = keys.find((each) => each.id === id);
    if (!key) return;
    edit(key);
    this.keep(agentId, keys);
  }

  list(agentId: string): ChatKeyView[] {
    this.manager.get(agentId);
    return this.keys(agentId).map(({ id, name, at }) => ({ id, name, at }));
  }

  remove(agentId: string, id: string): void {
    this.manager.get(agentId);
    const keys = this.keys(agentId);
    const gone = keys.find((each) => each.id === id);
    if (!gone) throw new CatervasError(404, "This program has no access any more.");
    // A message that still waits must not go out after the person took the access away.
    for (const thread of gone.threads) this.waiting.delete(thread);
    this.keep(agentId, keys.filter((each) => each !== gone));
  }

  /** The agent asks for a key of another program. The person answers in Catervas, and the agent asks again to hear it. */
  ask(agentId: string, secret: string | undefined, body: unknown): { state: "waiting" | "open" | "refused" } {
    this.manager.checkAgentSecret(agentId, secret);
    const { name, fingerprint } = AskBody.parse(body);
    if (this.keys(agentId).some((each) => each.fingerprint === fingerprint)) return { state: "open" };
    if (this.asking.get(agentId) === fingerprint) return { state: "waiting" };
    if (this.refused.delete(`${agentId} ${fingerprint}`)) return { state: "refused" };
    if (this.asking.has(agentId)) throw new CatervasError(409, "Another program waits for the person's answer. Ask again after that.");
    if (this.keys(agentId).length >= MOST_KEYS) {
      throw new CatervasError(409, `${MOST_KEYS} programs can write to this agent already. Remove one in the agent's settings first.`);
    }
    this.asking.set(agentId, fingerprint);
    void this.manager
      .askOwnerAboutChat(agentId, name)
      .then((yes) => {
        if (!yes) {
          this.refused.add(`${agentId} ${fingerprint}`);
          return;
        }
        this.keep(agentId, [...this.keys(agentId), { id: fingerprint.slice(0, 12), name, at: Date.now(), fingerprint, threads: [], taken: [] }]);
      })
      .finally(() => this.asking.delete(agentId));
    return { state: "waiting" };
  }

  private keyOf(agentId: string, presented: string | undefined): KeptKey {
    const given = createHash("sha256").update(presented ?? "").digest();
    const key = this.keys(agentId).find((each) => timingSafeEqual(Buffer.from(each.fingerprint, "hex"), given));
    if (!key) throw new CatervasError(401, "This program has no access to this agent.");
    return key;
  }

  private threadOf(key: KeptKey, thread: string): string {
    if (!key.threads.includes(thread)) throw new CatervasError(404, "This program did not start a thread with that id.");
    return thread;
  }

  /** The program gives its own key back. */
  leave(agentId: string, presented: string | undefined): void {
    this.remove(agentId, this.keyOf(agentId, presented).id);
  }

  say(agentId: string, presented: string | undefined, body: unknown): Promise<{ thread: string; delivery: Delivery }> {
    const { id } = this.keyOf(agentId, presented);
    const message = SayBody.parse(body);
    const place = `${agentId} ${id}`;
    const sent = (this.turns.get(place) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      // Read again: the message before this one can have started the thread, or the person removed the key.
      const key = this.keyOf(agentId, presented);
      const before = key.taken.find((each) => each.id === message.id);
      if (before) return { thread: before.thread, delivery: "sent" as const };
      if (message.thread !== undefined) this.threadOf(key, message.thread);
      this.manager.refuseChatOfJobsOnly(agentId, message.thread ?? null);
      if (this.manager.get(agentId).state !== "running") await this.manager.start(agentId);
      const thread = message.thread ?? (await this.manager.newSession(agentId, {})).id;
      // Kept before it goes out: after a stop in the middle, the program reads the thread and sees if it arrived.
      this.change(agentId, id, (now) => {
        if (message.thread === undefined) now.threads = [...now.threads, thread].slice(-THREADS_KEPT);
        now.taken = [...now.taken, { id: message.id, thread }].slice(-MESSAGES_KEPT);
      });
      try {
        const delivery = await deliver(this.manager, agentId, thread, message.text, []);
        if (delivery === "waits") {
          const waiting = this.waiting.get(thread) ?? new WaitingMessages();
          waiting.add(thread, message.text, []);
          this.waiting.set(thread, waiting);
          // The reply can have ended while the message was on its way here.
          if (!this.manager.busyIn(agentId, thread)) this.sendWaiting(agentId, thread);
        }
        return { thread, delivery };
      } catch (error) {
        this.change(agentId, id, (now) => {
          now.taken = now.taken.filter((each) => each.id !== message.id);
        });
        throw error;
      }
    });
    this.turns.set(place, sent);
    const forget = () => {
      if (this.turns.get(place) === sent) this.turns.delete(place);
    };
    sent.then(forget, forget);
    return sent;
  }

  /** Whether a key works, and how its agent is, before the program wrote anything. */
  look(agentId: string, presented: string | undefined): Pick<OutsideChatView, "agent"> {
    this.keyOf(agentId, presented);
    const { name, state } = this.manager.get(agentId);
    return { agent: { name, state } };
  }

  read(agentId: string, presented: string | undefined, thread: string, after: number | null): OutsideChatView {
    this.threadOf(this.keyOf(agentId, presented), thread);
    const agent = this.manager.get(agentId);
    const asks = agent.pendingPermissions.find((each) => each.sessionId === thread);
    const view = {
      agent: { name: agent.name, state: agent.state },
      busy: this.manager.busyIn(agentId, thread),
      waits: asks ? askedLine(asks) : null,
    };
    if (after !== null && this.manager.events(agentId, after, 1, thread).length === 0) return { ...view, last: after };
    const { events, more } = this.manager.history(agentId, thread, null);
    return { ...view, last: events.at(-1)?.seq ?? 0, messages: inWords(events), more };
  }

  async stop(agentId: string, presented: string | undefined, thread: string): Promise<void> {
    this.threadOf(this.keyOf(agentId, presented), thread);
    this.waiting.delete(thread);
    await this.manager.cancel(agentId, thread);
  }

  private onEvent(agentId: string, { event, sessionId }: StoredEvent): void {
    if (event.type !== "turn.end" || sessionId === null || !this.waiting.has(sessionId)) return;
    // After the events of the reply itself.
    setTimeout(() => this.sendWaiting(agentId, sessionId), 0);
  }

  private sendWaiting(agentId: string, thread: string): void {
    const message = this.waiting.get(thread)?.take();
    this.waiting.delete(thread);
    if (!message) return;
    void deliver(this.manager, agentId, thread, message.text, [])
      .then((delivery) => {
        if (delivery !== "waits") return;
        const waiting = this.waiting.get(thread) ?? new WaitingMessages();
        waiting.add(thread, message.text, []);
        this.waiting.set(thread, waiting);
      })
      .catch((error: Error) => this.manager.noteProblem(agentId, thread, `A message from another program could not be sent: ${error.message} Message: ${message.text}`));
  }
}

/** The events of a thread as lines that another program can show without knowing Catervas's events. */
export function inWords(events: readonly StoredEvent[]): OutsideMessage[] {
  const lines: OutsideMessage[] = [];
  const steps = new Map<string, OutsideMessage>();
  /** Whether the next piece of a reply goes on with the last line. */
  let open = false;
  for (const { seq, ts: at, event } of events) {
    // What a subagent says and does stays in Catervas.
    if ("parent" in event && event.parent !== undefined) continue;
    const add = (from: OutsideMessage["from"], text: string): OutsideMessage => {
      const line = { seq, at, from, text };
      lines.push(line);
      open = from === "agent";
      return line;
    };
    switch (event.type) {
      case "message.delta": {
        if (event.role === "assistant") {
          if (open) lines.at(-1)!.text += event.text;
          else if (event.text.trim() !== "") add("agent", event.text);
          break;
        }
        const text = readAttachmentNote(withoutWorkspaceNote(event.text).body).body.trim();
        add(event.automatic !== undefined || catervasOpening(event.text) ? "catervas" : "person", text);
        break;
      }
      case "tool.call":
        steps.set(event.id, add("step", event.name));
        break;
      case "tool.update": {
        const step = steps.get(event.id);
        if (step && event.name !== undefined) step.text = event.name;
        break;
      }
      case "question.asked":
        add("agent", questionsInWords(event.questions, (words) => words));
        open = false;
        break;
      case "file.given":
        add("step", `${event.name}. Open Catervas to get this file.`);
        break;
      case "error":
        add("problem", event.message);
        break;
      case "turn.end":
        if (event.reason === "cancelled") add("step", "Stopped.");
        open = false;
        break;
      default:
        break;
    }
  }
  return lines;
}

/** The routes of another program, under `/agent/`, where Catervas's own token has no part. */
export function registerOutsideChat(routes: RouteTable, chat: OutsideChat): void {
  type Of = { Params: { agentId: string } };
  type OfThread = { Params: { agentId: string; thread: string } };
  const presented = (headers: Record<string, string | undefined>) => (headers.authorization ?? "").replace(/^Bearer\s+/i, "") || undefined;
  routes.post<Of>("/agent/:agentId/chat-keys", async (request) => chat.ask(request.params.agentId, presented(request.headers), request.body));
  routes.post<Of>("/agent/:agentId/chat", async (request, reply) => reply.code(202).send(await chat.say(request.params.agentId, presented(request.headers), request.body)));
  routes.get<Of>("/agent/:agentId/chat", async (request) => chat.look(request.params.agentId, presented(request.headers)));
  routes.delete<Of>("/agent/:agentId/chat", async (request, reply) => {
    chat.leave(request.params.agentId, presented(request.headers));
    return reply.code(204).send();
  });
  routes.get<OfThread & { Querystring: { after?: string } }>("/agent/:agentId/chat/:thread", async (request) => {
    const after = Number(request.query.after ?? NaN);
    return chat.read(request.params.agentId, presented(request.headers), request.params.thread, Number.isSafeInteger(after) && after >= 0 ? after : null);
  });
  routes.post<OfThread>("/agent/:agentId/chat/:thread/stop", async (request) => {
    await chat.stop(request.params.agentId, presented(request.headers), request.params.thread);
    return { ok: true };
  });
}
