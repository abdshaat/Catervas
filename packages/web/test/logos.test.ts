import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { COLOURED_LOGOS, LOGOS } from "../src/logos.js";

// The names of the ready-made connectors, read from the daemon's list.
const catalog = fs.readFileSync(new URL("../../daemon/src/catalog.ts", import.meta.url), "utf8");
const names = [...catalog.matchAll(/(?:entry|open|program)\(\s*"[^"]+",\s*"([^"]+)"/g)].map((match) => match[1]!);

/**
 * Connectors added before 2026-11-16, when the rule that every connector comes
 * with its logo was set. Simple Icons has no mark for these, so their cards show
 * the service's initial. A name leaves this list when its logo is added.
 */
const SHOWN_WITH_AN_INITIAL = new Set([
  "otter", "motherduck",
  "plaid", "mercury", "incident-io", "amplitude", "launchdarkly",
  "hex", "semgrep", "jam", "attio", "gong", "klaviyo",
  "pipedream", "deepwiki", "markitdown",
]);

/**
 * Connectors added since that day without a mark, each at the owner's word. Simple Icons has none for them and their
 * brand terms do not let the mark be shown, so their cards show the service's initial too.
 */
const ADDED_WITHOUT_A_MARK = new Set([
  // The owner asked for Harvest on 2026-11-26, for the Accounting ecosystem.
  "harvest",
]);

describe("the logos of the ready-made connectors", () => {
  it("are read from the list of connectors", () => {
    expect(names.length).toBeGreaterThan(100);
  });

  it("are there for every connector added since the rule was set", () => {
    const without = names.filter((name) => !LOGOS[name] && !COLOURED_LOGOS[name] && !SHOWN_WITH_AN_INITIAL.has(name) && !ADDED_WITHOUT_A_MARK.has(name));
    expect(without).toEqual([]);
  });

  it("are each one outline in a square of 24 by 24", () => {
    for (const name of names) {
      const outline = LOGOS[name];
      if (outline) expect(outline, name).toMatch(/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/);
    }
  });

  it("are not kept for a connector that no longer shows an initial", () => {
    for (const name of SHOWN_WITH_AN_INITIAL) {
      expect(LOGOS[name] ?? COLOURED_LOGOS[name], `${name} has a logo now; take it off the list`).toBeUndefined();
      expect(names, `${name} is no longer a connector; take it off the list`).toContain(name);
    }
  });
});
