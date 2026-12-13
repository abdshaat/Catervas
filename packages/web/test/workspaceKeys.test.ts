import { describe, expect, it } from "vitest";
import { checkModelKey, dollars, keptKindWords, levelOf, missingKeyNotice, monthName, noticeTitle, parseLimit, shareUsed, spendingWords, type Spending } from "../src/workspaceKeys";

const month = (over: Partial<Spending>): Spending => ({ month: "2026-11", limitUsd: 50, usedUsd: 0, calls: 0, reached: false, priced: true, ...over });

describe("a workspace's spending against its monthly limit", () => {
  it("is fine below four fifths, near from four fifths, and reached at the limit", () => {
    expect(levelOf(month({ usedUsd: 39.99 }))).toBe("fine");
    expect(levelOf(month({ usedUsd: 40 }))).toBe("near");
    expect(levelOf(month({ usedUsd: 50 }))).toBe("reached");
    // The host's own word that the limit is reached counts, whatever the sums say.
    expect(levelOf(month({ usedUsd: 10, reached: true }))).toBe("reached");
    expect(levelOf(month({ limitUsd: null, usedUsd: 900 }))).toBe("no-limit");
  });

  it("says in words how much is used, and why the agents stop at the limit", () => {
    expect(spendingWords(month({ usedUsd: 12.5 }))).toBe("$12.50 of $50.00 used this month.");
    expect(spendingWords(month({ usedUsd: 45 }))).toMatch(/four fifths .* Owners were told/);
    expect(spendingWords(month({ usedUsd: 50, reached: true }))).toMatch(/limit is reached, so agents in this workspace cannot use the model until an Owner raises the limit or the month ends/);
    expect(spendingWords(month({ limitUsd: null, usedUsd: 3 }))).toBe("$3.00 used this month. No monthly limit.");
  });

  it("draws the share used, never more than the whole, and none where there is no limit", () => {
    expect(shareUsed(month({ usedUsd: 25 }))).toBe(0.5);
    expect(shareUsed(month({ usedUsd: 70 }))).toBe(1);
    expect(shareUsed(month({ limitUsd: 0 }))).toBe(1);
    expect(shareUsed(month({ limitUsd: null }))).toBeNull();
  });

  it("writes money and months as a person reads them", () => {
    expect(dollars(3)).toBe("$3.00");
    expect(dollars(0.0042)).toBe("$0.0042");
    expect(dollars(1022.5)).toBe("$1,022.50");
    expect(monthName("2026-11")).toBe("November 2026");
  });
});

describe("what an Owner types", () => {
  it("takes a limit in dollars, with or without a dollar sign, and empty for no limit", () => {
    expect(parseLimit("50")).toEqual({ ok: true, limitUsd: 50 });
    expect(parseLimit(" $1,200.505 ")).toEqual({ ok: true, limitUsd: 1200.51 });
    expect(parseLimit("")).toEqual({ ok: true, limitUsd: null });
    expect(parseLimit("fifty")).toMatchObject({ ok: false });
    expect(parseLimit("-3")).toMatchObject({ ok: false });
    expect(parseLimit("2000000")).toMatchObject({ ok: false });
  });

  it("refuses a model key with spaces or too short, in the host's own words", () => {
    expect(checkModelKey("  abcdefghijklmnopqrstuvwxyz  ")).toEqual({ ok: true, key: "abcdefghijklmnopqrstuvwxyz" });
    expect(checkModelKey("short")).toEqual({ ok: false, problem: "That does not look like a model key. Paste the whole key, with no spaces." });
    expect(checkModelKey("abcdefghij klmnopqrstuvwxyz")).toMatchObject({ ok: false });
  });
});

describe("a Claude subscription token on staging", () => {
  it("names which kind of key is kept", () => {
    expect(keptKindWords("subscription-token")).toBe("A Claude subscription token");
    expect(keptKindWords("api-key")).toBe("A model key");
    // A key kept before kinds were told apart is an API key.
    expect(keptKindWords(undefined)).toBe("A model key");
  });
});

describe("a notice about spending in an Owner's Inbox", () => {
  it("names the workspace and says plainly what happened", () => {
    expect(noticeTitle({ kind: "spending.warning" }, "Research")).toBe("Research: four fifths of the monthly limit is used");
    expect(noticeTitle({ kind: "spending.reached" }, "Research")).toBe("Research: the monthly limit is reached");
  });
});

describe("the notice in an agent's chat when its workspace has no model key", () => {
  it("tells an Owner why the agent will not answer and offers the tab where the key goes", () => {
    const notice = missingKeyNotice({ saved: false }, "Agent", "Staging trial", true);
    expect(notice?.action).toBe("add");
    expect(notice?.text).toMatch(/^Agent cannot answer yet, because Staging trial has no model key\. Add the key .* in the Model center of the workspace's Settings/);
  });

  it("tells a Member whom to ask, with nothing to press", () => {
    const notice = missingKeyNotice({ saved: false }, "Agent", "Staging trial", false);
    expect(notice?.action).toBeNull();
    expect(notice?.text).toMatch(/Only an Owner of Staging trial can add one, in the Model center of its Settings, so ask an Owner\./);
  });

  it("says nothing once a key is saved, or while the key's status is not known", () => {
    expect(missingKeyNotice({ saved: true, savedAt: 1 }, "Agent", "Staging trial", true)).toBeNull();
    expect(missingKeyNotice(undefined, "Agent", "Staging trial", true)).toBeNull();
  });
});
