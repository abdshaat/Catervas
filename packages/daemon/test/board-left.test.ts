import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { DB_NAME } from "@catervas/core";
import type { GroupView } from "../src/index.js";
import type { JobDetail } from "../src/job-book.js";
import { HEALTH_LEFT_NOTE, boardArchiveMarkdown } from "../src/board-left.js";
import { Client, boot, tempHome } from "./helpers.js";

const homes: string[] = [];
afterAll(() => {
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
});

describe("the page Board archive", () => {
  const rows = {
    columns: [
      { id: "c1", name: "To do" },
      { id: "c2", name: "Done" },
    ],
    cards: [
      { id: "k1", columnId: "c1", title: "Write the plan", description: "Two pages.\nWith a table.", assignee: "owner", dueDate: "2026-12-20", createdAt: Date.UTC(2026, 11, 1), parentId: null, askKind: null, answeredAt: null },
      { id: "k2", columnId: "c1", title: "Part one", description: "", assignee: null, dueDate: null, createdAt: Date.UTC(2026, 11, 2), parentId: "k1", askKind: null, answeredAt: null },
      { id: "k3", columnId: "c2", title: "Ship it", description: "", assignee: "ag_1", dueDate: null, createdAt: Date.UTC(2026, 11, 3), parentId: null, askKind: null, answeredAt: null },
    ],
    comments: [{ cardId: "k3", author: "Ada", body: "Done, see PR 4.", createdAt: Date.UTC(2026, 11, 4) }],
  };
  const people = (assignee: string | null) => (assignee === null ? "nobody" : assignee === "owner" ? "the person" : "Cato");

  it("lists the unfinished cards first as a checklist, then every column with its cards, sub-cards and comments", () => {
    const page = boardArchiveMarkdown(rows, people, new Date(Date.UTC(2026, 11, 19)));
    expect(page).toContain("left Catervas on 2026-12-19");
    expect(page).toContain("- [ ] **Write the plan** (To do, given to the person)");
    expect(page).not.toContain("- [ ] **Ship it**");
    expect(page).not.toContain("- [ ] **Part one**");
    expect(page).toContain("## To do");
    expect(page).toContain("  > Two pages.");
    expect(page).toContain("  - **Part one**: given to nobody");
    expect(page).toContain("## Done");
    expect(page).toContain("  - Ada, 2026-12-04: Done, see PR 4.");
  });
});

describe("a job with a Check health step, as versions 0.1.6 and 0.1.7 made it", () => {
  it("is switched off with a note at the start, and a person can delete it", async () => {
    const home = tempHome();
    homes.push(home);
    let client: Client = await boot(home);
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Shop" });
    const agent = await client.createAgent({ name: "Ada", groupId: group.id, start: false });
    const job = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, {
      name: "Health checks: Shop",
      schedule: { days: "every day", time: "07:00" },
      runner: agent.id,
      steps: [{ key: "check", kind: "task", title: "Check health", instructions: "kcard_shop", next: "end" }],
    });
    await client.call("PUT", `/api/jobs/${job.id}/switch`, { on: true });
    await client.daemon.close();

    const db = new Database(path.join(home, DB_NAME));
    const { spec } = db.prepare(`SELECT spec FROM jobs WHERE id = ?`).get(job.id) as { spec: string };
    const saved = JSON.parse(spec) as { steps: { kind: string }[] };
    saved.steps.find((step) => step.kind === "task")!.kind = "health";
    db.prepare(`UPDATE jobs SET spec = ? WHERE id = ?`).run(JSON.stringify(saved), job.id);
    db.close();

    client = await boot(home);
    try {
      const noted = await client.call<JobDetail>("GET", `/api/jobs/${job.id}`);
      expect(noted.on).toBe(false);
      expect(noted.steps.some((step) => step.kind === "health")).toBe(false);
      expect(noted.steps.find((step) => step.kind === "note")?.instructions).toBe(HEALTH_LEFT_NOTE);
      await client.call("DELETE", `/api/jobs/${job.id}`);
      expect(await client.call<{ id: string }[]>("GET", `/api/groups/${group.id}/jobs`)).toEqual([]);
    } finally {
      await client.destroyAll().catch(() => undefined);
      await client.daemon.close();
    }
  });
});
