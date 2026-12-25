import { describe, expect, it } from "vitest";
import { NOT_ANSWERING, readLink, retryDelay, startWith, whyNotReceived, type Settled } from "../src/connection.js";

describe("waiting before trying to connect again", () => {
  it("tries quickly at first and never waits more than 5 seconds", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(retryDelay)).toEqual([250, 500, 1000, 2000, 4000, 5000, 5000, 5000]);
  });
});

describe("the link the dashboard is opened with", () => {
  it("gives the code, or the secret of an older link, when it is well formed", () => {
    expect(readLink("#code=0123abcdef")).toEqual({ given: { code: "0123abcdef" }, clear: true });
    expect(readLink("#token=0123abcdef")).toEqual({ given: { token: "0123abcdef" }, clear: true });
    expect(readLink("#page=home&token=abc123")).toEqual({ given: { token: "abc123" }, clear: true });
  });

  it("gives no secret, and still asks for the address to be cleared, when it is malformed", () => {
    // A secret cut short by a chat program, or with a stray character, is still most of a secret.
    expect(readLink("#token=0123abcdefXYZ")).toEqual({ given: null, clear: true });
    expect(readLink("#token=")).toEqual({ given: null, clear: true });
    expect(readLink("#token=abc%20def")).toEqual({ given: null, clear: true });
  });

  it("leaves an address without a secret alone", () => {
    expect(readLink("")).toEqual({ given: null, clear: false });
    expect(readLink("#section")).toEqual({ given: null, clear: false });
    expect(readLink("#nottoken=abc")).toEqual({ given: null, clear: false });
  });
});

describe("starting the dashboard", () => {
  type Start = { agents: string[]; harnesses: string[]; groups: string[]; voice: { on: boolean } | null; catalog: string[] };
  const all: Settled<Start> = {
    agents: { ok: true, value: ["a"] },
    harnesses: { ok: true, value: ["fake"] },
    groups: { ok: true, value: [] },
    voice: { ok: true, value: { on: true } },
    catalog: { ok: true, value: ["notion"] },
  };
  const defaults = { voice: null, catalog: [] };

  it("starts with everything when everything was read", () => {
    expect(startWith(all, defaults)).toEqual({
      values: { agents: ["a"], harnesses: ["fake"], groups: [], voice: { on: true }, catalog: ["notion"] },
      missing: [],
    });
  });

  it("starts without an optional part that could not be read, and names it", () => {
    const result = startWith({ ...all, voice: { ok: false, error: new Error("no voice") }, catalog: { ok: false, error: new Error("no list") } }, defaults);
    expect(result).toEqual({
      values: { agents: ["a"], harnesses: ["fake"], groups: [], voice: null, catalog: [] },
      missing: ["voice", "catalog"],
    });
  });

  it("starts quietly without a part this person may not see", () => {
    const refused = Object.assign(new Error("Only an Owner can do this."), { status: 403 });
    const result = startWith({ ...all, voice: { ok: false, error: refused } }, defaults);
    expect(result).toEqual({
      values: { agents: ["a"], harnesses: ["fake"], groups: [], voice: null, catalog: ["notion"] },
      missing: [],
    });
  });

  it("does not start without an essential part", () => {
    const failure = new Error("Catervas is not answering.");
    expect(startWith({ ...all, agents: { ok: false, error: failure } }, defaults)).toEqual({ failed: failure });
    expect(startWith({ ...all, groups: { ok: false, error: failure } }, defaults)).toEqual({ failed: failure });
  });

  it("does not start without a part that has nothing to stand in for it", () => {
    const failure = new Error("gone");
    expect(startWith({ ...all, catalog: { ok: false, error: failure } }, { voice: null })).toEqual({ failed: failure });
  });
});

describe("a request that got no answer", () => {
  it("tells the person what to do, and asks them nothing", () => {
    expect(NOT_ANSWERING).not.toContain("?");
    expect(NOT_ANSWERING).toContain("scripts/start.sh");
  });

  it("does not say that Catervas is away when it answers, as when an upload is cut off", async () => {
    const words = await whyNotReceived("file", async () => ({ ok: true }));
    expect(words).toBe("Catervas did not receive the whole file. Try again. If it fails again, run scripts/stop.sh and then scripts/start.sh in the Catervas folder.");
  });

  it("says that the dashboard cannot reach Catervas when it does not answer either", async () => {
    expect(await whyNotReceived("file", () => Promise.reject(new TypeError("Failed to fetch")))).toBe(NOT_ANSWERING);
    expect(await whyNotReceived("file", async () => ({ ok: false }))).toBe(NOT_ANSWERING);
  });
});
