import { keepChatDraft, readChatDraft } from "./chatDrafts";
import { emptyLoop, sameLoopDraft, type LoopDraft } from "./loops";

/**
 * A loop that the person writes or changes and has not saved yet. Until 25 December 2026 the words lived only on the
 * screen, so another tab, Back or a reload threw them away without a word. They are kept in this browser beside the
 * unsent messages of the chats (chatDrafts.ts), which are forgotten after the same number of days, until the person
 * saves the loop or presses Cancel.
 */
export interface KeptLoop {
  draft: LoopDraft;
  /** The version of the saved loop that the person changed, or null for a new loop. */
  version: number | null;
}

/** Where a loop's unsaved words are kept: under the saved loop, or under what a new one starts from. */
export const loopDraftKey = (agentId: string, place: string) => `${agentId} loop ${place}`;
/** Where the words in the box "Describe a loop" are kept. */
export const loopWordsKey = (agentId: string) => `${agentId} loop-words`;

type Kept = Parameters<typeof readChatDraft>[1];

export function readKeptLoop(key: string, storage?: Kept): KeptLoop | null {
  const text = readChatDraft(key, storage);
  if (text === null) return null;
  try {
    const { draft, version } = JSON.parse(text) as Partial<KeptLoop>;
    // Words kept by an earlier version of this screen can miss a field, or hold one of another kind.
    const sample = emptyLoop({ rounds: 1, minutes: 1 });
    if (!draft || (Object.keys(sample) as (keyof LoopDraft)[]).some((field) => typeof draft[field] !== typeof sample[field])) return null;
    return { draft, version: typeof version === "number" ? version : null };
  } catch {
    return null;
  }
}

/** Keep unsaved words, or forget them when they are the same as what the screen opened with. */
export function keepLoop(key: string, base: LoopDraft, kept: KeptLoop, storage?: Kept): void {
  keepChatDraft(key, sameLoopDraft(base, kept.draft) ? "" : JSON.stringify(kept), storage);
}

export function forgetLoop(key: string, storage?: Kept): void {
  keepChatDraft(key, "", storage);
}
