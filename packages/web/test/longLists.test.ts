import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceThread } from "@catervas/daemon";
import { CommandBar } from "../src/CommandBar.js";
import { itemHits } from "../src/itemSearch.js";
import { FIRST_CARDS, SettledView } from "../src/Settled.js";
import { store } from "../src/store.js";
import { dayLabel, settledByDay } from "../src/threadsLogic.js";
import type { WorkspaceItemSummary } from "../src/workspaceItems.js";

// The theme is read in a browser only.
vi.mock("../src/theme.js", async (original) => ({ ...(await original<typeof import("../src/theme.js")>()), useThemeChoice: () => "light" }));

afterEach(() => {
  vi.restoreAllMocks();
});

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 24, 12).getTime();
/** A settled thread, `at` hours ago. */
const settled = (at: number): WorkspaceThread =>
  ({
    agentId: "ag_1",
    agentName: "Fern",
    sessionId: `ses_${at}`,
    title: `Thread number ${at}.`,
    state: { settled: true },
    requests: [{ id: `r${at}`, words: `Words of ${at}`, state: "settled", result: "Done.", createdAt: NOW - at * HOUR, endedAt: NOW - at * HOUR }],
    otherPullRequests: [],
    lastActiveAt: NOW - at * HOUR,
  }) as unknown as WorkspaceThread;
const threads = Array.from({ length: 300 }, (_, at) => settled(at));
const count = (text: string, part: string) => text.split(part).length - 1;

describe("Settled with many threads", () => {
  const drawn = (list: WorkspaceThread[]) => {
    vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), threads: { g1: list } });
    return renderToStaticMarkup(createElement(SettledView, { group: { id: "g1", name: "Client" } as never }));
  };

  it("draws the whole cards of the first threads only, and a place with its title for each other one", () => {
    const html = drawn(threads);
    expect(count(html, '<li class="panel')).toBe(300);
    expect(count(html, 'aria-label="Requests"')).toBe(FIRST_CARDS);
    // The title of every thread is on the page, so the browser's find in page and a screen reader meet it.
    for (const at of [0, 150, 299]) expect(html).toContain(`Thread number ${at}.`);
  });

  it("draws a short list whole", () => {
    expect(count(drawn(threads.slice(0, 5)), 'aria-label="Requests"')).toBe(5);
  });

  it("writes the name of a day once, and not once for each thread", () => {
    const words = vi.spyOn(Date.prototype, "toLocaleDateString");
    const days = settledByDay(threads, NOW);
    expect(words.mock.calls.length).toBeLessThanOrEqual(days.length);
    words.mockRestore();
    // The groups stay what they were: each thread under the name of its own day, in order.
    expect(days.flatMap((day) => day.threads)).toEqual(threads);
    for (const day of days) for (const thread of day.threads) expect(dayLabel(thread.lastActiveAt, NOW)).toBe(day.label);
    expect(new Set(days.map((day) => day.label)).size).toBe(days.length);
  });
});

describe("the command bar with many pages", () => {
  const page = (at: number, parentId: string | null = null): WorkspaceItemSummary =>
    ({ id: `p${at}`, kind: "page", name: `Page ${at}`, parentId, path: `Page ${at}`, emoji: null, position: at, createdAt: 0, updatedAt: 0, updatedBy: null }) as WorkspaceItemSummary;

  it("lists nothing while it is closed, and everything when it opens", () => {
    const group = { id: "g1", name: "Client", items: Array.from({ length: 50 }, (_, at) => page(at)) };
    vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), groups: [group], selectedGroupId: "g1", page: "groups" } as never);
    const bar = (open: boolean) => renderToStaticMarkup(createElement(CommandBar, { open, onClose: () => {} }));
    expect(count(bar(false), 'role="option"')).toBe(0);
    expect(bar(false)).toContain("<dialog");
    expect(count(bar(true), "Page 4")).toBeGreaterThan(0);
  });

  it("reads each page a few times to say where the pages are, and not once for each other page", () => {
    let read = 0;
    const items = Array.from({ length: 200 }, (_, at) => {
      const { kind, ...rest } = page(at, at > 0 && at % 10 === 0 ? `p${at - 10}` : null);
      return Object.defineProperty(rest, "kind", { enumerable: true, get: () => (read++, kind) }) as WorkspaceItemSummary;
    });
    const hits = itemHits("Client", items);
    expect(read).toBeLessThan(items.length * 10);
    expect(hits[30]!.where).toBe("Client › Page 0 › Page 10 › Page 20");
  });
});
