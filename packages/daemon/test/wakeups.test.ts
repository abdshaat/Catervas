import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startDaemon } from "../src/index.js";
import { Store } from "../src/store.js";
import { TimerWakeups } from "../src/wakeups.js";
import { tempHome } from "./helpers.js";

let home: string | null = null;
const open: { close(): void }[] = [];

afterEach(() => {
  for (const each of open.splice(0)) each.close();
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

function store(): Store {
  home ??= tempHome();
  const made = new Store(path.join(home, "catervas.db"));
  open.push(made);
  return made;
}

const until = async (check: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

describe("wake-ups kept in a table", () => {
  it("goes off once for each key, soonest first, and a key asked for again moves", async () => {
    const db = store();
    const woken: string[] = [];
    const wakeups = new TimerWakeups(db, "test", (key) => woken.push(key));
    open.push(wakeups);
    wakeups.start();
    const now = Date.now();
    wakeups.set("b", now + 60);
    wakeups.set("a", now + 30);
    wakeups.set("c", now + 10_000);
    wakeups.set("c", now + 90);
    await until(() => woken.length === 3);
    expect(woken).toEqual(["a", "b", "c"]);
    expect(wakeups.keys()).toEqual([]);
  });

  it("forgets a key that is cleared", async () => {
    const db = store();
    const woken: string[] = [];
    const wakeups = new TimerWakeups(db, "test", (key) => woken.push(key));
    open.push(wakeups);
    wakeups.start();
    wakeups.set("gone", Date.now() + 20);
    wakeups.set("kept", Date.now() + 60);
    wakeups.clear("gone");
    expect(wakeups.has("gone")).toBe(false);
    await until(() => woken.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(woken).toEqual(["kept"]);
  });

  it("keeps what was asked for when the memory is cleared, and what has come due goes off at once", async () => {
    const db = store();
    const first = new TimerWakeups(db, "test", () => undefined);
    first.set("late", Date.now() - 1000);
    first.set("later", Date.now() + 40);
    first.close();
    // Another scope's wake-ups are its own.
    new TimerWakeups(db, "other", () => undefined).set("theirs", Date.now() - 1000);
    const woken: string[] = [];
    const second = new TimerWakeups(db, "test", (key) => woken.push(key));
    open.push(second);
    expect(second.keys()).toEqual(["late", "later"]);
    second.start();
    await until(() => woken.length === 2);
    expect(woken).toEqual(["late", "later"]);
    expect(db.wakeups("other").map((row) => row.key)).toEqual(["theirs"]);
  });

  it("may be asked for again under the same key while it goes off", async () => {
    const db = store();
    let count = 0;
    const wakeups: TimerWakeups = new TimerWakeups(db, "test", (key) => {
      count += 1;
      if (count < 3) wakeups.set(key, Date.now() + 10);
    });
    open.push(wakeups);
    wakeups.start();
    wakeups.set("again", Date.now());
    await until(() => count === 3);
    expect(wakeups.keys()).toEqual([]);
  });

  it("goes off at the time its timer was set for even when the asker's clock stands still", async () => {
    const db = store();
    const stopped = Date.now();
    const woken: string[] = [];
    const wakeups = new TimerWakeups(db, "test", (key) => woken.push(key), () => stopped);
    open.push(wakeups);
    wakeups.start();
    wakeups.set("soon", stopped + 30);
    await until(() => woken.length === 1);
  });
});

describe("the notices and the job scheduler", () => {
  it("keep when they next look at the clock in the table, and the notices set none while none waits", async () => {
    home = tempHome();
    const started = Date.now();
    const daemon = await startDaemon({ home, port: 0 });
    await daemon.close();
    const db = store();
    expect(db.wakeups("notices")).toEqual([]);
    expect(db.wakeups("jobs").map((row) => row.key)).toEqual(["tick"]);
    expect(db.wakeups("jobs")[0]!.at).toBeGreaterThan(started);
  });
});
