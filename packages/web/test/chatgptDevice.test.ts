import { describe, expect, it } from "vitest";
import { CHATGPT_DEVICE_WORDS } from "../src/ModelCenter";

// The owner chose the device code for Goose's ChatGPT sign-in in the cloud on 6 December 2026. Since 13 December 2026
// it runs only from the workspace's Model center, because an agent has no model account of its own.
describe("the ChatGPT sign-in with a device code", () => {
  it("says what happens next, how long the code works, and what to switch on if OpenAI refuses it", () => {
    expect(CHATGPT_DEVICE_WORDS.waiting).toContain("every agent here can use it");
    expect(CHATGPT_DEVICE_WORDS.waiting).toContain("15 minutes");
    expect(CHATGPT_DEVICE_WORDS.waiting).toContain("notices by itself");
    expect(CHATGPT_DEVICE_WORDS.switchOn).toContain("device code sign-in");
    expect(CHATGPT_DEVICE_WORDS.switchOn).toContain("Security");
    // The owner's code sign-in failed on 7 December 2026 because this setting was off: it is the first step.
    expect(CHATGPT_DEVICE_WORDS.switchOn).toMatch(/^First time only/);
    expect(CHATGPT_DEVICE_WORDS.switchOn).toContain("admin of the ChatGPT workspace");
    expect(CHATGPT_DEVICE_WORDS.notAllowed).toContain("not allowed");
  });
});
