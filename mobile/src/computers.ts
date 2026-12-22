import type { PairedComputer } from "@catervas/remote";

export interface Keychain {
  read(): Promise<PairedComputer[]>;
  write(computers: PairedComputer[]): Promise<void>;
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

/** The list with a computer added. A computer that is paired anew takes the place of its older entry. */
export function withComputer(computers: PairedComputer[], added: PairedComputer): PairedComputer[] {
  return [...computers.filter((each) => each.id !== added.id), added];
}
