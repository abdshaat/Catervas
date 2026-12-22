import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatDraftKey, keepChatDraft, readChatDraft } from "../src/chatDrafts";
import { recoverWaiting, rememberWaiting } from "../src/localThreads";
import { onSinglePress } from "../src/ui";

const storage = () => {
  const kept = new Map<string, string>();
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
};
beforeEach(() => {
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
});
afterEach(() => vi.unstubAllGlobals());

const key = chatDraftKey("a", "ses_1");

it("puts the words of a waiting message back in the box of its thread after a reload", () => {
  rememberWaiting({ [key]: [{ text: "Water the plants" }, { text: "and the trees" }] });
  keepChatDraft(key, "typed after that");
  recoverWaiting();
  expect(readChatDraft(key)).toBe("Water the plants\nand the trees\ntyped after that");
  // One time only: a later reload does not bring them again.
  keepChatDraft(key, "");
  recoverWaiting();
  expect(readChatDraft(key)).toBeNull();
});

it("forgets a message once it went to the agent", () => {
  rememberWaiting({ [key]: [{ text: "Water the plants" }] });
  rememberWaiting({});
  recoverWaiting();
  expect(readChatDraft(key)).toBeNull();
});

it("answers one question for a double click, although the next question moves under the pointer", () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  const answered: string[] = [];
  onSinglePress(() => answered.push("first"))({ detail: 1 });
  onSinglePress(() => answered.push("second"))({ detail: 2 });
  // The keyboard gives no number of clicks.
  onSinglePress(() => answered.push("third"))({ detail: 0 });
  expect(answered).toEqual(["first", "third"]);
  // Somebody who goes on to answer on the same place is not held back for long.
  vi.advanceTimersByTime(600);
  onSinglePress(() => answered.push("fourth"))({ detail: 3 });
  expect(answered).toEqual(["first", "third", "fourth"]);
  vi.useRealTimers();
});
