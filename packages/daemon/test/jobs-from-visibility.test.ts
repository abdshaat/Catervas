import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { DB_NAME } from "@catervas/core";
import { WORKSPACE_CONNECTOR, type GroupView } from "../src/index.js";
import type { JobDetail } from "../src/job-book.js";
import { VISIBILITY_LEFT_NOTE } from "../src/jobs-from-visibility.js";
import { Store, VISIBILITY_LEFT_STEP } from "../src/store.js";
import { Client, boot, restoreBoardTables, tempHome } from "./helpers.js";

/*
 * Visibility left Catervas (owner, 13 December 2026, card kcard_ae315e4a67). Its tables are dropped with everything
 * in them, and each job it owned goes to the workspace's first agent, switched off, with a note.
 */

const homes: string[] = [];
afterAll(() => {
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
});

/** Put a home back to just before the step that dropped Visibility, with these jobs owned by Visibility. */
function asBeforeVisibilityLeft(home: string, groupId: string, jobIds: string[]): void {
  const db = new Database(path.join(home, DB_NAME));
  db.exec(`CREATE TABLE IF NOT EXISTS visibility_jobs (job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, added_at INTEGER NOT NULL);
           CREATE TABLE IF NOT EXISTS visibility_settings (group_id TEXT PRIMARY KEY, brand TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);`);
  for (const jobId of jobIds) db.prepare(`INSERT INTO visibility_jobs (job_id, group_id, added_at) VALUES (?, ?, ?)`).run(jobId, groupId, 1);
  db.prepare(`INSERT INTO visibility_settings (group_id, created_at) VALUES (?, ?)`).run(groupId, 1);
  // The daemon dropped the board's tables at its start; the old steps replayed here need them.
  restoreBoardTables(db);
  db.pragma(`user_version = ${VISIBILITY_LEFT_STEP}`);
  db.close();
}

function tablesOf(home: string): string[] {
  const db = new Database(path.join(home, DB_NAME), { readonly: true });
  const names = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((row) => row.name);
  db.close();
  return names;
}

describe("the jobs Visibility owned, after it left", () => {
  it("go to the workspace's first agent, switched off, with a note, and Visibility's tables are gone", async () => {
    const home = tempHome();
    homes.push(home);
    let client: Client = await boot(home);
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    const first = await client.createAgent({ name: "Ada", groupId: group.id, start: false });
    const second = await client.createAgent({ name: "Bo", groupId: group.id, start: false });
    const steps = [{ key: "look", kind: "task", title: "Look", instructions: "Call read_visibility and write what you find." }];
    const seo = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, { name: "Daily SEO", schedule: { days: "every day", time: "07:00" }, runner: second.id, steps });
    const other = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, { name: "Weekly notes", schedule: { days: "monday", time: "09:00" }, runner: second.id, steps });
    await client.call("PUT", `/api/jobs/${seo.id}/switch`, { on: true });
    await client.call("PUT", `/api/jobs/${other.id}/switch`, { on: true });
    await client.daemon.close();

    asBeforeVisibilityLeft(home, group.id, [seo.id]);
    client = await boot(home);
    try {
      const handed = await client.call<JobDetail>("GET", `/api/jobs/${seo.id}`);
      expect(handed.on).toBe(false);
      expect(handed.agent?.id).toBe(first.id);
      expect(handed.steps.find((step) => step.kind === "note")?.instructions).toBe(VISIBILITY_LEFT_NOTE);
      // Its own steps are as they were.
      expect(handed.steps.find((step) => step.kind === "task")?.instructions).toBe(steps[0]!.instructions);
      // A job Visibility did not own is not touched.
      const untouched = await client.call<JobDetail>("GET", `/api/jobs/${other.id}`);
      expect(untouched).toMatchObject({ on: true, agent: { id: second.id } });
      expect(untouched.steps.some((step) => step.kind === "note")).toBe(false);
      const tables = tablesOf(home);
      expect(tables.filter((name) => name.startsWith("visibility_"))).toEqual([]);
      expect(tables).toContain("jobs_from_visibility");
      // The Calendar place's tables went in the step after, on the same day.
      expect(tables.filter((name) => name.startsWith("calendar_"))).toEqual([]);

      // A second start gives no second note.
      await client.daemon.close();
      client = await boot(home);
      expect((await client.call<JobDetail>("GET", `/api/jobs/${seo.id}`)).steps.filter((step) => step.kind === "note")).toHaveLength(1);
    } finally {
      await client.destroyAll().catch(() => undefined);
      await client.daemon.close();
    }
  });

  it("is safe to run twice, as a later test that replays the steps does", () => {
    const file = path.join(tempHome(), DB_NAME);
    homes.push(path.dirname(file));
    new Store(file).close();
    const db = new Database(file);
    db.pragma(`user_version = ${VISIBILITY_LEFT_STEP}`);
    db.close();
    const store = new Store(file);
    expect(store.jobsFromVisibility()).toEqual([]);
    store.close();
  });

  it("answers an agent that still calls one of Visibility's tools with what to use instead", async () => {
    const home = tempHome();
    homes.push(home);
    const client = await boot(home);
    try {
      const group = await client.call<GroupView>("POST", "/api/groups", { name: "Tools" });
      const agent = await client.createAgent({ groupId: group.id });
      const session = await client.newSession(agent.id);
      const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
      const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
      const call = async (method: string, params: Record<string, unknown> = {}) =>
        (
          await (
            await fetch(server.url, {
              method: "POST",
              headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
            })
          ).json()
        ).result;
      const listed = (await call("tools/list")).tools.map((tool: { name: string }) => tool.name) as string[];
      expect(listed.filter((name) => name.includes("visibility") || name === "ask_ai_assistants")).toEqual([]);
      const answer = await call("tools/call", { name: "read_visibility", arguments: {} });
      expect(answer.isError).toBe(true);
      expect(answer.content[0].text).toContain("Visibility left Catervas");
      expect(answer.content[0].text).toContain("export from Google Search Console");
    } finally {
      await client.destroyAll();
      await client.daemon.close();
    }
  });
});
