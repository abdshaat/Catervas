import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bringBack, confirmUpdate, keepBeforeUpdate, roomForUpdate, unprovenUpdate } from "../src/before-update.js";
import { startDaemon, type Daemon } from "../src/index.js";
import { LAYOUT } from "../src/store.js";
import { Client, sleep, tempHome } from "./helpers.js";

let home: string;
let daemon: Daemon | null = null;

beforeEach(() => {
  home = tempHome();
});
afterEach(async () => {
  await daemon?.close();
  daemon = null;
  fs.rmSync(home, { recursive: true, force: true });
});

const db = () => path.join(home, "catervas.db");
const copy = () => `${db()}.before-update`;

/** A small database with one line in it, as an earlier version left it. */
function write(words: string): void {
  const file = new Database(db());
  file.pragma("journal_mode = WAL");
  file.exec("CREATE TABLE IF NOT EXISTS notes (words TEXT)");
  file.prepare("DELETE FROM notes").run();
  file.prepare("INSERT INTO notes VALUES (?)").run(words);
  file.close();
}
/** Change how many steps the layout of the data has had. */
function steps(count: number): void {
  const file = new Database(db());
  file.pragma(`user_version = ${count}`);
  file.close();
}
function read(file = db()): string {
  const open = new Database(file, { readonly: true });
  try {
    return (open.prepare("SELECT words FROM notes").get() as { words: string }).words;
  } finally {
    open.close();
  }
}

describe("the copy before an update", () => {
  it("is made when the layout of the data has steps to come, and not when the same version starts again", () => {
    write("first");
    fs.writeFileSync(path.join(home, "vault.enc"), "keys");
    expect(keepBeforeUpdate(home, "0.2.0", 5)).toBe(true);
    expect(read(copy())).toBe("first");
    expect(fs.readFileSync(path.join(home, "vault.enc.before-update"), "utf8")).toBe("keys");
    // Only the person can read them.
    expect(fs.statSync(copy()).mode & 0o077).toBe(0);
    confirmUpdate(home, "0.2.0");
    steps(5);
    write("second");
    expect(keepBeforeUpdate(home, "0.2.0", 5)).toBe(false);
    expect(read(copy())).toBe("first");
    // The same version with a new step for the data, as in a copy of the repository that follows development.
    expect(keepBeforeUpdate(home, "0.2.0", 6)).toBe(true);
    expect(read(copy())).toBe("second");
  });

  it("is not made for a new version that leaves the layout as it is, which can hold much data", () => {
    write("before");
    fs.writeFileSync(path.join(home, "vault.enc"), "keys");
    keepBeforeUpdate(home, "0.1.0", 5);
    steps(5);
    confirmUpdate(home, "0.1.0");
    expect(fs.existsSync(copy())).toBe(true);

    write("work of 0.1.0");
    const said: string[] = [];
    expect(keepBeforeUpdate(home, "0.2.0", 5, { say: (line) => said.push(line) })).toBe(false);
    expect(said).toEqual([]);
    // The copy of the update before is older than that work, so nothing can bring it back any more.
    expect(fs.readdirSync(home).filter((name) => name.includes("before-update"))).toEqual(["before-update.json"]);
    // The update still has to prove itself, and each start of it counts.
    expect(unprovenUpdate(home)).toMatchObject({ from: "0.1.0", to: "0.2.0", tries: 1 });
    keepBeforeUpdate(home, "0.2.0", 5);
    expect(unprovenUpdate(home)).toMatchObject({ from: "0.1.0", to: "0.2.0", tries: 2 });
    // The earlier version goes on with the data as it is now.
    write("work of 0.2.0");
    expect(bringBack(home)).toBe(false);
    expect(read()).toBe("work of 0.2.0");
    expect(unprovenUpdate(home)).toBeNull();
    expect(keepBeforeUpdate(home, "0.1.0", 5)).toBe(false);
  });

  it("is made when an earlier version comes to a layout that it does not know", () => {
    write("work of 0.2.0");
    keepBeforeUpdate(home, "0.2.0", 6);
    steps(6);
    confirmUpdate(home, "0.2.0");
    write("newer work of 0.2.0");
    expect(keepBeforeUpdate(home, "0.1.0", 5)).toBe(true);
    expect(read(copy())).toBe("newer work of 0.2.0");
  });

  it("stays when a new version ended after it changed the layout, and starts again", () => {
    write("before");
    keepBeforeUpdate(home, "0.1.0", 1);
    steps(1);
    confirmUpdate(home, "0.1.0");
    keepBeforeUpdate(home, "0.2.0", 2);
    write("half changed");
    steps(2);
    expect(keepBeforeUpdate(home, "0.2.0", 2)).toBe(true);
    // Also when a later version comes to the data that the failed one changed.
    keepBeforeUpdate(home, "0.3.0", 2);
    expect(read(`${copy()}-first`)).toBe("before");
  });

  it("holds what was still in the journal beside the database after the power went off", () => {
    write("old");
    const open = new Database(db());
    open.pragma("wal_autocheckpoint = 0");
    open.prepare("UPDATE notes SET words = 'in the journal'").run();
    // The process ends without closing: the files are taken as they lie there.
    const other = tempHome();
    for (const name of fs.readdirSync(home)) fs.copyFileSync(path.join(home, name), path.join(other, name));
    open.close();
    fs.rmSync(home, { recursive: true, force: true });
    home = other;
    expect(keepBeforeUpdate(home, "0.2.0", 1)).toBe(true);
    expect(read(copy())).toBe("in the journal");
  });

  it("is not made for a first start, which has no data", () => {
    expect(keepBeforeUpdate(home, "0.2.0", 5)).toBe(false);
    confirmUpdate(home, "0.2.0");
    expect(unprovenUpdate(home)).toBeNull();
    expect(fs.existsSync(copy())).toBe(false);
  });

  it("brings the data back as it was, with the keys, and only one time", () => {
    write("before");
    fs.writeFileSync(path.join(home, "vault.enc"), "keys");
    keepBeforeUpdate(home, "0.1.0", 1);
    confirmUpdate(home, "0.1.0");
    keepBeforeUpdate(home, "0.2.0", 2);
    write("half changed");
    fs.writeFileSync(path.join(home, "vault.enc"), "other keys");
    expect(unprovenUpdate(home)).toMatchObject({ from: "0.1.0", to: "0.2.0", tries: 1 });
    expect(bringBack(home)).toBe(true);
    expect(read()).toBe("before");
    expect(fs.readFileSync(path.join(home, "vault.enc"), "utf8")).toBe("keys");
    expect(unprovenUpdate(home)).toBeNull();
    expect(bringBack(home)).toBe(false);
    // The earlier version starts on its own data, so no new copy is necessary.
    expect(keepBeforeUpdate(home, "0.1.0", 0)).toBe(false);
  });

  it("keeps no copy of the saved keys once the new version worked, because it would hold what the person deletes later", () => {
    write("before");
    fs.writeFileSync(path.join(home, "vault.enc"), "keys");
    keepBeforeUpdate(home, "0.1.0", 1);
    fs.writeFileSync(path.join(home, "vault.enc.before-update-first"), "keys of an earlier try");
    confirmUpdate(home, "0.1.0");
    expect(fs.readdirSync(home).filter((name) => name.startsWith("vault.enc"))).toEqual(["vault.enc"]);
    expect(read(copy())).toBe("before");
  });

  it("does not bring back anything once the new version worked", () => {
    write("before");
    keepBeforeUpdate(home, "0.2.0", 1);
    write("new work");
    confirmUpdate(home, "0.2.0");
    expect(bringBack(home)).toBe(false);
    expect(read()).toBe("new work");
  });

  it("keeps the good copy when the same version tries again on half changed data", () => {
    write("before");
    keepBeforeUpdate(home, "0.1.0", 1);
    confirmUpdate(home, "0.1.0");
    keepBeforeUpdate(home, "0.2.0", 2);
    write("half changed");
    keepBeforeUpdate(home, "0.2.0", 2);
    expect(unprovenUpdate(home)).toMatchObject({ tries: 2 });
    bringBack(home);
    expect(read()).toBe("before");
  });

  it("never brings back old data over the work of a version that does not know this copy", () => {
    // 0.1.12 and earlier leave no name. The first try of a new version fails, the person goes back by hand and works
    // on for days with the old one. The next try must not bring back the data of the first.
    write("day 1");
    keepBeforeUpdate(home, "0.2.0", 1);
    write("day 5");
    keepBeforeUpdate(home, "0.2.0", 1);
    write("half changed");
    bringBack(home);
    expect(read()).toBe("day 5");
    // The copy of the first try is still there.
    expect(read(`${copy()}-first`)).toBe("day 1");
  });

  it("leaves the data alone when the new version was cut off in the middle of its copy", () => {
    write("before");
    keepBeforeUpdate(home, "0.1.0", 1);
    confirmUpdate(home, "0.1.0");
    keepBeforeUpdate(home, "0.2.0", 1);
    // As it is while much data is copied: the update is named already, and the copy has no name yet.
    fs.renameSync(copy(), `${copy()}.new`);
    expect(unprovenUpdate(home)).toMatchObject({ from: "0.1.0", to: "0.2.0" });
    expect(bringBack(home)).toBe(false);
    expect(read()).toBe("before");
    expect(unprovenUpdate(home)).toBeNull();
    // The next try makes a whole copy.
    expect(keepBeforeUpdate(home, "0.2.0", 1)).toBe(true);
    expect(read(copy())).toBe("before");
  });

  it("goes on without a copy on a full disk, says so, and leaves nothing unfinished", () => {
    write("before");
    const said: string[] = [];
    expect(keepBeforeUpdate(home, "0.2.0", 1, { free: () => 1_000, say: (line) => said.push(line) })).toBe(false);
    expect(said.join("\n")).toMatch(/not enough room/);
    expect(fs.readdirSync(home).filter((name) => name.includes("before-update") && name !== "before-update.json")).toEqual([]);
    expect(bringBack(home)).toBe(false);
    expect(roomForUpdate(home, () => 1_000)).toMatch(/free/);
    expect(roomForUpdate(home)).toBeNull();
  });
});

describe("Catervas after an update", () => {
  it("counts the new version as good after it worked for a moment, or when it is stopped in the usual way", async () => {
    daemon = await startDaemon({ home, port: 0, version: "0.1.0" });
    await daemon.close();
    daemon = await startDaemon({ home, port: 0, version: "0.2.0", provenMs: 300 });
    expect(unprovenUpdate(home)).toMatchObject({ from: "0.1.0", to: "0.2.0" });
    await sleep(800);
    expect(unprovenUpdate(home)).toBeNull();
    await daemon.close();
    daemon = await startDaemon({ home, port: 0, version: "0.3.0" });
    expect(unprovenUpdate(home)).toMatchObject({ from: "0.2.0", to: "0.3.0" });
    await daemon.close();
    daemon = null;
    expect(unprovenUpdate(home)).toBeNull();
  });

  it("loses no answer of an agent that worked during a failed update", async () => {
    daemon = await startDaemon({ home, port: 0, version: "0.1.0" });
    let client = new Client(daemon);
    const agent = await client.createAgent({ name: "Ada" });
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "one")).toContain("echo: one");
    await daemon.close();

    // The new version changes the layout, takes over the agent, hears it, and is then given up.
    steps(LAYOUT - 1);
    const failing = await startDaemon({ home, port: 0, version: "0.2.0", provenMs: 60_000 });
    client = new Client(failing);
    expect(await client.ask(agent.id, session.id, "two")).toContain("echo: two");
    const waiting = fs.readFileSync(path.join(home, "before-update.json"), "utf8");
    await failing.close();
    // It ended by itself, and not in the usual way.
    fs.writeFileSync(path.join(home, "before-update.json"), waiting);
    expect(bringBack(home)).toBe(true);

    daemon = await startDaemon({ home, port: 0, version: "0.1.0" });
    client = new Client(daemon);
    let text = "";
    for (let tries = 0; tries < 100 && !text.includes("echo: two"); tries++) {
      await sleep(50);
      const events = await client.call<{ event: { type: string; text?: string } }[]>("GET", `/api/agents/${agent.id}/events?after=0&limit=1000`);
      text = events.map(({ event }) => (event.type === "message.delta" ? event.text : "")).join("");
    }
    expect(text).toContain("echo: one");
    expect(text).toContain("echo: two");
    expect(await client.ask(agent.id, session.id, "three")).toContain("echo: three");
  });
});
