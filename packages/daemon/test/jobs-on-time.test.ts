import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildWorkflow, type Workflow } from "@catervas/core";
import { JobRunner, type JobHost } from "../src/job-runs.js";
import { Store } from "../src/store.js";
import type { WakeupsFor } from "../src/wakeups.js";

/**
 * A job starts at the moment it is due. The scheduler looks at the clock every 30 seconds, which alone starts a job up to
 * 30 seconds late, so it looks once more at the moment the next job is due.
 */

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Oslo";
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const open: { close(): void }[] = [];
afterEach(() => {
  for (const each of open.splice(0).reverse()) each.close();
});

type When = { days?: number[]; time?: string; everyMinutes?: number };
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

function workflow(id: string, when: When): Workflow {
  let made = 0;
  return buildWorkflow(
    {
      name: `Job ${id}`,
      schedule: { days: when.days ?? EVERY_DAY, time: when.time ?? "00:00", ...(when.everyMinutes && { everyMinutes: when.everyMinutes }) },
      steps: [{ key: "a", kind: "code", title: "Check", instructions: "true" }],
    } as never,
    { id, x: 0, y: 0, runnerId: null },
    (prefix: string) => `${prefix}_${++made}`,
  );
}

/** A scheduler with a clock of its own. `now` moves only as `pass` says, from one wake-up kept to the next. */
function scheduler(start: number, options: { everyThirtySecondsOnly?: boolean; agent?: boolean; lookTakes?: number } = {}) {
  const store = new Store(":memory:");
  (store as unknown as { db: { exec(sql: string): void } }).db.exec("PRAGMA foreign_keys = OFF");
  const clock = { at: start };
  const kept = new Map<string, number>();
  let wake: (key: string) => void = () => undefined;
  const wakeups: WakeupsFor = (_scope, onWake) => {
    wake = onWake;
    return {
      set: (key, at) => {
        // The scheduler as it was: once its next look is kept, nothing moves it.
        if (options.everyThirtySecondsOnly && key === "tick" && kept.has(key)) return;
        kept.set(key, at);
      },
      clear: (key) => void kept.delete(key),
      has: (key) => kept.has(key),
      keys: () => [...kept.keys()],
      start: () => undefined,
      close: () => kept.clear(),
    };
  };
  const host = {
    agent: () => {
      clock.at += options.lookTakes ?? 0;
      return options.agent === false ? null : { state: "stopped", spec: { name: "A", harness: { id: "fake" } } };
    },
    members: () => [],
    efforts: () => null,
    busy: () => [],
    runCode: async () => ({ code: 0, output: "" }),
  } as unknown as JobHost;
  const runner = new JobRunner(store, host, { now: () => clock.at, wakeups, limits: { history: 10_000 } });
  open.push(store, runner);
  let looks = 0;
  const pass = async (until: number) => {
    for (;;) {
      const next = [...kept].sort((a, b) => a[1] - b[1])[0];
      if (!next || next[1] > until) break;
      clock.at = Math.max(clock.at, next[1]);
      kept.delete(next[0]);
      if (next[0] === "tick") looks += 1;
      wake(next[0]);
      while (store.activeRuns().length > 0) await new Promise((resolve) => setImmediate(resolve));
    }
    clock.at = Math.max(clock.at, until);
  };
  return {
    store,
    runner,
    clock,
    pass,
    looks: () => looks,
    add: (id: string, when: When, enabled = true) => {
      store.insertJob({ id, ownerId: "owner", owner: { agentId: "ag" }, workflow: workflow(id, when), effort: "low", enabled, now: clock.at });
      runner.refresh();
    },
    change: (id: string, when: When) => {
      store.updateJob(id, { workflow: workflow(id, when) }, clock.at);
      runner.refresh();
    },
    remove: (id: string) => {
      store.deleteJob(id, clock.at);
      runner.refresh();
    },
    /** Every run, oldest first: when it was due, how it ended, and how long after its due time it was made. */
    runs: (id: string) =>
      store
        .runsOfJob(id, 10_000)
        .reverse()
        .map((run) => ({ due: new Date(run.dueAt!).toISOString(), state: run.state, trigger: run.trigger, late: run.createdAt - run.dueAt! })),
  };
}

const at = (words: string) => new Date(words).getTime();

describe("a job starts when it is due", () => {
  it("does not wait for the next look every 30 seconds", async () => {
    const jobs = scheduler(at("2026-12-10T09:59:58.300"));
    jobs.add("a", { time: "10:00" });
    jobs.add("b", { time: "10:00" });
    jobs.add("c", { time: "10:01" });
    jobs.runner.boot();
    await jobs.pass(at("2026-12-10T12:00:00"));
    for (const id of ["a", "b", "c"]) expect(jobs.runs(id)).toMatchObject([{ state: "done", trigger: "schedule", late: 0 }]);
  });

  it("starts with the timers of this computer too", async () => {
    const store = new Store(":memory:");
    (store as unknown as { db: { exec(sql: string): void } }).db.exec("PRAGMA foreign_keys = OFF");
    const offset = at("2026-12-10T09:59:59.600") - Date.now();
    const now = () => Date.now() + offset;
    let began = 0;
    const host = {
      agent: () => ({ state: "stopped", spec: { name: "A", harness: { id: "fake" } } }),
      efforts: () => null,
      busy: () => [],
      runCode: async () => ((began = now()), { code: 0, output: "" }),
    } as unknown as JobHost;
    const runner = new JobRunner(store, host, { now });
    open.push(store, runner);
    store.insertJob({ id: "a", ownerId: "owner", owner: { agentId: "ag" }, workflow: workflow("a", { time: "10:00" }), effort: "low", enabled: true, now: now() });
    runner.boot();
    for (let tries = 0; began === 0 && tries < 500; tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(began).toBeGreaterThanOrEqual(at("2026-12-10T10:00:00"));
    // It was up to 30 seconds. A slow test computer still stays far below that.
    expect(began).toBeLessThan(at("2026-12-10T10:00:05"));
  });

  it("does not miss a job that comes due while the scheduler still acts on another", async () => {
    const jobs = scheduler(at("2026-12-10T09:58:30"), { lookTakes: 5 });
    jobs.add("before", { time: "09:59" });
    jobs.add("during", { time: "10:00" });
    jobs.clock.at = at("2026-12-10T09:59:59.998");
    jobs.runner.boot();
    await jobs.pass(at("2026-12-10T10:10:00"));
    expect(jobs.runs("before")).toHaveLength(1);
    expect(jobs.runs("during")).toHaveLength(1);
    expect(jobs.runs("during")[0]!.late).toBeLessThan(100);
  });

  it("follows a job that is made, changed, switched or deleted while the scheduler waits", async () => {
    const jobs = scheduler(at("2026-12-10T09:59:35"));
    jobs.add("off", { time: "10:00" }, false);
    jobs.add("changed", { time: "18:00" });
    jobs.add("paused", { time: "10:00" });
    jobs.add("deleted", { time: "10:00" });
    jobs.runner.boot();
    await jobs.pass(at("2026-12-10T09:59:50"));
    jobs.add("made", { time: "10:00" });
    jobs.runner.setEnabled("off", true);
    jobs.runner.setEnabled("paused", false);
    jobs.change("changed", { time: "10:00" });
    jobs.remove("deleted");
    await jobs.pass(at("2026-12-10T12:00:00"));
    for (const id of ["made", "off", "changed"]) expect(jobs.runs(id)).toMatchObject([{ state: "done", late: 0 }]);
    for (const id of ["paused", "deleted"]) expect(jobs.runs(id)).toEqual([]);
  });
});

describe("the look every 30 seconds stays", () => {
  it("adds at most one look for each minute in which a job is due, also when the job cannot start", async () => {
    const jobs = scheduler(at("2026-12-10T09:00:12"), { agent: false });
    jobs.add("a", { everyMinutes: 1 });
    jobs.add("b", { everyMinutes: 1 });
    jobs.runner.boot();
    await jobs.pass(at("2026-12-10T10:00:12"));
    expect(jobs.runs("a")).toHaveLength(60);
    expect(jobs.runs("a").every((run) => run.state === "skipped" && run.late === 0)).toBe(true);
    expect(jobs.looks()).toBeLessThanOrEqual(180);
  });

  it("is all there is when the next job is far away", async () => {
    const jobs = scheduler(at("2026-12-10T09:00:12"));
    jobs.add("a", { days: [new Date(at("2026-12-09T09:00:00")).getDay()], time: "09:00" });
    jobs.runner.boot();
    await jobs.pass(at("2026-12-10T10:00:12"));
    expect(jobs.looks()).toBe(120);
  });

  it("still looks every 30 seconds when a job is made after the clock was set back", async () => {
    const jobs = scheduler(at("2026-12-10T10:00:10"));
    jobs.add("far", { time: "03:00" });
    jobs.runner.boot();
    await jobs.pass(at("2026-12-10T10:01:15"));
    jobs.clock.at = at("2026-12-10T09:01:20");
    jobs.add("a", { everyMinutes: 5 });
    const before = jobs.looks();
    await jobs.pass(at("2026-12-10T09:31:10"));
    expect(jobs.runs("a").map((run) => [run.due.slice(11, 16), run.late])).toEqual(["08:05", "08:10", "08:15", "08:20", "08:25", "08:30"].map((due) => [due, 0]));
    expect(jobs.looks() - before).toBeGreaterThanOrEqual(59);
  });

  it("does not start a job twice when the clock is set back, and not at all after the end", async () => {
    const jobs = scheduler(at("2026-12-10T09:59:50"));
    jobs.add("a", { time: "10:00" });
    jobs.runner.boot();
    await jobs.pass(at("2026-12-10T10:00:05"));
    jobs.clock.at = at("2026-12-10T09:58:00");
    await jobs.pass(at("2026-12-10T10:20:00"));
    expect(jobs.runs("a")).toHaveLength(1);
    jobs.runner.close();
    jobs.runner.refresh();
    await jobs.pass(at("2026-12-12T10:20:00"));
    expect(jobs.runs("a")).toHaveLength(1);
  });
});

/** The same row of numbers for the same seed, so that a failure can be repeated. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

describe("the runs are the same as with a look every 30 seconds alone", () => {
  // The night the clocks go forward, the night they go back, and an ordinary one.
  it.each(["2026-03-29T00:00:00", "2026-10-25T00:00:00", "2026-12-10T00:00:00"])("on many random schedules from %s", async (night) => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const pick = random(seed * 7919);
      const start = at(night) + pick(60_000);
      const when = (): When => (pick(2) === 0 ? { time: `0${pick(5)}:${String(pick(60)).padStart(2, "0")}` } : { everyMinutes: [1, 5, 10, 15, 30, 60, 120, 360][pick(8)]! });
      const first = [when(), when(), when()];
      // Changes come in the second half of a minute, when both ways have looked at everything that was due.
      const changes = Array.from({ length: 6 }, () => ({
        at: at(night) + (1 + pick(230)) * 60_000 + 31_000 + pick(28_000),
        id: `j${pick(3)}`,
        kind: pick(3),
        when: when(),
      })).sort((a, b) => a.at - b.at);
      const both = [];
      for (const everyThirtySecondsOnly of [true, false]) {
        const jobs = scheduler(start, { everyThirtySecondsOnly });
        first.forEach((each, i) => jobs.add(`j${i}`, each));
        jobs.runner.boot();
        for (const change of changes) {
          await jobs.pass(change.at);
          if (change.kind === 0) jobs.change(change.id, change.when);
          else jobs.runner.setEnabled(change.id, change.kind === 1);
        }
        await jobs.pass(at(night) + 5 * 3_600_000 + 31_000);
        both.push(first.map((_, i) => jobs.runs(`j${i}`)));
      }
      const [before, after] = both as [ReturnType<ReturnType<typeof scheduler>["runs"]>[], ReturnType<ReturnType<typeof scheduler>["runs"]>[]];
      const same = (all: typeof before) => all.map((runs) => runs.map(({ due, state, trigger }) => ({ due, state, trigger })));
      expect(same(after), `seed ${seed}`).toEqual(same(before));
      expect(before.flat().length, `seed ${seed}`).toBeGreaterThan(0);
      for (const runs of after) {
        expect(new Set(runs.map((run) => run.due)).size, `seed ${seed}`).toBe(runs.length);
        expect(runs.filter((run) => run.late !== 0), `seed ${seed}`).toEqual([]);
      }
    }
  });
});
