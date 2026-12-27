import { describe, expect, it } from "vitest";
import type { AgentView, FirstUseView, GroupView, JobStatus } from "@catervas/daemon";
import {
  CHOICES,
  checklistShown,
  newlyDone,
  offerSuggestion,
  spaceOf,
  stepsFor,
  takeSuggestion,
  type Seen,
} from "../src/firstUseLogic.js";

function firstUse(overrides: Partial<FirstUseView> = {}): FirstUseView {
  return { use: "other", words: null, asked: true, hidden: false, ticks: {}, replies: {}, ...overrides };
}

function agent(id: string, groupId: string | null, overrides: Record<string, unknown> = {}): AgentView {
  return {
    id,
    name: id,
    group: groupId ? { id: groupId, name: groupId } : null,
    repositories: [],
    ...overrides,
  } as unknown as AgentView;
}

function group(id: string, members: string[], overrides: Record<string, unknown> = {}): GroupView {
  return { id, name: id, members, github: null, items: [], ...overrides } as unknown as GroupView;
}

function seen(overrides: Partial<Seen> = {}): Seen {
  return { agents: [], groups: [], jobStatuses: [], firstUse: firstUse(), ...overrides };
}

const doneIds = (steps: ReturnType<typeof stepsFor>) => steps.filter((step) => step.done).map((step) => step.id);

describe("the first-use choices", () => {
  // Since 6 December 2026 the question asks for the first project's name and then its kind (owner, in chat), and since
  // 8 December 2026 the first four kinds are the ready-made spaces the owner chose.
  it("offers the six kinds of project, in their order, the first four as ready-made spaces", () => {
    expect(CHOICES.map((choice) => choice.id)).toEqual(["software", "finance", "content", "marketing", "client", "other"]);
    expect(CHOICES.map((choice) => choice.title).slice(0, 4)).toEqual(["Software product", "Financial management", "Content generation", "Marketing"]);
    expect(CHOICES.map((choice) => spaceOf(choice.id))).toEqual(["software", "finance", "content", "marketing", null, null]);
  });
});

describe("the checklist", () => {
  it("starts every use with a workspace, an agent in it and a sign-in", () => {
    for (const choice of CHOICES) {
      const ids = stepsFor(choice.id, seen()).map((step) => step.id);
      expect(ids).toContain("workspace");
      expect(ids.indexOf("agent")).toBeLessThan(ids.indexOf("sign-in"));
      // Six steps at most until 2026-11-22, when the owner asked the checklist to also show the new layout's
      // Waiting on you; the longest checklist, for software, now has seven.
      expect(ids.length).toBeLessThanOrEqual(7);
    }
  });

  it("shows every newcomer where agents ask them, after the sign-in", () => {
    for (const choice of CHOICES) {
      const steps = stepsFor(choice.id, seen());
      const ids = steps.map((step) => step.id);
      expect(ids.indexOf("waiting-on-you")).toBe(ids.indexOf("sign-in") + 1);
      expect(steps.find((step) => step.id === "waiting-on-you")?.button?.action).toEqual({ kind: "waiting" });
    }
  });

  it("offers to make the workspace under the name that suits the kind, where none was made yet", () => {
    const [first] = stepsFor("content", seen());
    expect(first!.button?.action).toEqual({ kind: "make-workspace", name: "Content", space: "content" });
    expect(stepsFor("client", seen())[0]!.button?.action).toEqual({ kind: "make-workspace", name: "My client", space: null });
  });

  it("asks for a client's brief as the first work of client work", () => {
    const steps = stepsFor("client", seen({ agents: [agent("a", "g")], groups: [group("g", ["a"])] }));
    expect(steps.map((step) => step.id).slice(-2)).toEqual(["page", "open-page"]);
    expect(steps.find((step) => step.id === "page")!.title).toMatch(/brief/);
  });

  it("does not count an agent outside any workspace", () => {
    const steps = stepsFor("other", seen({ agents: [agent("loose", null)], groups: [group("g", [])] }));
    expect(doneIds(steps)).toEqual(["workspace"]);
  });

  // Every model access is the workspace's (owner, 13 December 2026): the step ticks when the workspace's Model center
  // gives the agent a key, or once the agent has replied. A key of the agent's own counts for nothing.
  it("counts an agent as having a model once the Model center gives it a key, or once it has replied", () => {
    const g = group("g", ["a"]);
    const plain = agent("a", "g");
    // The agent's own Model center, by agent (owner, 20 December 2026).
    const center = (sourceId: string | null) => ({ a: { sources: [], order: [], atLimit: "fallback", signingIn: null, agent: { id: "a", name: "a", program: "Cato", kinds: ["anthropic"], sourceId, why: null } } }) as never;
    expect(doneIds(stepsFor("other", seen({ agents: [plain], groups: [g], modelCenters: center("msrc_1") })))).toContain("sign-in");
    expect(doneIds(stepsFor("other", seen({ agents: [plain], groups: [g], modelCenters: center(null) })))).not.toContain("sign-in");
    const own = agent("a", "g", { account: { saved: { id: "acc" }, hasKey: true } });
    expect(doneIds(stepsFor("other", seen({ agents: [own], groups: [g] })))).not.toContain("sign-in");
    expect(doneIds(stepsFor("other", seen({ agents: [plain], groups: [g] })))).not.toContain("sign-in");
    const replied = seen({ agents: [plain], groups: [g], firstUse: firstUse({ replies: { a: 5 } }) });
    expect(doneIds(stepsFor("other", replied))).toEqual(["workspace", "agent", "sign-in", "hello"]);
  });

  it("points the sign-in button at the agent that still needs it", () => {
    const steps = stepsFor("other", seen({ agents: [agent("a", "g")], groups: [group("g", ["a"])] }));
    expect(steps.find((step) => step.id === "sign-in")!.button?.action).toEqual({ kind: "sign-in", agentId: "a" });
  });

  it("asks for one agent, and offers no second one once the workspace has it", () => {
    const empty = stepsFor("other", seen({ groups: [group("g", [])] }));
    expect(empty.find((step) => step.id === "agent")).toMatchObject({
      title: "Add an agent to it",
      done: false,
      button: { label: "Add an agent", action: { kind: "add-agent", groupId: "g" } },
    });
    const center = { a: { sources: [], order: [], atLimit: "fallback", signingIn: null, agent: { id: "a", name: "a", program: "Cato", kinds: ["anthropic"], sourceId: "msrc_1", why: null } } } as never;
    for (const choice of CHOICES) {
      const steps = stepsFor(choice.id, seen({ agents: [agent("a", "g")], groups: [group("g", ["a"])], modelCenters: center }));
      expect(steps.find((step) => step.id === "agent")).toMatchObject({ done: true, button: null });
      expect(doneIds(steps)).toContain("sign-in");
    }
  });

  it("asks the agent itself to connect the books, and counts only a later reply as the first task with them", () => {
    const g = group("g", ["a"]);
    const at = (more: Parameters<typeof firstUse>[0]) => stepsFor("finance", seen({ agents: [agent("a", "g")], groups: [g], firstUse: firstUse({ use: "finance", ...more }) }));
    const connect = at({}).find((step) => step.id === "connect")!;
    expect(connect.done).toBe(false);
    expect(connect.button?.action).toMatchObject({ kind: "chat", agentId: "a", suggestion: expect.stringContaining("sign-in link") });
    expect(doneIds(at({ replies: { a: 50 } }))).toContain("connect");
    expect(doneIds(at({ ticks: { connect: 100 }, replies: { a: 50 } }))).not.toContain("first-task");
    expect(doneIds(at({ ticks: { connect: 100 }, replies: { a: 150 } }))).toContain("first-task");
  });

  it("ticks a job once one is switched on, and its run once a run has finished", () => {
    const g = group("g", ["a"]);
    // The Marketing space saves its weekly job switched off, so that job alone does not tick the step.
    const off = { groupId: "g", enabled: false, last: null } as unknown as JobStatus;
    const offSteps = stepsFor("marketing", seen({ groups: [g], jobStatuses: [off] }));
    expect(doneIds(offSteps)).not.toContain("job");
    expect(offSteps.find((step) => step.id === "job")!.button?.action).toEqual({ kind: "workspace", groupId: "g", tab: "jobs" });
    const job = { groupId: "g", enabled: true, last: null } as unknown as JobStatus;
    const ran = { groupId: "g", enabled: true, last: { state: "done" } } as unknown as JobStatus;
    expect(doneIds(stepsFor("marketing", seen({ groups: [g], jobStatuses: [job] })))).toContain("job");
    expect(doneIds(stepsFor("marketing", seen({ groups: [g], jobStatuses: [job] })))).not.toContain("run");
    expect(doneIds(stepsFor("marketing", seen({ groups: [g], jobStatuses: [ran] })))).toContain("run");
  });

  it("only counts a page an agent made, and offers to open it", () => {
    const own = group("g", ["a"], { items: [{ id: "p1", kind: "page", updatedBy: null }] });
    expect(doneIds(stepsFor("content", seen({ groups: [own] })))).not.toContain("page");
    const written = group("g", ["a"], { items: [{ id: "p2", kind: "page", updatedBy: "a" }] });
    const steps = stepsFor("content", seen({ groups: [written] }));
    expect(doneIds(steps)).toContain("page");
    expect(steps.find((step) => step.id === "open-page")!.button?.action).toEqual({ kind: "open-page", groupId: "g", itemId: "p2" });
  });

  it("keeps a step ticked once it was seen done, and says which steps are new", () => {
    const fu = firstUse({ ticks: { workspace: 1 } });
    const steps = stepsFor("other", seen({ firstUse: fu }));
    expect(doneIds(steps)).toEqual(["workspace"]);
    const g = group("g", ["a"]);
    const now = stepsFor("other", seen({ agents: [agent("a", "g")], groups: [g], firstUse: fu }));
    expect(newlyDone(now, fu)).toEqual(["agent"]);
  });

  it("is shown only with an answer and while it is not hidden", () => {
    expect(checklistShown(null)).toBe(false);
    expect(checklistShown(firstUse({ use: null }))).toBe(false);
    expect(checklistShown(firstUse({ hidden: true }))).toBe(false);
    expect(checklistShown(firstUse())).toBe(true);
  });
});

// A new customer of the quick start gets the kind "Something else" (owner, 27 December 2026: work starts from a
// GitHub repository, so no screen offers a folder of the person).
describe("the repository step of Something else", () => {
  const code = (overrides: Partial<Seen>) => stepsFor("other", seen(overrides)).find((step) => step.id === "code");

  it("opens the GitHub screen of the workspace, right after the workspace is made", () => {
    const steps = stepsFor("other", seen({ groups: [group("g", [])] }));
    expect(steps.map((step) => step.id).slice(0, 2)).toEqual(["workspace", "code"]);
    expect(code({ groups: [group("g", [])] })).toMatchObject({
      title: "Connect GitHub and choose a repository",
      done: false,
      button: { label: "Connect GitHub", action: { kind: "github", groupId: "g" } },
    });
  });

  it("ticks when the workspace has a repository", () => {
    const account = { id: "gh", login: "maya" };
    expect(code({ groups: [group("g", [], { github: account, connectedRepositories: null })] })?.done).toBe(true);
    expect(code({ groups: [group("g", [], { github: account, connectedRepositories: ["maya/shop"] })] })?.done).toBe(true);
    expect(code({ groups: [group("g", [], { github: account, connectedRepositories: [] })] })?.done).toBe(false);
    expect(code({ agents: [agent("a", "g", { repositories: ["shop"] })], groups: [group("g", ["a"])] })?.done).toBe(true);
  });

  it("does not come back to a checklist that was closed when all its other steps were done", () => {
    const ticks = { workspace: 1, agent: 1, "sign-in": 1, "waiting-on-you": 1, hello: 1 };
    expect(code({ firstUse: firstUse({ ticks, hidden: true }) })).toBeUndefined();
    expect(code({ firstUse: firstUse({ ticks: { workspace: 1 }, hidden: true }) })).toBeDefined();
    expect(code({ firstUse: firstUse({ ticks }) })).toBeDefined();
  });
});

describe("a suggested request", () => {
  it("is taken once by the agent's message box", () => {
    offerSuggestion("a", "Hello!");
    expect(takeSuggestion("b")).toBeNull();
    expect(takeSuggestion("a")).toBe("Hello!");
    expect(takeSuggestion("a")).toBeNull();
  });
});
