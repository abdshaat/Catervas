import { describe, expect, it } from "vitest";
import type { WorkspaceSpending } from "@catervas/daemon";
import { dollars, monthName, spendingWords } from "../src/MonthSpending";

const spending = (...usd: number[]): WorkspaceSpending => ({ month: "2026-12", months: usd.map((each, at) => ({ month: `2026-${12 - at}`, usd: each, agents: [] })) });

describe("a workspace's model use, in words", () => {
  it("writes an amount as an invoice does, and a month in full", () => {
    expect(dollars(4.125)).toBe("$4.13");
    expect(dollars(0)).toBe("$0.00");
    expect(dollars(0.004)).toBe("under $0.01");
    expect(monthName("2026-12")).toMatch(/2026/);
  });

  it("says that the amount is an estimate, because a person with a subscription pays no such bill", () => {
    expect(spendingWords(spending(3.03))).toBe("$3.03 model use this month (estimate)");
  });

  it("says nothing before the first model use, and keeps the months before in reach", () => {
    expect(spendingWords(spending(0))).toBeNull();
    expect(spendingWords(spending(0, 2.5))).toBe("$0.00 model use this month (estimate)");
  });
});
