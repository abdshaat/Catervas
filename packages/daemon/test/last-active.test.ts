import fs from "node:fs";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionView } from "../src/index.js";
import { SESSION_ACTIVITY_STEP } from "../src/store.js";
import { daemonPaths } from "@catervas/core";
import { Client, boot, restoreBoardTables, sleep, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
});

afterEach(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const sessions = (agentId: string) => client.call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`);

describe("when a conversation was last written in", () => {
  it("is its start until something is written in it", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const [listed] = await sessions(agent.id);
    expect(listed?.lastActiveAt).toBe(listed?.createdAt);
    expect(listed?.id).toBe(session.id);
  });

  it("moves on when an older conversation is written in again, and the list keeps the order they began in", async () => {
    const agent = await client.createAgent();
    const older = await client.newSession(agent.id);
    await client.ask(agent.id, older.id, "first");
    await sleep(20);
    const newer = await client.newSession(agent.id);
    await client.ask(agent.id, newer.id, "second");
    await sleep(20);
    await client.ask(agent.id, older.id, "back to the first");

    const listed = await sessions(agent.id);
    expect(listed.map((each) => each.id)).toEqual([newer.id, older.id]);
    const [newerView, olderView] = listed;
    expect(olderView!.lastActiveAt).toBeGreaterThan(newerView!.lastActiveAt);
    expect(olderView!.lastActiveAt).toBeGreaterThan(olderView!.createdAt);
  });

  it("is filled in once, from their events, for conversations saved before it was kept with them", async () => {
    const agent = await client.createAgent();
    const used = await client.newSession(agent.id);
    await client.ask(agent.id, used.id, "first");
    const unused = await client.newSession(agent.id);
    const before = await sessions(agent.id);
    await client.daemon.close();

    // Put the database back as an older Catervas left it: without the table, and its layout from before the step that made it.
    const db = new Database(daemonPaths(home).db);
    db.exec("DROP TABLE session_activity");
    // The daemon dropped the board's tables at its start; the old steps replayed here need them.
    restoreBoardTables(db);
    db.pragma(`user_version = ${SESSION_ACTIVITY_STEP}`);
    db.close();

    client = await boot(home);
    const after = await sessions(agent.id);
    const times = (list: SessionView[]) => Object.fromEntries(list.map((each) => [each.id, each.lastActiveAt]));
    expect(times(after)).toEqual(times(before));
    const usedView = after.find((each) => each.id === used.id)!;
    expect(usedView.lastActiveAt).toBeGreaterThan(usedView.createdAt);
    expect(after.find((each) => each.id === unused.id)!.lastActiveAt).toBe(after.find((each) => each.id === unused.id)!.createdAt);
  });
});
