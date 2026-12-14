import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { catervasOpening, type HttpFetch, type ModelCenterView, type StoredEvent } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type KanbanBoard, type KanbanCardDetail } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

// report_blocker (MVP epic, card kcard_2924ec8328): only what a person alone can give, one card, checked, resumed once.
const GOOD = "sk-ant-api03-blocker-fixture-good-key-0000AAAA";
const fixture: HttpFetch = async (url, init) => {
  const key = init.headers["x-api-key"] ?? "";
  const reply = (status: number, json: unknown) => ({ status, text: async () => JSON.stringify(json) });
  if (key !== GOOD) return reply(401, {});
  if (url.endsWith("/v1/messages")) return reply(200, { content: [{ type: "tool_use", name: "record_word", input: { word: "catervas" } }] });
  return reply(200, { data: [] });
};

let client: Client;
let counter = 0;
beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0, notices: { limits: { tickMs: 300 } }, modelHttp: fixture }));
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

async function workspace(): Promise<{ group: GroupView; ada: AgentView }> {
  const n = ++counter;
  const group = await client.call<GroupView>("POST", "/api/groups", { name: `Blockers ${n}` });
  const ada = await client.createAgent({ name: `Ada${n}`, groupId: group.id, approvals: "auto-all" });
  return { group, ada };
}

async function toolsIn(agent: AgentView) {
  const session = await client.newSession(agent.id);
  const servers: { name: string; url: string; headers: { name: string; value: string }[] }[] = JSON.parse(await client.ask(agent.id, session.id, "connectors"));
  const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const authorization = server.headers.find((h) => h.name === "Authorization")!.value;
  let next = 1;
  return async (name: string, args: Record<string, unknown>): Promise<any> => {
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization, "x-catervas-conversation": session.id },
      body: JSON.stringify({ jsonrpc: "2.0", id: next++, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result;
    const text = result.content[0].text as string;
    return result.isError ? { error: text } : JSON.parse(text);
  };
}

function received(events: StoredEvent[]): string[] {
  const out: string[] = [];
  let open = false;
  for (const { event } of events) {
    if (event.type === "message.delta" && event.role === "user") {
      if (open) out[out.length - 1] += event.text;
      else out.push(event.text);
      open = true;
    } else open = false;
  }
  return out.filter((text) => catervasOpening(text) !== null);
}
const told = async (agentId: string, words: string) => (await client.waitForEvents(agentId, (all) => received(all).some((text) => text.includes(words)), 10_000), true);
const count = async (agentId: string, words: string) => received(await client.events(agentId)).filter((text) => text.includes(words)).length;

const board = (groupId: string) => client.call<KanbanBoard>("GET", `/api/groups/${groupId}/kanban`);
const answer = (groupId: string, cardId: string) => client.call<KanbanCardDetail>("POST", `/api/groups/${groupId}/kanban/cards/${cardId}/answer`, {});

const secret = {
  need: "secret",
  what: "An Anthropic API key for this workspace",
  why: "The build needs a model, and the Model center has no key that signs in, so I cannot run any step.",
  destination: "The Model center, in the workspace's Settings",
  steps: ["Open the workspace's Settings.", "Open the Model center and press Add a key.", "Paste the key and press Test beside it."],
  check: "model-center-key",
};

describe("report_blocker", () => {
  it("makes one card with the steps and a secure place, and a verified answer resumes the agent once", async () => {
    const { group, ada } = await workspace();
    const call = await toolsIn(ada);
    const reported = await call("report_blocker", secret);
    expect(reported.error).toBeUndefined();
    const card = (await board(group.id)).cards.find((each) => each.id === reported.card)!;
    expect(card.assignee).toEqual({ kind: "owner" });
    expect(card.description).toContain("The Model center, in the workspace's Settings");
    expect(card.description).toContain("1. Open the workspace's Settings.");
    expect(card.labels).toContain("blocker");

    // The same blocker again is refused, and points at the card that is open.
    const again = await call("report_blocker", secret);
    expect(again.error).toContain(card.id);
    expect((await board(group.id)).cards.filter((each) => each.labels.includes("blocker"))).toHaveLength(1);

    // The person adds the key and tests it, then says it is done: it is checked and the agent is told once.
    const added = await client.call<ModelCenterView>("POST", `/api/groups/${group.id}/model-center/keys`, { key: GOOD });
    await client.call("POST", `/api/groups/${group.id}/model-center/sources/${added.sources[0]!.id}/test`);
    await answer(group.id, card.id);
    await told(ada.id, "is done and checked");
    expect(await count(ada.id, "is done and checked")).toBe(1);
    await expect(answer(group.id, card.id)).rejects.toMatchObject({ status: 409 });
    expect(await count(ada.id, "is done and checked")).toBe(1);
  });

  it("tells the agent it could not be verified when nothing was done, and a new report is then allowed", async () => {
    const { group, ada } = await workspace();
    const call = await toolsIn(ada);
    const reported = await call("report_blocker", secret);
    await answer(group.id, reported.card);
    await told(ada.id, "could not verify");
    const second = await call("report_blocker", secret);
    expect(second.error).toBeUndefined();
    expect(second.card).not.toBe(reported.card);
  });

  it("refuses vague, routine, in-chat secret and key-bearing requests, and allows a missing repository right", async () => {
    const { ada } = await workspace();
    const call = await toolsIn(ada);
    expect((await call("report_blocker", { ...secret, what: "help" })).error).toContain("too short");
    expect((await call("report_blocker", { ...secret, what: "Permission to merge the pull request", need: "permission", why: "I want to be sure the owner is happy before I merge this pull request.", check: "github-account", destination: "GitHub repository settings page" })).error).toContain("not blockers");
    expect((await call("report_blocker", { ...secret, destination: "Reply here in the chat" })).error).toContain("never goes through the chat");
    expect((await call("report_blocker", { ...secret, why: "The key is sk-ant-api03-abcdefghijklmnop and I need it saved somewhere safe." })).error).toContain("looks like a key");
    expect((await call("report_blocker", { ...secret, need: "secret", check: "person-confirms" })).error).toContain("person-confirms");
    const lacks = await call("report_blocker", {
      need: "permission",
      what: "Write access to the acme/expenses repository",
      why: "The workspace's GitHub account does not have write access, so every push is denied with a 403.",
      destination: "The repository's settings page on GitHub, under Collaborators",
      steps: ["Open the repository's settings on GitHub.", "Add the workspace's GitHub account with write access."],
      check: "github-account",
    });
    expect(lacks.error).toBeUndefined();
  });
});
