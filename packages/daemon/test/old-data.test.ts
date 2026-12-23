import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { startDaemon, unprovenUpdate, bringBack, type Daemon } from "../src/index.js";
import { LAYOUT } from "../src/store.js";
import { tempHome } from "./helpers.js";
// The same work that made the samples, read as the dashboard reads it.
import { caller, check, say } from "../../../scripts/old-data/work.mjs";

/*
 * What a person of each earlier release has on their computer, opened by this version. The samples were made with the
 * published packages (scripts/old-data/make.mjs) and are never changed.
 */
const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), "old-data");
const samples = fs.readdirSync(folder).filter((name) => name.endsWith(".sql.gz"));

let home: string | null = null;
let daemon: Daemon | null = null;
afterEach(async () => {
  await daemon?.close();
  daemon = null;
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

function open(sample: string): string {
  home = tempHome();
  const file = path.join(home, "catervas.db");
  const db = new Database(file);
  db.pragma("foreign_keys = OFF");
  db.exec(gunzipSync(fs.readFileSync(path.join(folder, sample))).toString("utf8"));
  db.close();
  return file;
}
/** Every row that names something that is not there. */
const broken = (file: string) => {
  const db = new Database(file, { readonly: true });
  try {
    return { whole: db.pragma("integrity_check", { simple: true }), missing: db.pragma("foreign_key_check"), steps: db.pragma("user_version", { simple: true }) };
  } finally {
    db.close();
  }
};

describe("the data of earlier releases", () => {
  it("has a sample from the first release that people can have to the newest", () => {
    expect(samples).toEqual(expect.arrayContaining(["0.1.3.sql.gz", "0.1.12.sql.gz"]));
    expect(samples.length).toBeGreaterThanOrEqual(10);
  });

  it.each(samples)("%s opens with all of its work, and an agent goes on in it", async (sample) => {
    const file = open(sample);
    expect(broken(file)).toMatchObject({ whole: "ok", missing: [] });
    daemon = await startDaemon({ home: home!, port: 0 });
    const call = caller(daemon);
    const { agent } = await check(call);
    await call("POST", `/api/agents/${agent.id}/start`);
    // In a new thread: a sample holds the database only, and the agent's program keeps its side of a thread itself.
    const thread = await call("POST", `/api/agents/${agent.id}/sessions`);
    await say(call, agent.id, thread.id, "And now the prices");
    await call("POST", `/api/agents/${agent.id}/stop`);
    await daemon.close();
    daemon = null;
    expect(broken(file)).toEqual({ whole: "ok", missing: [], steps: LAYOUT });
  });

  it("goes back whole to the earlier release when the new version does not work", async () => {
    const file = open("0.1.3.sql.gz");
    const before = broken(file);
    const failing = await startDaemon({ home: home!, port: 0, version: "99.0.0", provenMs: 60_000 });
    expect(unprovenUpdate(home!)).toMatchObject({ from: null, to: "99.0.0" });
    const waiting = fs.readFileSync(path.join(home!, "before-update.json"), "utf8");
    await failing.close();
    // It ended by itself, and not in the usual way.
    fs.writeFileSync(path.join(home!, "before-update.json"), waiting);
    expect(broken(file).steps).toBe(LAYOUT);
    expect(bringBack(home!)).toBe(true);
    expect(broken(file)).toEqual(before);
  });
});
