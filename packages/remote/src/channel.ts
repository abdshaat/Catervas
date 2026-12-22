import { join, textOf, utf8 } from "./bytes.js";
import { NOISE_MESSAGE_LIMIT, TAG_BYTES, type Transport } from "./noise.js";

/**
 * Text of any length over a finished handshake. Noise allows 65,535 bytes for a message, so a longer text travels in
 * pieces: each piece starts with one byte that says whether more follow. The pieces are encrypted one by one, and a
 * piece that is changed, repeated, missing or out of order cannot be read, which ends the connection.
 */
export const PROLOGUE = utf8("catervas-remote/1");

/** The most text a phone may send at once, and the most it takes: a long thread with its tool output. */
export const TO_COMPUTER_LIMIT = 1024 * 1024;
export const TO_PHONE_LIMIT = 16 * 1024 * 1024;

const PIECE_BYTES = NOISE_MESSAGE_LIMIT - TAG_BYTES - 1;
const SMALLEST_PIECE = 1024;
const NOTHING = new Uint8Array(0);

export class SecureChannel {
  private pieces: Uint8Array[] = [];
  private held = 0;

  constructor(
    private readonly transport: Transport,
    private readonly out: (frame: Uint8Array) => void,
    /** The most bytes one text from the other end may hold. */
    private readonly limit: number,
  ) {}

  send(text: string): void {
    const bytes = utf8(text);
    let at = 0;
    do {
      const piece = bytes.subarray(at, at + PIECE_BYTES);
      at += piece.length;
      const more = at < bytes.length ? 1 : 0;
      this.out(this.transport.send.encrypt(NOTHING, join(new Uint8Array([more]), piece)));
    } while (at < bytes.length);
  }

  /** The whole text once its last piece came, or null while more follow. Throws when the piece cannot be trusted. */
  receive(frame: Uint8Array): string | null {
    const opened = this.transport.receive.decrypt(NOTHING, frame);
    const more = opened[0];
    if (more !== 0 && more !== 1) throw new Error("The message was not understood.");
    // `send` fills each piece before it begins the next. Many small ones would hold far more memory than their bytes.
    if (more === 1 && opened.length - 1 < SMALLEST_PIECE) throw new Error("The message was not understood.");
    this.held += opened.length - 1;
    if (this.held > this.limit) throw new Error("The message is too long.");
    this.pieces.push(opened.subarray(1));
    if (more === 1) return null;
    const text = textOf(join(...this.pieces));
    this.pieces = [];
    this.held = 0;
    return text;
  }
}
