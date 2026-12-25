import { SecureChannel, PROLOGUE, TO_COMPUTER_LIMIT, TO_PHONE_LIMIT } from "./channel.js";
import { fromBase64url, textOf, toBase64url, utf8 } from "./bytes.js";
import { CLOSED, ComputerMessage, Hello, PairAnswer, type CallMethod, type LiveMessage, type PairAsk, type PhoneMessage } from "./messages.js";
import { Initiator, keyPairOf, makeKeyPair } from "./noise.js";
import { pairingKeyOf, readPairing, ticketOf } from "./pairing.js";
import { makeSigningKey, provenAddress, signingKeyOf } from "./proof.js";

/**
 * The phone's side of the connection to a computer. The phone app uses it, and so do the daemon's tests, so that what
 * is tested is what the phone runs.
 */

/** The part of a WebSocket that is used here, as browsers, phones and Node all give it. */
export interface Socket {
  binaryType: string;
  send(data: Uint8Array): void;
  close(code?: number): void;
  onopen: ((event: never) => void) | null;
  onmessage: ((event: never) => void) | null;
  onclose: ((event: never) => void) | null;
  onerror: ((event: never) => void) | null;
}
export type Connect = (address: string) => Socket;

/** A computer this phone is paired with, as the phone's keychain holds it. Each pairing has keys of its own. */
export interface PairedComputer {
  /** The computer's id at the account service. */
  id: string;
  name: string;
  relay: string;
  /** The computer's public key, from the QR code. Only the computer that holds the other half can answer. */
  key: string;
  /** The id the account service gave this phone. */
  phone: string;
  /** This phone's two private keys for this computer. */
  channelSecret: string;
  signingSecret: string;
}

/** What went wrong, in words for the person. */
export class RemoteError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const HANDSHAKE_MS = 20_000;
const NO_REPLY = "The computer did not answer. Check that it is on and online, then try again.";
const USED = "This code is used or too old. Select Add a phone with a code on the computer again, then scan the new code.";

const toSocket = (address: string) => address.replace(/^http/, "ws");
const bytesOf = (data: unknown): Uint8Array | null =>
  data instanceof ArrayBuffer ? new Uint8Array(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;

/** Open a connection, send one message and give the first answer with the open connection. */
function firstAnswer(socket: Socket, message: () => Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new RemoteError(504, NO_REPLY));
      socket.close();
    }, HANDSHAKE_MS);
    const end = (then: () => void) => {
      clearTimeout(timer);
      then();
    };
    socket.binaryType = "arraybuffer";
    socket.onopen = () => socket.send(message());
    socket.onmessage = (event) => {
      const bytes = bytesOf((event as { data: unknown }).data);
      if (bytes) end(() => resolve(bytes));
    };
    socket.onerror = () => {};
    socket.onclose = (event) => end(() => reject(new RemoteError((event as { code?: number }).code ?? 0, NO_REPLY)));
  });
}

/** Pair this phone with the computer whose QR code was scanned. */
export async function pairWith(text: string, me: { name: string; platform: PairAsk["platform"] }, connect: Connect): Promise<PairedComputer> {
  const pairing = readPairing(text);
  if (!pairing) throw new RemoteError(400, "This is not a code from Catervas. On the computer, open Settings, Accounts, Phones and browsers, and select Add a phone with a code.");
  const own = makeKeyPair();
  const signing = makeSigningKey();
  const ask: PairAsk = { name: me.name, platform: me.platform, key: signing.publicJwk };
  const handshake = new Initiator({ pattern: "IKpsk1", prologue: PROLOGUE, psk: pairingKeyOf(pairing.secret) }, own, pairing.key);
  const socket = connect(`${toSocket(pairing.relay)}/pair?computer=${encodeURIComponent(pairing.computer)}&ticket=${ticketOf(pairing.secret)}`);
  try {
    const answer = await firstAnswer(socket, () => handshake.write(utf8(JSON.stringify(ask)))).catch((error: RemoteError) => {
      throw error.status === CLOSED.refused ? new RemoteError(CLOSED.refused, USED) : error;
    });
    let said: PairAnswer;
    try {
      said = PairAnswer.parse(JSON.parse(textOf(handshake.read(answer).payload)));
    } catch {
      throw new RemoteError(502, "The computer's answer could not be trusted. Scan the code again.");
    }
    if (!said.ok) throw new RemoteError(409, said.words);
    return {
      id: pairing.computer,
      name: said.computer || pairing.name,
      relay: pairing.relay,
      key: toBase64url(pairing.key),
      phone: said.phone,
      channelSecret: toBase64url(own.secretKey),
      signingSecret: toBase64url(signing.secretKey),
    };
  } finally {
    socket.onclose = null;
    socket.close();
  }
}

export type LinkState =
  /** The first connection, or a new one after a loss, is under way. */
  | "connecting"
  | "online"
  /** The relay answered, but the computer is off, asleep or not online. */
  | "computer-away"
  /** Neither the relay nor the computer can be reached, such as with no network. */
  | "no-network"
  /** The computer waits for the person to allow this phone, in Settings on the computer. */
  | "waiting"
  /** The computer or the account no longer knows this phone. It does not try again. */
  | "removed";

export interface LinkOptions {
  /** A browser obtains a fresh single-use ticket for each connection. */
  browserSocket?: () => Promise<Socket>;
  connect: Connect;
  onState: (state: LinkState) => void;
  onLive: (message: LiveMessage) => void;
  now?: () => number;
  /** How long to wait before each new try, in milliseconds. A test makes it short. */
  waits?: readonly number[];
  /** How often to ask whether the computer is still there, in milliseconds. */
  pingMs?: number;
}

const WAITS = [1_000, 2_000, 5_000, 10_000, 20_000] as const;
const CALL_MS = 30_000;

/** The connection to one paired computer. It connects again by itself until `stop`. */
export class ComputerLink {
  private socket: Socket | null = null;
  private channel: SecureChannel | null = null;
  private state: LinkState = "connecting";
  private stopped = true;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pings: ReturnType<typeof setInterval> | null = null;
  private heard = 0;
  private lastCall = 0;
  private readonly calls = new Map<number, { resolve: (body: unknown) => void; reject: (error: RemoteError) => void; timer: ReturnType<typeof setTimeout> }>();
  /** The agents followed, each with the number of the last event that came, so that a new connection misses none. */
  private readonly followed = new Map<string, number | undefined>();
  /** What the computer said of itself, once connected. */
  hello: Hello | null = null;

  constructor(
    private readonly computer: PairedComputer,
    private readonly options: LinkOptions,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.tries = 0;
    void this.open();
  }

  /** Close the connection and make no new one, such as while the app is not on the screen. */
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.drop();
  }

  /** Try at once, such as when the person comes back to the app or presses Try again. */
  wake(): void {
    if (this.stopped || this.channel || this.state === "removed") return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      this.tries = 0;
      void this.open();
    }
  }

  /** Ask the computer for something, as the dashboard asks: a method, an address and what to send. */
  call<T>(method: CallMethod, path: string, body?: unknown, once?: string): Promise<T> {
    if (!this.channel) return Promise.reject(new RemoteError(503, "The computer is not connected."));
    const id = ++this.lastCall;
    const message: PhoneMessage = { t: "call", id, method, path, ...(body !== undefined && { body }), ...(once !== undefined && { once }) };
    if (utf8(JSON.stringify(message)).length > TO_COMPUTER_LIMIT) return Promise.reject(new RemoteError(413, this.options.browserSocket ? "This message is too long. Send it in smaller parts." : "This is too long to send from a phone."));
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.calls.delete(id);
        reject(new RemoteError(504, NO_REPLY));
      }, CALL_MS);
      this.calls.set(id, { resolve: resolve as (body: unknown) => void, reject, timer });
      this.say(message);
    });
  }

  /** Hear an agent's events: everything after the number given, or only what happens from now on. */
  follow(agentId: string, after?: number): void {
    this.followed.set(agentId, after);
    if (this.channel) this.say({ t: "follow", agentId, ...(after !== undefined && { after }) });
  }

  leave(agentId: string): void {
    if (this.followed.delete(agentId) && this.channel) this.say({ t: "leave", agentId });
  }

  private say(message: PhoneMessage): void {
    this.channel?.send(JSON.stringify(message));
  }

  private set(state: LinkState): void {
    if (this.state === state && state !== "connecting") return;
    this.state = state;
    this.options.onState(state);
  }

  private async open(): Promise<void> {
    if (this.stopped) return;
    if (this.tries === 0) this.set("connecting");
    const now = this.options.now ?? Date.now;
    const { computer } = this;
    let socket: Socket;
    try {
      socket = this.options.browserSocket ? await this.options.browserSocket() : this.options.connect(toSocket(provenAddress(computer.relay, "/phone", { computer: computer.id, id: computer.phone }, computer.phone, signingKeyOf(fromBase64url(computer.signingSecret)), now())));
    } catch (error) {
      if (!this.stopped) this.lost(error instanceof RemoteError && error.status === 401 ? CLOSED.refused : CLOSED.broken);
      return;
    }
    if (this.stopped || this.socket) { socket.close(); return; }
    this.socket = socket;
    const handshake = new Initiator({ pattern: "IK", prologue: PROLOGUE }, keyPairOf(fromBase64url(computer.channelSecret)), fromBase64url(computer.key));
    let answer: Uint8Array;
    try {
      answer = await firstAnswer(socket, () => handshake.write(utf8("{}")));
    } catch (error) {
      if (this.socket === socket) this.lost((error as RemoteError).status);
      return;
    }
    if (this.socket !== socket) return;
    try {
      const { payload, transport } = handshake.read(answer);
      this.hello = Hello.parse(JSON.parse(textOf(payload)));
      this.channel = new SecureChannel(transport, (frame) => socket.send(frame), TO_PHONE_LIMIT);
    } catch {
      // Not the computer this phone was paired with, or a changed message: nothing was sent to it.
      this.lost(0);
      return;
    }
    this.tries = 0;
    this.heard = now();
    socket.onmessage = (event) => this.receive((event as { data: unknown }).data);
    socket.onclose = (event) => {
      if (this.socket === socket) this.lost((event as { code?: number }).code ?? 0);
    };
    // The computer sends nothing until it hears a word that only this phone can write.
    this.say({ t: "ping" });
    for (const [agentId, after] of this.followed) this.say({ t: "follow", agentId, ...(after !== undefined && { after }) });
    const pingMs = this.options.pingMs ?? 20_000;
    this.pings = setInterval(() => {
      // Two pings with no word from the computer: the connection is dead, though nobody closed it.
      if (now() - this.heard > pingMs * 2.5) this.lost(0);
      else this.say({ t: "ping" });
    }, pingMs);
    this.set("online");
  }

  private receive(data: unknown): void {
    let message: ComputerMessage;
    try {
      const bytes = bytesOf(data);
      if (!bytes || !this.channel) return;
      const text = this.channel.receive(bytes);
      this.heard = (this.options.now ?? Date.now)();
      if (text === null) return;
      message = ComputerMessage.parse(JSON.parse(text));
    } catch {
      this.lost(0);
      return;
    }
    if (message.t === "answer") {
      const waiting = this.calls.get(message.id);
      if (!waiting) return;
      this.calls.delete(message.id);
      clearTimeout(waiting.timer);
      if (message.status < 300) waiting.resolve(message.body);
      else waiting.reject(new RemoteError(message.status, (message.body as { error?: string } | null)?.error ?? "The computer could not do that."));
    } else if (message.t === "live") {
      for (const live of message.messages) {
        const { type, agentId, seq, from } = live as { type: string; agentId?: string; seq?: number; from?: number };
        if (type === "event" && agentId !== undefined && seq !== undefined) {
          const last = this.followed.get(agentId);
          if (!this.followed.has(agentId) || (last !== undefined && seq <= last)) continue;
          this.followed.set(agentId, seq);
        }
        if (type === "subscribed" && agentId !== undefined && this.followed.has(agentId)) this.followed.set(agentId, Math.max(this.followed.get(agentId) ?? 0, from ?? 0));
        this.options.onLive(live);
      }
    }
  }

  private drop(): void {
    const { socket } = this;
    this.socket = null;
    this.channel = null;
    if (this.pings) clearInterval(this.pings);
    this.pings = null;
    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }
    for (const waiting of this.calls.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new RemoteError(503, "The connection to the computer was lost."));
    }
    this.calls.clear();
  }

  private lost(code: number): void {
    this.drop();
    if (this.stopped) return;
    if (code === CLOSED.refused) {
      this.stopped = true;
      this.set("removed");
      return;
    }
    // One quiet try at once after a loss, because a phone that changes its network loses the connection often.
    this.set(code === CLOSED.offline ? "computer-away" : code === CLOSED.waiting ? "waiting" : this.tries === 0 && this.state === "online" ? "connecting" : "no-network");
    const waits = this.options.waits ?? WAITS;
    const wait = waits[Math.min(this.tries, waits.length - 1)]!;
    this.tries += 1;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.open();
    }, wait);
  }
}
