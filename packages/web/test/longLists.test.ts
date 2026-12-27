import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceThread } from "@catervas/daemon";
import { watchNear } from "../src/nearScreen.js";
import { FIRST_CARDS, SettledView } from "../src/Settled.js";
import { store } from "../src/store.js";
import { dayLabel, settledAt, settledByDay, type SettledDay } from "../src/threadsLogic.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

  it("groups any threads as the words of their days did, one thread at a time", () => {
    /** How the days were made before: the words written for every thread, and compared. */
    const before = (list: WorkspaceThread[], now: number) => {
      const days: SettledDay[] = [];
      for (const thread of list.filter((each) => each.state.settled).sort((a, b) => settledAt(b) - settledAt(a))) {
        const label = dayLabel(settledAt(thread), now);
        const last = days[days.length - 1];
        if (last && last.label === label) last.threads.push(thread);
        else days.push({ label, threads: [thread] });
      }
      return days;
    };
    let seed = 1;
    const below = (most: number) => (seed = (seed * 48271) % 2147483647) % most;
    for (let round = 0; round < 200; round++) {
      const now = NOW - below(400 * 24) * HOUR;
      const list = Array.from({ length: below(40) }, () => {
        const thread = settled(below(3) === 0 ? below(800 * 24) : below(72));
        return below(6) === 0 ? { ...thread, state: { settled: false } as never } : thread;
      });
      expect(settledByDay(list, now)).toEqual(before(list, now));
    }
  });
});

describe("the cards of Settled that wait for the person to come near", () => {
  it("are drawn whole at once in a browser that cannot say what is near", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const draw = vi.fn();
    watchNear(() => null)({} as Element, draw)();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("are drawn when the browser says that they are near, and forgotten once they are gone", () => {
    let say: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => {};
    const watched = new Set<Element>();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(heard: typeof say) {
        say = heard;
      }
      observe = (card: Element) => void watched.add(card);
      unobserve = (card: Element) => void watched.delete(card);
    });
    const [near, far] = [{} as Element, {} as Element];
    const [drawNear, drawFar] = [vi.fn(), vi.fn()];
    const whenNear = watchNear(() => null);
    whenNear(near, drawNear);
    const forget = whenNear(far, drawFar);
    say([{ target: near, isIntersecting: true }, { target: far, isIntersecting: false }]);
    expect(drawNear).toHaveBeenCalledTimes(1);
    expect(drawFar).not.toHaveBeenCalled();
    forget();
    expect([...watched]).toEqual([near]);
  });
});
