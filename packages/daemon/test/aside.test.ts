import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { Aside, NoModule, TooMany, TooMuch } from "../src/aside.js";
import { askedBy } from "../src/asker.js";

/* Work beside Catervas, such as the rules of Tailwind and the file of a page, must not stop or end Catervas. */

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-aside-"));
const module = pathToFileURL(path.join(folder, "work.mjs"));
fs.writeFileSync(
  module,
  `export function work(kind, size) {
    if (kind === "fault") throw new Error("not this one");
    if (kind === "endless") for (;;);
    if (kind === "memory") { const all = []; for (;;) all.push(new Array(1000).fill(all.length)); }
    if (kind === "surroundings") return Object.keys(process.env).filter((name) => name !== "SystemRoot").join();
    return new Uint8Array(size);
  }`,
);
afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

const beside = (more = {}) => new Aside({ module, work: "work", ms: 5_000, memory: 64, most: 1_000, waiting: 2, ...more });

describe("work beside Catervas", () => {
  it("gives its answer, or its own fault, and goes on", async () => {
    const aside = beside();
    expect(new Uint8Array(await aside.run<Uint8Array>(() => ["bytes", 3]))).toEqual(new Uint8Array(3));
    await expect(aside.run(() => ["fault"])).rejects.toThrow("not this one");
    expect((await aside.run<Uint8Array>(() => ["bytes", 4])).length).toBe(4);
    expect((await beside({ once: true }).run<Uint8Array>(() => ["bytes", 5])).length).toBe(5);
  });

  it("ends when it takes too much time or memory, or gives too much, and starts again for the next", async () => {
    const aside = beside({ ms: 3_000 });
    for (const kind of ["endless", "memory"]) await expect(aside.run(() => [kind])).rejects.toBeInstanceOf(TooMuch);
    await expect(aside.run(() => ["bytes", 1_001])).rejects.toBeInstanceOf(TooMuch);
    expect((await aside.run<Uint8Array>(() => ["bytes", 6])).length).toBe(6);
  });

  it("takes turns between those who ask, and lets each of them wait for only so much", async () => {
    const aside = beside();
    const done: string[] = [];
    const ask = (who: string, size: number) => askedBy(who, () => aside.run<Uint8Array>(() => ["bytes", size]).then(() => done.push(`${who} ${size}`)));
    // The first starts at once, and two more wait.
    const all = [ask("one", 1), ask("one", 2), ask("one", 3)];
    await expect(ask("one", 4)).rejects.toBeInstanceOf(TooMany);
    all.push(ask("two", 1));
    await Promise.all(all);
    expect(done).toEqual(["one 1", "one 2", "two 1", "one 3"]);
  });

  it("gets nothing of Catervas's surroundings", async () => {
    expect(await beside().run(() => ["surroundings"])).toBe("");
  });

  it("says when its module is not there", async () => {
    await expect(new Aside({ module: pathToFileURL(path.join(folder, "none.mjs")), work: "work", ms: 5_000, memory: 64, most: 10, waiting: 2 }).run(() => [])).rejects.toBeInstanceOf(NoModule);
  });
});
