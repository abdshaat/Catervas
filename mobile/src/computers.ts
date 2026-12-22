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
 * The computers after the account named its own. Those that were paired with a code stay. A computer whose key is not
 * the one this phone knows is left out: only the computer itself could change its key, and it then has a new number.
 */
export function withAccountComputers(have: PairedComputer[], account: PhoneAccount, found: PairedComputer[]): PairedComputer[] {
  const coded = have.filter((each) => each.phone !== account.phone);
  const trusted = found.filter((each) => !coded.some((one) => one.id === each.id) && have.every((one) => one.id !== each.id || one.key === each.key));
  return [...coded, ...trusted];
}

/** The list with a computer added. A computer that is paired anew takes the place of its older entry. */
export function withComputer(computers: PairedComputer[], added: PairedComputer): PairedComputer[] {
  return [...computers.filter((each) => each.id !== added.id), added];
}
