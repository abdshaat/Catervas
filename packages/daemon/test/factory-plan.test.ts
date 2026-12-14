import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FactoryRun } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type KanbanCardDetail } from "../src/index.js";
import { startFactoryRun, type StartReadiness, type StartStore } from "../src/factory/start.js";
import { Client, tempHome } from "./helpers.js";

// The plan of a software factory epic (card kcard_42d4c62df9): an approved fixture becomes a whole three-level epic
// whose tasks become the run's steps and go to the agent by themselves. Circles, requirements no task covers and
// waits for cards outside the epic never reach execution.

const READY: StartReadiness = { github: { signedIn: true, repositories: null }, models: [{ label: "Main", usable: true }] };

let client: Client;
let shop: GroupView;
let agent: AgentView;
let specRevision = 0;

async function tool(name: string, args: Record<string, unknown>): Promise<any> {
  const servers: { name: string; url: string; headers: { name: string; value: string }[] }[] = await client.connectors(agent.id);
  const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const response = await fetch(server.url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: server.headers.find((h) => h.name === "Authorization")!.value },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const result = (await response.json()).result;
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : JSON.parse(text);
}

/** The expense application of the MVP's finished check: sign-in, saved expenses, manager approval, access rules. */
const EXPENSES = {
  title: "Expense app",
  spec_page: "Expense app: spec",
  requirements: [
    { id: "R1", text: "A person signs in." },
    { id: "R2", text: "Expenses are saved and survive a restart." },
    { id: "R3", text: "A manager approves an expense." },
    { id: "R4", text: "Only a manager approves, and never their own expense." },
  ],
  cards: [
    { key: "setup", title: "Project setup", done_when: ["pnpm install and pnpm test pass in a clean copy"] },
    { key: "accounts", title: "Accounts" },
    { key: "signin", title: "Sign in", parent: "accounts", done_when: ["A person signs in"], fails_when: ["a wrong password is refused"], covers: ["R1"], waits_for: ["setup"], areas: ["src/auth/"] },
    { key: "expenses", title: "Expenses", waits_for: ["accounts"] },
    { key: "store", title: "Save expenses", parent: "expenses", done_when: ["An expense is listed after a restart"], fails_when: ["an empty amount is refused"], covers: ["R2"], areas: ["src/store/"] },
    { key: "approve", title: "Manager approval", parent: "expenses", done_when: ["A manager approves an expense"], fails_when: ["a manager cannot approve their own expense", "a member cannot approve"], covers: ["R3", "R4"], waits_for: ["store"], areas: ["src/approval/"] },
  ],
};

const run = (epicId: string, person: string | null = "person_owner"): FactoryRun =>
  startFactoryRun(
    (client.daemon.manager as unknown as { store: StartStore }).store,
    client.daemon.manager.kanban,
    shop.id,
    epicId,
    { agentId: agent.id, specRevision, repository: "acme/expenses", branch: "main", tests: ["pnpm test"], budgetCents: null, operations: ["write-branch"] },
    person,
    READY,
  );

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  shop = await client.call<GroupView>("POST", "/api/groups", { name: "Expenses" });
  agent = await client.createAgent({ name: "Cato", groupId: shop.id });
  const page = await tool("create_page", { name: "Expense app: spec", markdown: "# Goal\n\nA small expense app." });
  specRevision = (await tool("read_page", { page: page.id })).revision;
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("the plan of a software factory epic", () => {
  it("an approved fixture becomes a three-level epic whose tasks become the run's steps and start by themselves", async () => {
    const made = await tool("create_epic", EXPENSES);
    expect(made.error).toBeUndefined();
    const epicId = made.id as string;
    const started = run(epicId);
    expect(started.state).toBe("executing");
    expect(started.requirements.map((each) => each.id)).toEqual(["R1", "R2", "R3", "R4"]);
    const step = (key: string) => started.steps.find((each) => each.cardId === made.keys[key])!;
    // Five steps: setup, three tasks and the final check. A wait for a part is a wait for each of its tasks.
    expect(started.steps).toHaveLength(5);
    expect(step("signin")).toMatchObject({ covers: ["R1"], after: [made.keys.setup], state: "waiting" });
    expect(step("store").after).toEqual([made.keys.signin]);
    expect(step("approve").after.sort()).toEqual([made.keys.store, made.keys.signin].sort());
    const final = started.steps.find((each) => each.title === "Check the whole product")!;
    expect(final.covers).toEqual(["R1", "R2", "R3", "R4"]);
    // The epic runs, and the first ready task is given to the agent without anyone giving it.
    const setup = await client.call<KanbanCardDetail>("GET", `/api/groups/${shop.id}/kanban/cards/${made.keys.setup}`);
    expect(setup.assignee).toMatchObject({ kind: "agent", id: agent.id });
    // The refusals show among the task's checks, so that whoever reads the card tests them.
    const approve = await client.call<KanbanCardDetail>("GET", `/api/groups/${shop.id}/kanban/cards/${made.keys.approve}`);
    expect(approve.description).toContain("Refuses: a manager cannot approve their own expense");
  });

  it("refuses a plan that leaves a requirement uncovered or without a failure check, and covers on an epic with no requirements", async () => {
    const uncovered = await tool("create_epic", { ...EXPENSES, title: "Uncovered", requirements: [...EXPENSES.requirements, { id: "R5", text: "Export to a spreadsheet." }] });
    expect(uncovered.error).toMatch(/No task covers the requirement "R5"/);
    const noFailure = await tool("create_epic", {
      ...EXPENSES,
      title: "No failure check",
      cards: EXPENSES.cards.map((card) => (card.key === "signin" ? { ...card, fails_when: undefined } : card)),
    });
    expect(noFailure.error).toMatch(/"R1" has no failure check/);
    const unknown = await tool("create_epic", { ...EXPENSES, title: "Unknown", requirements: undefined });
    expect(unknown.error).toMatch(/lists no "requirements"/);
    const circle = await tool("create_epic", {
      ...EXPENSES,
      title: "Circle",
      cards: EXPENSES.cards.map((card) => (card.key === "setup" ? { ...card, waits_for: ["approve"] } : card)),
    });
    expect(circle.error).toMatch(/circle/);
  });

  it("stops at approval when the epic changed since: a covering task deleted, or a wait for a card outside the epic", async () => {
    const made = await tool("create_epic", { ...EXPENSES, title: "Changed after" });
    await client.call("DELETE", `/api/groups/${shop.id}/kanban/cards/${made.keys.store}`);
    expect(() => run(made.id)).toThrow(/No step covers R2/);

    const other = await client.call<KanbanCardDetail>("POST", `/api/groups/${shop.id}/kanban/cards`, { title: "Outside the epic" });
    const outside = await tool("create_epic", { ...EXPENSES, title: "Waits outside" });
    await client.call("PATCH", `/api/groups/${shop.id}/kanban/cards/${outside.keys.signin}`, { waitsFor: [other.id] });
    expect(() => run(outside.id)).toThrow(/does not exist/);
    expect(await client.call<FactoryRun[]>("GET", `/api/groups/${shop.id}/factory/runs`)).toHaveLength(1);
  });

  it("moves the plan with its epic to another workspace, and the old workspace keeps none", async () => {
    const made = await tool("create_epic", { ...EXPENSES, title: "Moving" });
    const store = (client.daemon.manager as unknown as { store: StartStore }).store;
    expect(store.factoryPlan(shop.id, made.id)?.requirements).toHaveLength(4);
    const other = await client.call<GroupView>("POST", "/api/groups", { name: "Other" });
    await client.call("POST", `/api/groups/${shop.id}/kanban/move-to-workspace`, { cardIds: [made.id], toGroupId: other.id });
    expect(store.factoryPlan(shop.id, made.id)).toBeNull();
    expect(store.factoryPlan(other.id, made.id)?.covers[made.keys.signin]).toEqual(["R1"]);
  });

  it("refuses an epic made without requirements", async () => {
    const plain = await tool("create_epic", { title: "Plain", spec_page: "Expense app: spec", cards: [{ key: "a", title: "A", done_when: ["works"] }] });
    expect(() => run(plain.id)).toThrow(/lists no requirements/);
  });
});
