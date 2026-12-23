import { describe, expect, it } from "vitest";
import type { PhoneAgent, PhoneArtifact, PhoneGroup, PhoneService } from "@catervas/remote";
import type { PhoneThread } from "../../src/phone";
import { LOOSE, agentsIn, artifactTree, byDay, greeting, offeredAgent, recentThreads, servicesFor, shownSpace, spacesOf, waitingBySpace } from "../../src/places";

const agent = (id: string, groupId: string | null, more: Partial<PhoneAgent> = {}): PhoneAgent => ({ id, name: id, program: "claude-code", groupId, state: "running", activity: "idle", waitingForResult: false, error: null, jobsOnly: false, retired: null, canSteer: false, pendingPermissions: [], chatQuestions: [], ...more });
const group = (id: string): PhoneGroup => ({ id, name: id, colour: "teal", members: [] });
const thread = (agentId: string, sessionId: string, lastActiveAt: number, state: PhoneThread["state"] = { settled: false, reason: "idle" } as PhoneThread["state"]): PhoneThread => ({ agentId, sessionId, agentName: agentId, title: sessionId, lastActiveAt, state, requests: [] });

describe("the workspaces of the phone", () => {
  it("lists each workspace, and the agents in none only when there are some", () => {
    expect(spacesOf([group("a"), group("b")], [agent("x", "a")]).map((each) => each.id)).toEqual(["a", "b"]);
    expect(spacesOf([group("a")], [agent("x", null)]).map((each) => each.id)).toEqual(["a", LOOSE]);
  });

  it("shows the workspace of last time, else the first with an agent, else the first", () => {
    const spaces = spacesOf([group("a"), group("b")], []);
    expect(shownSpace(spaces, [agent("x", "b")], "a")).toBe("a");
    expect(shownSpace(spaces, [agent("x", "b")], "gone")).toBe("b");
    expect(shownSpace(spaces, [], null)).toBe("a");
    expect(shownSpace([], [], "a")).toBeNull();
  });

  it("offers only the agents of the workspace on the screen that a person can write to", () => {
    const all = [agent("x", "a"), agent("y", "b"), agent("jobs", "a", { jobsOnly: true }), agent("old", "a", { retired: "Its program left." }), agent("loose", null)];
    expect(agentsIn(all, "a").map((each) => each.id)).toEqual(["x"]);
    expect(agentsIn(all, LOOSE).map((each) => each.id)).toEqual(["loose"]);
  });

  it("offers the agent chosen last there, else one that runs, else the first", () => {
    const list = [agent("x", "a", { state: "stopped" }), agent("y", "a")];
    expect(offeredAgent(list, "x")?.id).toBe("x");
    expect(offeredAgent(list, "other")?.id).toBe("y");
    expect(offeredAgent([list[0]!], null)?.id).toBe("x");
    expect(offeredAgent([], "x")).toBeNull();
  });

  it("counts what waits on the person in each workspace, each thread one time", () => {
    const needs = { settled: false, reason: "needs-you" } as PhoneThread["state"];
    const asks = agent("x", "a", { chatQuestions: [{ id: "q", sessionId: "s1", questions: [], askedAt: 1 }] });
    const threads = { a: [thread("x", "s1", 1, needs), thread("x", "s2", 2, needs)], b: [thread("y", "s3", 1)] };
    expect(waitingBySpace([asks, agent("y", "b")], threads)).toEqual({ a: 2 });
  });
});

describe("the threads of an agent in the sidebar", () => {
  it("are its newest five", () => {
    const list = [1, 5, 3, 7, 2, 6].map((at) => thread("x", `s${at}`, at));
    expect(recentThreads([...list, thread("y", "other", 99)], "x").map((each) => each.sessionId)).toEqual(["s7", "s6", "s5", "s3", "s2"]);
  });

  it("stand under the day of their last change", () => {
    const now = new Date(2026, 11, 22, 12).getTime();
    const day = 24 * 60 * 60_000;
    const days = byDay([thread("x", "old", new Date(2025, 4, 1, 9).getTime()), thread("x", "now", now), thread("x", "before", now - day), thread("x", "early", now - 60_000)], now, (each) => each.lastActiveAt);
    expect(days.map((each) => [each.label, each.threads.map((one) => one.sessionId)])).toEqual([["Today", ["now", "early"]], ["Yesterday", ["before"]], ["1 May 2025", ["old"]]]);
  });
});

it("greets with the name of the workspace", () => {
  expect(greeting("Catervas")).toBe("What should happen on Catervas today?");
  expect(greeting(null)).toBe("What should happen today?");
});

describe("the artifacts", () => {
  const artifact = (id: string, parentId: string | null = null): PhoneArtifact => ({ id, kind: "page", name: `Page ${id}`, emoji: null, parentId, updatedAt: 1 });
  const rows = (list: PhoneArtifact[], words?: string) => artifactTree(list, words).map(({ artifact: each, depth }) => `${depth}${each.id}`);

  it("stand each under the one it sits inside", () => {
    expect(rows([artifact("a"), artifact("b"), artifact("a1", "a"), artifact("a2", "a"), artifact("deep", "a1")])).toEqual(["0a", "1a1", "2deep", "1a2", "0b"]);
  });
  it("never leave one out, also when its place is gone", () => {
    expect(rows([artifact("a", "gone")])).toEqual(["0a"]);
  });
  it("are found by a part of their name", () => {
    expect(rows([artifact("a"), artifact("b", "a")], " page B ")).toEqual(["0b"]);
  });
});

describe("the connectors", () => {
  const service = (name: string, state: PhoneService["state"] = "offered", category = "Payments"): PhoneService => ({ name, title: name, category, description: `Works with ${name}`, state });
  it("begin with what needs the person, then what is connected, then the known ones", () => {
    const parts = servicesFor([service("zeta"), service("notion"), service("mine", "connected"), service("lost", "sign-in")], "");
    expect(parts.map((part) => [part.title, part.services.map((each) => each.name)])).toEqual([["Needs a sign-in", ["lost"]], ["Connected", ["mine"]], ["Often used", ["notion"]], ["Payments", ["zeta"]]]);
  });
  it("put a service of the name before one that only speaks of it", () => {
    const about = { ...service("alpha"), description: "Sends to notion" };
    expect(servicesFor([about, service("notion")], "Notion")).toEqual([{ title: "Found", services: [service("notion"), about] }]);
    expect(servicesFor([about], "nothing")).toEqual([]);
  });
});
