import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { z } from "zod";
import { fromBase64url, join, textOf, toBase64url, utf8 } from "./bytes.js";

/**
 * The text of the QR code that pairs a phone with a computer. It is no web address and no app address on purpose:
 * another app on the phone could claim an address and take the secret. Only the camera inside the Catervas app reads it.
 */
const START = "catervas-pair:1:";

export interface Pairing {
  /** The relay's address, such as https://remote.catervas.com. */
  relay: string;
  /** The computer's id at the account service. */
  computer: string;
  /** The computer's name, as the person knows it. */
  name: string;
  /** The computer's public key for the encrypted channel. */
  key: Uint8Array;
  /** 32 random bytes that only this code holds. It works once, for five minutes. */
  secret: Uint8Array;
}

const Written = z.object({ r: z.string().max(200), c: z.string().min(1).max(80), n: z.string().max(80), k: z.string().length(43), s: z.string().length(43) });

export const makeSecret = (): Uint8Array => randomBytes(32);

export function pairingText(pairing: Pairing): string {
  const written = { r: pairing.relay, c: pairing.computer, n: pairing.name, k: toBase64url(pairing.key), s: toBase64url(pairing.secret) };
  return START + toBase64url(utf8(JSON.stringify(written)));
}

/** A relay is reached over an encrypted connection, except one on this very computer, which a test runs. */
export function isRelayAddress(address: string): boolean {
  return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(address) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(address);
}

/** What a scanned text says, or null when it is not a code from Catervas. */
export function readPairing(text: string): Pairing | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(START)) return null;
  try {
    const written = Written.parse(JSON.parse(textOf(fromBase64url(trimmed.slice(START.length)))));
    if (!isRelayAddress(written.r)) return null;
    return { relay: written.r, computer: written.c, name: written.n, key: fromBase64url(written.k), secret: fromBase64url(written.s) };
  } catch {
    return null;
  }
}

/**
 * Two values made from the code's secret. The ticket opens the relay's door and the relay sees it. The key goes into
 * the handshake and the relay never sees it. Neither gives away the other or the secret.
 */
export const ticketOf = (secret: Uint8Array): string => toBase64url(sha256(join(utf8("catervas-remote ticket"), secret)));
export const pairingKeyOf = (secret: Uint8Array): Uint8Array => sha256(join(utf8("catervas-remote psk"), secret));

/** What the computer tells the relay to expect: the hash of the ticket, never the ticket. */
export const ticketHashOf = (ticket: string): string => toBase64url(sha256(utf8(ticket)));
