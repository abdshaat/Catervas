import type { PairedComputer, PhoneAccount } from "@catervas/remote";

/** What the phone's keychain holds: the account it signed in to, and the computers with their keys. */
export interface Held {
  account: PhoneAccount | null;
  computers: PairedComputer[];
}
export interface Keychain {
  read(): Promise<Held>;
  write(held: Held): Promise<void>;
}

const ACCOUNT_FIELDS = ["accounts", "phone", "email", "name", "channelSecret", "signingSecret"] as const;
export function readAccount(text: string | null): PhoneAccount | null {
  try {
    const account = JSON.parse(text ?? "null") as PhoneAccount | null;
    return account && ACCOUNT_FIELDS.every((field) => typeof account[field] === "string") ? account : null;
  } catch {
    return null;
  }
}

const FIELDS = ["id", "name", "relay", "key", "phone", "channelSecret", "signingSecret"] as const;

/** The computers in the keychain's texts. An entry that is missing or damaged is left out, not a fault of the app. */
export function readComputers(texts: (string | null)[]): PairedComputer[] {
  return texts.flatMap((text) => {
    try {
      const computer = JSON.parse(text ?? "null") as PairedComputer | null;
      return computer && FIELDS.every((field) => typeof computer[field] === "string") ? [computer] : [];
    } catch {
      return [];
    }
  });
}

/**
 * The computers after the account named its own. Those that were paired with a code stay. A computer keeps the key that
 * this phone knows: only the computer itself can change its key, and it then has a new number. So another key under a
 * known number is somebody else's, and the phone goes on with the one it has.
 */
export function withAccountComputers(have: PairedComputer[], account: PhoneAccount, found: PairedComputer[]): PairedComputer[] {
  const coded = have.filter((each) => each.phone !== account.phone);
  const named = found.filter((each) => !coded.some((one) => one.id === each.id));
  return [...coded, ...named.map((each) => have.find((one) => one.id === each.id && one.key !== each.key) ?? each)];
}

/** The name of a known computer that a code names with another key, or null. Such a code would put a stranger in its place. */
export function underAnotherKey(computers: PairedComputer[], code: { computer: string; key: string }): string | null {
  return computers.find((each) => each.id === code.computer && each.key !== code.key)?.name ?? null;
}

/** The list with a computer added. A computer that is paired anew takes the place of its older entry. */
export function withComputer(computers: PairedComputer[], added: PairedComputer): PairedComputer[] {
  return [...computers.filter((each) => each.id !== added.id), added];
}
