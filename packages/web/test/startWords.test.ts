import { describe, expect, it } from "vitest";
import { APP_START_WORDS, START_WORDS } from "../src/startWords.js";

/** People start Catervas with one script, which also prints the link again (owner, 23 December 2026). */
describe("how to start Catervas or get its link again", () => {
  it.each(["offline", "signedOut", "lost", "noAnswer", "again"] as const)("%s names the script, and no other command", (key) => {
    expect(START_WORDS[key]).toContain("scripts/start.sh");
    expect(START_WORDS[key]).not.toMatch(/catervas (start|open)|catervas command|catervas\.sh/);
  });

  it.each(["offline", "signedOut", "lost", "noAnswer", "again"] as const)("%s sends nobody to a terminal in the desktop app", (key) => {
    expect(APP_START_WORDS[key]).not.toMatch(/terminal|scripts?\//);
  });
});
