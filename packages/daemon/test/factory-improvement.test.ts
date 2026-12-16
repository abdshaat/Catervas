import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { GroupSpec, type Approval, type FactoryRun, type MaintenancePolicy } from "@catervas/core";
import { Store } from "../src/store.js";
import { setHealthStopped } from "../src/factory/health.js";
import { healthStatus } from "../src/factory/health.js";
import { ImprovementTools, syncImprovements } from "../src/factory/improvement.js";
import type { GitHubGet } from "../src/factory/deliver.js";
import { listRepository, measure, WORKLOAD, type ListVersion } from "./list-workload.js";
import { tempHome } from "./helpers.js";

// Improving a healthy application against a measurable target (card kcard_9871f621fb): a controlled list workload is
// measured at the release and at the improved commit of a real git repository. The improvement leaves only as a
// tested pull request, and only when the requests fall from one per row to at most two with the same results. A
// regression, a missed goal or a change outside the policy never releases anything.

let home: string | null = null;
let repo: string;
let commits: Record<ListVersion, string>;
const measured = new Map<ListVersion, { value: number; rows: number; returned: number; results: string }>();

beforeAll(async () => {
  repo = path.join(tempHome(), "expenses");
  commits = listRepository(repo);
  for (const version of Object.keys(commits) as ListVersion[]) measured.set(version, await measure(repo, commits[version]));
});

afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/expenses", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: ["open-pull-request"],
};
const TARGET = { id: "list-requests", metric: "requests to list 50 expenses", baseline: 51, goal: 2, direction: "down" as const };

function workspace(policy: Partial<MaintenancePolicy> = {}, options: { spent?: () => number; members?: string[] } = {}) {
  home = tempHome();
  const store = new Store(path.join(home, "catervas.db"));
  store.account.saveGroup(GroupSpec.parse({ id: "grp_a", ownerId: "owner", name: "A", connectors: [], skills: [], github: null }));
  const run: FactoryRun = {
    version: 1, id: "run_1", workspaceId: "grp_a", applicationId: "app_1", state: "delivered", approval, requirements: [], steps: [], evidence: [],
    operations: [`deliver:3:${commits.perRow}`], spentAtStartUsd: null, createdAt: 1, updatedAt: 1,
  };
  store.saveFactoryRun("grp_a", run);
  store.saveMaintenancePolicy("grp_a", {
    version: 1, workspaceId: "grp_a", applicationId: "app_1", runId: "run_1", revision: 1, environment: "test", releaseId: commits.perRow,
    healthUrl: "https://t.example/health", schedule: { days: [0, 1, 2, 3, 4, 5, 6], everyMinutes: 5 },
    journeys: ["GET /expenses", "a manager approves an expense"], allowedFixes: [], allowedEnhancements: ["Fewer requests for lists"], targets: [TARGET],
    budgetCents: null, releaseRights: "pull-request", stopConditions: [], approvedBy: "p1", approvedAt: 1, ...policy,
  });
  const board = Object.assign(Object.create(store) as Store, {
    listKanbanEpics: () => new Map([["app_1", { cardId: "app_1", specPage: null, specName: null, state: "done", agentId: "agent_1", createdAt: 0 }]]),
    getKanbanCard: (id: string) => (id === "app_1" ? { groupId: "grp_a", title: "Expense app" } : undefined),
  }) as Store;
  const cards: { title: string; description: string; assignee: string; labels: string[] }[] = [];
  const kanban = { addCard: (_groupId: string, input: (typeof cards)[number]) => (cards.push(input), { id: `kcard_${cards.length}` }) };
  const pages = new Map<string, string>();
  let clock = 1_000_000;
  const pulls = new Map<number, { head: string; files: { filename: string; status: string }[]; checks?: string; base?: string }>();
  const github: GitHubGet = async (route) => {
    const match = route.match(/^\/repos\/acme\/expenses\/pulls\/(\d+)(\/files)?/);
    const pull = match ? pulls.get(Number(match[1])) : undefined;
    if (match && pull && match[2]) return { status: 200, body: pull.files };
    if (match && pull) return { status: 200, body: { head: { sha: pull.head }, base: { ref: pull.base ?? "main" }, html_url: `https://github.com/acme/expenses/pull/${match[1]}`, state: "open", merged: false } };
    if (route.includes("/check-runs")) {
      const head = route.split("/commits/")[1]!.split("/")[0];
      // The newest pull request on that commit says how its checks went.
      const conclusion = [...pulls.values()].reverse().find((each) => each.head === head)?.checks ?? "success";
      return { status: 200, body: { check_runs: [{ status: conclusion === "running" ? "in_progress" : "completed", conclusion }] } };
    }
    if (route.endsWith("/status")) return { status: 200, body: { statuses: [] } };
    return { status: 404, body: null };
  };
  const tools = new ImprovementTools(board, {
    now: () => (clock += 1000),
    spent: options.spent,
    github: () => github,
    writeReport: (_caller, name, markdown) => (pages.set(name, markdown), `page_${[...pages.keys()].indexOf(name)}`),
  });
  const members = options.members ?? ["agent_1"];
  const sync = () => syncImprovements(board, kanban, "grp_a", "app_1", members, (clock += 1000));
  const call = (name: string, args: Record<string, unknown>, agentId = "agent_1") => tools.call({ groupId: "grp_a", agentId }, name, args) as any;
  const improvement = () => store.improvements("grp_a", "app_1")[0]!;
  return { store, board, cards, sync, call, pages, pulls, improvement };
}

type Fixture = ReturnType<typeof workspace>;

/** Record a measurement of one version, as the agent does after it ran the workload at that commit. */
function measureAt(f: Fixture, id: string, version: ListVersion, extra: Record<string, unknown> = {}) {
  const m = measured.get(version)!;
  return f.call("record_improvement_evidence", { improvement: id, kind: "measurement", workload: WORKLOAD, rows: m.rows, value: m.value, results: m.results, commit: commits[version], summary: `ran ${version}`, ...extra });
}
const checksAt = (f: Fixture, id: string, version: ListVersion, failed?: string) => {
  let last: any;
  for (const test of ["pnpm test", "GET /expenses", "a manager approves an expense"]) last = f.call("record_improvement_evidence", { improvement: id, kind: "check", test, result: test === failed ? "failed" : "passed", commit: commits[version], summary: "ran it" });
  return last;
};
const started = (f: Fixture) => {
  f.sync();
  return f.call("start_improvement", { improvement: f.improvement().id, enhancement: "fewer requests for lists" }).improvement as string;
};

describe("the controlled list workload", () => {
  it("makes one request per row at the release and two after the change, with the same rows", () => {
    expect(measured.get("perRow")).toMatchObject({ value: 51, rows: 50, returned: 50 });
    expect(measured.get("batched")).toMatchObject({ value: 2, rows: 50, returned: 50, results: measured.get("perRow")!.results });
    expect(measured.get("rounds")!.value).toBe(2);
    expect(measured.get("rounds")!.results).not.toBe(measured.get("perRow")!.results);
    expect(measured.get("halves")).toMatchObject({ value: 3, results: measured.get("perRow")!.results });
  });
});

describe("improving an application against a measurable target", () => {
  it("gives one card per target, measures the baseline, and releases 51 to 2 requests with the same results as a tested pull request", async () => {
    const f = workspace();
    expect(f.sync()).toEqual(["kcard_1"]);
    // Approving the same policy again, or a restart, makes no second card.
    expect(f.sync()).toEqual([]);
    expect(f.cards).toHaveLength(1);
    expect(f.cards[0]).toMatchObject({ title: 'Improve "Expense app": requests to list 50 expenses', assignee: "agent_1", labels: ["Improvement"] });
    const id = f.improvement().id;
    expect(f.cards[0]!.description).toContain(id);
    expect(f.improvement()).toMatchObject({ state: "waiting", cardId: "kcard_1" });

    expect(() => f.call("record_improvement_evidence", { improvement: id, kind: "check", test: "pnpm test", result: "passed", commit: commits.perRow, summary: "x" })).toThrow(/Start the improvement first/);
    const start = f.call("start_improvement", { improvement: id, enhancement: "Fewer requests for lists" });
    expect(start).toMatchObject({ state: "measuring", enhancement: "Fewer requests for lists", baselineAt: commits.perRow, attempt: "1 of 3", checks: ["pnpm test", "GET /expenses", "a manager approves an expense"] });
    // An outcome before the baseline does not count.
    expect(() => measureAt(f, id, "batched")).toThrow(/baseline first/);
    expect(measureAt(f, id, "perRow")).toMatchObject({ state: "improving", baseline: { value: 51, rows: 50 } });
    measureAt(f, id, "batched");
    expect(checksAt(f, id, "batched").next).toMatch(/Proven at .*51 became 2 with the same results/);

    // A pull request whose newest commit is not the measured one is refused; the measured one is released.
    f.pulls.set(8, { head: commits.halves, files: [{ filename: "list.mjs", status: "modified" }] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 8 })).rejects.toThrow(/was proven at/);
    f.pulls.set(9, { head: commits.batched, files: [{ filename: "list.mjs", status: "modified" }] });
    const done = await f.call("finish_improvement", { improvement: id, pull_request: "https://github.com/acme/expenses/pull/9" });
    expect(done).toMatchObject({ state: "delivered", pullRequest: 9 });
    expect(f.improvement()).toMatchObject({ state: "delivered", commit: commits.batched, outcome: expect.stringContaining("51 became 2") });
    const report = f.pages.get(`Improvement report: Expense app (${id})`)!;
    expect(report).toContain("Measured at the release: 51");
    expect(report).toContain(": 2, over the same rows, with the same results");
    expect(report).toContain("not deployed");
    // The Settings section shows the numbers.
    expect(healthStatus(f.store, "grp_a", "app_1", Date.now())!.improvements).toMatchObject([{ id, state: "delivered", baseline: 51, outcome: 2, pullRequest: 9 }]);
    // Finishing again changes nothing.
    expect((await f.call("finish_improvement", { improvement: id, pull_request: 9 })).message).toMatch(/ended already as delivered/);
  });

  it("ends as met when the release already reaches the goal, and changes nothing", () => {
    const f = workspace({ releaseId: commits.batched }, {});
    f.store.saveFactoryRun("grp_a", { ...f.store.factoryRuns("grp_a")[0]!, operations: [`deliver:3:${commits.batched}`] });
    const id = started(f);
    expect(measureAt(f, id, "batched")).toMatchObject({ state: "met", message: expect.stringContaining("already reaches the goal") });
    expect(() => measureAt(f, id, "batched")).toThrow(/met, so it takes no more results/);
  });

  it("a change of the results is a regression: it ends the attempt and blocks the release, though it is faster", async () => {
    const f = workspace();
    const id = started(f);
    measureAt(f, id, "perRow");
    const saved = measureAt(f, id, "rounds");
    expect(saved.message).toMatch(/ended attempt 1/);
    expect(f.improvement().evidence.at(-1)).toMatchObject({ value: 2 });
    checksAt(f, id, "rounds");
    f.pulls.set(5, { head: commits.rounds, files: [{ filename: "list.mjs", status: "modified" }] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 5 })).rejects.toThrow(/at your improved commit, in attempt 2/);
    expect(f.improvement().state).toBe("improving");
    expect(f.pages.size).toBe(0);
  });

  it("a missed goal ends the attempt, and the last attempt ends the improvement as missed with nothing released", async () => {
    const f = workspace();
    const id = started(f);
    measureAt(f, id, "perRow");
    for (let attempt = 1; attempt <= 3; attempt++) measureAt(f, id, "halves");
    expect(f.improvement()).toMatchObject({ state: "missed", outcome: expect.stringContaining("misses the goal of 2") });
    f.pulls.set(4, { head: commits.halves, files: [{ filename: "list.mjs", status: "modified" }] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 4 })).rejects.toThrow(/missed, so nothing may be released/);
    expect(f.pages.size).toBe(0);
  });

  it("a failed check at the improved commit ends the attempt; a later green-looking pull request is still refused", async () => {
    const f = workspace();
    const id = started(f);
    measureAt(f, id, "perRow");
    measureAt(f, id, "batched");
    expect(checksAt(f, id, "batched", "a manager approves an expense").attempt).toBe("2 of 3");
    f.pulls.set(9, { head: commits.batched, files: [{ filename: "list.mjs", status: "modified" }] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 9 })).rejects.toThrow(/in attempt 2/);
    expect(f.improvement().state).toBe("improving");
  });

  it("keeps the baseline: a later measurement at the release with other results or another value is refused", async () => {
    const f = workspace();
    const id = started(f);
    measureAt(f, id, "perRow");
    measureAt(f, id, "rounds");
    // The rounded results cannot become the baseline afterwards, so they can never pass as unchanged.
    const rounded = measured.get("rounds")!;
    expect(() => measureAt(f, id, "perRow", { results: rounded.results })).toThrow(/baseline stays as it was/);
    expect(() => measureAt(f, id, "perRow", { value: 60 })).toThrow(/baseline stays as it was/);
    expect(measureAt(f, id, "perRow").state).toBe("improving");
    measureAt(f, id, "rounds");
    checksAt(f, id, "rounds");
    f.pulls.set(5, { head: commits.rounds, files: [] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 5 })).rejects.toThrow(/other results than at the release|in attempt 3/);
  });

  it("gives no second card to a target already delivered on the same release when only the schedule changes", async () => {
    const f = workspace();
    const id = started(f);
    measureAt(f, id, "perRow");
    measureAt(f, id, "batched");
    checksAt(f, id, "batched");
    f.pulls.set(9, { head: commits.batched, files: [{ filename: "list.mjs", status: "modified" }] });
    await f.call("finish_improvement", { improvement: id, pull_request: 9 });
    f.store.saveMaintenancePolicy("grp_a", { ...f.store.maintenancePolicy("grp_a", "app_1")!, revision: 2, schedule: { days: [1], time: "07:00" } });
    expect(f.sync()).toEqual([]);
    expect(f.cards).toHaveLength(1);
    // A new goal is a new target to reach: it gets its card.
    f.store.saveMaintenancePolicy("grp_a", { ...f.store.maintenancePolicy("grp_a", "app_1")!, revision: 3, targets: [{ ...TARGET, goal: 1 }] });
    expect(f.sync()).toHaveLength(1);
  });

  it("refuses another workload or row count, which compares nothing, without ending the attempt", () => {
    const f = workspace();
    const id = started(f);
    measureAt(f, id, "perRow");
    expect(() => measureAt(f, id, "batched", { rows: 10, value: 2 })).toThrow(/same rows/);
    expect(() => measureAt(f, id, "batched", { workload: "list 10 expenses" })).toThrow(/exactly that workload/);
    expect(f.improvement()).toMatchObject({ state: "improving", attempt: 1 });
  });

  it("keeps a change outside the policy's enhancements as a proposal, and refuses work under an older policy", async () => {
    const f = workspace();
    f.sync();
    const id = f.improvement().id;
    expect(() => f.call("start_improvement", { improvement: id, enhancement: "Rewrite the database" })).toThrow(/not one of the enhancements the policy allows. Keep it as a proposal/);
    expect(f.improvement().state).toBe("waiting");

    f.call("start_improvement", { improvement: id, enhancement: "Fewer requests for lists" });
    measureAt(f, id, "perRow");
    measureAt(f, id, "batched");
    checksAt(f, id, "batched");
    // The person approves a new revision: the old improvement stops, and the target gets a new card.
    f.store.saveMaintenancePolicy("grp_a", { ...f.store.maintenancePolicy("grp_a", "app_1")!, revision: 2, allowedEnhancements: ["Cache the list"] });
    f.sync();
    expect(f.store.improvement("grp_a", id)).toMatchObject({ state: "stopped", outcome: expect.stringContaining("revision 2") });
    expect(f.cards).toHaveLength(2);
    f.pulls.set(9, { head: commits.batched, files: [{ filename: "list.mjs", status: "modified" }] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 9 })).rejects.toThrow(/stopped, so nothing may be released/);
    // The new improvement cannot use the old enhancement.
    expect(() => f.call("start_improvement", { improvement: f.improvement().id, enhancement: "Fewer requests for lists" })).toThrow(/Keep it as a proposal/);
  });

  it("refuses a pull request that deletes a test, goes elsewhere or whose checks fail, and stops after Stop", async () => {
    const f = workspace();
    const id = started(f);
    measureAt(f, id, "perRow");
    measureAt(f, id, "batched");
    checksAt(f, id, "batched");
    f.pulls.set(1, { head: commits.batched, files: [{ filename: "test/list.test.ts", status: "removed" }] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 1 })).rejects.toThrow(/deletes tests/);
    f.pulls.set(2, { head: commits.batched, base: "develop", files: [] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 2 })).rejects.toThrow(/goes into develop/);
    f.pulls.set(3, { head: commits.batched, checks: "failure", files: [] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 3 })).rejects.toThrow(/check of pull request 3 failed/);
    setHealthStopped(f.store, "grp_a", "app_1", true, "p1", ["agent_1"], Date.now());
    f.pulls.set(4, { head: commits.batched, files: [] });
    await expect(f.call("finish_improvement", { improvement: id, pull_request: 4 })).rejects.toThrow(/stopped the maintenance/);
    expect(f.improvement().state).toBe("improving");
    expect(f.pages.size).toBe(0);
  });

  it("stops when the budget is used, and gives no card without enhancements or release rights", () => {
    let spent = 1;
    const f = workspace({ budgetCents: 50 }, { spent: () => spent });
    const id = started(f);
    spent = 1.6;
    expect(() => measureAt(f, id, "perRow")).toThrow(/budget was used/);
    expect(f.improvement().state).toBe("stopped");

    expect(workspace({ allowedEnhancements: [] }).sync()).toEqual([]);
    expect(workspace({ releaseRights: "none" }).sync()).toEqual([]);
    expect(workspace({ targets: [] }).sync()).toEqual([]);
  });

  it("only the agent that started it records results, and a key in a summary is refused", () => {
    const f = workspace();
    const id = started(f);
    expect(() => measureAt(f, id, "perRow", { summary: "token ghp_abcdefghijkl" })).toThrow(/looks like a key/);
    expect(() => f.call("record_improvement_evidence", { improvement: id, kind: "measurement", workload: WORKLOAD, rows: 50, value: 51, results: "sha256:aaaaaaaa", commit: commits.perRow, summary: "x" }, "agent_2")).toThrow(/another agent/);
  });
});
