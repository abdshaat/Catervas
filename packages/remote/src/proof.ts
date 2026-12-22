import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { toBase64url, utf8 } from "./bytes.js";

/**
 * The phone's signed proof for one request, in the form the account service reads from computers too (ES256, typ
 * "catervas-proof+jwt"; `packages/daemon/src/catervas-account.ts` makes the computer's). The relay admits a phone only
 * with a proof by the key that the computer registered for it.
 */
export interface SigningKey {
  secretKey: Uint8Array;
  publicJwk: PublicJwk;
}
export interface PublicJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

export function signingKeyOf(secretKey: Uint8Array): SigningKey {
  // 65 bytes: a 4, then x and y.
  const point = p256.getPublicKey(secretKey, false);
  return { secretKey, publicJwk: { kty: "EC", crv: "P-256", x: toBase64url(point.subarray(1, 33)), y: toBase64url(point.subarray(33, 65)) } };
}
export const makeSigningKey = (): SigningKey => signingKeyOf(p256.utils.randomSecretKey());

const hash = (text: string) => toBase64url(sha256(utf8(text)));

/** A proof for one request: its method, its address without a query, and a hash of what it carries. */
export function proofFor(method: string, address: string, carried: string, iss: string, key: SigningKey, now: number): string {
  const claims = { iss, htm: method, htu: address, iat: Math.floor(now / 1000), bh: hash(carried) };
  const signed = `${toBase64url(utf8(JSON.stringify({ alg: "ES256", typ: "catervas-proof+jwt" })))}.${toBase64url(utf8(JSON.stringify(claims)))}`;
  return `${signed}.${toBase64url(p256.sign(utf8(signed), key.secretKey))}`;
}

/** The address to open for a GET, with the proof in it. `params` are sent as they are. */
export function provenAddress(origin: string, path: string, params: Record<string, string>, iss: string, key: SigningKey, now: number): string {
  const named = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  // Ids and base64url text only, so that no two ways of writing an address can differ.
  for (const [name, value] of named) if (!/^[A-Za-z0-9_.-]*$/.test(name + value)) throw new Error("This address cannot be signed.");
  const query = named.map(([name, value]) => `${name}=${value}`).join("&");
  const proof = proofFor("GET", origin + path, query, iss, key, now);
  return `${origin}${path}?${query}${query ? "&" : ""}proof=${proof}`;
}

