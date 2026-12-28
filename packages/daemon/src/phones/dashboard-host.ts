import type { StoredEvent } from "@catervas/core";
import { dashboardCalls, visibleEvent } from "./dashboard-calls.js";
import { fromBase64url, keyCode, keyPairOf, CLOSED, makeKeyPair, toBase64url } from "@catervas/remote";
import type { DeviceNews, PhonesOptions, PhoneView } from "./phones.js";
import { PhoneSession, type SessionHost } from "./phone-session.js";
import { PHONE_CAN } from "./phone-reading.js";
import { RelayLink } from "./relay-link.js";
import { BrowserBook, type PairedPhone } from "./phone-book.js";

const REVIEW_AGAIN_MS = 2_000;

/** What Settings shows of the browsers that reach this computer. */
export interface BrowsersView {
  /** Whether a browser can reach this computer through the account at all. */
  offered: boolean;
  on: boolean;
  /** Whether this computer is connected to the relay for browsers, or null when it needs no connection now. */
  online: boolean | null;
  known: PhoneView[];
}

// A separate connection and key keep browser access independent of phone pairing and invitations. The person's own
// choices on this computer hold for browsers too: a switch, their yes to a new one, and Remove.
export class DashboardHost {
  /** The relay for browsers that the account service named last. */
  private named: string | null = null;
  /** The one this computer connects to now: null while the person's switch is off. */
  private relay: string | null = null;
  private readonly book: BrowserBook;
  private readonly link: RelayLink;
  private identity = makeKeyPair();
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private check: ReturnType<typeof setInterval> | undefined;
  private reviewLater: ReturnType<typeof setTimeout> | undefined;
  private reviewedAt = 0;
  constructor(
    private readonly options: PhonesOptions,
    private readonly calls: Pick<SessionHost, "answer" | "answerOnce" | "live"> & {
      /** Whether a new device waits for the person's yes on this computer. */
      askFirst(): boolean;
      /** A device came for the first time. */
      news(news: DeviceNews): void;
    },
  ) {
    const { account } = options;
    this.book = new BrowserBook(options.vault);
    this.link = new RelayLink(
      {
        admission: () => {
          if (!account.computer || !this.relay) return null;
          const url = this.relay + "/dashboard-host";
          const proof = account.proof("GET", url);
          return proof
            ? { address: url.replace(/^http/, "ws"), headers: { "x-catervas-computer": account.computer, "x-catervas-proof": proof } }
            : null;
        },
        pairing: () => null,
        refused: () => {
          void account.refresh();
        },
        removed: () => this.reviewSoon(),
        changed: () => {},
        session: (kind, out, end) => this.session(kind, out, end),
      },
      options.times,
    );
    account.onDashboard((address) => {
      this.named = address;
      this.settle();
    });
  }

  private get now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** Connect to the relay that the account service named, or to none. CATERVAS_PHONE_RELAY=off holds for browsers too. */
  private settle(): void {
    const wanted = !this.closed && this.options.relay !== null && this.book.on ? this.named : null;
    if (wanted === this.relay) return;
    this.reset();
    if (!wanted) return;
    const { account, vault } = this.options;
    this.relay = wanted;
    const saved = vault.get("dashboard/identity");
    const previous = saved?.split(".");
    if (previous?.[0] === account.computer && previous?.[1]) this.identity = keyPairOf(fromBase64url(previous[1]));
    else {
      this.identity = makeKeyPair();
      vault.set("dashboard/identity", account.computer + "." + toBase64url(this.identity.secretKey));
    }
    void this.publish(this.identity);
  }

  view(): BrowsersView {
    const { account, relay } = this.options;
    const connected = new Set(this.link.connected());
    return {
      offered: relay !== null && account.view().dashboard === true,
      on: this.book.on,
      online: this.relay === null ? null : this.link.online,
      known: this.book
        .browsers(account.computer)
        .map(({ id, name, key, allowed, addedAt, lastSeenAt }) => ({ id, name, platform: "web", way: "browser", allowed, addedAt, lastSeenAt, code: keyCode(key), connected: connected.has(id) })),
    };
  }

  /** The person's switch. Off ends each open connection of a browser and lets no other in. */
  switch(on: boolean): void {
    this.book.switch(on);
    this.settle();
  }

  /** The person says yes to a browser that waits. It connects at its next try. */
  allow(id: string): boolean {
    return this.book.allow(id);
  }

  /** Remove a browser: its connection ends now, and its key stays out also while the account service still lists it. */
  remove(id: string): boolean {
    if (!this.book.remove(id)) return false;
    this.link.cut(id, CLOSED.refused);
    return true;
  }

  /** The removed browsers whose sign-in to the account did not end yet. `Phones` tells the account service of them. */
  get untold(): string[] {
    return this.book.untold;
  }

  told(id: string): void {
    this.book.told(id);
  }

  /** The account link ended: the browsers belonged to it. */
  forget(): void {
    this.book.forget();
  }

  private async publish(identity: ReturnType<typeof makeKeyPair>) {
    const ok = await this.options.account.publishDashboard(toBase64url(identity.publicKey));
    if (this.closed || !this.relay || identity !== this.identity) return;
    if (!ok) {
      this.timer = setTimeout(() => void this.publish(identity), 15000).unref();
      return;
    }
    this.link.want(true);
    this.check = setInterval(() => void this.review(), 10000).unref();
  }
  /** The relay is never trusted, so its word asks the account service at most once in two seconds. */
  private reviewSoon(): void {
    if (this.reviewLater || this.closed) return;
    const wait = Math.max(0, this.reviewedAt + REVIEW_AGAIN_MS - Date.now());
    this.reviewLater = setTimeout(() => {
      this.reviewLater = undefined;
      if (!this.closed) void this.review();
    }, wait).unref();
  }
  private async review() {
    this.reviewedAt = Date.now();
    const active = this.link.connected();
    if (!active.length) return;
    const devices = await this.options.account.dashboardDevices().catch(() => null);
    for (const id of active) if (!devices?.some((device) => device.id === id)) this.link.cut(id, devices ? CLOSED.refused : CLOSED.offline);
  }
  private session(kind: "phone" | "pair", out: (frame: Uint8Array) => void, end: (code: number) => void) {
    const { account, computerName, version, newestEvent } = this.options;
    const computer = account.computer;
    let active: PairedPhone | null = null;
    const access = this.options.browserAccess;
    let commands: ReturnType<typeof dashboardCalls> | undefined;
    const permitted = async () => {
      const devices = await account.dashboardDevices().catch(() => null);
      const listed = !!active && !!devices?.some((d) => d.id === active!.id && d.channel === active!.key) && account.computer === computer;
      // Looked at after the answer came, because the person possibly removed this browser while it was on its way.
      if (!listed || !this.book.admits(computer, active!.id, active!.key)) {
        end(devices ? CLOSED.refused : CLOSED.offline);
        throw new Error("This browser no longer has access.");
      }
    };
    return new PhoneSession(
      kind,
      {
        browser: true,
        canFollow: (id) => !!access?.agent(id),
        identity: this.identity,
        about: () => ({ computer: computerName(), version: version(), can: [...PHONE_CAN] }),
        pairingSecret: () => null,
        pair: async () => ({ ok: false, words: "Sign in with your email." }),
        findPhone: async (key) => {
          if (this.book.isRemoved(key)) return null;
          const devices = await account.dashboardDevices();
          // With no answer the browser is told to try again. A refusal would end its session for good.
          if (!devices) throw new Error("The account service gave no list.");
          const listed = devices.find((d) => d.channel === key);
          if (!listed || !access || !computer || computer !== account.computer || !this.book.on) return null;
          const known = this.book.browsers(computer).some((each) => each.id === listed.id);
          const met = this.book.meet(computer, { id: listed.id, name: listed.name, key }, !this.calls.askFirst(), this.now, this.link.connected());
          if (!met) return null;
          if (!known && !met.allowed) this.calls.news({ name: met.name, waits: true });
          commands = dashboardCalls(access, met.id, this.calls.answer);
          active = { ...met, way: "account", platform: "web" };
          return active;
        },
        arrived: (browser) => {
          this.book.seen(browser.id, this.now);
          if (browser.lastSeenAt === null) this.calls.news({ name: browser.name, waits: false });
        },
        answer: async (...args) => {
          await permitted();
          return commands!.answer(...args);
        },
        answerOnce: async (...args) => {
          await permitted();
          return commands!.answerOnce(...args);
        },
        newestEvent,
        live: (show, closed) =>
          this.calls.live((message) => {
            if (!access) return;
            if (message.type === "groups") return show({ type: "groups", groups: [] });
            if (message.type === "removed") return show({ type: "removed" });
            // Of the schedule it hears only that something changed, and asks again for the workspace on its screen.
            if (message.type === "jobs") return show({ type: "jobs" });
            if (message.type === "itemChanged") return void (access.group(String(message.groupId)) && show(message));
            if (message.type === "threads") {
              if (!access.group(String(message.groupId))) return;
              return show(access.agent(String(message.agentId)) ? message : { ...message, thread: null });
            }
            const id = message.type === "agent" ? (message.agent as { id: string }).id : message.agentId;
            if (typeof id !== "string" || !access.agent(id)) return;
            if (message.type === "event" && !visibleEvent(message as unknown as StoredEvent)) return;
            show(message);
          }, closed),
      },
      out,
      end,
    );
  }
  private reset() {
    clearInterval(this.check);
    clearTimeout(this.timer);
    clearTimeout(this.reviewLater);
    this.reviewLater = undefined;
    this.link.want(false);
    this.relay = null;
  }
  close() {
    this.closed = true;
    this.reset();
  }
}
