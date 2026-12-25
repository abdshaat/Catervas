import { describe, expect, it } from "vitest";
import { draftKey, keepDraft, readDraft } from "../src/drafts.js";

describe("unsaved writing in Settings", () => {
  it("is kept by agent and by what it is, and forgotten when saved", () => {
    const key = draftKey("ag_1", "file:instructions");
    expect(readDraft(key)).toBeNull();
    keepDraft(key, "You look after billing.");
    expect(readDraft(key)).toBe("You look after billing.");
    keepDraft(key, null);
    expect(readDraft(key)).toBeNull();
  });
});
