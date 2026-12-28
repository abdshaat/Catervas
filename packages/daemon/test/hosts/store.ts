import { describe, expect, it } from "vitest";
import { AgentSpec, GroupSpec } from "@catervas/core";
import type { TestHost } from "./host.js";
import { places } from "./places.js";

export const group = (id = "grp_host") => GroupSpec.parse({ id, ownerId: "local", name: `Host test ${id}` });
export const agent = (id: string, name: string, groupId: string | null) =>
  AgentSpec.parse({
    id,
    ownerId: "local",
    name,
    harness: { id: "fake" },
    runtime: { type: "local" },
    settings: {},
    toolchains: null,
    approvals: "auto-all",
    autostart: false,
    group: groupId === null ? null : { groupId },
  });

/** What the store must do over any host's database. */
export function describeStore(host: TestHost): void {
  describe(`${host.name}: the store`, () => {
    const opened = places(host);

    it("keeps workspaces, agents, conversations and events when it is opened again", () => {
      const { store, reopen } = opened.open();
      store.saveGroup(group());
      store.insertAgent(agent("ag_ada", "Ada", "grp_host"), "stopped");
      store.insertSession({ id: "ses_1", agentId: "ag_ada", harnessSessionId: "h1", title: null, epoch: 0, createdAt: 1 } as never, "local");
      store.insertEvent("ag_ada", { seq: 1, sessionId: "ses_1", ts: 2, event: { type: "turn.start" } } as never);
      store.insertEvent("ag_ada", { seq: 2, sessionId: "ses_1", ts: 3, event: { type: "turn.end", reason: "done" } } as never);
      const again = reopen();
      expect(again.listGroups().map((each) => each.spec.id)).toEqual(["grp_host"]);
      expect(again.getAgent("ag_ada")?.spec.name).toBe("Ada");
      expect(again.getSession("ag_ada", "ses_1")).not.toBeNull();
      expect(again.maxSeq("ag_ada")).toBe(2);
      // An event already kept is not kept twice.
      expect(again.insertEvent("ag_ada", { seq: 2, sessionId: "ses_1", ts: 3, event: { type: "turn.end", reason: "done" } } as never)).toBe(false);
    });

    it("makes several changes as one: all of them, or none when one fails", () => {
      const { store } = opened.open();
      expect(() =>
        store.inTransaction(() => {
          store.saveGroup(group("grp_kept"));
          throw new Error("stopped half-way");
        }),
      ).toThrow("stopped half-way");
      expect(store.listGroups()).toEqual([]);
      store.inTransaction(() => {
        store.saveGroup(group("grp_a"));
        store.saveGroup(group("grp_b"));
      });
      expect(store.listGroups().map((each) => each.spec.id).sort()).toEqual(["grp_a", "grp_b"]);
    });

    it("keeps its wake-up times when it is opened again", () => {
      const { store, reopen } = opened.open();
      store.setWakeup("notices", "tick", 1_000);
      store.setWakeup("jobs", "clock", 2_000);
      const again = reopen();
      expect(again.wakeups("notices").map((each) => [each.key, each.at])).toEqual([["tick", 1_000]]);
      expect(again.wakeups("jobs").map((each) => [each.key, each.at])).toEqual([["clock", 2_000]]);
    });
  });
}
