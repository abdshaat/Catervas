import { EventEmitter } from "node:events";
import { DashboardHost, type BrowsersView } from "./dashboard-host.js";
import WebSocket from "ws";
import { CLOSED, keyCode, makeSecret, pairingKeyOf, pairingText, ticketHashOf, ticketOf, toBase64url, type PairAnswer, type PairAsk } from "@catervas/remote";
import type { AccountPhone, AccountView, CatervasAccount } from "../catervas-account.js";
import { CatervasError } from "../errors.js";
import type { Secrets } from "../vault.js";
import { PhoneBook, type PairedPhone } from "./phone-book.js";
import { PHONE_CAN } from "./phone-reading.js";
import { PhoneSession, type LiveStream } from "./phone-session.js";
import { RelayLink, type LinkTimes } from "./relay-link.js";

/**
 * Phones: a person reaches the agents of this computer from their phone (owner, 21 December 2026). The agents stay on
 * this computer. A phone reaches them through a relay at catervas.com that passes on encrypted messages it cannot read
 * and keeps nothing.
 *
 * A phone comes in by one of two ways. One that signed in to the same Catervas account finds this computer by itself,
 * so a computer that is signed in keeps a connection to the relay by default (owner, 22 December 2026). Or the person
 * shows a code here and scans it, for a phone that is not signed in.
 *
 * Whoever holds the account can therefore control this computer, and so can whoever controls the account service, because
 * it names the devices of the account. The person can switch phones and browsers off, or ask for their own yes on this
 * computer before a new device connects. The relay alone can do neither: it cannot read a message, and this computer
 * obeys only a device whose key the account service or a code gave it. A copy with no account makes no connection.
 *
 * A browser at catervas.com is the third way in (`dashboard-host.ts`). It has fewer rights and a connection of its own.
 */

/*
 * No relay's address is built in. The account service tells it to a computer whose account phones are open for, which
 * is not everybody's until the app is out. So everybody else is offered nothing here, and their Catervas knocks at no
 * relay. To try phones with a relay of your own, start Catervas with CATERVAS_PHONE_RELAY.
 */

/** How long a QR code works, and the most phones of one computer (the account service holds to the same number). */
export const PAIRING_MS = 5 * 60_000;
export const PHONES_LIMIT = 5;
const ONCE_LIMIT = 200;
const FRESH_MS = 5 * 60_000;
/** The relay can say as often as it likes that a phone was removed. This computer then asks once in this time. */
const ASK_AGAIN_MS = 2_000;

export interface PhoneView {
  id: string;
  name: string;
  platform: PairedPhone["platform"];
  addedAt: number;
  lastSeenAt: number | null;
  connected: boolean;
  /** A browser signed in at catervas.com to reach this computer. */
  way: PairedPhone["way"] | "browser";
  /** False while it waits for the person's yes. */
  allowed: boolean;
  /** A code of its key, which the device shows too while it waits. */
  code: string;
}

/** What Settings shows. */
export interface PhonesView {
  /** False where phones are switched off for this copy of Catervas: Settings then shows nothing about them. */
  offered: boolean;
  /** Whether this computer is linked to a Catervas account, which phones need. */
  linked: boolean;
  on: boolean;
  /** Whether a new phone or browser waits for the person's yes here. */
  askFirst: boolean;
  /** The account's email address, which the person signs in with on the phone. */
  email: string | null;
  /** Whether this computer is connected to the relay, or null when it needs no connection now. */
  online: boolean | null;
  phones: PhoneView[];
  limit: number;
  /** When the QR code on the screen ends, or null when there is none. */
  pairingUntil: number | null;
  /** True while catervas.com did not hear yet of a phone that was removed here, which can still reach other computers. */
  removalWaits: boolean;
  /** The browsers that reach this computer through the account, with their own switch. */
  browsers: BrowsersView;
}

/** A device that came to this computer for the first time, for the person who sits at it. */
export interface DeviceNews {
  name: string;
  /** True when it waits for the person's yes, false when it is connected. */
  waits: boolean;
}

export interface PhonesOptions {
  browserAccess?: {
    store: Pick<import("../store-account.js").AccountData, "browserReceipt" | "claimBrowserAction" | "takeBrowserAction" | "finishBrowserAction">;
    group(id: string): boolean;
    agent(id: string): boolean;
    job(id: string): boolean;
  };
  vault: Secrets;
  account: CatervasAccount;
  /** The relay's address, or null where phones and browsers are switched off. Left out, the address the account service tells. */
  relay?: string | null | undefined;
  computerName: () => string;
  version: () => string;
  /** Answer a call with Catervas's own routes, as this computer's one person. */
  answer: (call: Request) => Promise<Response>;
  /** The number of an agent's newest event, or null when there is no such agent. */
  newestEvent: (agentId: string) => number | null;
  /** This daemon's own address and secret, for its live stream and its routes. They never leave this computer. */
  own: () => { url: string; token: string };
  times?: LinkTimes | undefined;
  /** How old the account service's list of phones may be when a phone comes in or stays. A test makes it short. */
  freshMs?: number | undefined;
  /** How long to wait before the account service is told again what it did not hear. A test makes it short. */
  againMs?: number;
  now?: () => number;
}

export class Phones extends EventEmitter<{ device: [DeviceNews] }> {
  private readonly book: PhoneBook;
  private readonly dashboard: DashboardHost;
  private readonly link: RelayLink;
  private readonly now: () => number;
  private pairing: { secret: Uint8Array; until: number; timer: ReturnType<typeof setTimeout> } | null = null;
  /** Phones that are registered at this moment, and when the last one was. */
  private asking: Promise<AccountView> | null = null;
  private askedForKeyAt = 0;
  private askLater: ReturnType<typeof setTimeout> | null = null;
  private askedLastAt = 0;
  /** When the question was asked whose answer was used last, and when that answer came. */
  private listAskedAt = 0;
  private listAt = 0;
  private looks: ReturnType<typeof setInterval> | null = null;
  private publishing = false;
  private telling = false;
  /** When the account service confirmed each phone that was removed here. */
  private readonly told = new Map<string, number>();
  private adding = 0;
  private addedAt = 0;
  /** The answers to what phones did one time, by phone and name, for a while. */
  private readonly done = new Map<string, Promise<{ status: number; body: unknown }>>();
  private closed = false;
  private started = false;

  constructor(private readonly options: PhonesOptions) {
    super();
    // Each open dashboard listens.
    this.setMaxListeners(0);
    this.book = new PhoneBook(options.vault);
    this.dashboard = new DashboardHost(options,{
      answer:(method,path,body)=>this.answer(method,path,body),
      answerOnce:(id,once,method,path,body)=>this.answerOnce(id,once,method,path,body),
      live:(message,end)=>this.live(message,end),
      askFirst: () => this.book.askFirst,
      news: (news) => this.emit("device", news),
    });
    this.now = options.now ?? Date.now;
    this.link = new RelayLink(
      {
        admission: () => this.admission(),
        session: (kind, out, end) => this.session(kind, out, end),
        pairing: () => (this.pairing ? { hash: ticketHashOf(ticketOf(this.pairing.secret)), until: this.pairing.until } : null),
        removed: () => this.askSoon(),
        refused: () => this.askSoon(),
        changed: () => {
          if (this.link.online) void this.publish();
        },
      },
      options.times,
    );
    options.account.onPhones((listed, askedAt) => this.take(listed, askedAt));
    options.account.onPhoneRelay(() => {
      // A relay that is named here stays, whatever the account service says.
      if (options.relay !== undefined) return;
      if (this.relay === null) this.endPairing();
      this.link.want(false);
      this.settle();
    });
    options.account.onLinkChange(() => {
      // Signed out, or linked anew under another number: the old phones cannot connect any more. A new link connects.
      this.endPairing();
      this.link.want(false);
      this.book.forget();
      this.dashboard.forget();
      this.listAskedAt = 0;
      this.listAt = 0;
      this.settle();
      void this.learnRelay();
    });
  }

  private get relay(): string | null {
    const { relay, account } = this.options;
    return relay === undefined ? account.phoneRelay : relay;
  }

  /** Ask once whether phones are open for this account, unless that is known. Settings asks again each time it opens. */
  private async learnRelay(): Promise<void> {
    if (this.started && this.options.account.computer !== null && this.options.relay !== null &&
      ((this.options.relay === undefined && this.relay === null) || this.options.account.view().dashboard)) {
      const { dashboard, problem } = await this.askAccount();
      // Nothing else asks for the address of the relay. Without this, a computer that starts before its network stays out
      // of reach of the browser dashboard until somebody opens Settings on it.
      if (dashboard && problem !== null) this.later(() => void this.learnRelay());
    }
  }

  /** The account service's list of phones: take in the new ones that signed in, and let go of the ones that left. */
  private take(listed: AccountPhone[], askedAt: number): void {
    const { computer } = this.options.account;
    if (computer === null || this.relay === null) return;
    // Answers can overtake one another. An older one could bring back a phone that a newer one left out.
    if (askedAt < this.listAskedAt) return;
    this.listAskedAt = askedAt;
    this.listAt = this.now();
    this.book.identity(computer);
    const ids = new Set(listed.map((phone) => phone.id));
    // One added after the question was asked is not in the answer yet.
    for (const phone of this.book.phones(computer)) if (!ids.has(phone.id) && phone.addedAt < askedAt) this.forget(phone.id, false);
    const known = new Set(this.book.phones(computer).map((phone) => phone.id));
    const removed = this.book.removed.filter((id) => ids.has(id));
    this.book.stillRemoved(removed);
    for (const phone of listed) {
      if (known.has(phone.id)) continue;
      known.add(phone.id);
      if (removed.includes(phone.id)) {
        // Listed again by an answer to a question from after it was told: tell it once more. An older answer says nothing.
        if ((this.told.get(phone.id) ?? 0) < askedAt) this.told.delete(phone.id);
        void this.tellRemoved();
      }
      else if (phone.way === "account") {
        const waits = this.book.askFirst;
        this.book.add(computer, { id: phone.id, name: phone.name, platform: phone.platform, key: phone.channel, way: "account", allowed: !waits, addedAt: this.now(), lastSeenAt: null });
        if (waits) this.emit("device", { name: phone.name, waits });
      }
      // A phone with a code comes in only through the code itself, never because the account service names it.
      else if (this.adding === 0 && this.addedAt < askedAt) void this.options.account.removePhone(phone.id);
    }
  }

  /** Tell the account service of the phones and browsers that were removed here, and again after a while when it did not hear it. */
  private async tellRemoved(): Promise<void> {
    if (this.telling || this.closed || this.options.account.computer === null) return;
    this.telling = true;
    // An id stays among the removed ones until a list no longer names it, so that a late answer never brings it back.
    for (const id of this.untold()) if (await this.options.account.removePhone(id)) this.told.set(id, this.now());
    for (const id of this.dashboard.untold) if (await this.options.account.removePhone(id)) this.dashboard.told(id);
    this.telling = false;
    if (this.removalWaits()) this.later(() => void this.tellRemoved());
  }

  private removalWaits(): boolean {
    return this.untold().length > 0 || this.dashboard.untold.length > 0;
  }

  private untold(): string[] {
    return this.book.removed.filter((id) => !this.told.has(id));
  }

  /** Do something again in a while, unless Catervas ends before. */
  private later(action: () => void): void {
    setTimeout(() => !this.closed && action(), this.options.againMs ?? 30_000).unref();
  }

  /** Ask at the relay's word, at once or a little later when it was asked a moment ago. */
  private askSoon(): void {
    if (this.askLater || this.closed) return;
    const wait = Math.max(0, this.askedLastAt + ASK_AGAIN_MS - this.now());
    this.askLater = setTimeout(() => {
      this.askLater = null;
      if (!this.closed) void this.askAccount();
    }, wait).unref();
  }

  /** Whether the list of phones is new enough to let one in by it. */
  private fresh(times = 1): boolean {
    return this.now() - this.listAt < (this.options.freshMs ?? FRESH_MS) * times;
  }

  /**
   * While a phone is connected, look at the account service's list again and again. The relay is told of a phone that
   * the person removed on the account page too, but nobody can rely on its word. With no answer for long, the phones go.
   */
  private async look(): Promise<void> {
    if (this.closed || this.link.connected().length === 0) return;
    await this.askAccount();
    if (!this.fresh(3)) this.link.cutAll(CLOSED.broken);
  }

  /** Ask the account service for its list, once for all who want it at this moment. */
  private askAccount(): Promise<AccountView> {
    if (this.asking === null) this.askedLastAt = this.now();
    this.asking ??= this.options.account.refresh().finally(() => (this.asking = null));
    return this.asking;
  }

  private async findPhone(computer: string, key: string): Promise<PairedPhone | null> {
    const find = () => this.book.phones(computer).find((phone) => phone.key === key) ?? null;
    const known = find();
    if (known && this.fresh()) return known;
    if (known) {
      // The person possibly removed it since. The relay cannot let a phone in either while the service is away.
      const { problem } = await this.askAccount();
      if (problem !== null) throw new Error("The account service gave no list.");
      return find();
    }
    // It possibly signed in a moment ago. A stranger's key makes this computer ask at most once in two seconds.
    // Then, and when catervas.com cannot answer, the phone is told to try again, not that it was removed.
    if (this.asking === null && this.now() - this.askedForKeyAt < 2_000) throw new Error("Asked a moment ago.");
    this.askedForKeyAt = this.now();
    const { problem } = await this.askAccount();
    if (problem !== null) throw new Error("The account service gave no list.");
    return find();
  }

  /** Tell the account service the key that phones need for this computer, or that no phone may come. */
  private async publish(): Promise<void> {
    const { relay } = this;
    const { account } = this.options;
    if (relay === null || account.computer === null || this.closed) return;
    // It goes on already. When it ends, it looks once more, because the switch or the link possibly changed.
    if (this.publishing) return;
    const wanted = this.book.on ? toBase64url(this.book.identity(account.computer).publicKey) : null;
    if (this.book.published === wanted) return;
    this.publishing = true;
    const { computer } = account;
    const taken = await account.publishChannel(wanted);
    this.publishing = false;
    // Without the key no phone finds this computer, so a lost message is sent again.
    if (!taken) return this.later(() => void this.publish());
    if (account.computer === computer) this.book.setPublished(wanted);
    // The person possibly changed the switch, or signed in anew, meanwhile.
    void this.publish();
  }

  /** Begin once Catervas answers calls. */
  start(): void {
    this.started = true;
    this.settle();
    void this.learnRelay();
    this.looks = setInterval(() => void this.look(), this.options.freshMs ?? FRESH_MS).unref();
    if (this.book.removed.length > 0 || this.dashboard.untold.length > 0) void this.tellRemoved();
  }

  close(): void {
    this.closed = true;
    this.dashboard.close();
    if (this.looks) clearInterval(this.looks);
    if (this.askLater) clearTimeout(this.askLater);
    if (this.pairing) clearTimeout(this.pairing.timer);
    this.pairing = null;
    this.link.want(false);
  }

  view(): PhonesView {
    const { relay } = this;
    const { account } = this.options;
    const connected = new Set(this.link.connected());
    const phones = this.book.phones(account.computer);
    return {
      offered: relay !== null && account.url !== null,
      linked: account.computer !== null,
      on: this.book.on,
      askFirst: this.book.askFirst,
      email: account.view().email,
      online: this.needed() ? this.link.online : null,
      phones: phones.map(({ id, name, platform, key, addedAt, lastSeenAt, way, allowed }) => ({ id, name, platform, addedAt, lastSeenAt, way, allowed, code: keyCode(key), connected: connected.has(id) })),
      limit: PHONES_LIMIT,
      pairingUntil: this.pairing?.until ?? null,
      removalWaits: this.removalWaits(),
      browsers: this.dashboard.view(),
    };
  }

  choose(choice: { on?: boolean | undefined; askFirst?: boolean | undefined; browsers?: boolean | undefined }): PhonesView {
    if (choice.on) this.linkedComputer();
    if (choice.browsers !== undefined) this.dashboard.switch(choice.browsers);
    this.book.choose(choice);
    if (choice.on === false) this.endPairing();
    this.settle();
    return this.view();
  }

  /** The person says yes to a phone or a browser that waits. It connects at its next try. */
  allow(id: string): PhonesView {
    if (!this.book.allow(id) && !this.dashboard.allow(id)) throw new CatervasError(404, "This computer has no such phone.");
    return this.view();
  }

  /** Show a new QR code. An earlier one stops working. */
  beginPairing(): { text: string; until: number } {
    const computer = this.linkedComputer();
    if (!this.book.on) throw new CatervasError(409, "Switch phones on first.");
    if (this.book.phones(computer).length >= PHONES_LIMIT) throw new CatervasError(409, `This computer has ${PHONES_LIMIT} phones, which is the most. Remove one first.`);
    if (this.pairing) clearTimeout(this.pairing.timer);
    const secret = makeSecret();
    const until = this.now() + PAIRING_MS;
    this.pairing = { secret, until, timer: setTimeout(() => this.endPairing(), PAIRING_MS).unref() };
    const text = pairingText({ relay: this.relay!, computer, name: this.options.computerName().slice(0, 80), key: this.book.identity(computer).publicKey, secret });
    this.settle();
    this.link.announcePairing();
    return { text, until };
  }

  endPairing(): PhonesView {
    if (this.pairing) {
      clearTimeout(this.pairing.timer);
      this.pairing = null;
      this.link.announcePairing();
      this.settle();
    }
    return this.view();
  }

  /** Remove a phone or a browser on this computer: its connection ends now, and the account service is told when it can be reached. */
  async remove(id: string): Promise<PhonesView> {
    if (this.dashboard.remove(id)) {
      await this.tellRemoved();
      return this.view();
    }
    if (!this.book.phones(this.options.account.computer).some((phone) => phone.id === id)) throw new CatervasError(404, "This computer has no such phone.");
    this.forget(id, true);
    await this.tellRemoved();
    return this.view();
  }

  private forget(id: string, tell: boolean): void {
    if (!this.book.remove(id, tell)) return;
    this.link.cut(id, CLOSED.refused);
    this.settle();
  }

  private linkedComputer(): string {
    if (this.relay === null) throw new CatervasError(404, "Phones are not available in this copy of Catervas.");
    const { computer } = this.options.account;
    if (computer === null) throw new CatervasError(409, "Sign in to your Catervas account first. Phones reach this computer through it.");
    return computer;
  }

  private needed(): boolean {
    const { relay } = this;
    const { account } = this.options;
    return relay !== null && account.computer !== null && this.book.on;
  }

  private settle(): void {
    this.link.want(this.started && !this.closed && this.needed());
    if (this.started) void this.publish();
  }

  private admission(): { address: string; headers: Record<string, string> } | null {
    const { relay } = this;
    const { account } = this.options;
    const address = `${relay}/computer`;
    const proof = relay === null ? null : account.proof("GET", address);
    return proof === null || account.computer === null ? null : { address: address.replace(/^http/, "ws"), headers: { "x-catervas-computer": account.computer, "x-catervas-proof": proof } };
  }

  private session(kind: "pair" | "phone", out: (frame: Uint8Array) => void, end: (code: number) => void): PhoneSession {
    // There is a computer id here, because the relay admitted this computer by it.
    const computer = this.options.account.computer ?? "";
    return new PhoneSession(
      kind,
      {
        identity: this.book.identity(computer),
        about: () => ({ computer: this.options.computerName(), version: this.options.version(), can: [...PHONE_CAN] }),
        pairingSecret: () => (this.pairing && this.pairing.until > this.now() ? pairingKeyOf(this.pairing.secret) : null),
        pair: (ask, key) => this.pair(computer, ask, key),
        findPhone: (key) => this.findPhone(computer, key),
        arrived: (phone) => {
          this.book.seen(phone.id, this.now());
          if (phone.lastSeenAt === null) this.emit("device", { name: phone.name, waits: false });
        },
        answer: (method, path, body) => this.answer(method, path, body),
        answerOnce: (phone, once, method, path, body) => this.answerOnce(phone, once, method, path, body),
        newestEvent: this.options.newestEvent,
        live: (onMessage, onEnd) => this.live(onMessage, onEnd),
      },
      out,
      end,
    );
  }

  private async pair(computer: string, ask: PairAsk, key: string): Promise<PairAnswer> {
    if (!this.pairing) return { ok: false, words: "This code is used or too old. Show a new one on the computer." };
    // The code works once, also while the account service is still asked.
    clearTimeout(this.pairing.timer);
    this.pairing = null;
    this.link.announcePairing();
    this.adding += 1;
    try {
      const id = await this.options.account.addPhone({ name: ask.name, platform: ask.platform, channel: key, key: ask.key });
      this.book.add(computer, { id, name: ask.name, platform: ask.platform, key, way: "code", allowed: true, addedAt: this.now(), lastSeenAt: null });
      return { ok: true, phone: id, computer: this.options.computerName() };
    } catch (error) {
      return { ok: false, words: error instanceof CatervasError ? error.message : "The computer could not add this phone. Try again." };
    } finally {
      this.adding -= 1;
      this.addedAt = this.now();
    }
  }

  private answerOnce(phone: string, once: string, method: string, path: string, body: unknown): Promise<{ status: number; body: unknown }> {
    const name = `${phone} ${once} ${method} ${path}`;
    const before = this.done.get(name);
    if (before) return before;
    const answer = this.answer(method, path, body);
    this.done.set(name, answer);
    // Only what was done is kept. After a refusal the person tries again, perhaps when the reason is gone.
    void answer.then(
      ({ status }) => status >= 300 && this.done.delete(name),
      () => this.done.delete(name),
    );
    for (const oldest of this.done.keys()) {
      if (this.done.size <= ONCE_LIMIT) break;
      this.done.delete(oldest);
    }
    return answer;
  }

  /** The call is made afresh here: a phone chooses the method, the path and the JSON body, and nothing else of it. */
  private async answer(method: string, path: string, body: unknown): Promise<{ status: number; body: unknown }> {
    const { url, token } = this.options.own();
    const response = await this.options.answer(
      new Request(url + path, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body !== undefined && method !== "GET" && { "content-type": "application/json" }) },
        ...(body !== undefined && method !== "GET" && { body: JSON.stringify(body) }),
      }),
    );
    const text = await response.text();
    return { status: response.status, body: text === "" ? null : JSON.parse(text) };
  }

  private live(onMessage: (message: Record<string, unknown>) => void, onEnd: () => void): LiveStream {
    const { url, token } = this.options.own();
    const socket = new WebSocket(`${url.replace(/^http/, "ws")}/api/stream`, { headers: { authorization: `Bearer ${token}` } });
    const waiting: string[] = [];
    let over = false;
    socket.on("open", () => {
      for (const text of waiting.splice(0)) socket.send(text);
    });
    socket.on("message", (data: Buffer) => {
      if (!over) onMessage(JSON.parse(data.toString("utf8")) as Record<string, unknown>);
    });
    const ended = () => {
      if (over) return;
      over = true;
      onEnd();
    };
    socket.on("error", ended);
    socket.on("close", ended);
    return {
      send: (message) => {
        const text = JSON.stringify(message);
        if (socket.readyState === WebSocket.OPEN) socket.send(text);
        else if (socket.readyState === WebSocket.CONNECTING) waiting.push(text);
      },
      close: () => {
        over = true;
        socket.close();
      },
    };
  }
}
