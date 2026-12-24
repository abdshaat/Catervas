import { CLOSED, makeKeyPair, toBase64url } from "@catervas/remote";
import type { PhonesOptions } from "./phones.js";
import { PhoneSession, type SessionHost } from "./phone-session.js";
import { RelayLink } from "./relay-link.js";
import type { PairedPhone } from "./phone-book.js";

// A separate connection and key keep browser access independent of phone pairing and invitations.
export class DashboardHost {
  private relay: string | null = null;
  private readonly link: RelayLink;
  private identity = makeKeyPair();
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private check: ReturnType<typeof setInterval> | undefined;
  constructor(
    private readonly options: PhonesOptions,
    private readonly calls: Pick<SessionHost, "answer" | "answerOnce" | "live">,
  ) {
    const { account } = options;
    this.link = new RelayLink({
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
      removed: () => {
        void this.review();
      },
      changed: () => {},
      session: (kind, out, end) => this.session(kind, out, end),
    });
    account.onDashboard((address) => {
      if (this.closed || address === this.relay) return;
      this.reset();
      if (!address) return;
      this.relay = address;
      this.identity = makeKeyPair();
      void this.publish(this.identity);
    });
  }
  private async publish(identity: ReturnType<typeof makeKeyPair>) {
    const ok = await this.options.account.publishDashboard(toBase64url(identity.publicKey));
    if (this.closed || !this.relay || identity !== this.identity) return;
    if (!ok) {
      this.timer = setTimeout(() => void this.publish(identity), 15000);
      return;
    }
    this.link.want(true);
    this.check = setInterval(() => void this.review(), 10000).unref();
  }
  private async review() {
    const active = this.link.connected();
    if (!active.length) return;
    const devices = await this.options.account.dashboardDevices().catch(() => null);
    for (const id of active) if (!devices?.some((device) => device.id === id)) this.link.cut(id, devices ? CLOSED.refused : CLOSED.offline);
  }
  private session(kind: "phone" | "pair", out: (frame: Uint8Array) => void, end: (code: number) => void) {
    const { account, computerName, version, newestEvent } = this.options;
    const computer = account.computer;
    let active: PairedPhone | null = null;
    const permitted = async () => {
      const devices = await account.dashboardDevices().catch(() => null);
      if (!active || !devices?.some((d) => d.id === active!.id && d.channel === active!.key) || account.computer !== computer) {
        end(devices ? CLOSED.refused : CLOSED.offline);
        throw new Error("This browser no longer has access.");
      }
    };
    return new PhoneSession(
      kind,
      {
        browser: true,
        identity: this.identity,
        about: () => ({ computer: computerName(), version: version() }),
        pairingSecret: () => null,
        pair: async () => ({ ok: false, words: "Sign in with your email." }),
        findPhone: async (key) => {
          const devices = await account.dashboardDevices();
          const known = devices?.find((d) => d.channel === key);
          if (!known || computer !== account.computer) return null;
          active = { id: known.id, key, name: known.name, way: "account", platform: "web", allowed: true, addedAt: Date.now(), lastSeenAt: null };
          return active;
        },
        arrived: () => {},
        answer: async (...args) => {
          await permitted();
          return this.calls.answer(...args);
        },
        answerOnce: async (...args) => {
          await permitted();
          return this.calls.answerOnce(...args);
        },
        newestEvent,
        live: this.calls.live,
      },
      out,
      end,
    );
  }
  private reset() {
    clearInterval(this.check);
    clearTimeout(this.timer);
    this.link.want(false);
    this.relay = null;
  }
  close() {
    this.closed = true;
    this.reset();
  }
}
