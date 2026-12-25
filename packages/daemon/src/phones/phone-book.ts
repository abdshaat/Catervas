import { fromBase64url, keyPairOf, makeKeyPair, toBase64url, type KeyPair } from "@catervas/remote";
import type { Secrets } from "../vault.js";

/** A phone that may reach this computer: one signed in to the same account, or one paired with a code shown here. */
export interface PairedPhone {
  /** The id the account service gave it. */
  id: string;
  name: string;
  platform: "ios" | "android" | "web";
  /** Its public key for the encrypted channel. This key, and nothing the relay says, decides who the phone is. */
  key: string;
  way: "account" | "code";
  /** False while the person has not said yes to it, where they asked to be asked. */
  allowed: boolean;
  addedAt: number;
  lastSeenAt: number | null;
}

interface Kept {
  /** On until the person switches it off: a computer that is signed in lets the phones of its account in (owner, 22 December 2026). */
  on: boolean;
  /** Whether a new phone waits for the person's yes on this computer. */
  askFirst: boolean;
  /** The computer's id at the account service when the phones were paired. */
  computer: string | null;
  /** The computer's private key for the encrypted channel. */
  secret: string | null;
  phones: PairedPhone[];
  /** Phones removed here that the account service possibly still lists, because it could not be reached. */
  removed: string[];
  /** The key the account service last took for this computer: null for "no phone may come", undefined before it was told. */
  published?: string | null;
}

const NOTHING: Kept = { on: true, askFirst: false, computer: null, secret: null, phones: [], removed: [] };
const KEY = "phones/book";

/**
 * The phones of this computer, in the vault. They belong to the account link they were paired under: after a sign-out,
 * or a link to another account, the relay no longer admits them, so they and this computer's key are forgotten.
 */
export class PhoneBook {
  constructor(private readonly vault: Secrets) {}

  private read(): Kept {
    const kept = this.vault.get(KEY);
    return kept ? { ...NOTHING, ...(JSON.parse(kept) as Partial<Kept>) } : { ...NOTHING };
  }

  private write(kept: Kept): void {
    this.vault.set(KEY, JSON.stringify(kept));
  }

  get on(): boolean {
    return this.read().on;
  }

  get askFirst(): boolean {
    return this.read().askFirst;
  }

  choose(choice: { on?: boolean | undefined; askFirst?: boolean | undefined }): void {
    const kept = this.read();
    this.write({ ...kept, on: choice.on ?? kept.on, askFirst: choice.askFirst ?? kept.askFirst });
  }

  get removed(): readonly string[] {
    return this.read().removed;
  }

  stillRemoved(ids: string[]): void {
    const kept = this.read();
    if (ids.length !== kept.removed.length) this.write({ ...kept, removed: ids });
  }

  get published(): string | null | undefined {
    return this.read().published;
  }

  setPublished(published: string | null): void {
    this.write({ ...this.read(), published });
  }

  allow(id: string): boolean {
    const kept = this.read();
    if (!kept.phones.some((each) => each.id === id)) return false;
    this.write({ ...kept, phones: kept.phones.map((each) => (each.id === id ? { ...each, allowed: true } : each)) });
    return true;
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
    this.write({ on: kept.on, askFirst: kept.askFirst, computer, secret: toBase64url(made.secretKey), phones: [], removed: [] });
    return made;
  }

  add(computer: string, phone: PairedPhone): void {
    const kept = this.read();
    if (kept.computer !== computer) throw new Error("The phone was paired under another account link.");
    // An id stands for one key. The person said yes to that key, and no other may come in under it.
    if (kept.phones.some((each) => each.id === phone.id)) throw new Error("This computer has a phone of that number.");
    this.write({ ...kept, phones: [...kept.phones.filter((each) => each.key !== phone.key), phone] });
  }

  seen(id: string, at: number): void {
    const kept = this.read();
    this.write({ ...kept, phones: kept.phones.map((each) => (each.id === id ? { ...each, lastSeenAt: at } : each)) });
  }

  /** Take a phone out. `tell` remembers it until the account service heard that it was removed here. */
  remove(id: string, tell: boolean): PairedPhone | null {
    const kept = this.read();
    const phone = kept.phones.find((each) => each.id === id) ?? null;
    if (phone) this.write({ ...kept, phones: kept.phones.filter((each) => each.id !== id), removed: tell ? [...kept.removed.filter((each) => each !== id), id].slice(-20) : kept.removed });
    return phone;
  }

  /** The account link ended: forget every phone and the key they knew this computer by. The person's choices stay. */
  forget(): void {
    const { on, askFirst } = this.read();
    if (on && !askFirst) this.vault.removePrefix("phones/");
    else this.write({ ...NOTHING, on, askFirst });
  }
}

/** A browser that signed in to the person's account and asked this computer in. */
export interface KnownBrowser {
  /** The id the account service gave its sign-in. */
  id: string;
  name: string;
  /** Its public key when it first came. No other key may come in under its id. */
  key: string;
  /** False while the person has not said yes to it, where they asked to be asked. */
  allowed: boolean;
  addedAt: number;
  lastSeenAt: number | null;
}

interface KeptBrowsers {
  /** On until the person switches it off (owner, 24 December 2026: a browser needs no yes on this computer). */
  on: boolean;
  computer: string | null;
  browsers: KnownBrowser[];
  /** The keys of the browsers that the person removed here. They stay out, whatever the account service says. */
  removed: string[];
  /** The ids of removed browsers that the account service did not hear of yet. They are still signed in there. */
  untold: string[];
}

const NO_BROWSERS: KeptBrowsers = { on: true, computer: null, browsers: [], removed: [], untold: [] };
const BROWSERS_KEY = "dashboard/book";
/** Each sign-in of a browser is a new entry, so old ones leave after this time and the list keeps to this length. */
const BROWSER_KEPT_MS = 30 * 24 * 60 * 60_000;
export const BROWSERS_LIMIT = 50;
const REMOVED_LIMIT = 200;

/**
 * The browsers that came to this computer through the account. The account service says which may come. This list is
 * the computer's own record of them, so that the person sees each one here and their no holds without that service.
 */
export class BrowserBook {
  constructor(private readonly vault: Secrets) {}

  private read(): KeptBrowsers {
    const kept = this.vault.get(BROWSERS_KEY);
    return kept ? { ...NO_BROWSERS, ...(JSON.parse(kept) as Partial<KeptBrowsers>) } : { ...NO_BROWSERS };
  }

  private write(kept: KeptBrowsers): void {
    this.vault.set(BROWSERS_KEY, JSON.stringify(kept));
  }

  get on(): boolean {
    return this.read().on;
  }

  switch(on: boolean): void {
    this.write({ ...this.read(), on });
  }

  browsers(computer: string | null): KnownBrowser[] {
    const kept = this.read();
    return computer !== null && kept.computer === computer ? kept.browsers : [];
  }

  isRemoved(key: string): boolean {
    return this.read().removed.includes(key);
  }

  /**
   * The browser with this id and key, written down when it comes for the first time. Null when it may not come: the
   * person removed it, or its id or its key belongs to another one. `connected` are the ones that stay on the list.
   */
  meet(computer: string, browser: { id: string; name: string; key: string }, allowed: boolean, now: number, connected: readonly string[]): KnownBrowser | null {
    const kept = this.read();
    if (kept.removed.includes(browser.key)) return null;
    const before = kept.computer === computer ? kept.browsers : [];
    const known = before.find((each) => each.id === browser.id || each.key === browser.key);
    if (known) return known.id === browser.id && known.key === browser.key ? known : null;
    const met: KnownBrowser = { ...browser, allowed, addedAt: now, lastSeenAt: null };
    const last = (each: KnownBrowser) => each.lastSeenAt ?? each.addedAt;
    const here = before.filter((each) => connected.includes(each.id));
    const others = before.filter((each) => !connected.includes(each.id) && now - last(each) < BROWSER_KEPT_MS).sort((a, b) => last(b) - last(a));
    this.write({ ...kept, computer, browsers: [met, ...here, ...others].slice(0, BROWSERS_LIMIT) });
    return met;
  }

  /** Whether this browser may go on now, by what the person chose on this computer. */
  admits(computer: string | null, id: string, key: string): boolean {
    return this.on && this.browsers(computer).some((each) => each.id === id && each.key === key && each.allowed);
  }

  allow(id: string): boolean {
    const kept = this.read();
    if (!kept.browsers.some((each) => each.id === id)) return false;
    this.write({ ...kept, browsers: kept.browsers.map((each) => (each.id === id ? { ...each, allowed: true } : each)) });
    return true;
  }

  seen(id: string, at: number): void {
    const kept = this.read();
    this.write({ ...kept, browsers: kept.browsers.map((each) => (each.id === id ? { ...each, lastSeenAt: at } : each)) });
  }

  remove(id: string): boolean {
    const kept = this.read();
    const browser = kept.browsers.find((each) => each.id === id);
    if (!browser) return false;
    this.write({ ...kept, browsers: kept.browsers.filter((each) => each.id !== id), removed: [...kept.removed, browser.key].slice(-REMOVED_LIMIT), untold: [...kept.untold, id].slice(-REMOVED_LIMIT) });
    return true;
  }

  get untold(): string[] {
    return this.read().untold;
  }

  /** The account service heard that this browser was removed. */
  told(id: string): void {
    const kept = this.read();
    this.write({ ...kept, untold: kept.untold.filter((each) => each !== id) });
  }

  /** The account link ended: forget the browsers. What the person chose stays, and so do the ones they removed. */
  forget(): void {
    const { on, removed } = this.read();
    if (on && removed.length === 0) this.vault.removePrefix(BROWSERS_KEY);
    else this.write({ ...NO_BROWSERS, on, removed });
  }
}
