import type { StoredEvent } from "@catervas/core";
import { dashboardCalls, visibleEvent } from "./dashboard-calls.js";
import { fromBase64url, keyPairOf, CLOSED, makeKeyPair, toBase64url } from "@catervas/remote";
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
      const saved = options.vault.get("dashboard/identity");
      const previous = saved?.split(".");
      if (previous?.[0] === account.computer && previous?.[1]) this.identity = keyPairOf(fromBase64url(previous[1]));
      else {
        this.identity = makeKeyPair();
        options.vault.set("dashboard/identity", account.computer + "." + toBase64url(this.identity.secretKey));
      }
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
    const access = this.options.browserAccess;
    let commands: ReturnType<typeof dashboardCalls> | undefined;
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
        canFollow: (id) => !!access?.agent(id),
        identity: this.identity,
        about: () => ({ computer: computerName(), version: version() }),
        pairingSecret: () => null,
        pair: async () => ({ ok: false, words: "Sign in with your email." }),
        findPhone: async (key) => {
          const devices = await account.dashboardDevices();
          // With no answer the browser is told to try again. A refusal would end its session for good.
          if (!devices) throw new Error("The account service gave no list.");
          const known = devices.find((d) => d.channel === key);
          if (!known || !access || computer !== account.computer) return null;
          commands = dashboardCalls(access, known.id, this.calls.answer);
          active = { id: known.id, key, name: known.name, way: "account", platform: "web", allowed: true, addedAt: Date.now(), lastSeenAt: null };
          return active;
        },
        arrived: () => {},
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
            if (message.type === "threads") return show({ type: "threads" });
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
    this.link.want(false);
    this.relay = null;
  }
  close() {
    this.closed = true;
    this.reset();
  }
}
