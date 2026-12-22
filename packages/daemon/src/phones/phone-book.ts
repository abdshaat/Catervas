import { fromBase64url, keyPairOf, makeKeyPair, toBase64url, type KeyPair } from "@catervas/remote";
import type { Secrets } from "../vault.js";

/** A phone that the person paired with this computer. */
export interface PairedPhone {
  /** The id the account service gave it. */
  id: string;
  name: string;
  platform: "ios" | "android" | "web";
  /** Its public key for the encrypted channel. This key, and nothing the relay says, decides who the phone is. */
  key: string;
  addedAt: number;
  lastSeenAt: number | null;
}

interface Kept {
  on: boolean;
  /** The computer's id at the account service when the phones were paired. */
  computer: string | null;
  /** The computer's private key for the encrypted channel. */
  secret: string | null;
  phones: PairedPhone[];
}

const KEY = "phones/book";

/**
 * The phones of this computer, in the vault. They belong to the account link they were paired under: after a sign-out,
 * or a link to another account, the relay no longer admits them, so they and this computer's key are forgotten.
 */
export class PhoneBook {
  constructor(private readonly vault: Secrets) {}

  private read(): Kept {
    const kept = this.vault.get(KEY);
    return kept ? (JSON.parse(kept) as Kept) : { on: false, computer: null, secret: null, phones: [] };
  }

  private write(kept: Kept): void {
    this.vault.set(KEY, JSON.stringify(kept));
  }

  get on(): boolean {
    return this.read().on;
  }

  switch(on: boolean): void {
    this.write({ ...this.read(), on });
  }

  phones(computer: string | null): PairedPhone[] {
    const kept = this.read();
    return computer !== null && kept.computer === computer ? kept.phones : [];
  }

  /** This computer's key for the encrypted channel, made the first time it is needed under this link. */
  identity(computer: string): KeyPair {
    const kept = this.read();
    if (kept.computer === computer && kept.secret) return keyPairOf(fromBase64url(kept.secret));
    const made = makeKeyPair();
    this.write({ ...kept, computer, secret: toBase64url(made.secretKey), phones: [] });
    return made;
  }

  add(computer: string, phone: PairedPhone): void {
    const kept = this.read();
    if (kept.computer !== computer) throw new Error("The phone was paired under another account link.");
    this.write({ ...kept, phones: [...kept.phones.filter((each) => each.key !== phone.key), phone] });
  }

  seen(id: string, at: number): void {
    const kept = this.read();
    this.write({ ...kept, phones: kept.phones.map((each) => (each.id === id ? { ...each, lastSeenAt: at } : each)) });
  }

  remove(id: string): PairedPhone | null {
    const kept = this.read();
    const phone = kept.phones.find((each) => each.id === id) ?? null;
    if (phone) this.write({ ...kept, phones: kept.phones.filter((each) => each.id !== id) });
    return phone;
  }

  /** The account link ended: forget every phone and the key they knew this computer by. The switch goes off too. */
  forget(): void {
    this.vault.removePrefix("phones/");
  }
}
