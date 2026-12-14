import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FactoryRun } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type KanbanCardDetail } from "../src/index.js";
import { readinessProblems, startFactoryRun, type StartReadiness, type StartStore } from "../src/factory/start.js";
import type { KanbanEpicRecord } from "../src/store-workspace.js";
import { Client, tempHome } from "./helpers.js";

// Starting one software factory run from an approved spec (MVP epic, card kcard_ba550eaf53).

const READY: StartReadiness = { github: { signedIn: true, repositories: ["acme/expenses"] }, models: [{ label: "Main", usable: true }] };
const body = { agentId: "ag_cato", specRevision: 3, repository: "acme/expenses", branch: "main", tests: ["pnpm test"], budgetCents: 2000, operations: ["write-branch", "open-pull-request"] };

/** A workspace store and board in memory: one epic, kcard_e, with the spec page page_s at revision 3. */
function fakes(options: { epicFails?: string } = {}) {
  const runs: FactoryRun[] = [];
  const page = { groupId: "g1", kind: "page", revision: 3 };
  const epics = new Map<string, KanbanEpicRecord>([["kcard_e", { cardId: "kcard_e", specPage: "page_s", specName: "Spec", state: "draft", agentId: null, createdAt: 1 }]]);
  const started: string[] = [];
  const store: StartStore = {
    factoryRuns: (g, app) => runs.filter((run) => run.workspaceId === g && (app === undefined || run.applicationId === app)),
    saveFactoryRun: (_g, run) => {
      const at = runs.findIndex((each) => each.id === run.id);
      if (at >= 0) runs[at] = run;
      else runs.push(run);
    },
    getItem: (id) => (id === "page_s" ? page : undefined),
    listKanbanEpics: (ids) => new Map([...epics].filter(([id]) => ids.includes(id))),
    factoryPlan: (_g, id) => (id === "kcard_e" ? { version: 1, requirements: [{ id: "R1", text: "A person signs in." }], covers: { kcard_t: ["R1"] }, refusals: { kcard_t: ["a wrong password"] } } : null),
    // Like the store: a change that throws keeps nothing.
    inTransaction: (work) => {
      const before = runs.map((run) => ({ ...run }));
      try {
        return work();
      } catch (error) {
        runs.splice(0, runs.length, ...before);
        throw error;
      }
    },
  };
  const leaf = (id: string, title: string, waits: string[] = []) => ({ card: { id, title, waitsFor: waits.map((each) => ({ id: each, done: false })) }, done: false, ready: true, children: [] });
  const kanban = {
    readEpic: () => ({ tree: [leaf("kcard_t", "Sign in"), leaf("kcard_f", "Check the whole product", ["kcard_t"])] }) as any,
    startEpic: (_g: string, id: string, agentId: string) => {
      if (options.epicFails) throw new Error(options.epicFails);
      started.push(`${id}:${agentId}`);
      return {} as KanbanCardDetail;
    },
  };
  return { store, kanban, runs, page, started };
}

describe("starting a run from an approved spec", () => {
  it("one approval makes one approved run, bound to the exact spec, repository, branch, tests, budget and operations", () => {
    const f = fakes();
    const run = startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, "person_ada", READY, 50);
    expect(run).toMatchObject({ state: "executing", workspaceId: "g1", applicationId: "kcard_e", requirements: [{ id: "R1" }] });
    expect(run.steps.map((step) => [step.id, step.after, step.covers, step.state])).toEqual([
      ["kcard_t", [], ["R1"], "waiting"],
      ["kcard_f", ["kcard_t"], ["R1"], "waiting"],
    ]);
    expect(run.approval).toEqual({
      approvedBy: "person_ada", approvedAt: 50, specPage: "page_s", specRevision: 3, repository: "acme/expenses", branch: "main",
      tests: ["pnpm test"], repairLimit: 3, budgetCents: 2000, operations: ["write-branch", "open-pull-request"],
    });
    expect(f.started).toEqual(["kcard_e:ag_cato"]);
    expect(f.runs).toHaveLength(1);
  });

  it("refuses a second approval while the run goes on, and the same revision once it was delivered", () => {
    const f = fakes();
    startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, "person_ada", READY);
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, "person_ada", READY)).toThrow(/already executing/);
    f.runs[0] = { ...f.runs[0]!, state: "delivered" };
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, "person_ada", READY)).toThrow(/already built and delivered/);
    expect(f.runs).toHaveLength(1);
    expect(f.started).toHaveLength(1);
  });

  it("refuses an edited spec, an agent as approver, production, and a workspace that is not ready, and saves nothing", () => {
    const f = fakes();
    f.page.revision = 4;
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, "person_ada", READY)).toThrow(/revision 4, not 3/);
    f.page.revision = 3;
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, null, READY)).toThrow(/never an agent/);
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", { ...body, operations: ["deploy-production"] }, "person_ada", READY)).toThrow(/cannot be allowed to deploy-production/);
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, "person_ada", { ...READY, github: { signedIn: false, repositories: null } })).toThrow(/no GitHub sign-in/);
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", { ...body, repository: "acme/other" }, "person_ada", READY)).toThrow(/acme\/other is not one of the repositories/);
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, "person_ada", { ...READY, models: [{ label: "Main", usable: null }] })).toThrow(/real tool call/);
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_x", body, "person_ada", READY)).toThrow(/not an epic/);
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", { ...body, tests: [] }, "person_ada", READY)).toThrow(/at least one test/);
    expect(f.runs).toHaveLength(0);
    expect(f.started).toHaveLength(0);
  });

  it("keeps no run when the epic cannot start on the chosen agent", () => {
    const f = fakes({ epicFails: "Jobs only." });
    expect(() => startFactoryRun(f.store, f.kanban, "g1", "kcard_e", body, "person_ada", READY)).toThrow(/Jobs only/);
    expect(f.runs).toHaveLength(0);
  });

  it("names every readiness problem in words the person can act on", () => {
    expect(readinessProblems(READY, "acme/expenses")).toEqual([]);
    expect(readinessProblems({ github: { signedIn: true, repositories: [] }, models: [{ label: "A", usable: true }] }, "any/repo")).toEqual([]);
    expect(readinessProblems({ github: { signedIn: false, repositories: null }, models: [] }, "acme/expenses")).toHaveLength(2);
  });
});

describe("starting a run on the daemon", () => {
  let client: Client;
  let shop: GroupView;
  let agent: AgentView;

  async function tool(name: string, args: Record<string, unknown>): Promise<any> {
    const servers: { name: string; url: string; headers: { name: string; value: string }[] }[] = await client.connectors(agent.id);
    const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: server.headers.find((h) => h.name === "Authorization")!.value },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result;
    return JSON.parse(result.content[0].text as string);
  }

  beforeAll(async () => {
    client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
    shop = await client.call<GroupView>("POST", "/api/groups", { name: "Expenses" });
    agent = await client.createAgent({ name: "builder", groupId: shop.id });
  });
  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
  });

  it("refuses to start before GitHub and a tested model are connected, and leaves the epic a draft", async () => {
    const page = await tool("create_page", { name: "Expense app: spec", markdown: "# Goal\n\nAn expense app." });
    const made = await tool("create_epic", {
      title: "Expense app",
      spec_page: "Expense app: spec",
      requirements: [{ id: "R1", text: "A person signs in." }],
      cards: [{ key: "a", title: "Sign in", done_when: ["A person signs in."], covers: ["R1"], fails_when: ["a wrong password"] }],
    });
    const epicId = made.epic?.id ?? made.id;
    const revision = (await tool("read_page", { page: page.id })).revision as number;
    await expect(
      client.call("POST", `/api/groups/${shop.id}/kanban/cards/${epicId}/factory-run`, { ...body, agentId: agent.id, specRevision: revision }),
    ).rejects.toThrow(/no GitHub sign-in.*Model center has no model/);
    expect(await client.call<FactoryRun[]>("GET", `/api/groups/${shop.id}/factory/runs`)).toEqual([]);
    const epic = await client.call<KanbanCardDetail & { epic?: { state: string } }>("GET", `/api/groups/${shop.id}/kanban/cards/${epicId}`);
    expect(JSON.stringify(epic)).not.toMatch(/started the epic/);
  });

  it("refuses an agent that is not in the workspace", async () => {
    await expect(client.call("POST", `/api/groups/${shop.id}/kanban/cards/kcard_none/factory-run`, { ...body, agentId: "ag_none" })).rejects.toThrow(/no such agent/);
  });
});
