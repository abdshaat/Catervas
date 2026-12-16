import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FactoryError, GroupSpec, type Approval, approveRun, moveRun, newRun, recordOperation, type MaintenancePolicy } from "@catervas/core";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

let home: string | null = null;
afterEach(() => {
  if (home) fs.rmSync(home, { recursive: true, force: true });
  home = null;
});

const group = (id: string) => GroupSpec.parse({ id, ownerId: "owner", name: id, connectors: [], skills: [], github: null });
const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/x", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: [],
};
const policy: MaintenancePolicy = {
  version: 1, workspaceId: "grp_a", applicationId: "app_1", runId: "run_1", revision: 1, environment: "test", releaseId: "r1", healthUrl: "https://t.example/health",
  schedule: { days: [1, 2, 3, 4, 5], everyMinutes: 15 }, journeys: ["submit an expense"], allowedFixes: [], allowedEnhancements: [], targets: [], budgetCents: null,
  releaseRights: "none", stopConditions: [], approvedBy: "p1", approvedAt: 1,
};

function open(): { file: string; store: Store } {
  home = tempHome();
  const file = path.join(home, "catervas.db");
  const store = new Store(file);
  store.account.saveGroup(group("grp_a"));
  store.account.saveGroup(group("grp_b"));
  return { file, store };
}

describe("factory runs in the store", () => {
  it("keeps a run through a restart and lists the unfinished ones", () => {
    const { file, store } = open();
    const run = approveRun(newRun({ id: "run_1", workspaceId: "grp_a", applicationId: "app_1", now: 1 }), approval, 2);
    store.saveFactoryRun("grp_a", run);
    store.saveFactoryRun("grp_a", moveRun(newRun({ id: "run_2", workspaceId: "grp_a", applicationId: "app_1", now: 1 }), "cancelled", 3));
    store.close();
    const again = new Store(file);
    expect(again.factoryRun("grp_a", "run_1")).toEqual(run);
    expect(again.unfinishedFactoryRuns("grp_a").map((each) => each.id)).toEqual(["run_1"]);
    again.close();
  });

  it("never shows or changes a run of another workspace", () => {
    const { store } = open();
    const run = newRun({ id: "run_1", workspaceId: "grp_a", applicationId: "app_1", now: 1 });
    expect(() => store.saveFactoryRun("grp_b", run)).toThrow(FactoryError);
    store.saveFactoryRun("grp_a", run);
    expect(store.factoryRun("grp_b", "run_1")).toBeNull();
    expect(store.factoryRuns("grp_b")).toEqual([]);
    expect(() => store.changeFactoryRun("grp_b", "run_1", (each) => each)).toThrow(/no run/);
  });

  it("records an operation once, also when the change is repeated after a restart", () => {
    const { file, store } = open();
    store.saveFactoryRun("grp_a", newRun({ id: "run_1", workspaceId: "grp_a", applicationId: "app_1", now: 1 }));
    let done = 0;
    const once = () =>
      store.changeFactoryRun("grp_a", "run_1", (run) => {
        const recorded = recordOperation(run, "open-pr-1", 5);
        if (recorded.first) done++;
        return recorded.run;
      });
    once();
    store.close();
    const again = new Store(file);
    again.changeFactoryRun("grp_a", "run_1", (run) => {
      const recorded = recordOperation(run, "open-pr-1", 6);
      if (recorded.first) done++;
      return recorded.run;
    });
    expect(done).toBe(1);
    expect(again.factoryRun("grp_a", "run_1")!.operations).toEqual(["open-pr-1"]);
    again.close();
  });

  it("saves nothing when a change fails, and refuses a change of identity", () => {
    const { store } = open();
    store.saveFactoryRun("grp_a", newRun({ id: "run_1", workspaceId: "grp_a", applicationId: "app_1", now: 1 }));
    expect(() => store.changeFactoryRun("grp_a", "run_1", (run) => moveRun(run, "delivered", 2))).toThrow(FactoryError);
    expect(store.factoryRun("grp_a", "run_1")!.state).toBe("draft");
    expect(() => store.changeFactoryRun("grp_a", "run_1", (run) => ({ ...run, applicationId: "other" }))).toThrow(/keeps its id/);
  });

  it("keeps a maintenance policy and the time of the last check, for one workspace only", () => {
    const { store } = open();
    store.saveMaintenancePolicy("grp_a", policy);
    expect(() => store.saveMaintenancePolicy("grp_b", policy)).toThrow(FactoryError);
    expect(store.maintenancePolicy("grp_a", "app_1")).toEqual(policy);
    expect(store.maintenancePolicy("grp_b", "app_1")).toBeNull();
    expect(store.lastFactoryCheck("grp_a", "app_1")).toBeNull();
    store.setLastFactoryCheck("grp_a", "app_1", 99);
    expect(store.lastFactoryCheck("grp_a", "app_1")).toBe(99);
  });
});
