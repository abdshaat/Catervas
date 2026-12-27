import { describe, expect, it } from "vitest";
import type { Session } from "../src/dashboard/browser";
import { triedWords, waitWords } from "../src/dashboard/waitWords";

const ready: NonNullable<Session["main"]> = { version: 1, id: "cmp_1", name: "Home PC", key: null, legacy: false, seen: null };

describe("what a browser says while it cannot reach a main computer", () => {
  it("names the button to press when the linked computer is not the main computer yet", () => {
    const words = waitWords({ ...ready, id: null, legacy: true })!;
    expect(words.title).toBe("Choose your main computer");
    expect(words.text).toContain("On Home PC, open Catervas, then Settings, then Accounts.");
    expect(words.text).toContain("select Use this as my main computer.");
  });

  it("gives the same step without a name when the account has several linked computers", () => {
    const { text } = waitWords({ ...ready, id: null, name: null, legacy: true })!;
    expect(text).toContain("On the computer that runs your agents, open Catervas");
    expect(text).not.toMatch(/null|undefined/);
  });

  it("asks for a sign-in when the main computer signed out, because opening Catervas alone changes nothing", () => {
    const words = waitWords({ ...ready, id: null, name: null })!;
    expect(words.title).toBe("Your main computer is signed out");
    expect(words.text).toContain("select Sign in.");
  });

  it("waits only for a computer that is chosen and did not connect yet", () => {
    expect(waitWords(ready)).toMatchObject({ title: "Waiting for your main computer" });
    expect(waitWords({ ...ready, version: 2 })!.text).toContain("Update Catervas on Home PC");
    expect(waitWords(null)).toBeNull();
  });

  it("answers a press of Try again that found nothing new", () => {
    expect(triedWords(new Date(2026, 11, 27, 12, 30, 5))).toMatch(/^Checked at .*30.*05.*\. Your main computer is not connected yet\.$/);
  });
});
