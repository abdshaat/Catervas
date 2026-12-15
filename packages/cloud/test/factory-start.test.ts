import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { HttpFetch } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { ProxyProps } from "../src/proxy.js";

// Starting one software factory run from an approved spec on the Cloud host (card kcard_ba550eaf53): the same rules
// as on a person's own computer, with the workspace's own GitHub sign-in and Model center.
const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });
const GOOD = "sk-ant-api03-cloud-fixture-good-key-0000AAAA";

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: "ada", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function tool(agentId: string, groupId: string, name: string, args: unknown): Promise<any> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return JSON.parse(((await answer.json()) as any).result.content[0].text);
}

const fixture: HttpFetch = async (url, init) => {
  const reply = (status: number, json: unknown) => ({ status, text: async () => JSON.stringify(json) });
  if ((init.headers["x-api-key"] ?? "") !== GOOD) return reply(401, { error: "bad key" });
  if (url.endsWith("/v1/messages")) return reply(200, { content: [{ type: "tool_use", name: "record_word", input: { word: "catervas" } }] });
  return reply(200, { data: [] });
};

describe("starting a run on the Cloud host", () => {
  it("refuses before GitHub and a tested model, then one approval starts one run and the epic, and a second is refused", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Factory start" })).body.id as string;
    const agentId = (await call("POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
    const page = await tool(agentId, groupId, "create_page", { name: "Expense app: spec", markdown: "# Goal\n\nAn expense app." });
    const made = await tool(agentId, groupId, "create_epic", {
      title: "Expense app",
      spec_page: "Expense app: spec",
      requirements: [{ id: "R1", text: "A person signs in." }],
      cards: [{ key: "a", title: "Sign in", done_when: ["A person signs in."], covers: ["R1"], fails_when: ["a wrong password"] }],
    });
    const epicId = (made.epic?.id ?? made.id) as string;
    const revision = (await tool(agentId, groupId, "read_page", { page: page.id })).revision as number;
    const body = { agentId, specRevision: revision, repository: "acme/expenses", branch: "main", tests: ["pnpm test"], budgetCents: null, operations: ["write-branch"] };
    const start = () => call("POST", `/api/groups/${groupId}/kanban/cards/${epicId}/factory-run`, body);

    const early = await start();
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/no GitHub sign-in/);

    // The workspace signs in to GitHub and passes a model connection test.
    await runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => {
      const object = instance as { modelHttp: HttpFetch; vault: { set(name: string, value: string, by: string | null): Promise<void> } };
      object.modelHttp = fixture;
      await object.vault.set("github-token", "ghp_madeUpTokenForTheTests", null);
    });
    const sourceId = (await call("POST", `/api/groups/${groupId}/model-center/keys`, { key: GOOD })).body.sources[0].id as string;
    await call("POST", `/api/groups/${groupId}/model-center/sources/${sourceId}/test`);

    const edited = await call("POST", `/api/groups/${groupId}/kanban/cards/${epicId}/factory-run`, { ...body, specRevision: revision + 5 });
    expect(edited.status).toBe(409);
    expect(edited.body.error).toMatch(/spec changed after you read it/);

    const started = await start();
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({ state: "executing", steps: [{ covers: ["R1"] }, { title: "Check the whole product" }], applicationId: epicId, approval: { specRevision: revision, repository: "acme/expenses", approvedBy: expect.any(String) } });
    const epic = await call("GET", `/api/groups/${groupId}/kanban/cards/${epicId}`);
    expect(JSON.stringify(epic.body)).toMatch(/started the epic/);

    const again = await start();
    expect(again.status).toBe(409);
    expect(again.body.error).toMatch(/already executing/);
    expect((await call("GET", `/api/groups/${groupId}/factory/runs`)).body).toHaveLength(1);

    // The first task went to the agent by itself, and its step runs. Stop cancels the run and pauses the epic.
    const run = (await call("GET", `/api/groups/${groupId}/factory/runs`)).body[0];
    expect(run.steps[0].state).toBe("running");
    // A person who is not in the workspace can neither read nor stop its runs.
    const stranger = await worker.fetch(`https://catervas.test/api/groups/${groupId}/kanban/cards/${epicId}/factory-run/stop`, {
      method: "POST",
      headers: { [STAND_IN_HEADER]: "cy", "content-type": "application/json" },
      body: "{}",
    });
    expect(stranger.status).toBe(403);
    expect((await call("GET", `/api/groups/${groupId}/factory/runs`)).body[0].state).toBe("executing");
    const stopped = await call("POST", `/api/groups/${groupId}/kanban/cards/${epicId}/factory-run/stop`, {});
    expect(stopped.body.state).toBe("cancelled");
    expect(JSON.stringify((await call("GET", `/api/groups/${groupId}/kanban/cards/${epicId}`)).body)).toMatch(/paused the epic/);
  });
});
