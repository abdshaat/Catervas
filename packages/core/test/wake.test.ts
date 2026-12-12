import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nextWake, previousWake, wakeTimeOn } from "../src/index.js";

/**
 * When a job wakes up. The times are on the clock of the computer Catervas
 * runs on, so these tests set the zone themselves: Oslo, where the clocks go
 * forward on the last Sunday of March and back on the last Sunday of October.
 */

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Oslo";
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const daily = (time: string) => ({ days: [0, 1, 2, 3, 4, 5, 6], time });

describe("the next wake-up", () => {
  it("is later today when the time has not come yet, and tomorrow once it has passed", () => {
    expect(nextWake(daily("03:00"), new Date(2026, 10, 16, 2, 59))).toEqual(new Date(2026, 10, 16, 3, 0));
    expect(nextWake(daily("03:00"), new Date(2026, 10, 16, 3, 0))).toEqual(new Date(2026, 10, 16, 3, 0));
    expect(nextWake(daily("03:00"), new Date(2026, 10, 16, 3, 0, 1))).toEqual(new Date(2026, 10, 17, 3, 0));
  });

  it("waits for the next chosen day", () => {
    // 16 November 2026 is a Monday. Weekdays only, asked on a Friday evening.
    expect(nextWake({ days: [1, 2, 3, 4, 5], time: "09:00" }, new Date(2026, 10, 20, 18, 0))).toEqual(new Date(2026, 10, 23, 9, 0));
    // Once a week, asked just after it: a whole week on.
    expect(nextWake({ days: [1], time: "09:00" }, new Date(2026, 10, 16, 9, 1))).toEqual(new Date(2026, 10, 23, 9, 0));
  });

  it("is never when no day is chosen", () => {
    expect(nextWake({ days: [], time: "09:00" }, new Date(2026, 10, 16))).toBeNull();
    expect(previousWake({ days: [], time: "09:00" }, new Date(2026, 10, 16))).toBeNull();
  });
});

describe("the last wake-up", () => {
  it("is today once the time has come, and yesterday before it", () => {
    expect(previousWake(daily("03:00"), new Date(2026, 10, 16, 3, 0))).toEqual(new Date(2026, 10, 16, 3, 0));
    expect(previousWake(daily("03:00"), new Date(2026, 10, 16, 9, 0))).toEqual(new Date(2026, 10, 16, 3, 0));
    expect(previousWake(daily("03:00"), new Date(2026, 10, 16, 2, 59, 59))).toEqual(new Date(2026, 10, 15, 3, 0));
  });

  it("goes back to the last chosen day", () => {
    // Weekdays only, asked on a Sunday: Friday's.
    expect(previousWake({ days: [1, 2, 3, 4, 5], time: "09:00" }, new Date(2026, 10, 22, 12, 0))).toEqual(new Date(2026, 10, 20, 9, 0));
    // Once a week, asked just before it: last week's.
    expect(previousWake({ days: [1], time: "09:00" }, new Date(2026, 10, 16, 8, 59))).toEqual(new Date(2026, 10, 9, 9, 0));
  });
});

describe("the days the clocks change", () => {
  it("wakes at 03:00 on the day that has no 02:30", () => {
    // 29 March 2026: 02:00 becomes 03:00 in Oslo.
    const wake = wakeTimeOn("02:30", 2026, 2, 29);
    expect([wake.getHours(), wake.getMinutes()]).toEqual([3, 0]);
    expect(wake.getDate()).toBe(29);
    // An hour and a half after 01:30, by the clock; half an hour, in fact.
    expect(wake.getTime() - new Date(2026, 2, 29, 1, 30).getTime()).toBe(30 * 60_000);
    expect(nextWake(daily("02:30"), new Date(2026, 2, 29, 1, 0))).toEqual(wake);
    expect(previousWake(daily("02:30"), new Date(2026, 2, 29, 4, 0))).toEqual(wake);
    // The days on either side are as usual.
    expect(wakeTimeOn("02:30", 2026, 2, 28).getHours()).toBe(2);
    expect(wakeTimeOn("02:30", 2026, 2, 30).getMinutes()).toBe(30);
  });

  it("wakes once on the day that has 02:30 twice", () => {
    // 25 October 2026: 03:00 becomes 02:00 again.
    const first = wakeTimeOn("02:30", 2026, 9, 25);
    expect([first.getHours(), first.getMinutes()]).toEqual([2, 30]);
    // An hour later it is 02:30 again, and the next wake-up is tomorrow's.
    const again = new Date(first.getTime() + 3_600_000);
    expect([again.getHours(), again.getMinutes()]).toEqual([2, 30]);
    expect(nextWake(daily("02:30"), again)!.getDate()).toBe(26);
    expect(previousWake(daily("02:30"), again)).toEqual(first);
  });

  it("keeps 07:00 at 07:00 across both changes", () => {
    for (const [month, day] of [[2, 28], [2, 29], [2, 30], [9, 24], [9, 25], [9, 26]] as const) {
      const wake = wakeTimeOn("07:00", 2026, month, day);
      expect([wake.getDate(), wake.getHours(), wake.getMinutes()]).toEqual([day, 7, 0]);
    }
  });
});

describe("a job that wakes every few minutes", () => {
  const every = (minutes: number, days = [0, 1, 2, 3, 4, 5, 6]) => ({ days, time: "07:00", everyMinutes: minutes });

  it("wakes on the marks counted from midnight, whatever its time says", () => {
    expect(nextWake(every(5), new Date(2026, 10, 16, 10, 2, 30))).toEqual(new Date(2026, 10, 16, 10, 5));
    expect(nextWake(every(5), new Date(2026, 10, 16, 10, 5))).toEqual(new Date(2026, 10, 16, 10, 5));
    expect(previousWake(every(5), new Date(2026, 10, 16, 10, 7))).toEqual(new Date(2026, 10, 16, 10, 5));
    expect(previousWake(every(15), new Date(2026, 10, 16, 0, 14))).toEqual(new Date(2026, 10, 16, 0, 0));
  });

  it("goes on to the next chosen day after the day's last mark", () => {
    // 16 November 2026 is a Monday. Every 7 minutes: the day's last mark is 23:55.
    expect(nextWake(every(7), new Date(2026, 10, 16, 23, 56))).toEqual(new Date(2026, 10, 17, 0, 0));
    // Weekdays only, asked on a Saturday: the last mark on Friday, and midnight on Monday.
    expect(previousWake(every(30, [1, 2, 3, 4, 5]), new Date(2026, 10, 21, 12, 0))).toEqual(new Date(2026, 10, 20, 23, 30));
    expect(nextWake(every(30, [1, 2, 3, 4, 5]), new Date(2026, 10, 21, 12, 0))).toEqual(new Date(2026, 10, 23, 0, 0));
  });
});
