import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { join, utf8 } from "./bytes.js";

/**
 * The Noise Protocol (https://noiseprotocol.org/noise.html, revision 34), for the two handshakes Catervas uses between
 * a phone and a computer. Names here follow the document, so that the code can be read beside it.
 *
 * - `IK`: the phone knows the computer's key, and shows its own key encrypted. For every connection of a paired phone.
 * - `IKpsk1`: the same, and both also hold a secret from the QR code. For pairing: the first message can be read only
 *   by a computer that showed the code, and is accepted only from a phone that scanned it.
 *
 * test/noise.test.ts checks both against the public test vectors of the cacophony library.
 */
export type Pattern = "IK" | "IKpsk1";

export interface KeyPair {
  secretKey: Uint8Array;
  publicKey: Uint8Array;
}

/** The longest message Noise allows, with its 16 bytes of proof. */
export const NOISE_MESSAGE_LIMIT = 65_535;
export const TAG_BYTES = 16;
const KEY_BYTES = 32;
const EMPTY = new Uint8Array(0);

export const makeKeyPair = (): KeyPair => {
  const { secretKey, publicKey } = x25519.keygen();
  return { secretKey, publicKey };
};
export const keyPairOf = (secretKey: Uint8Array): KeyPair => ({ secretKey, publicKey: x25519.getPublicKey(secretKey) });

/** One direction of an encrypted conversation: a key, and a number that is never used twice. */
export class CipherState {
  private n = 0;
  constructor(private readonly key: Uint8Array | null) {}

  private nonce(): Uint8Array {
    if (this.n >= Number.MAX_SAFE_INTEGER) throw new Error("This connection is too old. Connect again.");
    const nonce = new Uint8Array(12);
    const view = new DataView(nonce.buffer);
    view.setUint32(4, this.n >>> 0, true);
    view.setUint32(8, Math.floor(this.n / 2 ** 32), true);
    return nonce;
  }

  encrypt(ad: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (!this.key) return plaintext;
    const sealed = chacha20poly1305(this.key, this.nonce(), ad).encrypt(plaintext);
    this.n += 1;
    return sealed;
  }

  /** Throws when the message was changed, repeated, left out or put in another order. */
  decrypt(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (!this.key) return ciphertext;
    const opened = chacha20poly1305(this.key, this.nonce(), ad).decrypt(ciphertext);
    this.n += 1;
    return opened;
  }
}

/** Noise's HKDF with HMAC-SHA-256, for two or three outputs. */
function hkdf(chainingKey: Uint8Array, input: Uint8Array): [Uint8Array, Uint8Array, Uint8Array] {
  const temp = hmac(sha256, chainingKey, input);
  const one = hmac(sha256, temp, new Uint8Array([1]));
  const two = hmac(sha256, temp, join(one, new Uint8Array([2])));
  const three = hmac(sha256, temp, join(two, new Uint8Array([3])));
  return [one, two, three];
}

class SymmetricState {
  h: Uint8Array;
  private ck: Uint8Array;
  private cipher = new CipherState(null);

  constructor(protocolName: string) {
    const name = utf8(protocolName);
    this.h = name.length <= 32 ? join(name, new Uint8Array(32 - name.length)) : sha256(name);
    this.ck = this.h;
  }

  mixHash(data: Uint8Array): void {
    this.h = sha256(join(this.h, data));
  }

  mixKey(input: Uint8Array): void {
    const [ck, key] = hkdf(this.ck, input);
    this.ck = ck;
    this.cipher = new CipherState(key);
  }

  mixKeyAndHash(input: Uint8Array): void {
    const [ck, hash, key] = hkdf(this.ck, input);
    this.ck = ck;
    this.mixHash(hash);
    this.cipher = new CipherState(key);
  }

  encryptAndHash(plaintext: Uint8Array): Uint8Array {
    const sealed = this.cipher.encrypt(this.h, plaintext);
    this.mixHash(sealed);
    return sealed;
  }

  decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    const opened = this.cipher.decrypt(this.h, ciphertext);
    this.mixHash(ciphertext);
    return opened;
  }

  split(): [CipherState, CipherState] {
    const [first, second] = hkdf(this.ck, EMPTY);
    return [new CipherState(first), new CipherState(second)];
  }
}

export interface HandshakeSetup {
  pattern: Pattern;
  prologue: Uint8Array;
  /** The secret of the QR code, 32 bytes, for IKpsk1. */
  psk?: Uint8Array;
  /** Given by a test only: the one-time key, which is otherwise made at random. */
  ephemeral?: KeyPair;
}

/** What a finished handshake gives: a cipher for each direction, and a value both ends share for this connection. */
export interface Transport {
  send: CipherState;
  receive: CipherState;
  handshakeHash: Uint8Array;
}

function begin(setup: HandshakeSetup, responderKey: Uint8Array): SymmetricState {
  if ((setup.pattern === "IKpsk1") !== (setup.psk !== undefined)) throw new Error("The secret belongs to pairing, and pairing needs it.");
  if (setup.psk && setup.psk.length !== 32) throw new Error("The secret must be 32 bytes.");
  const state = new SymmetricState(`Noise_${setup.pattern}_25519_ChaChaPoly_SHA256`);
  state.mixHash(setup.prologue);
  state.mixHash(responderKey);
  return state;
}

function take(message: Uint8Array, from: number, length: number): Uint8Array {
  if (message.length < from + length) throw new Error("The message is too short.");
  return message.subarray(from, from + length);
}

/** The phone's side: it writes the first message and reads the second. */
export class Initiator {
  private readonly state: SymmetricState;
  private readonly e: KeyPair;

  constructor(
    private readonly setup: HandshakeSetup,
    private readonly own: KeyPair,
    private readonly responderKey: Uint8Array,
  ) {
    this.state = begin(setup, responderKey);
    this.e = setup.ephemeral ?? makeKeyPair();
  }

  /** -> e, es, s, ss (, psk) */
  write(payload: Uint8Array): Uint8Array {
    const { state, e, own, responderKey, setup } = this;
    state.mixHash(e.publicKey);
    if (setup.psk) state.mixKey(e.publicKey);
    state.mixKey(x25519.getSharedSecret(e.secretKey, responderKey));
    const key = state.encryptAndHash(own.publicKey);
    state.mixKey(x25519.getSharedSecret(own.secretKey, responderKey));
    if (setup.psk) state.mixKeyAndHash(setup.psk);
    return join(e.publicKey, key, state.encryptAndHash(payload));
  }

  /** <- e, ee, se */
  read(message: Uint8Array): { payload: Uint8Array; transport: Transport } {
    const { state, e, own, setup } = this;
    const re = take(message, 0, KEY_BYTES);
    state.mixHash(re);
    if (setup.psk) state.mixKey(re);
    state.mixKey(x25519.getSharedSecret(e.secretKey, re));
    state.mixKey(x25519.getSharedSecret(own.secretKey, re));
    const payload = state.decryptAndHash(message.subarray(KEY_BYTES));
    const [send, receive] = state.split();
    return { payload, transport: { send, receive, handshakeHash: state.h } };
  }
}

/** The computer's side: it reads the first message, decides on the phone's key, and writes the second. */
export class Responder {
  private readonly state: SymmetricState;
  private readonly e: KeyPair;
  private re: Uint8Array = EMPTY;
  private rs: Uint8Array = EMPTY;

  constructor(
    private readonly setup: HandshakeSetup,
    private readonly own: KeyPair,
  ) {
    this.state = begin(setup, own.publicKey);
    this.e = setup.ephemeral ?? makeKeyPair();
  }

  read(message: Uint8Array): { payload: Uint8Array; phoneKey: Uint8Array } {
    const { state, own, setup } = this;
    // Copies, because the message's bytes belong to the connection that carried it.
    this.re = take(message, 0, KEY_BYTES).slice();
    state.mixHash(this.re);
    if (setup.psk) state.mixKey(this.re);
    state.mixKey(x25519.getSharedSecret(own.secretKey, this.re));
    this.rs = state.decryptAndHash(take(message, KEY_BYTES, KEY_BYTES + TAG_BYTES)).slice();
    state.mixKey(x25519.getSharedSecret(own.secretKey, this.rs));
    if (setup.psk) state.mixKeyAndHash(setup.psk);
    return { payload: state.decryptAndHash(message.subarray(2 * KEY_BYTES + TAG_BYTES)), phoneKey: this.rs };
  }

  write(payload: Uint8Array): { message: Uint8Array; transport: Transport } {
    const { state, e, setup } = this;
    state.mixHash(e.publicKey);
    if (setup.psk) state.mixKey(e.publicKey);
    state.mixKey(x25519.getSharedSecret(e.secretKey, this.re));
    state.mixKey(x25519.getSharedSecret(e.secretKey, this.rs));
    const message = join(e.publicKey, state.encryptAndHash(payload));
    const [receive, send] = state.split();
    return { message, transport: { send, receive, handshakeHash: state.h } };
  }
}
