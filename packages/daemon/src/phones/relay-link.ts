import WebSocket from "ws";
import { CLOSED } from "@catervas/remote";
import type { PhoneSession } from "./phone-session.js";

/**
 * This computer's one connection to the phone relay (catervas-ops `remote-relay/`). The computer opens it, so nothing
 * on the internet can open a connection to the computer. The relay passes on the frames of every phone over it, each
 * with the number of the phone's connection in front, and can read none of them.
 *
 * Text frames are control messages: from the relay `open`, `closed` and `removed`, and to the relay `pair`,
 * `pair-end` and `close`.
 */
export interface LinkHost {
  /** The relay's address for a WebSocket and the headers that prove this computer, or null with no account. */
  admission(): { address: string; headers: Record<string, string> } | null;
  session(kind: "pair" | "phone", out: (frame: Uint8Array) => void, end: (code: number) => void): PhoneSession;
  /** The code on the screen that the relay is to expect a phone for: the hash of its ticket and when it ends. */
  pairing(): { hash: string; until: number } | null;
  /** The relay says that the person removed a phone on their account page: ask the account service itself. */
  removed(): void;
  /** The relay does not admit this computer: ask the account service itself whether it is still linked. */
  refused(): void;
  changed(): void;
}

export interface LinkTimes {
  waits: readonly number[];
  pingMs: number;
}
const TIMES: LinkTimes = { waits: [1_000, 2_000, 5_000, 15_000, 30_000, 60_000], pingMs: 30_000 };
/** More waiting than this means the relay does not take what is sent, so the connection starts again. */
const HELD_LIMIT = 32 * 1024 * 1024;
/** The relay lets in fewer connections of phones than this. More come only from a relay that cheats. */
const SESSIONS_LIMIT = 16;
/** The same holds for this many new connections in ten seconds. Each one costs this computer an exchange of keys. */
const OPENS_LIMIT = 120;
const OPENS_MS = 10_000;

export class RelayLink {
  private socket: WebSocket | null = null;
  private wanted = false;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pings: ReturnType<typeof setInterval> | null = null;
  private readonly sessions = new Map<number, PhoneSession>();
  private opens = { since: 0, count: 0 };
  online = false;

  constructor(
    private readonly host: LinkHost,
    private readonly times: LinkTimes = TIMES,
  ) {}

  /** Keep a connection, or keep none. */
  want(wanted: boolean): void {
    if (wanted === this.wanted) return;
    this.wanted = wanted;
    this.tries = 0;
    if (wanted) this.open();
    else this.drop();
  }

  /** Leave the connection and make a new one, such as after the account link changed. */
  again(): void {
    this.drop();
    this.tries = 0;
    if (this.wanted) this.open();
  }

  /** Tell the relay of the code on the screen, or that there is none any more. */
  announcePairing(): void {
    const pairing = this.host.pairing();
    this.tell(pairing ? { type: "pair", ...pairing } : { type: "pair-end" });
  }

  connected(): string[] {
    return [...this.sessions.values()].flatMap((session) => (session.phone && session.present ? [session.phone.id] : []));
  }

  /** End the connection of every phone. Each can come again, and is then looked up anew. */
  cutAll(code: number): void {
    for (const channel of [...this.sessions.keys()]) this.endSession(channel, code);
  }

  /** End every connection of a phone that was removed. */
  cut(phone: string, code: number): void {
    for (const [channel, session] of this.sessions) if (session.phone?.id === phone) this.endSession(channel, code);
  }

  private tell(message: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private open(): void {
    const admission = this.host.admission();
    if (!admission || !this.wanted) return;
    const socket = new WebSocket(admission.address, { headers: admission.headers, handshakeTimeout: 15_000, maxPayload: 1024 * 1024, perMessageDeflate: false });
    this.socket = socket;
    let alive = true;
    socket.on("open", () => {
      this.online = true;
      if (this.host.pairing()) this.announcePairing();
      this.pings = setInterval(() => {
        // No word since the last ping: the computer slept, or its network changed.
        if (!alive) return socket.terminate();
        alive = false;
        socket.ping();
      }, this.times.pingMs);
      this.host.changed();
    });
    socket.on("pong", () => {
      alive = true;
      // A connection that lasted counts as good. One that ends at once does not begin the waits anew.
      this.tries = 0;
    });
    socket.on("message", (data: Buffer, binary: boolean) => {
      alive = true;
      // The relay is never trusted, so nothing it says may end more than this connection.
      try {
        if (binary) this.frame(data);
        else this.control(data.toString("utf8"));
      } catch {
        socket.terminate();
      }
    });
    socket.on("unexpected-response", (request, response) => {
      response.resume();
      request.destroy();
      if (response.statusCode === 401 || response.statusCode === 403) this.host.refused();
      this.lost(socket);
    });
    socket.on("error", () => this.lost(socket));
    socket.on("close", (code: number) => {
      // Another copy of this Catervas, such as one from a backup, has the same key. Two that hurry back would end each
      // other's connection without end.
      if (code === CLOSED.replaced) this.tries = this.times.waits.length;
      this.lost(socket);
    });
  }

  private control(text: string): void {
    let message: { type?: unknown; channel?: unknown; kind?: unknown; phone?: unknown } | null;
    try {
      message = JSON.parse(text) as typeof message;
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null) return;
    const channel = message.channel;
    if (message.type === "removed") return this.host.removed();
    if (typeof channel !== "number" || !Number.isInteger(channel) || channel < 0 || channel > 0xffffffff) return;
    if (message.type === "open" && (message.kind === "pair" || message.kind === "phone")) {
      const now = Date.now();
      if (now - this.opens.since > OPENS_MS) this.opens = { since: now, count: 0 };
      // This ends the connection to the relay, and the next one waits longer each time.
      if (++this.opens.count > OPENS_LIMIT) throw new Error("The relay opens too many connections.");
      this.sessions.get(channel)?.close();
      if (this.sessions.size >= SESSIONS_LIMIT) return this.tell({ type: "close", channel, code: CLOSED.tooMuch });
      const head = Buffer.alloc(4);
      head.writeUInt32BE(channel);
      const session = this.host.session(
        message.kind,
        (frame) => {
          const { socket } = this;
          if (socket?.readyState !== WebSocket.OPEN) return;
          if (socket.bufferedAmount > HELD_LIMIT) return socket.terminate();
          socket.send(Buffer.concat([head, frame]));
        },
        (code) => this.endSession(channel, code),
      );
      this.sessions.set(channel, session);
    } else if (message.type === "closed") {
      this.sessions.get(channel)?.close();
      this.sessions.delete(channel);
      this.host.changed();
    }
  }

  private frame(data: Buffer): void {
    if (data.length < 5) return;
    this.sessions.get(data.readUInt32BE(0))?.receive(new Uint8Array(data.buffer, data.byteOffset + 4, data.length - 4));
  }

  private endSession(channel: number, code: number): void {
    this.sessions.get(channel)?.close();
    this.sessions.delete(channel);
    this.tell({ type: "close", channel, code });
    this.host.changed();
  }

  private drop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pings) clearInterval(this.pings);
    this.pings = null;
    const { socket } = this;
    this.socket = null;
    this.online = false;
    for (const session of this.sessions.values()) session.close();
    this.sessions.clear();
    if (socket) {
      // An error after this belongs to nobody, and a connection that never opened reports one when it is ended.
      socket.removeAllListeners();
      socket.on("error", () => {});
      if (socket.readyState === WebSocket.OPEN) socket.close(1000);
      else socket.terminate();
    }
    this.host.changed();
  }

  private lost(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.drop();
    if (!this.wanted) return;
    const wait = this.times.waits[Math.min(this.tries, this.times.waits.length - 1)]!;
    this.tries += 1;
    // A little chance in the wait, so that every computer does not come back at the same moment after a fault.
    this.timer = setTimeout(() => this.open(), wait * (0.75 + Math.random() / 2)).unref();
  }
}
