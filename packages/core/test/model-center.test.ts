import { describe, expect, it } from "vitest";
import { modelOrderProblem, isLimitRefusal, limitResetsAt, limitRestsUntil, MODEL_LIMIT_MARGIN_MS, MODEL_LIMIT_PAUSE_MS, modelKindOfKey, modelPickValue, pickModelSource, readModelPick, type ModelSource } from "../src/index.js";

describe("the kind of a pasted key", () => {
  it("tells each maker's keys apart, a Claude token before an Anthropic key", () => {
    expect(modelKindOfKey("sk-ant-oat01-abc")).toBe("claude");
    expect(modelKindOfKey("sk-ant-api03-abc")).toBe("anthropic");
    expect(modelKindOfKey("sk-ant-usr-1-abc")).toBe("anthropic");
    expect(modelKindOfKey("  sk-proj-abc ")).toBe("openai");
    expect(modelKindOfKey("AIzaSyabc")).toBe("google");
    expect(modelKindOfKey("xai-abc")).toBe("xai");
  });

  it("never takes an OpenRouter key or an unknown one for another maker's", () => {
    expect(modelKindOfKey("sk-or-v1-abc")).toBe("openrouter");
    expect(modelKindOfKey("ghp_abc")).toBeNull();
    expect(modelKindOfKey("")).toBeNull();
  });
});

describe("a refusal for a limit", () => {
  it("is told apart from a wrong key", () => {
    expect(isLimitRefusal("Rate limit reached for requests (429)")).toBe(true);
    expect(isLimitRefusal("You exceeded your current quota, please check your plan")).toBe(true);
    expect(isLimitRefusal("Your credit balance is too low to access the Anthropic API")).toBe(true);
    expect(isLimitRefusal("Claude AI usage limit reached")).toBe(true);
    expect(isLimitRefusal("Authentication required")).toBe(false);
    expect(isLimitRefusal("401 OAuth access token is invalid")).toBe(false);
  });

  it("includes Claude Code's own words for a subscription at its limit", () => {
    // The words real Claude Code 2.1.329 gave on 19 December 2026, which Catervas did not take for a limit.
    expect(isLimitRefusal("Internal error: You've hit your 5-hour limit · resets 12:30am (America/New_York)")).toBe(true);
    expect(isLimitRefusal("You've hit your weekly limit · resets Dec 22, 9am (America/New_York)")).toBe(true);
    expect(isLimitRefusal("You've hit your monthly spend limit")).toBe(true);
    expect(isLimitRefusal("You've hit your limit · resets 4pm")).toBe(true);
    expect(isLimitRefusal("You've hit your head on the desk")).toBe(false);
  });
});

describe("until when a source rests at its limit", () => {
  const at = (iso: string) => Date.parse(iso);

  it("reads Catervas's own reset time in UTC", () => {
    expect(limitResetsAt("Usage limit reached: the model refuses more work for now. It resets at 2026-12-19 21:00 UTC.", at("2026-12-19T18:14:58Z"))).toBe(at("2026-12-19T21:00:00Z"));
  });

  it("reads Claude Code's time of day in the zone it names, today or tomorrow", () => {
    // 3:38 pm in New York: the reset at 4 pm is today.
    expect(limitResetsAt("You've hit your 5-hour limit · resets 4pm (America/New_York)", at("2026-12-19T20:38:30Z"))).toBe(at("2026-12-19T21:00:00Z"));
    // 11 pm in New York: the reset at 12:30 am is the next day.
    expect(limitResetsAt("Internal error: You've hit your 5-hour limit · resets 12:30am (America/New_York)", at("2026-12-19T04:00:12Z"))).toBe(at("2026-12-19T05:30:00Z"));
    // In summer New York is four hours behind UTC, not five.
    expect(limitResetsAt("resets 4pm (America/New_York)", at("2026-07-01T12:00:00Z"))).toBe(at("2026-07-01T20:00:00Z"));
    // Two minutes after the reset the time has come; it is not tomorrow's.
    expect(limitResetsAt("resets 4pm (America/New_York)", at("2026-12-19T21:02:00Z"))).toBe(at("2026-12-19T21:00:00Z"));
  });

  it("reads a reset on another day, by its date or its weekday", () => {
    expect(limitResetsAt("You've hit your weekly limit · resets Dec 22, 9am (America/New_York)", at("2026-12-19T20:00:00Z"))).toBe(at("2026-12-22T14:00:00Z"));
    expect(limitResetsAt("resets Jan 2, 9am (America/New_York)", at("2026-12-30T20:00:00Z"))).toBe(at("2027-01-02T14:00:00Z"));
    // 19 December 2026 is a Saturday, so Monday is the 21st.
    expect(limitResetsAt("resets Mon 9am (America/New_York)", at("2026-12-19T20:00:00Z"))).toBe(at("2026-12-21T14:00:00Z"));
  });

  it("gives no time for words without one", () => {
    expect(limitResetsAt("Rate limit reached for requests (429 Too Many Requests). Try again in 60 minutes.", 0)).toBeNull();
    expect(limitResetsAt("You've hit your monthly spend limit", 0)).toBeNull();
  });

  it("rests until the reset with a few minutes more, the margin alone once it has gone by, and an hour without a time", () => {
    const now = at("2026-12-19T20:38:30Z");
    // The owner's case: the rest now ends at 4:05 pm in New York, not at 4:38 pm.
    expect(limitRestsUntil("You've hit your 5-hour limit · resets 4pm (America/New_York)", now)).toBe(at("2026-12-19T21:05:00Z"));
    // Claude still refused at 05:34 after its stated 05:30 reset.
    const late = at("2026-12-19T05:34:38Z");
    expect(limitRestsUntil("It resets at 2026-12-19 05:30 UTC.", late)).toBe(late + MODEL_LIMIT_MARGIN_MS);
    expect(limitRestsUntil("Rate limit exceeded", now)).toBe(now + MODEL_LIMIT_PAUSE_MS);
    // A time far off is taken for a misreading.
    expect(limitRestsUntil("It resets at 2027-06-01 00:00 UTC.", now)).toBe(now + MODEL_LIMIT_PAUSE_MS);
  });
});

describe("a source when every one rests", () => {
  const source = (id: string, limitedUntil: number | null): ModelSource => ({ id, kind: "claude", label: id, end: null, addedAt: 0, limitedUntil, lastProblem: null });
  const kinds = new Set<ModelSource["kind"]>(["claude"]);

  it("is none, unless asked for the one whose rest ends first", () => {
    const center = { sources: [source("a", 3_000), source("b", 2_000)], order: ["a", "b"] };
    expect(pickModelSource(center, kinds, 1_000)).toBeNull();
    expect(pickModelSource(center, kinds, 1_000, { orResting: true })?.id).toBe("b");
    // A ready source always comes before a resting one.
    expect(pickModelSource({ ...center, sources: [source("a", 3_000), source("b", null)] }, kinds, 1_000, { orResting: true })?.id).toBe("b");
  });
});

describe("the model chosen in the chat", () => {
  const source = (id: string, kind: ModelSource["kind"], limitedUntil: number | null = null): ModelSource => ({
    id, kind, label: id, end: null, addedAt: 0, limitedUntil, lastProblem: null,
  });
  const kinds = new Set<ModelSource["kind"]>(["anthropic", "openai", "google"]);

  it("is a source and a model, read back the same way", () => {
    expect(readModelPick(modelPickValue("msrc_1", "gemini-2.5-pro"))).toEqual({ sourceId: "msrc_1", model: "gemini-2.5-pro" });
    expect(readModelPick("no-space")).toBeNull();
    expect(readModelPick(" model")).toBeNull();
    expect(readModelPick(7)).toBeNull();
  });

  it("comes first while ready, and the order decides at its limit", () => {
    const center = { sources: [source("a", "anthropic"), source("o", "openai"), source("g", "google")], order: ["a", "o", "g"] };
    expect(pickModelSource(center, kinds, 10, { prefer: "g" })?.id).toBe("g");
    const resting = { ...center, sources: [source("a", "anthropic"), source("o", "openai"), source("g", "google", 20)] };
    expect(pickModelSource(resting, kinds, 10, { prefer: "g" })?.id).toBe("a");
    // A source left out of the order, or of a kind the program cannot use, is never chosen.
    expect(pickModelSource({ ...center, order: ["a", "o"] }, kinds, 10, { prefer: "g" })?.id).toBe("a");
    expect(pickModelSource(center, new Set(["openai"]), 10, { prefer: "g" })?.id).toBe("o");
  });

  it("skips stale IDs and failed sources even when the preference becomes ready", () => {
    const center = { sources: [source("a", "openai", 10), source("b", "google")], order: ["removed", "a", "b"] };
    expect(pickModelSource(center, kinds, 9)?.id).toBe("b");
    expect(pickModelSource(center, kinds, 10, { prefer: "a" })?.id).toBe("a");
    expect(pickModelSource(center, kinds, 10, { prefer: "a", skip: new Set(["a"]) })?.id).toBe("b");
    expect(pickModelSource(center, kinds, 10, { after: "b" })).toBeNull();
    expect(pickModelSource(center, kinds, 10, { after: "missing" })?.id).toBe("a");
    expect(modelOrderProblem(center, ["a", "a"])).toMatch(/twice/);
    expect(modelOrderProblem(center, center.order)).toMatch(/not in/);
    expect(modelOrderProblem(center, ["b", "a"])).toBeNull();
  });

  it("rejects invalid times and resolves the next year across midnight", () => {
    const now = Date.UTC(2026, 11, 31, 23, 59);
    for (const words of ["0am", "13pm", "7:60pm", "Jan 0 9am", "Jan 32 9am"]) {
      expect(limitResetsAt("resets " + words + " (UTC)", now)).toBeNull();
    }
    expect(limitResetsAt("resets Jan 1 12am (UTC)", now)).toBe(Date.UTC(2027, 0, 1));
  });
});
