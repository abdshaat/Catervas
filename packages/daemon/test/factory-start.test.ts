import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GroupSpec, FactoryError, approveRun, moveRun, newRun, type Approval } from "@catervas/core";
import { FactoryStarter, type StartHost } from "../src/factory/start.js";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

let home: string | null = null;
afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

const group = (id: string) => GroupSpec.parse({ id, ownerId: "owner", name: id, connectors: [], skills: [], github: null });
function open() {
  home = tempHome();
  const store = new Store(path.join(home, "catervas.db"));
  store.account.saveGroup(group("grp_a"));
  store.account.saveGroup(group("grp_b"));
  return store;
}

const body = { page: "Expenses spec", specRevision: 4, repository: "acme/expenses", branch: "factory/expenses", tests: ["pnpm test"], budgetCents: 5000, operations: ["write-branch", "open-pull-request"] };

function starter(store: Store, change: Partial<{ revision: number; problem: string | null; model: boolean }> = {}) {
  const state = { revision: 4, problem: null as string | null, model: true, ...change };
  const host: StartHost = {
    store,
    page: () => ({ id: "page_spec", name: "Expenses spec", revision: state.revision }),
    repositoryProblem: () => state.problem,
    modelReady: () => state.model,
    now: () => 1000,
  };
  return { starter: new FactoryStarter(host), state };
}

describe("starting one run from an approved spec revision", () => {
  it("one approval starts one run, bound to the exact spec, repository, branch, tests, budget and operations", () => {
    const store = open();
    const { starter: s } = starter(store);
    const run = s.approve("grp_a", { id: "person_1" }, body);
    expect(run).toMatchObject({ state: "approved", workspaceId: "grp_a", approval: { approvedBy: "person_1", specPage: "page_spec", specRevision: 4, repository: "acme/expenses", branch: "factory/expenses", tests: ["pnpm test"], budgetCents: 5000, repairLimit: 3, operations: ["write-branch", "open-pull-request"] } });
    expect(store.factoryRun("grp_a", run.id)).toEqual(run);
    expect(store.factoryRuns("grp_b")).toEqual([]);
  });

  it("a second approval of the same revision, or while a run is going, cannot start a second run", () => {
    const store = open();
    const { starter: s } = starter(store);
    const first = s.approve("grp_a", { id: "p" }, body);
    expect(() => s.approve("grp_a", { id: "p" }, body)).toThrow(new RegExp(`already approved: run ${first.id}`));
    expect(() => s.approve("grp_a", { id: "p" }, { ...body, specRevision: 4, branch: "another" })).toThrow(/already approved/);
    // A newer revision still waits for the run that is going.
    const newer = starter(store, { revision: 5 }).starter;
    expect(() => newer.approve("grp_a", { id: "p" }, { ...body, specRevision: 5 })).toThrow(/still going/);
    expect(store.factoryRuns("grp_a")).toHaveLength(1);
    // Once the run ends, the next revision may start; another workspace was never in the way.
    store.changeFactoryRun("grp_a", first.id, (run) => moveRun(run, "cancelled", 2000));
    expect(newer.approve("grp_a", { id: "p" }, { ...body, specRevision: 5 }).approval!.specRevision).toBe(5);
    expect(s.approve("grp_b", { id: "p" }, body).workspaceId).toBe("grp_b");
  });

  it("an edited spec, a missing repository right or a model that has not passed its test starts nothing", () => {
    const store = open();
    expect(() => starter(store, { revision: 5 }).starter.approve("grp_a", { id: "p" }, body)).toThrow(/changed after you read it/);
    expect(() => starter(store, { problem: "No GitHub account is connected." }).starter.approve("grp_a", { id: "p" }, body)).toThrow(/No GitHub account/);
    expect(() => starter(store, { model: false }).starter.approve("grp_a", { id: "p" }, body)).toThrow(/passed its test/);
    expect(() => starter(store).starter.approve("grp_a", { id: "p" }, { ...body, tests: [] })).toThrow(/not complete/);
    expect(() => starter(store).starter.approve("grp_a", { id: "p" }, { ...body, specRevision: undefined })).toThrow(/revision/);
    expect(store.factoryRuns("grp_a")).toEqual([]);
  });

  it("an agent cannot approve its own spec, and a failed run lets the same revision be approved again", () => {
    const approval: Approval = { approvedBy: "ag_1", approvedAt: 1, specPage: "p", specRevision: 1, repository: "a/b", branch: "x", tests: ["t"], repairLimit: 3, budgetCents: null, operations: [] };
    expect(() => approveRun(newRun({ id: "r", workspaceId: "g", applicationId: "a", now: 1 }), approval, 2, ["ag_1"])).toThrow(FactoryError);
    const store = open();
    const { starter: s } = starter(store);
    const first = s.approve("grp_a", { id: "p" }, body);
    store.changeFactoryRun("grp_a", first.id, (run) => moveRun(moveRun(moveRun(run, "planning", 2), "executing", 3), "failed", 4));
    expect(s.approve("grp_a", { id: "p" }, body).id).not.toBe(first.id);
  });
});
