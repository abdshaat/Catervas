import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calmMarks } from "../src/calmMarks";

/**
 * The marks that move as long as an agent works, such as the dot beside its name. A browser draws the page again for
 * each step of an animation, 60 times a second or more, for as long as the agent works. These tests use stand-ins with
 * the few parts of the browser's animations that the clock needs.
 */
class Moves {
  playState = "running";
  constructor(
    public currentTime: number | null,
    private readonly iterations = Infinity,
    readonly animationName = "side-beat",
  ) {}
  effect = { getTiming: () => ({ iterations: this.iterations }) };
  pause = vi.fn(() => {
    this.playState = "paused";
  });
  /** What the browser does when the element goes away. */
  goes() {
    this.playState = "idle";
    this.currentTime = null;
  }
}

let page: EventTarget & { hidden: boolean };
const ends = (...animations: Moves[]) => page.dispatchEvent(Object.assign(new Event("animationiteration"), { animations }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  page = Object.assign(new EventTarget(), { hidden: false });
  // The element that the event is about gives its animations.
  const listen = page.addEventListener.bind(page);
  page.addEventListener = (name: string, hear: unknown) =>
    listen(name, (event) => {
      const { animations } = event as unknown as { animations: Moves[] };
      (hear as (event: unknown) => void)({ target: { getAnimations: () => animations } });
    });
  calmMarks(page as unknown as Document);
});
afterEach(() => void vi.useRealTimers());

describe("the marks that move without an end", () => {
  it("move ten times a second after their first round, at the speed and from the place that they had", () => {
    const dot = new Moves(1_600);
    ends(dot);
    expect(dot.pause).toHaveBeenCalledTimes(1);
    const seen: number[] = [];
    for (let at = 0; at < 10; at++) {
      vi.advanceTimersByTime(100);
      seen.push(dot.currentTime!);
    }
    expect(seen).toEqual([1_700, 1_800, 1_900, 2_000, 2_100, 2_200, 2_300, 2_400, 2_500, 2_600]);
  });

  it("move at the same moments, so that the page is drawn one time for all of them", () => {
    const dot = new Moves(1_600);
    ends(dot);
    vi.advanceTimersByTime(130);
    const ring = new Moves(1_000);
    ends(ring);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(70);
    expect([dot.currentTime, ring.currentTime]).toEqual([1_800, 1_070]);
  });

  it("are left alone when they end by themselves", () => {
    const entrance = new Moves(100, 3);
    ends(entrance);
    expect(entrance.pause).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leave Cato alone, who breathes without work for the page", () => {
    const cato = new Moves(3_600, Infinity, "cato-breathe");
    ends(cato);
    expect(cato.pause).not.toHaveBeenCalled();
  });

  it("are all looked at before the first one moves, because each look after a move makes the browser work out the styles", () => {
    const order: string[] = [];
    const watched = [1, 2].map(() => {
      const mark = new Moves(1_600);
      let [state, time] = ["running", 1_600];
      Object.defineProperty(mark, "playState", { get: () => (order.push("look"), state), set: (to) => (state = to) });
      Object.defineProperty(mark, "currentTime", { get: () => time, set: (to) => (order.push("move"), (time = to)) });
      return mark;
    });
    ends(...watched);
    order.length = 0;
    vi.advanceTimersByTime(100);
    expect(order).toEqual(["look", "look", "move", "move"]);
  });

  it("are let go when their element goes, and the clock stops with the last one", () => {
    const dot = new Moves(1_600);
    const ring = new Moves(1_600);
    ends(dot, ring);
    dot.goes();
    vi.advanceTimersByTime(100);
    expect(dot.currentTime).toBeNull();
    expect(ring.currentTime).toBe(1_700);
    ring.goes();
    vi.advanceTimersByTime(100);
    expect(vi.getTimerCount()).toBe(0);
    const next = new Moves(500);
    ends(next);
    vi.advanceTimersByTime(100);
    expect(next.currentTime).toBe(600);
  });

  it("rest while nobody sees the page, and go on at the correct place", () => {
    const dot = new Moves(1_600);
    ends(dot);
    page.hidden = true;
    vi.advanceTimersByTime(5_000);
    expect(dot.currentTime).toBe(1_600);
    page.hidden = false;
    vi.advanceTimersByTime(100);
    expect(dot.currentTime).toBe(6_700);
  });

  it("are not held two times", () => {
    const dot = new Moves(1_600);
    ends(dot);
    ends(dot);
    expect(dot.pause).toHaveBeenCalledTimes(1);
  });
});
