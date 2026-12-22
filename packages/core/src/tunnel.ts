import { EventEmitter } from "node:events";
import net from "node:net";
import { Duplex } from "node:stream";

/**
 * Many network connections and short messages over one pair of streams.
 *
 * The desktop app starts `catervas desktop`, on Windows inside Linux, and speaks to it over its standard input and
 * output. Through that one connection the app's window reaches the dashboard, so nothing has to listen on the
 * network, no other program can stand in for Catervas, and it works however Windows and Linux are joined.
 *
 * Each piece on the wire is a head of 12 bytes, then its bytes:
 *
 *   mark (2 bytes, "Cv") · kind (1) · nothing (1) · connection (4) · length (4)
 *
 * Each connection may have WINDOW bytes on the way. The reader gives room back as it reads, so that one slow reader
 * holds back only its own connection.
 */
const MARK = 0x4376;
const HEAD = 12;
const WINDOW = 1024 * 1024;
/** The most bytes in one piece, so that a large answer does not hold up a small one. */
const PIECE = 64 * 1024;

const OPEN = 1;
const OPENED = 2;
const DATA = 3;
const END = 4;
const RESET = 5;
const ROOM = 6;
const MESSAGE = 7;

export interface TunnelOptions {
  /** True where the other end may ask for connections to programs on this computer. Left out, each is refused. */
  reach?: boolean;
}

export class Tunnel extends EventEmitter<{ message: [unknown]; close: [] }> {
  private held: Buffer = Buffer.alloc(0);
  private readonly streams = new Map<number, TunnelStream>();
  private next = 1;
  private closed = false;

  constructor(
    private readonly write: (bytes: Buffer) => void,
    private readonly options: TunnelOptions = {},
  ) {
    super();
  }

  /** Connect to a program that listens on 127.0.0.1 at `port` on the other end's computer. */
  open(port: number): Promise<Duplex> {
    if (this.closed) return Promise.reject(new Error("The connection to Catervas is closed."));
    const stream = this.stream(this.next++);
    const body = Buffer.alloc(2);
    body.writeUInt16BE(port);
    return new Promise((resolve, reject) => {
      stream.once("error", reject);
      stream.once("opened", () => {
        stream.off("error", reject);
        resolve(stream);
      });
      this.piece(OPEN, stream.id, body);
    });
  }

  /** Send a message, which the other end hears as "message". */
  send(message: unknown): void {
    this.piece(MESSAGE, 0, Buffer.from(JSON.stringify(message)));
  }

  /** Take in bytes that arrived from the other end. */
  take(bytes: Buffer): void {
    if (this.closed) return;
    this.held = this.held.length === 0 ? bytes : Buffer.concat([this.held, bytes]);
    while (this.held.length >= HEAD) {
      const length = this.held.readUInt32BE(8);
      if (this.held.readUInt16BE(0) !== MARK || length > WINDOW) return this.close();
      if (this.held.length < HEAD + length) return;
      const kind = this.held[2]!;
      const id = this.held.readUInt32BE(4);
      const body = this.held.subarray(HEAD, HEAD + length);
      this.held = this.held.subarray(HEAD + length);
      this.handle(kind, id, body);
      if (this.closed) return;
    }
  }

  /** End the connection and everything it carries. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const stream of this.streams.values()) stream.lost("The connection to Catervas closed.");
    this.streams.clear();
    this.emit("close");
  }

  /** Send one piece. Used by the connections. */
  piece(kind: number, id: number, body: Buffer = Buffer.alloc(0)): void {
    if (this.closed) return;
    const head = Buffer.alloc(HEAD);
    head.writeUInt16BE(MARK, 0);
    head[2] = kind;
    head.writeUInt32BE(id, 4);
    head.writeUInt32BE(body.length, 8);
    this.write(body.length === 0 ? head : Buffer.concat([head, body]));
  }

  /** Forget a connection that ended. */
  forget(id: number): void {
    this.streams.delete(id);
  }

  private stream(id: number): TunnelStream {
    const stream = new TunnelStream(this, id);
    this.streams.set(id, stream);
    return stream;
  }

  private handle(kind: number, id: number, body: Buffer): void {
    if (kind === MESSAGE) {
      let message: unknown;
      try {
        message = JSON.parse(body.toString("utf8"));
      } catch {
        return this.close();
      }
      this.emit("message", message);
      return;
    }
    if (kind === OPEN) return this.answer(id, body);
    // A piece for a connection that this end already ended is of no use any more.
    const stream = this.streams.get(id);
    if (!stream) return;
    if (kind === OPENED) stream.emit("opened");
    else if (kind === DATA) stream.arrived(body);
    else if (kind === END) stream.arrived(null);
    else if (kind === ROOM && body.length === 4) stream.room(body.readUInt32BE(0));
    else if (kind === RESET) stream.lost(body.toString("utf8") || "The connection ended early.");
  }

  /** The other end asks for a connection to a program on this computer. */
  private answer(id: number, body: Buffer): void {
    if (!this.options.reach || body.length !== 2 || this.streams.has(id)) {
      this.piece(RESET, id, Buffer.from("This end opens no connections."));
      return;
    }
    const stream = this.stream(id);
    const socket = net.connect({ host: "127.0.0.1", port: body.readUInt16BE(0), allowHalfOpen: true });
    let open = false;
    socket.once("connect", () => {
      open = true;
      this.piece(OPENED, id);
      socket.setNoDelay(true);
      socket.pipe(stream).pipe(socket);
    });
    socket.on("error", (error: NodeJS.ErrnoException) => {
      if (!open) stream.why = error.code === "ECONNREFUSED" ? "The connection was refused." : error.message;
      stream.destroy();
    });
    socket.on("close", () => {
      if (!stream.writableFinished) stream.destroy();
    });
    stream.on("error", () => socket.destroy());
    stream.on("close", () => socket.destroy());
  }
}

/** One connection inside the tunnel. */
class TunnelStream extends Duplex {
  /** Said to the other end when this end stops the connection early. */
  why = "";
  private credit = WINDOW;
  private unread = 0;
  private waiting: { bytes: Buffer; done: (error?: Error | null) => void } | null = null;
  private ended = false;
  private told = false;

  constructor(
    private readonly tunnel: Tunnel,
    readonly id: number,
  ) {
    super({ allowHalfOpen: true, readableHighWaterMark: PIECE });
    // A connection can break before the one who asked for it listens. Its end is told by "close" as well.
    this.on("error", () => undefined);
  }

  arrived(bytes: Buffer | null): void {
    if (bytes === null) {
      this.told = true;
      this.push(null);
      return;
    }
    this.unread += bytes.length;
    // The bytes are a view on a larger buffer that is let go, so they are copied.
    if (this.push(Buffer.from(bytes))) this.giveRoom();
  }

  room(bytes: number): void {
    this.credit += bytes;
    const waiting = this.waiting;
    if (!waiting) return;
    this.waiting = null;
    this.sendOn(waiting.bytes, waiting.done);
  }

  lost(reason: string): void {
    this.told = true;
    this.ended = true;
    this.destroy(new Error(reason));
  }

  override _read(): void {
    this.giveRoom();
  }

  override _write(bytes: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.sendOn(bytes, done);
  }

  override _final(done: (error?: Error | null) => void): void {
    this.ended = true;
    this.tunnel.piece(END, this.id);
    done();
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    if (!(this.ended && this.told)) this.tunnel.piece(RESET, this.id, Buffer.from(this.why));
    this.tunnel.forget(this.id);
    this.waiting?.done(error);
    this.waiting = null;
    done(error);
  }

  /** Tell the other end that what arrived was read, so that it may send as much again. */
  private giveRoom(): void {
    if (this.unread === 0) return;
    const body = Buffer.alloc(4);
    body.writeUInt32BE(this.unread);
    this.unread = 0;
    this.tunnel.piece(ROOM, this.id, body);
  }

  private sendOn(bytes: Buffer, done: (error?: Error | null) => void): void {
    let rest = bytes;
    while (rest.length > 0 && this.credit > 0) {
      const part = rest.subarray(0, Math.min(PIECE, this.credit));
      this.credit -= part.length;
      this.tunnel.piece(DATA, this.id, part);
      rest = rest.subarray(part.length);
    }
    if (rest.length === 0) done();
    else this.waiting = { bytes: rest, done };
  }
}
