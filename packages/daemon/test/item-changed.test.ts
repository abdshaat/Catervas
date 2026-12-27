import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * What an agent made or changed, shown in the chat. The owner asked on 2026-11-26 that a page, spreadsheet, slides
 * or creative (slides and creatives left on 13 December 2026, and spreadsheets later) an agent makes or changes be shown in the conversation with a button that opens it. The workspace
 * connector notes each one in the conversation the call came from, once the call has succeeded.
 */

let client: Client;
let counter = 0;

async function workspace(): Promise<{ group: GroupView; ada: AgentView }> {
  const n = ++counter;
  const group = await client.call<GroupView>("POST", "/api/groups", { name: `Changes ${n}` });
  const ada = await client.createAgent({ name: `Ada${n}`, groupId: group.id, approvals: "auto-all" });
  return { group, ada };
}

/** The workspace connector of an agent, called from one of its conversations (or from none), as its harness would. */
async function toolsIn(agent: AgentView, withConversation = true) {
  const session = await client.newSession(agent.id);
  const servers: { name: string; url: string; headers: { name: string; value: string }[] }[] = JSON.parse(
    await client.ask(agent.id, session.id, "connectors"),
  );
  const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const authorization = server.headers.find((h) => h.name === "Authorization")!.value;
  let next = 1;
  const call = async (name: string, args: Record<string, unknown>): Promise<any> => {
    const response = await fetch(server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization,
        ...(withConversation && { "x-catervas-conversation": session.id }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: next++, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result;
    const text = result.content[0].text as string;
    if (result.isError) return { error: text };
    // Some tools answer in a sentence, such as show_in_chat.
    return text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : { text };
  };
  return { call, session: session.id };
}

async function changes(agentId: string) {
  return (await client.events(agentId))
    .filter((stored) => stored.event.type === "item.changed")
    .map((stored) => ({ sessionId: stored.sessionId, event: stored.event }));
}

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("a page an agent makes or changes", () => {
  it("is noted in the conversation the call came from, with its name and kind as they were", async () => {
    const { group, ada } = await workspace();
    const { call, session } = await toolsIn(ada);
    const page = await call("create_page", { name: "Launch notes", markdown: "First draft." });
    await call("append_to_page", { page: "Launch notes", markdown: "More." });
    await call("rename_item", { item: page.id, name: "Launch plan" });
    // A change to a page that was there names the page's version just before it.
    expect(await changes(ada.id)).toEqual([
      { sessionId: session, event: { type: "item.changed", groupId: group.id, itemId: page.id, name: "Launch notes", kind: "page", made: true } },
      { sessionId: session, event: { type: "item.changed", groupId: group.id, itemId: page.id, name: "Launch notes", kind: "page", made: false, versionBefore: 1 } },
      { sessionId: session, event: { type: "item.changed", groupId: group.id, itemId: page.id, name: "Launch plan", kind: "page", made: false, versionBefore: 2 } },
    ]);
  });

  it("is not noted when it is a guide of the Context center, which is for agents, until it moves to the artifacts", async () => {
    const { ada } = await workspace();
    const { call } = await toolsIn(ada);
    const guide = await call("create_guide", { name: "Runbook", markdown: "Use when: a deploy fails." });
    const byFirstLine = await call("create_artifact", { kind: "document", name: "Rules", markdown: "Use when: writing to a client." });
    expect(byFirstLine).toMatchObject({ guide: true });
    await call("edit_artifact", { artifact: guide.id, append: "Look at the log first." });
    await call("append_to_page", { page: "Rules", markdown: "Be brief." });
    await call("rename_item", { item: guide.id, name: "Deploy runbook" });
    const page = await call("create_page", { name: "Notes", markdown: "For agents after all." });
    await call("move_guide", { page: page.id, to: "context" });
    expect((await changes(ada.id)).map(({ event }) => (event as { name: string }).name)).toEqual(["Notes"]);
    await call("move_guide", { page: guide.id, to: "artifacts" });
    expect((await changes(ada.id)).map(({ event }) => (event as { name: string }).name)).toEqual(["Notes", "Deploy runbook"]);
  });

  it("is not noted for reading, for deleting, or for a call that failed", async () => {
    const { ada } = await workspace();
    const { call } = await toolsIn(ada);
    const page = await call("create_page", { name: "Scratch" });
    await call("read_page", { page: page.id });
    await call("list_items", {});
    expect((await call("edit_page", { page: page.id, find: "not there", replace: "x" })).error).toBeDefined();
    await call("delete_item", { item: page.id });
    expect((await changes(ada.id)).map((each) => each.event)).toEqual([expect.objectContaining({ itemId: page.id, made: true })]);
  });

  it("is not noted when the call names no conversation and the agent replies in none, and the tool still works", async () => {
    const { ada } = await workspace();
    const { call } = await toolsIn(ada, false);
    const page = await call("create_page", { name: "Quiet" });
    expect(page.id).toMatch(/^page_/);
    expect(await changes(ada.id)).toEqual([]);
  });
});

/** Open a conversation and keep its reply going with a command that runs until it is stopped, as an agent's script does. */
async function busyWithScript(agent: AgentView): Promise<string> {
  const session = await client.newSession(agent.id);
  await client.prompt(agent.id, session.id, "tool-until-stopped");
  await client.waitForEvents(agent.id, (all) => all.some((stored) => stored.sessionId === session.id && stored.event.type === "tool.call"));
  return session.id;
}

async function stop(agent: AgentView, sessionId: string): Promise<void> {
  await client.call("POST", `/api/agents/${agent.id}/sessions/${sessionId}/cancel`);
  await client.waitForEvents(agent.id, (all) => all.some((stored) => stored.sessionId === sessionId && stored.event.type === "turn.end"));
}

describe("a change whose call names no conversation (owner, 11 December 2026)", () => {
  it("is noted in the conversation the agent is replying in, as when its own script changes a page over HTTP", async () => {
    const { group, ada } = await workspace();
    const { call } = await toolsIn(ada, false);
    const working = await busyWithScript(ada);
    const page = await call("create_page", { name: "Made by a script" });
    await call("append_to_page", { page: page.id, markdown: "More." });
    expect(await changes(ada.id)).toEqual([
      { sessionId: working, event: { type: "item.changed", groupId: group.id, itemId: page.id, name: "Made by a script", kind: "page", made: true } },
      { sessionId: working, event: { type: "item.changed", groupId: group.id, itemId: page.id, name: "Made by a script", kind: "page", made: false, versionBefore: 1 } },
    ]);
    await stop(ada, working);
  });

  it("goes to the conversation whose latest tool call began last, when several are replying", async () => {
    const { ada } = await workspace();
    const { call } = await toolsIn(ada, false);
    const first = await busyWithScript(ada);
    const second = await busyWithScript(ada);
    await call("create_page", { name: "From the second script" });
    expect((await changes(ada.id)).map((each) => each.sessionId)).toEqual([second]);
    await stop(ada, first);
    await stop(ada, second);
  });

  it("still goes to the conversation the call names, when it names one", async () => {
    const { ada } = await workspace();
    const { call, session } = await toolsIn(ada);
    const working = await busyWithScript(ada);
    await call("create_page", { name: "Named" });
    expect((await changes(ada.id)).map((each) => each.sessionId)).toEqual([session]);
    await stop(ada, working);
  });
});

describe("show_in_chat", () => {
  async function shown(agentId: string) {
    return (await client.events(agentId))
      .filter((stored) => stored.event.type === "item.shown")
      .map((stored) => ({ sessionId: stored.sessionId, event: stored.event }));
  }

  it("shows a page in the conversation the call came from, as a card, without changing it", async () => {
    const { group, ada } = await workspace();
    const { call, session } = await toolsIn(ada);
    const page = await call("create_page", { name: "Prices", markdown: "| Plan |\n| --- |\n| Team |" });
    const answer = await call("show_in_chat", { item: "Prices" });
    expect(answer).not.toHaveProperty("error");
    expect(await shown(ada.id)).toEqual([
      { sessionId: session, event: { type: "item.shown", groupId: group.id, itemId: page.id, name: "Prices", kind: "page" } },
    ]);
    // Only the making is a change: showing it is not.
    expect(await changes(ada.id)).toHaveLength(1);
  });

  it("is refused where Catervas cannot tell the conversation, and for an item that is not there", async () => {
    const { ada } = await workspace();
    const quiet = await toolsIn(ada, false);
    await quiet.call("create_page", { name: "Hidden" });
    expect((await quiet.call("show_in_chat", { item: "Hidden" })).error).toMatch(/cannot tell which conversation/);
    const { call } = await toolsIn(ada);
    expect((await call("show_in_chat", { item: "Not a page" })).error).toBeDefined();
    expect(await shown(ada.id)).toEqual([]);
  });
});

describe("a tool whose input the harness gives only after the call began", () => {
  it("keeps each new input once, so that the chat can tell which Notion page the call changed", async () => {
    const { ada } = await workspace();
    const session = await client.newSession(ada.id);
    expect(await client.ask(ada.id, session.id, "late-input 1a2b3c4d-5e6f-4071-8293-a4b5c6d7e8f9")).toBe("changed it");
    const updates = (await client.events(ada.id)).flatMap((stored) => (stored.event.type === "tool.update" ? [stored.event] : []));
    expect(updates.filter((each) => each.input !== undefined)).toEqual([
      expect.objectContaining({ status: "running", input: { data: { command: "replace_content" } } }),
      expect.objectContaining({ status: "ok", input: { data: { page_id: "1a2b3c4d-5e6f-4071-8293-a4b5c6d7e8f9", command: "replace_content" } } }),
    ]);
  });
});
