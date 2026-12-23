import { describe, expect, it } from "vitest";
import { START_WORDS } from "../src/startWords.js";

/** A person who runs Catervas from its repository has no `catervas` command, so each text names their way too. */
describe("how to start Catervas or get its link again", () => {
  it.each(["offline", "signedOut", "lost"] as const)("%s names the script of the repository and the installed command", (key) => {
    expect(START_WORDS[key]).toMatch(/scripts\/(start|catervas)\.sh/);
    expect(START_WORDS[key]).toMatch(/catervas (start|open)/);
  });
});
