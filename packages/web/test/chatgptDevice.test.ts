import { describe, expect, it } from "vitest";
import { CHATGPT_DEVICE_WORDS } from "../src/CloudModelAccount";

// The owner chose the device code for Goose's ChatGPT sign-in in the cloud on 6 December 2026.
describe("the ChatGPT sign-in with a device code", () => {
  it("says what happens next, how long the code works, and what to switch on if OpenAI refuses it", () => {
    expect(CHATGPT_DEVICE_WORDS.waiting("Gus")).toContain("the plan joins the workspace's Model center, and Gus starts again");
    expect(CHATGPT_DEVICE_WORDS.waiting("Gus")).toContain("15 minutes");
    expect(CHATGPT_DEVICE_WORDS.switchOn).toContain("device code sign-in");
    expect(CHATGPT_DEVICE_WORDS.switchOn).toContain("Security");
    // The owner's code sign-in failed on 7 December 2026 because this setting was off: it is the first step.
    expect(CHATGPT_DEVICE_WORDS.switchOn).toMatch(/^First time only/);
    expect(CHATGPT_DEVICE_WORDS.switchOn).toContain("admin of the ChatGPT workspace");
    expect(CHATGPT_DEVICE_WORDS.notAllowed).toContain("not allowed");
  });

  // Owner, 7 December 2026: no sign-in may ask the person to copy something back into Catervas.
  it("copies the code and opens OpenAI in one click, and says the page notices the approval by itself", () => {
    expect(CHATGPT_DEVICE_WORDS.copyAndOpen).toBe("Copy the code and open OpenAI");
    expect(CHATGPT_DEVICE_WORDS.copied).toContain("Paste it on OpenAI's page");
    expect(CHATGPT_DEVICE_WORDS.waiting("Gus")).toContain("notices by itself");
  });
});
