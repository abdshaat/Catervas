import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSpec, GroupSpec } from "@catervas/core";
import { checkedOnce } from "../src/checked-once.js";
import { AccountData } from "../src/store-account.js";
import { AgentData } from "../src/store-agent.js";
import { Vault } from "../src/vault.js";
import { Store } from "../src/store.js";
import { boot, tempHome, type Client } from "./helpers.js";

/*
 * A person who works for many customers has a workspace for each. The lists that every open dashboard reads once read
 * all workspaces again for each agent: with 200 of them, one list took a quarter of a second, during which Catervas
 * answered nobody else.
 */
const plain = { runtime: { type: "local" }, settings: {}, toolchains: null, approvals: "ask", autostart: true };
const homes: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});
const home = () => {
  const made = tempHome();
  homes.push(made);
  return made;
};

describe("many workspaces", () => {
  it("reads all workspaces and all agents as often with twelve workspaces as with three", async () => {
    const client: Client = await boot(home());
    try {
      const make = async (from: number, to: number) => {
        for (let at = from; at < to; at++) {
          const group = await client.call<{ id: string }>("POST", "/api/groups", { name: `Customer ${at}` });
          await client.call("POST", "/api/agents", { name: `helper-${at}`, harness: { id: "fake" }, groupId: group.id, start: false });
        }
      };
      const groups = vi.spyOn(AccountData.prototype, "listGroups");
      const agents = vi.spyOn(AgentData.prototype, "listAgents");
      const reads = async () => {
        const counted: Record<string, number> = {};
        for (const route of ["/api/agents", "/api/goals", "/api/approvals", "/api/usage", "/api/groups"]) {
          groups.mockClear();
          agents.mockClear();
          await client.call("GET", route);
          counted[route] = groups.mock.calls.length + agents.mock.calls.length;
        }
        return counted;
      };
      await make(0, 3);
      const few = await reads();
      await make(3, 12);
      expect(await reads()).toEqual(few);
    } finally {
      await client.daemon.close();
    }
  });

  it("checks a saved setup once, gives each reader its own copy, and forgets the oldest when there are too many", () => {
    const checks: unknown[] = [];
    const read = checkedOnce((value) => (checks.push(value), { list: value as number[] }), 40);
    read("[1]").list.push(9);
    expect(read("[1]")).toEqual({ list: [1] });
    expect(checks).toHaveLength(1);
    read("[2]");
    read("[3]");
    expect(read("[1]")).toEqual({ list: [1] });
    expect(checks).toHaveLength(4);
    // One that is larger than all the room is read all the same.
    const long = JSON.stringify(Array.from({ length: 50 }, () => 7));
    expect(read(long)).toEqual({ list: JSON.parse(long) });
    expect(() => checkedOnce(() => { throw new Error("no setup"); })("{}")).toThrow("no setup");
  });

  it("writes the file of the saved keys only when a key was removed", () => {
    const at = home();
    const file = path.join(at, "vault.enc");
    const vault = new Vault(file, path.join(at, "vault.key"));
    vault.removePrefix("agent/none/");
    expect(fs.existsSync(file)).toBe(true);
    vault.set("agent/a/key", "one");
    vault.set("agent/b/key", "two");
    const before = fs.readFileSync(file);
    vault.removePrefix("agent/c/");
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    // Only the person can read it, also when something else gave it other rights since.
    fs.chmodSync(file, 0o644);
    vault.removePrefix("agent/c/");
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    vault.removePrefix("agent/a/");
    const again = new Vault(file, path.join(at, "vault.key"));
    expect([again.get("agent/a/key"), again.get("agent/b/key")]).toEqual([undefined, "two"]);
  });

  it("finds one workspace and its agents as the whole lists hold them, also after a change", () => {
    const store = new Store(path.join(home(), "catervas.db"));
    try {
      for (let at = 0; at < 6; at++) {
        store.account.saveGroup(GroupSpec.parse({ id: `grp_${at}`, ownerId: "local", name: `Customer ${at}`, skills: at % 2 ? ["a-skill"] : [] }));
        for (let each = 0; each < at % 3; each++) {
          store.insertAgent(AgentSpec.parse({ id: `ag_${at}${each}`, ownerId: "local", name: `helper-${at}-${each}`, harness: { id: "fake" }, ...plain, group: { groupId: `grp_${at}` } }), "stopped");
        }
      }
      // An agent in no workspace, whose settings name one.
      store.insertAgent(AgentSpec.parse({ id: "ag_alone", ownerId: "local", name: "alone", harness: { id: "fake" }, ...plain, settings: { note: "grp_1" } }), "stopped");
      const same = () => {
        for (const id of ["grp_0", "grp_1", "grp_2", "grp_5", "grp_gone", "grp_", ""]) {
          expect(store.getGroup(id)).toEqual(store.listGroups().find((group) => group.spec.id === id) ?? null);
          expect(store.agentsIn(id)).toEqual(store.listAgents().filter((record) => record.spec.group?.groupId === id));
        }
      };
      same();
      store.account.saveGroup({ ...store.getGroup("grp_1")!.spec, name: "Renamed", colour: "plum" } as GroupSpec);
      store.updateSpec({ ...store.getAgent("ag_10")!.spec, name: "renamed" });
      store.account.deleteGroup("grp_0");
      same();
      expect(store.getGroup("grp_1")?.spec.name).toBe("Renamed");
      // Each reader gets a copy of its own, so that a change to one is not a change to the next.
      store.getGroup("grp_1")!.spec.skills.push("mine");
      expect(store.getGroup("grp_1")!.spec.skills).toEqual(["a-skill"]);
    } finally {
      store.close();
    }
  });
});
