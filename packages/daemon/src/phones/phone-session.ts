import {
  CLOSED,
  PROLOGUE,
  PairAsk,
  PhoneMessage,
  Responder,
  SecureChannel,
  TO_COMPUTER_LIMIT,
  TO_PHONE_LIMIT,
  textOf,
  toBase64url,
  utf8,
  type ComputerMessage,
  type KeyPair,
  type LiveMessage,
  type PairAnswer,
} from "@catervas/remote";
import type { PairedPhone } from "./phone-book.js";
import { dashboardBody, dashboardRoute, phoneRoute } from "./phone-routes.js";
import { browserEvents, phoneAnswer, phoneEvents, phoneLive } from "./phone-views.js";

/** The live stream of this computer, as the dashboard hears it. */
export interface LiveStream {
  send(message: unknown): void;
  close(): void;
}

/** What a phone's connection needs of the rest of Catervas. */
export interface SessionHost {
  identity: KeyPair;
  browser?: boolean;
  canFollow?: (id:string)=>boolean;
  /** The name of this computer, and the version of Catervas on it. */
  about(): { computer: string; version: string };
  /** The secret of the QR code on the screen, or null when none is shown or it is too old. */
  pairingSecret(): Uint8Array | null;
  /** Register a phone that proved it scanned the code. */
  pair(ask: PairAsk, phoneKey: string): Promise<PairAnswer>;
  /** The phone with this key, also one that signed in to the account a moment ago. */
  findPhone(key: string): Promise<PairedPhone | null>;
  /** The phone is connected now. */
  arrived(phone: PairedPhone): void;
  /** Run one call as this computer's own person, after the route list allowed it. */
  answer(method: string, path: string, body: unknown): Promise<{ status: number; body: unknown }>;
  /** The same for something the person does one time: the name they gave it gets one answer, however often it comes. */
  answerOnce(phone: string, once: string, method: string, path: string, body: unknown): Promise<{ status: number; body: unknown }>;
  /** The number of an agent's newest event, or null when there is no such agent. */
  newestEvent(agentId: string): number | null;
  live(onMessage: (message: Record<string, unknown>) => void, onEnd: () => void): LiveStream;
}

/** A phone's calls that may run at the same time, and how long live changes are gathered before they are sent. */
const CALLS_AT_ONCE = 20;
const GATHER_MS = 80;
/** How long a phone may stay silent after the handshake. The app speaks at once. */
const FIRST_WORD_MS = 15_000;
/**
 * The most missed events a phone is sent one by one. After a longer absence it reads its open thread again, which is
 * less to send than everything a busy agent did meanwhile.
 */
export const MISSED_LIMIT = 1_000;
/** The most changes in one message, so that a long gap is sent in parts. */
const CHANGES_AT_ONCE = 200;

/**
 * One phone's connection, from the first message of the handshake. Until the handshake proves which phone it is,
 * nothing of this computer is said, not even its name. Whatever cannot be read or understood ends the connection.
 */
export class PhoneSession {
  phone: PairedPhone | null = null;
  /**
   * Whether the phone itself is there. Somebody who kept its first message, such as the relay, can send that again. Only
   * the phone can then write a message that opens, so nothing of this computer is sent and it does not count before.
   */
  present = false;
  private channel: SecureChannel | null = null;
  private stream: LiveStream | null = null;
  private readonly followed = new Set<string>();
  private running = 0;
  private readonly eventOf: ReturnType<typeof phoneEvents>;
  private gathered: LiveMessage[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private silence: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private ended = false;

  constructor(
    private readonly kind: "pair" | "phone",
    private readonly host: SessionHost,
    private readonly out: (frame: Uint8Array) => void,
    /** End the connection at the relay, with a code for the phone. */
    private readonly end: (code: number) => void,
  ) {
    this.eventOf = host.browser ? browserEvents() : phoneEvents();
  }

  receive(frame: Uint8Array): void {
    if (this.ended) return;
    try {
      if (this.channel) {
        const text = this.channel.receive(frame);
        if (!this.present) this.arrive();
        if (text !== null) this.take(PhoneMessage.parse(JSON.parse(text)));
        return;
      }
      if (this.started) throw new Error("A second first message.");
      this.started = true;
      if (this.kind === "pair") this.greetNew(frame);
      else this.greetKnown(frame);
    } catch {
      // Before the handshake ends it is a phone this computer does not know. After it, a fault that a new connection heals.
      this.finish(this.channel ? CLOSED.broken : CLOSED.refused);
    }
  }

  private greetNew(frame: Uint8Array): void {
    const psk = this.host.pairingSecret();
    if (!psk) return this.finish(CLOSED.refused);
    const handshake = new Responder({ pattern: "IKpsk1", prologue: PROLOGUE, psk }, this.host.identity);
    const { payload, phoneKey } = handshake.read(frame);
    const ask = PairAsk.parse(JSON.parse(textOf(payload)));
    void this.host
      .pair(ask, toBase64url(phoneKey))
      .catch((): PairAnswer => ({ ok: false, words: "The computer could not add this phone. Try again." }))
      .then((answer) => {
        // The phone reads this, closes this connection and opens its own.
        if (!this.ended) this.out(handshake.write(utf8(JSON.stringify(answer))).message);
      });
  }

  private greetKnown(frame: Uint8Array): void {
    const handshake = new Responder({ pattern: "IK", prologue: PROLOGUE }, this.host.identity);
    const { phoneKey } = handshake.read(frame);
    void this.host
      .findPhone(toBase64url(phoneKey))
      .then((phone) => {
        if (this.ended) return;
        if (!phone) this.finish(CLOSED.refused);
        else if (!phone.allowed) this.finish(CLOSED.waiting);
        else this.welcome(phone, handshake);
      })
      .catch(() => this.finish(CLOSED.broken));
  }

  private welcome(phone: PairedPhone, handshake: Responder): void {
    const { message, transport } = handshake.write(utf8(JSON.stringify(this.host.about())));
    this.phone = phone;
    this.channel = new SecureChannel(transport, this.out, TO_COMPUTER_LIMIT);
    this.out(message);
    this.silence = setTimeout(() => this.finish(CLOSED.broken), FIRST_WORD_MS);
  }

  /** The first message that only this phone can write came: it is here now. */
  private arrive(): void {
    this.present = true;
    if (this.silence) clearTimeout(this.silence);
    this.silence = null;
    this.stream = this.host.live(
      (live) => this.hear(live),
      () => this.finish(CLOSED.offline),
    );
    this.host.arrived(this.phone!);
  }

  private take(message: PhoneMessage): void {
    switch (message.t) {
      case "ping":
        return this.say({ t: "pong" });
      case "follow":
        this.follow(message.agentId, message.after);
        return;
      case "leave":
        this.followed.delete(message.agentId);
        return;
      case "call":
        void this.run(message);
    }
  }

  private follow(agentId: string, after?: number): void {
    if(this.host.browser && (!this.host.canFollow?.(agentId) || this.followed.size>=20))return;
    this.followed.add(agentId);
    const missed = after === undefined ? 0 : (this.host.newestEvent(agentId) ?? 0) - after;
    if (missed > MISSED_LIMIT) {
      this.say({ t: "live", messages: [{ type: "gap", agentId }] });
      after = undefined;
    }
    this.stream?.send({ type: "subscribe", agentId, ...(after !== undefined && { after }) });
  }

  private async run(call: Extract<PhoneMessage, { t: "call" }>): Promise<void> {
    const refuse = (status: number, error: string) => this.say({ t: "answer", id: call.id, status, body: { error } });
    const route = (this.host.browser ? dashboardRoute : phoneRoute)(call.method, call.path);
    if(this.host.browser && (!route || !dashboardBody(route,call.body) || (call.method==="POST" && !call.once)))return refuse(403,"This action needs the main computer.");
    if (route === null) return refuse(403, "A phone cannot do this. Use Catervas on your computer.");
    if (this.running >= CALLS_AT_ONCE) return refuse(429, "The computer is still busy with your earlier requests.");
    this.running += 1;
    try {
      // Reading needs no name. An answer that is kept belongs to its call alone, so that no other call is given it.
      const { status, body } = await (call.once !== undefined && call.method === "POST" && this.phone
        ? this.host.answerOnce(this.phone.id, call.once, call.method, call.path, call.body)
        : this.host.answer(call.method, call.path, call.body));
      const history = this.host.browser && route.endsWith("/history");
      this.say({ t: "answer", id: call.id, status, body: status < 300 && !history ? phoneAnswer(route, body) : body });
    } catch {
      refuse(500, "Something went wrong inside Catervas.");
    } finally {
      this.running -= 1;
    }
  }

  /** Live changes are sent a few times a second, not one by one: a reply is written in many small pieces. */
  private hear(message: Record<string, unknown>): void {
    if (message.type === "event" && !this.followed.has(String(message.agentId))) return;
    if(this.host.browser && !["event","agent","groups","removed","threads","subscribed","itemChanged","jobs"].includes(String(message.type)))return;
    const live = phoneLive(message, this.eventOf);
    if (!live) return;
    this.gathered.push(live);
    this.timer ??= setTimeout(() => {
      this.timer = null;
      const messages = this.gathered;
      this.gathered = [];
      for (let at = 0; at < messages.length; at += CHANGES_AT_ONCE) this.say({ t: "live", messages: messages.slice(at, at + CHANGES_AT_ONCE) });
    }, GATHER_MS);
  }

  private say(message: ComputerMessage): void {
    if (this.ended || !this.channel) return;
    let text = JSON.stringify(message);
    if (Buffer.byteLength(text) > TO_PHONE_LIMIT) {
      if (message.t !== "answer") return this.finish(CLOSED.tooMuch);
      text = JSON.stringify({ t: "answer", id: message.id, status: 413, body: { error: this.host.browser?"This reply is too large. Open it on your main computer.":"This is too large for a phone. Open it on your computer." } });
    }
    this.channel.send(text);
  }

  private finish(code: number): void {
    if (this.ended) return;
    this.close();
    this.end(code);
  }

  /** The connection is gone: stop hearing the live stream. */
  close(): void {
    this.ended = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.silence) clearTimeout(this.silence);
    this.stream?.close();
    this.stream = null;
  }
}
