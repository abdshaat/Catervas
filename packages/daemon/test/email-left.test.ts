import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { DB_NAME, daemonPaths } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import type { JobDetail } from "../src/job-book.js";
import { BOARD_ARCHIVE_NAME } from "../src/board-left.js";
import { EMAIL_LEFT_NOTE, forgetEmailSecrets } from "../src/email-left.js";
import { EMAIL_LEFT_STEP, Store } from "../src/store.js";
import { Vault } from "../src/vault.js";
import { REMOVED_TOOLS, workspaceTools } from "../src/workspace-mcp.js";
import { Client, boot, restoreBoardTables, tempHome } from "./helpers.js";

/*
 * Email left Catervas (owner, 16 December 2026: "Catervas agents will not be able to read or write emails"), and the
 * owner chose that all the mail Catervas kept goes. The stored mail, the mail activity, the sends that waited for a yes
 * and their cards go; a job that woke when an email arrived stays, switched off, with no time to wake and a note.
 * Since threads (19 December 2026) the board's tables are dropped at each start after the page "Board archive" is
 * written, so the cards here are put back with the board's tables, as an install from before both changes has them.
 */

const homes: string[] = [];
afterAll(() => {
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
});

/** The mail tables as they were before the step, with a row in each that the step must delete. */
const OLD_MAIL = `
  CREATE TABLE IF NOT EXISTS email_activity (id INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL, message_id TEXT, draft_id TEXT, agent_id TEXT NOT NULL, agent_name TEXT NOT NULL, action TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS email_pending_sends (card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE, group_id TEXT NOT NULL, agent_id TEXT NOT NULL, agent_name TEXT NOT NULL, question TEXT NOT NULL, draft_id TEXT NOT NULL, message_id TEXT, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS email_job_marks (job_id TEXT PRIMARY KEY, since INTEGER NOT NULL, told_at INTEGER);
  CREATE TABLE IF NOT EXISTS mail_boxes (group_id TEXT PRIMARY KEY, tag TEXT NOT NULL, address TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS domain_emails (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, subject TEXT NOT NULL);`;

/**
 * Put a home back to just before the step that took email out: the old mail tables with a row in each, the job woken
 * by an email, and on the board the card that asked to send one beside a card that stays.
 */
function asBeforeEmailLeft(home: string, groupId: string, emailJobId: string, sendCardId: string, keptCardId: string): void {
  const db = new Database(path.join(home, DB_NAME));
  restoreBoardTables(db);
  const { owner_id: owner } = db.prepare(`SELECT owner_id FROM groups WHERE id = ?`).get(groupId) as { owner_id: string };
  db.prepare(`INSERT INTO kanban_columns (id, owner_id, group_id, name, position, created_at, updated_at) VALUES ('kcol_todo', ?, ?, 'To do', 0, 1, 1)`).run(owner, groupId);
  const card = db.prepare(`INSERT INTO kanban_cards (id, owner_id, group_id, column_id, title, position, created_at, updated_at) VALUES (?, ?, ?, 'kcol_todo', ?, ?, 1, 1)`);
  card.run(sendCardId, owner, groupId, "Send the reply to Dana?", 0);
  card.run(keptCardId, owner, groupId, "Fix the login page", 1);
  db.exec(OLD_MAIL);
  db.prepare(`INSERT INTO email_activity (group_id, agent_id, agent_name, action, created_at) VALUES (?, 'a', 'Ada', 'read', 1)`).run(groupId);
  db.prepare(`INSERT INTO email_pending_sends (card_id, group_id, agent_id, agent_name, question, draft_id, created_at) VALUES (?, ?, 'a', 'Ada', 'Send it?', 'd1', 1)`).run(sendCardId, groupId);
  db.prepare(`INSERT INTO email_job_marks (job_id, since) VALUES (?, 1)`).run(emailJobId);
  db.prepare(`INSERT INTO mail_boxes (group_id, tag, address, created_at) VALUES (?, 't', 'in+t@in.catervas.com', 1)`).run(groupId);
  db.prepare(`INSERT INTO domain_emails (id, group_id, subject) VALUES ('m1', ?, 'Order 1')`).run(groupId);
  db.prepare(`INSERT INTO wakeups (scope, key, at) VALUES ('email-jobs', 'look', 1)`).run();
  // The job's wake-up as a job that woke for each email was kept: its schedule out, its email in.
  const row = db.prepare(`SELECT spec FROM jobs WHERE id = ?`).get(emailJobId) as { spec: string };
  const spec = JSON.parse(row.spec) as { steps: Array<Record<string, unknown>> };
  const wake = spec.steps.find((step) => step.kind === "wake")!;
  delete wake.schedule;
  wake.email = { address: "support@catervas.com", folder: "inbox", from: [], subject: [], perHour: 20 };
  db.prepare(`UPDATE jobs SET spec = ? WHERE id = ?`).run(JSON.stringify(spec), emailJobId);
  db.pragma(`user_version = ${EMAIL_LEFT_STEP}`);
  db.close();
}

function tablesOf(home: string): string[] {
  const db = new Database(path.join(home, DB_NAME), { readonly: true });
  const names = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((row) => row.name);
  db.close();
  return names;
}

describe("Catervas after email left it", () => {
  it("deletes the stored mail and the waiting sends, and switches off each email job with a note and no time to wake", async () => {
    const home = tempHome();
    homes.push(home);
    let client: Client = await boot(home);
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    const agent = await client.createAgent({ name: "Ada", groupId: group.id, start: false });
    const steps = [{ key: "answer", kind: "task", title: "Answer", instructions: "Answer the order." }];
    const mailJob = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, { name: "Answer orders", schedule: { days: "every day", time: "07:00" }, runner: agent.id, steps });
    const other = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, { name: "Weekly notes", schedule: { days: "monday", time: "09:00" }, runner: agent.id, steps });
    await client.call("PUT", `/api/jobs/${mailJob.id}/switch`, { on: true });
    await client.call("PUT", `/api/jobs/${other.id}/switch`, { on: true });
    await client.daemon.close();

    asBeforeEmailLeft(home, group.id, mailJob.id, "kcard_send", "kcard_kept");
    client = await boot(home);
    try {
      const noted = await client.call<JobDetail>("GET", `/api/jobs/${mailJob.id}`);
      expect(noted.on).toBe(false);
      expect(noted.agent?.id).toBe(agent.id);
      expect(noted.steps.find((step) => step.kind === "note")?.instructions).toBe(EMAIL_LEFT_NOTE);
      expect(noted.steps.find((step) => step.kind === "task")?.instructions).toBe(steps[0]!.instructions);
      // The email is gone from its wake-up, which now has no day to wake on.
      expect(JSON.stringify(noted)).not.toContain("support@catervas.com");
      expect(noted.schedule?.days).toEqual([]);
      expect(noted.nextWake).toBeNull();
      // It is not ready to run until a person gives it a day or a column, and it says so.
      expect(noted.ready).toBe(false);
      expect(noted.problems.join(" ")).toContain("Choose at least one day");
      // A job that did not wake for an email is not touched.
      const untouched = await client.call<JobDetail>("GET", `/api/jobs/${other.id}`);
      expect(untouched.on).toBe(true);
      expect(untouched.steps.some((step) => step.kind === "note")).toBe(false);
      // The card that asked to send an email is gone; every other card stays, on the page that keeps the board.
      const groups = await client.call<{ id: string; items: { id: string; kind: string; name: string }[] }[]>("GET", "/api/groups");
      const archive = groups.find((each) => each.id === group.id)!.items.find((item) => item.kind === "page" && item.name === BOARD_ARCHIVE_NAME)!;
      const kept = (await client.call<{ content: { markdown: string } }>("GET", `/api/items/${archive.id}`)).content.markdown;
      expect(kept).toContain("Fix the login page");
      expect(kept).not.toContain("Dana");
      const tables = tablesOf(home);
      expect(tables.filter((name) => name.startsWith("kanban"))).toEqual([]);
      expect(tables.filter((name) => /^(email_|mail_|domain_emails)/.test(name))).toEqual([]);
      expect(tables).toContain("jobs_from_email");
      const db = new Database(path.join(home, DB_NAME), { readonly: true });
      expect(db.prepare(`SELECT COUNT(*) AS n FROM wakeups WHERE scope = 'email-jobs'`).get()).toEqual({ n: 0 });
      expect(db.prepare(`SELECT COUNT(*) AS n FROM jobs_from_email`).get()).toEqual({ n: 0 });
      db.close();

      // A second start gives no second note.
      await client.daemon.close();
      client = await boot(home);
      expect((await client.call<JobDetail>("GET", `/api/jobs/${mailJob.id}`)).steps.filter((step) => step.kind === "note")).toHaveLength(1);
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
    db.pragma(`user_version = ${EMAIL_LEFT_STEP}`);
    db.close();
    const store = new Store(file);
    expect(store.jobsFromEmail()).toEqual([]);
    store.close();
  });

  it("refuses a new job that wakes when an email arrives, and says why", async () => {
    const home = tempHome();
    homes.push(home);
    const client = await boot(home);
    try {
      const group = await client.call<GroupView>("POST", "/api/groups", { name: "Jobs" });
      const agent = await client.createAgent({ groupId: group.id, start: false });
      const refused = await client
        .call("POST", `/api/groups/${group.id}/jobs`, {
          name: "Mail",
          email: { address: "support@catervas.com" },
          runner: agent.id,
          steps: [{ key: "a", kind: "task", instructions: "Do it." }],
        })
        .catch((error: Error & { status?: number }) => error);
      expect((refused as { status?: number }).status).toBe(400);
      expect((refused as Error).message).toContain("Email left Catervas");
    } finally {
      await client.destroyAll();
      await client.daemon.close();
    }
  });

  it("forgets a workspace's mail sign-ins and keys, and nothing else", () => {
    const kept = new Map<string, string>([
      ["agent/grp_1/connector/email-outlook/oauth", "x"],
      ["agent/grp_1/connector/email-outlook/settings", "x"],
      ["agent/grp_1/connector/email-cloudflare/oauth", "x"],
      ["group/grp_1/mail-box/key", "x"],
      ["group/grp_1/mail-box/push", "x"],
      ["agent/grp_1/connector/search-console/oauth", "x"],
      ["agent/grp_2/connector/email-outlook/oauth", "x"],
    ]);
    const secrets = {
      get: (name: string) => kept.get(name),
      has: (name: string) => kept.has(name),
      set: (name: string, value: string) => void kept.set(name, value),
      removePrefix: (prefix: string) => {
        for (const name of [...kept.keys()]) if (name.startsWith(prefix)) kept.delete(name);
      },
    };
    forgetEmailSecrets(secrets as never, "grp_1");
    expect([...kept.keys()].sort()).toEqual(["agent/grp_1/connector/search-console/oauth", "agent/grp_2/connector/email-outlook/oauth"]);
  });

  /*
   * Personal email came after that, for one agent and one person, and left on 27 December 2026 (owner: "catervas will
   * provide no email connection of its own"). An agent that needs a mailbox uses a connector of its own program.
   */
  it("forgets the sign-ins and the unsent emails of Personal email at its start, and closes their cards", async () => {
    const home = tempHome();
    homes.push(home);
    let client: Client = await boot(home);
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    const agent = await client.createAgent({ name: "Ada", groupId: group.id, start: false });
    const other = await client.createAgent({ name: "Ben", groupId: group.id, start: false });
    await client.daemon.close();

    const paths = daemonPaths(home);
    const before = new Vault(paths.vault, paths.vaultKey, null);
    const mailbox = `agent/${agent.id}/personal-mail/${group.id}/owner/outlook/`;
    const drafts = `agent/${agent.id}/mail-drafts/${group.id}/owner/outlook/chat`;
    before.set(mailbox, JSON.stringify({ address: "me@example.com", token: "made-up", refresh: "made-up" }));
    before.set(drafts, JSON.stringify([{ id: "b1", thread: "ses_1", drafts: [{ id: "draft_1", subject: "Hello" }], discarded: 0 }]));
    before.set(`agent/${agent.id}/kept`, "x");
    const store = new Store(path.join(home, DB_NAME));
    store.setHostSetting(`mail-drafts/${agent.id}`, JSON.stringify(["b1"]));
    const seq = store.maxSeq(agent.id) + 1;
    store.insertEvent(agent.id, { seq, sessionId: null, ts: Date.now(), event: { type: "permission.request", id: "catervas-drafts-b1", tool: "send email from Outlook", toolKind: "fetch", options: [], review: "drafts" } });
    store.setSeqOffset(agent.id, store.seqOffset(agent.id) + 1);
    store.close();

    client = await boot(home);
    try {
      const after = new Vault(paths.vault, paths.vaultKey, null);
      expect([after.has(mailbox), after.has(drafts), after.has(`agent/${agent.id}/kept`)]).toEqual([false, false, true]);
      const agents = await client.call<AgentView[]>("GET", "/api/agents");
      expect(agents.find((each) => each.id === agent.id)?.pendingPermissions).toEqual([]);
      const closed = async (id: string) => (await client.events(id)).filter((each) => each.event.type === "permission.resolved").map((each) => each.event);
      expect(await closed(agent.id)).toEqual([{ type: "permission.resolved", id: "catervas-drafts-b1", choice: null }]);
      expect(await closed(other.id)).toEqual([]);
      // A second start closes nothing again.
      await client.daemon.close();
      client = await boot(home);
      expect(await closed(agent.id)).toHaveLength(1);
    } finally {
      await client.destroyAll().catch(() => undefined);
      await client.daemon.close();
    }
  });

  it("offers no email tool and no email address, and tells an agent that still asks where to go", async () => {
    const home = tempHome();
    homes.push(home);
    const client = await boot(home);
    try {
      const group = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
      const agent = await client.createAgent({ groupId: group.id, start: false });
      await expect(client.call("GET", `/api/agents/${agent.id}/personal-mail`)).rejects.toMatchObject({ status: 404 });
      expect(workspaceTools({ goal: true, threads: true, designSystem: true, context: true }).map((tool) => tool.name)).not.toContain("personal_mail");
      expect(REMOVED_TOOLS.personal_mail).toContain("a connector of your own program");
    } finally {
      await client.destroyAll();
      await client.daemon.close();
    }
  });
});
