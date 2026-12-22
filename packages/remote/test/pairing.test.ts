import { createHash, createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fromBase64url, makeKeyPair, makeSecret, makeSigningKey, pairingKeyOf, pairingText, provenAddress, readPairing, ticketHashOf, ticketOf, toBase64url } from "../src/index.js";

const pairing = () => ({ relay: "https://remote.catervas.com", computer: "cmp_abc", name: "Sam's laptop", key: makeKeyPair().publicKey, secret: makeSecret() });

describe("the text of the QR code", () => {
  it("reads back what was written", () => {
    const written = pairing();
    expect(readPairing(` ${pairingText(written)}\n`)).toEqual(written);
  });

  it("is no web address and no app address, which another app could claim", () => {
    expect(pairingText(pairing())).toMatch(/^catervas-pair:1:[A-Za-z0-9_-]+$/);
    expect(pairingText(pairing()).length).toBeLessThan(420);
  });

  it("refuses anything else, and a relay without encryption", () => {
    for (const text of ["", "https://catervas.com", "catervas-pair:2:abc", "catervas-pair:1:!!", "catervas-pair:1:e30"]) expect(readPairing(text)).toBeNull();
    for (const relay of ["http://remote.catervas.com", "https://a.example/path", "https://user@a.example", "ws://a.example"]) expect(readPairing(pairingText({ ...pairing(), relay }))).toBeNull();
    expect(readPairing(pairingText({ ...pairing(), relay: "http://127.0.0.1:21081" }))).not.toBeNull();
  });

  it("gives the relay a ticket that says nothing of the key", () => {
    const secret = makeSecret();
    const ticket = ticketOf(secret);
    expect(ticket).not.toBe(toBase64url(pairingKeyOf(secret)));
    expect(ticketHashOf(ticket)).toBe(createHash("sha256").update(ticket).digest("base64url"));
    expect(ticketOf(makeSecret())).not.toBe(ticket);
  });
});

describe("base64url", () => {
  it("agrees with Node for every length", () => {
    for (let length = 0; length < 70; length++) {
      const bytes = new Uint8Array(length).map((_, index) => (index * 37 + length) & 255);
      const text = Buffer.from(bytes).toString("base64url");
      expect(toBase64url(bytes)).toBe(text);
      expect(fromBase64url(text)).toEqual(bytes);
    }
    expect(() => fromBase64url("a")).toThrow();
    expect(() => fromBase64url("a+b/")).toThrow();
  });
});

describe("the phone's proof", () => {
  it("is one that Node's own ES256 accepts, over the phone, the address, the query and the time", () => {
    const key = makeSigningKey();
    const url = new URL(provenAddress("https://remote.catervas.com", "/phone", { id: "phn_1" }, "phn_1", key, 1_800_000_000_000));
    const [head, payload, signature] = url.searchParams.get("proof")!.split(".") as [string, string, string];
    const publicKey = createPublicKey({ key: key.publicJwk as never, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${head}.${payload}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "ES256", typ: "catervas-proof+jwt" });
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({
      iss: "phn_1",
      htm: "GET",
      htu: "https://remote.catervas.com/phone",
      iat: 1_800_000_000,
      bh: createHash("sha256").update("id=phn_1").digest("base64url"),
    });
  });

  it("refuses a value that an address could write in two ways", () => {
    expect(() => provenAddress("https://a.example", "/phone", { id: "a b" }, "a", makeSigningKey(), 0)).toThrow();
  });
});
