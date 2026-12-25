import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { fromBase64url, join, utf8 } from "./bytes.js";

/**
 * Twenty digits of a device's public key for the encrypted channel, such as "4831 0927 5512 7740 0318". The computer
 * shows them beside a phone or a browser that waits for the person's yes, and the device shows its own. When all of them
 * are the same, no other key came between.
 *
 * Twenty digits stand for 66 bits. Eight, as in the versions before, were few enough that somebody could make a second
 * key with the same digits. The word "2" in the text keeps the two apart: no part of the new code is the old one, so an
 * app from before shows digits that match nothing, and nobody says yes because the first eight look correct.
 */
export function keyCode(key: string): string {
  const digest = sha256(join(utf8("catervas-remote key code 2"), fromBase64url(key)));
  const number = BigInt(`0x${bytesToHex(digest)}`) % 10n ** 20n;
  return number.toString().padStart(20, "0").match(/.{4}/g)!.join(" ");
}
