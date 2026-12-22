import { sha256 } from "@noble/hashes/sha2.js";
import { fromBase64url, join, utf8 } from "./bytes.js";

/**
 * Eight digits of a phone's public key for the encrypted channel, such as "4831 0927". The computer shows them beside a
 * phone that waits for the person's yes, and the phone shows its own. When they are the same, no other key came between.
 */
export function keyCode(key: string): string {
  const digest = sha256(join(utf8("catervas-remote key code"), fromBase64url(key)));
  const digits = String(new DataView(digest.buffer, digest.byteOffset).getUint32(0) % 100_000_000).padStart(8, "0");
  return `${digits.slice(0, 4)} ${digits.slice(4)}`;
}
