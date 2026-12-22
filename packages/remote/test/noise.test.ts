import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { Initiator, Responder, keyPairOf, makeKeyPair, type CipherState, type Pattern } from "../src/index.js";

/*
 * The handshakes against the public test vectors of cacophony (https://github.com/haskell-cryptography/cacophony,
 * vectors/cacophony.txt): the two that Catervas uses, copied unchanged into noise-vectors.json.
 */
interface Vector {
  protocol_name: string;
  init_prologue: string;
  init_psks?: string[];
  init_static: string;
  init_ephemeral: string;
  init_remote_static: string;
  resp_static: string;
  resp_ephemeral: string;
  handshake_hash: string;
  messages: { payload: string; ciphertext: string }[];
}
const vectors = JSON.parse(fs.readFileSync(new URL("./noise-vectors.json", import.meta.url), "utf8")) as Vector[];
const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const hex = (data: Uint8Array) => Buffer.from(data).toString("hex");
const NONE = new Uint8Array(0);

const ends = (pattern: Pattern, psk?: Uint8Array) => {
  const phone = makeKeyPair();
  const computer = makeKeyPair();
  const setup = { pattern, prologue: bytes("01"), ...(psk && { psk }) };
  return { phone, computer, setup, first: new Initiator(setup, phone, computer.publicKey), second: new Responder(setup, computer) };
};

describe("the Noise handshakes", () => {
  it("has the vectors of both patterns", () => {
    expect(vectors.map((each) => each.protocol_name).sort()).toEqual(["Noise_IK_25519_ChaChaPoly_SHA256", "Noise_IKpsk1_25519_ChaChaPoly_SHA256"]);
  });

  it.each(vectors)("writes and reads every message of $protocol_name exactly as the vector says", (vector) => {
    const setup = {
      pattern: vector.protocol_name.split("_")[1] as Pattern,
      prologue: bytes(vector.init_prologue),
      ...(vector.init_psks && { psk: bytes(vector.init_psks[0]!) }),
    };
    const computer = keyPairOf(bytes(vector.resp_static));
    expect(hex(computer.publicKey)).toBe(vector.init_remote_static);
    const phone = new Initiator({ ...setup, ephemeral: keyPairOf(bytes(vector.init_ephemeral)) }, keyPairOf(bytes(vector.init_static)), computer.publicKey);
    const other = new Responder({ ...setup, ephemeral: keyPairOf(bytes(vector.resp_ephemeral)) }, computer);
    const [one, two, ...rest] = vector.messages;

    const first = phone.write(bytes(one!.payload));
    expect(hex(first)).toBe(one!.ciphertext);
    const read = other.read(first);
    expect(hex(read.payload)).toBe(one!.payload);
    expect(hex(read.phoneKey)).toBe(hex(keyPairOf(bytes(vector.init_static)).publicKey));

    const second = other.write(bytes(two!.payload));
    expect(hex(second.message)).toBe(two!.ciphertext);
    const done = phone.read(second.message);
    expect(hex(done.payload)).toBe(two!.payload);
    expect(hex(done.transport.handshakeHash)).toBe(vector.handshake_hash);
    expect(hex(second.transport.handshakeHash)).toBe(vector.handshake_hash);

    // After the handshake the two ends write in turn, the phone first.
    expect(rest.length).toBeGreaterThan(0);
    rest.forEach((message, index) => {
      const [from, to]: [CipherState, CipherState] = index % 2 === 0 ? [done.transport.send, second.transport.receive] : [second.transport.send, done.transport.receive];
      const sealed = from.encrypt(NONE, bytes(message.payload));
      expect(hex(sealed)).toBe(message.ciphertext);
      expect(hex(to.decrypt(NONE, sealed))).toBe(message.payload);
    });
  });

  it("refuses a phone that holds another secret than the QR code's", () => {
    const { phone, computer, setup } = ends("IKpsk1", new Uint8Array(32).fill(1));
    const wrong = new Initiator({ ...setup, psk: new Uint8Array(32).fill(2) }, phone, computer.publicKey);
    expect(() => new Responder(setup, computer).read(wrong.write(bytes("00")))).toThrow();
  });

  it("refuses a computer that does not hold the key the phone knows", () => {
    const { first, setup } = ends("IK");
    expect(() => new Responder(setup, makeKeyPair()).read(first.write(bytes("00")))).toThrow();
  });

  it("refuses a changed or shortened first message, and an answer from anyone else", () => {
    const { first, second, setup, computer } = ends("IK");
    const message = first.write(bytes("0102"));
    for (const at of [0, 40, message.length - 1]) {
      const changed = message.slice();
      changed[at]! ^= 1;
      expect(() => new Responder(setup, computer).read(changed)).toThrow();
    }
    for (const length of [0, 31, 60, message.length - 1]) expect(() => new Responder(setup, computer).read(message.slice(0, length))).toThrow();
    second.read(message);
    const answer = second.write(bytes("03")).message;
    answer[answer.length - 1]! ^= 1;
    expect(() => first.read(answer)).toThrow();
  });

  it("does not take one kind of handshake for the other", () => {
    const { computer, first } = ends("IK");
    const pairing = new Responder({ pattern: "IKpsk1", prologue: bytes("01"), psk: new Uint8Array(32) }, computer);
    expect(() => pairing.read(first.write(bytes("00")))).toThrow();
    expect(() => new Responder({ pattern: "IKpsk1", prologue: bytes("01") }, computer)).toThrow(/secret/);
  });
});
