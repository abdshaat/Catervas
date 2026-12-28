import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import type { KeyStore } from "./keychain.js";

const KEY_PATTERN = /^[0-9a-f]{64}$/i;

function decryptWith(key: Buffer, data: Buffer): Record<string, string> {
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  const text = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
  return JSON.parse(text.toString("utf8")) as Record<string, string>;
}

function readKey(text: string | null): Buffer | null {
  const trimmed = text?.trim() ?? "";
  return KEY_PATTERN.test(trimmed) ? Buffer.from(trimmed, "hex") : null;
}

/**
 * Find the key that opens the vault, and keep it in the keychain where there is
 * one, or in the key file where there is not.
 *
 * The key is never lost on the way. A key file is removed only after the
 * keychain gives back exactly the same key. When the keychain cannot take it,
 * the file stays. A new key is made only when there are no saved secrets yet,
 * because a new key could not open secrets locked with the old one.
 */
export function loadVaultKey(vaultFile: string, keyFile: string, store: KeyStore | null): Buffer {
  const fromFile = fs.existsSync(keyFile) ? readKey(fs.readFileSync(keyFile, "utf8")) : null;
  const fromStore = store ? readKey(store.read()) : null;
  const saved = fs.existsSync(vaultFile) ? fs.readFileSync(vaultFile) : null;
  const opens = (key: Buffer) => {
    if (saved === null) return true;
    try {
      decryptWith(key, saved);
      return true;
    } catch {
      return false;
    }
  };
  let key = [fromFile, fromStore].find(
    (candidate): candidate is Buffer => candidate !== null && opens(candidate),
  );
  if (!key) {
    if (saved !== null) {
      throw new Error(
        `Catervas cannot open its saved keys and sign-ins, because it could not get the key that locks them. ` +
          `It is not in ${keyFile}` +
          (store
            ? `, and ${store.name} did not give it. That keychain may be locked: unlock it and start Catervas again.`
            : ", and Catervas could not reach the system's keychain from here.") +
          " If Catervas was started over ssh, in a terminal multiplexer or as a background service, the keychain of" +
          " your desktop session may be out of reach: start Catervas from the desktop session once." +
          " If the key is lost, put back vault.key from a backup of the Catervas folder, or restore a whole backup" +
          " with `catervas restore`.",
      );
    }
    key = randomBytes(32);
  }
  const hex = key.toString("hex");
  if (store) {
    let kept = fromStore?.equals(key) ?? false;
    if (!kept) {
      try {
        store.write(hex);
        kept = readKey(store.read())?.equals(key) ?? false;
      } catch {
        kept = false;
      }
    }
    if (kept) {
      // Only a file holding this very key is removed; any other file is left as it was.
      if (fromFile?.equals(key)) fs.rmSync(keyFile, { force: true });
      return key;
    }
  }
  if (!fromFile?.equals(key)) fs.writeFileSync(keyFile, hex, { mode: 0o600 });
  return key;
}

/**
 * Where secret values are kept: keys, sign-ins and tokens, each under a name
 * such as `agent/<id>/github`. Catervas reads and writes secrets only through
 * this, so that a host can keep them in a place of its own. Every method
 * answers at once, as a SQLite database on the same machine does.
 */
export interface Secrets {
  /** The value kept under this name, or undefined when there is none. */
  get(name: string): string | undefined;
  /** Whether a value is kept under this name. */
  has(name: string): boolean;
  /** Keep a value under this name, in place of any value kept before. It is kept before this returns. */
  set(name: string, value: string): void;
  /** Forget every value whose name starts with the prefix. */
  removePrefix(prefix: string): void;
}

/**
 * The secrets of a Catervas on one machine: one encrypted file, locked with a key kept in
 * the operating system's keychain where there is one, or else in a second file
 * that only the user can read. A value is taken out only at the moment it is
 * handed to the one agent it belongs to, and is never sent to the dashboard.
 */
export class Vault implements Secrets {
  /** The key that locks the vault. A backup is given it, so that the backup can be opened. */
  readonly key: Buffer;
  private values: Record<string, string> = {};

  constructor(
    private readonly file: string,
    keyFile: string,
    store: KeyStore | null = null,
  ) {
    this.key = loadVaultKey(file, keyFile, store);
    if (fs.existsSync(file)) this.values = decryptWith(this.key, fs.readFileSync(file));
  }

  get(key: string): string | undefined {
    return this.values[key];
  }

  has(key: string): boolean {
    return key in this.values;
  }

  set(key: string, value: string): void {
    this.values[key] = value;
    this.save();
  }

  /** The names of the values that start with the prefix. */
  names(prefix: string): string[] {
    return Object.keys(this.values).filter((key) => key.startsWith(prefix));
  }

  /** Remove every value whose key starts with the prefix. */
  removePrefix(prefix: string): void {
    const found = this.names(prefix);
    for (const key of found) delete this.values[key];
    // Each start asks this several times for each workspace, and most often there is nothing to remove.
    if (found.length > 0 || !fs.existsSync(this.file)) this.save();
    else fs.chmodSync(this.file, 0o600);
  }

  private save(): void {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(this.values), "utf8"), cipher.final()]);
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }
}
