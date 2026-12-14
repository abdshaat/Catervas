import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FactoryRun } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type KanbanCardDetail } from "../src/index.js";
import { startFactoryRun, type StartReadiness, type StartStore } from "../src/factory/start.js";
import { Client, tempHome } from "./helpers.js";

// Carrying out a software factory run on one agent (card kcard_4f38e34dcf): the epic gives each ready task out in
// turn, the run's steps follow the board, a failed attempt is given out again up to the approval's limit, Stop gives
// out nothing more, and a restart takes the run up again without doing anything twice.

const READY: StartReadiness = { github: { signedIn: true, repositories: null }, models: [{ label: "Main", usable: true }] };
const home = tempHome();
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

const store = () => (client.daemon.manager as unknown as { store: StartStore & { factoryRuns(g: string, app?: string): FactoryRun[] } }).store;
const runOf = (epicId: string) => store().factoryRuns(shop.id, epicId)[0]!;
const card = (id: string) => client.call<KanbanCardDetail>("GET", `/api/groups/${shop.id}/kanban/cards/${id}`);
const heldBy = async (id: string) => (await card(id)).assignee;

/** A small application in three steps that wait for each other: setup, then sign-in, then expenses. */
async function makeEpic(title: string): Promise<{ id: string; keys: Record<string, string> }> {
  return tool("create_epic", {
    title,
    spec_page: "Expense app: spec",
    requirements: [
      { id: "R1", text: "A person signs in." },
      { id: "R2", text: "Expenses are saved." },
    ],
    cards: [
      { key: "setup", title: "Setup", done_when: ["pnpm test passes"], areas: ["package.json"] },
      { key: "signin", title: "Sign in", done_when: ["A person signs in"], fails_when: ["a wrong password is refused"], covers: ["R1"], waits_for: ["setup"], areas: ["src/auth/"] },
      { key: "save", title: "Save expenses", done_when: ["An expense is listed"], fails_when: ["an empty amount is refused"], covers: ["R2"], waits_for: ["signin"], areas: ["src/store/"] },
    ],
  });
}

const approve = (epicId: string, repairLimit = 3) =>
  startFactoryRun(
    store(),
    client.daemon.manager.kanban,
    shop.id,
    epicId,
    { agentId: agent.id, specRevision, repository: "acme/expenses", branch: "main", tests: ["pnpm test"], budgetCents: null, repairLimit, operations: ["write-branch"] },
    "person_owner",
    READY,
  );

const evidence = (run: string, step: string, requirement: string, result: "passed" | "failed", kind = "unit") =>
  tool("record_evidence", { run, step, requirement, kind, result, summary: `pnpm test ${result}.`, commit: "abc1234", spec_revision: specRevision });

beforeAll(async () => {
  client = new Client(await startDaemon({ home, port: 0 }));
  shop = await client.call<GroupView>("POST", "/api/groups", { name: "Expenses" });
  agent = await client.createAgent({ name: "Cato", groupId: shop.id });
  const page = await tool("create_page", { name: "Expense app: spec", markdown: "# Goal\n\nA small expense app." });
  specRevision = (await tool("read_page", { page: page.id })).revision;
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("carrying out a software factory run", () => {
  it("gives the ordered tasks out one after another, with each step's evidence and the hand-over notes before it", async () => {
    const epic = await makeEpic("Ordered");
    const run = approve(epic.id);
    // Only the setup task is ready, and it went to the agent by itself; its step runs.
    expect(await heldBy(epic.keys.setup)).toMatchObject({ kind: "agent", id: agent.id });
    expect(await heldBy(epic.keys.signin)).toBeNull();
    expect(runOf(epic.id).steps.find((step) => step.id === epic.keys.setup)!.state).toBe("running");

    // The task's first words name the run and its tools.
    const words = client.daemon.manager.kanban.epicTaskWords(shop.id, await card(epic.keys.setup)).join("\n");
    expect(words).toContain(`get_run_context with run "${run.id}"`);
    expect(words).not.toContain("give the card to the person with change_board_card");

    await tool("finish_task", { card: epic.keys.setup, note: "Made the project with pnpm; run pnpm test." });
    expect(runOf(epic.id).steps.find((step) => step.id === epic.keys.setup)).toMatchObject({ state: "verified", handover: "Made the project with pnpm; run pnpm test." });
    // The next task follows without another start, and its context holds the setup's note.
    expect(await heldBy(epic.keys.signin)).toMatchObject({ kind: "agent", id: agent.id });
    const context = await tool("get_run_context", { run: run.id });
    expect(context.yourStep.map((step: { id: string }) => step.id)).toEqual([epic.keys.signin]);
    expect(context.handovers).toEqual([{ step: epic.keys.setup, title: "Setup", handover: "Made the project with pnpm; run pnpm test." }]);
    expect((await evidence(run.id, epic.keys.signin, "R1", "passed")).message).toBe("Evidence saved.");
    // Without a passed negative check of what it must refuse, the task cannot finish.
    expect((await tool("finish_task", { card: epic.keys.signin, note: "Sign-in at /signin." })).error).toMatch(/passed negative check/);
    await evidence(run.id, epic.keys.signin, "R1", "passed", "negative");
    await tool("finish_task", { card: epic.keys.signin, note: "Sign-in at /signin." });
    expect(await heldBy(epic.keys.save)).toMatchObject({ kind: "agent", id: agent.id });
  });

  it("checks the whole product last, at one runnable revision, and refuses a broken journey", async () => {
    const epic = await makeEpic("Whole product");
    const run = approve(epic.id);
    await tool("finish_task", { card: epic.keys.setup, note: "Set up." });
    for (const [key, requirement] of [["signin", "R1"], ["save", "R2"]] as const) {
      await evidence(run.id, epic.keys[key]!, requirement, "passed");
      await evidence(run.id, epic.keys[key]!, requirement, "passed", "negative");
      expect((await tool("finish_task", { card: epic.keys[key], note: `${key} done.` })).error).toBeUndefined();
    }
    // Every task but the final check is verified: the run checks the whole product now, and the final task went out.
    expect(runOf(epic.id).state).toBe("verifying");
    const finalId = runOf(epic.id).steps.find((step) => step.title === "Check the whole product")!.id;
    expect(await heldBy(finalId)).toMatchObject({ kind: "agent", id: agent.id });
    expect((await tool("finish_task", { card: finalId, note: "Checked." })).error).toMatch(/Install it from a clean copy/);
    const at = (requirement: string, kind: string, result: "passed" | "failed") =>
      tool("record_evidence", { run: run.id, step: finalId, requirement, kind, result, summary: `${kind} ${result}.`, commit: "def5678", spec_revision: specRevision });
    for (const kind of ["install", "unit", "integration"]) await at("R1", kind, "passed");
    for (const requirement of ["R1", "R2"]) {
      await at(requirement, "journey", "passed");
      await at(requirement, "negative", "passed");
    }
    // A journey that breaks after it passed stops completion, though the unit tests passed.
    const broken = await tool("record_evidence", { run: run.id, step: finalId, requirement: "R2", kind: "journey", result: "failed", summary: "The approve button does nothing.", commit: "def5678", spec_revision: specRevision });
    expect(broken.message).toMatch(/gives the task out again/);
    // The repair is a fresh attempt: it proves everything again, at the repaired revision.
    expect((await tool("finish_task", { card: finalId, note: "Checked." })).error).toMatch(/Install it from a clean copy/);
    const again = (requirement: string, kind: string) =>
      tool("record_evidence", { run: run.id, step: finalId, requirement, kind, result: "passed", summary: `${kind} passed.`, commit: "abc9999", spec_revision: specRevision });
    for (const kind of ["install", "unit", "integration"]) await again("R1", kind);
    for (const requirement of ["R1", "R2"]) {
      await again(requirement, "journey");
      await again(requirement, "negative");
    }
    expect((await tool("finish_task", { card: finalId, note: "Every step of the finished check passed at abc9999." })).error).toBeUndefined();
    expect(runOf(epic.id).steps.find((step) => step.id === finalId)!.state).toBe("verified");
    // Delivery asks GitHub about the pull request; this workspace has no GitHub sign-in, so it is refused.
    const delivered = await tool("deliver_run", { run: run.id, pull_request: "7", launch: "pnpm start", limitations: "Nothing known." });
    expect(delivered.error).toMatch(/no GitHub sign-in/);
    expect(runOf(epic.id).state).toBe("verifying");
  });

  it("gives a failed attempt out again, and fails the run at the approval's limit without asking the person", async () => {
    const epic = await makeEpic("Failing");
    const run = approve(epic.id, 1);
    await tool("finish_task", { card: epic.keys.setup, note: "Set up." });
    // First failed attempt: the task goes back and is given out again, as attempt 2.
    const first = await evidence(run.id, epic.keys.signin, "R1", "failed");
    expect(first.message).toMatch(/Attempt 1 of step .* failed\. Catervas gives the task out again/);
    expect(await heldBy(epic.keys.signin)).toMatchObject({ kind: "agent", id: agent.id });
    expect(runOf(epic.id).steps.find((step) => step.id === epic.keys.signin)).toMatchObject({ state: "running", attempt: 2 });
    // Second failed attempt with a limit of one repair: the run fails and the epic pauses.
    const second = await evidence(run.id, epic.keys.signin, "R1", "failed", "integration");
    expect(second.message).toMatch(/the most the approval allows, so the run stopped as failed/);
    expect(runOf(epic.id).state).toBe("failed");
    expect((await card(epic.id)).epic?.state).toBe("paused");
  });

  it("gives out nothing more once a run is stopped, and refuses the plain Start of a factory epic", async () => {
    const epic = await makeEpic("Stopped");
    approve(epic.id);
    const stopped = await client.call<FactoryRun>("POST", `/api/groups/${shop.id}/kanban/cards/${epic.id}/factory-run/stop`, {});
    expect(stopped.state).toBe("cancelled");
    await tool("finish_task", { card: epic.keys.setup, note: "Set up." });
    expect(await heldBy(epic.keys.signin)).toBeNull();
    await expect(client.call("POST", `/api/groups/${shop.id}/kanban/cards/${epic.id}/epic/start`, { agentId: agent.id })).rejects.toThrow(/Approve the spec and build it/);
  });

  it("pauses the run with its epic, and goes on without a second approval", async () => {
    const epic = await makeEpic("Paused");
    approve(epic.id);
    await client.call("POST", `/api/groups/${shop.id}/kanban/cards/${epic.id}/epic/pause`, {});
    expect(runOf(epic.id).state).toBe("paused");
    await tool("finish_task", { card: epic.keys.setup, note: "Set up." });
    expect(await heldBy(epic.keys.signin)).toBeNull();
    await client.call("POST", `/api/groups/${shop.id}/kanban/cards/${epic.id}/epic/start`, { agentId: agent.id });
    expect(runOf(epic.id).state).toBe("executing");
    expect(await heldBy(epic.keys.signin)).toMatchObject({ kind: "agent", id: agent.id });
  });

  it("takes a run up again after a restart without giving a task twice", async () => {
    const epic = await makeEpic("Restarted");
    approve(epic.id);
    const before = runOf(epic.id);
    const historyBefore = (await card(epic.keys.setup)).history?.length;
    await client.daemon.close();
    client = new Client(await startDaemon({ home, port: 0 }));
    agent = (await client.call<AgentView[]>("GET", "/api/agents")).find((each) => each.id === agent.id)!;
    const after = runOf(epic.id);
    expect(after.steps.map((step) => [step.id, step.state, step.attempt])).toEqual(before.steps.map((step) => [step.id, step.state, step.attempt]));
    expect((await card(epic.keys.setup)).history?.length).toBe(historyBefore);
    expect(await heldBy(epic.keys.signin)).toBeNull();
  });
});
