import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { approveRun, newRun, recordOperation, FactoryError, type Approval } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";

// The factory's runs and policies on the Cloud host (card kcard_a1c469168f): the same store as on a person's own
// computer, over the workspace object's database.

const worker = (exports as unknown as { default: Fetcher }).default;

async function makeWorkspace(name: string): Promise<string> {
  const response = await worker.fetch("https://catervas.test/api/groups", {
    method: "POST",
    headers: { [STAND_IN_HEADER]: "ada", "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return ((await response.json()) as { id: string }).id;
}

const inside = <T>(groupId: string, work: (store: Store) => T | Promise<T>): Promise<T> =>
  runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) =>
    work((instance as unknown as { workspace: { store: Store } }).workspace.store),
  );

const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_1", specRevision: 2, repository: "acme/x", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: [],
};

describe("factory runs in a Cloud workspace", () => {
  it("keeps a run, records an operation once and refuses another workspace's run", async () => {
    const groupId = await makeWorkspace("Factory cloud");
    const run = approveRun(newRun({ id: "run_c1", workspaceId: groupId, applicationId: "app_1", now: 1 }), approval, 2);
    await inside(groupId, (store) => store.saveFactoryRun(groupId, run));
    const times = await inside(groupId, (store) => {
      let first = 0;
      for (let n = 0; n < 2; n++) {
        store.changeFactoryRun(groupId, "run_c1", (each) => {
          const recorded = recordOperation(each, "op-1", 3);
          if (recorded.first) first++;
          return recorded.run;
        });
      }
      return first;
    });
    expect(times).toBe(1);
    expect((await inside(groupId, (store) => store.factoryRun(groupId, "run_c1")))!.operations).toEqual(["op-1"]);
    expect(await inside(groupId, (store) => store.unfinishedFactoryRuns(groupId).length)).toBe(1);
    await expect(inside(groupId, (store) => store.saveFactoryRun(groupId, { ...run, workspaceId: "grp_other" }))).rejects.toThrow(FactoryError);
  });
});
