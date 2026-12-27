import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grouped } from "../src/index.js";

describe("changes that come close together", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("are told at once for the first, and once more for all that follow", () => {
    let value = 0;
    const told: number[] = [];
    const tell = grouped(() => told.push(value), 100);
    for (value = 1; value <= 50; value += 1) tell();
    expect(told).toEqual([1]);
    value = 50;
    vi.advanceTimersByTime(99);
    expect(told).toEqual([1]);
    vi.advanceTimersByTime(1);
    expect(told).toEqual([1, 50]);
    vi.advanceTimersByTime(10_000);
    expect(told).toEqual([1, 50]);
  });

  it("never wait longer than the time given, however many keep coming, and the last is always told", () => {
    let change = 0;
    const told: { change: number; at: number }[] = [];
    const tell = grouped(() => told.push({ change, at: performance.now() }), 100);
    const made: number[] = [];
    for (let i = 0; i < 1000; i += 1) {
      vi.advanceTimersByTime((i * 7919) % 23);
      change = i;
      made.push(performance.now());
      tell();
    }
    vi.advanceTimersByTime(100);
    expect(told.at(-1)!.change).toBe(999);
    for (const [i, at] of made.entries()) expect(told.find((each) => each.change >= i)!.at - at).toBeLessThanOrEqual(100);
    for (const [i, each] of told.entries()) if (i > 0) expect(each.at - told[i - 1]!.at).toBeGreaterThanOrEqual(100);
  });

  it("are told at once again after a quiet time, and not at all after the end", () => {
    let told = 0;
    const tell = grouped(() => (told += 1), 100);
    tell();
    vi.advanceTimersByTime(100);
    tell();
    expect(told).toBe(2);
    tell();
    tell.cancel();
    vi.advanceTimersByTime(1000);
    expect(told).toBe(2);
  });

  it("can be told now, without a second telling after", () => {
    let told = 0;
    const tell = grouped(() => (told += 1), 100);
    tell.flush();
    expect(told).toBe(0);
    tell();
    tell();
    expect(told).toBe(1);
    tell.flush();
    expect(told).toBe(2);
    vi.advanceTimersByTime(1000);
    expect(told).toBe(2);
  });

  it("go on being told after one telling failed", () => {
    let told = 0;
    const tell = grouped(() => {
      told += 1;
      if (told === 1) throw new Error("once");
    }, 100);
    expect(tell).toThrow("once");
    tell();
    vi.advanceTimersByTime(100);
    expect(told).toBe(2);
  });
});
