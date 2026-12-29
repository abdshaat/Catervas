import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentView, SessionView } from "../src/index.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

// A subagent's steps are kept in the conversation, each marked with the Agent call that started it, so that the
// dashboard can show them in the subagent's own thread beside the chat.

let home: string;
let client: Client;
let agent: AgentView;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
  agent = await client.createAgent();
});

afterEach(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a conversation whose agent starts subagents", () => {
  it("keeps every step of a subagent marked with the call that started it, and the reply is the main agent's", async () => {
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "subagent Count files")).toBe("The helper found 2 files.");
    const events = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id).map((stored) => stored.event);
    const launch = events.find((event) => event.type === "tool.update" && event.name === "Count files");
    expect(launch).toBeDefined();
    const id = (launch as { id: string }).id;
    const marked = events.filter((event) => "parent" in event && event.parent === id).map((event) => event.type);
    expect(marked).toEqual(["thought.delta", "tool.call", "tool.update", "tool.update", "message.delta", "tool.call", "tool.update"]);
  });

  it("waits on a subagent in the background after the reply ended, and its steps come later, marked, until it ends", async () => {
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "subagent-background 400")).toBe("started a helper");
    const one = async () => (await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`)).find((each) => each.id === session.id)!;
    expect((await one()).waitingForResult).toBe(true);
    let tries = 0;
    while ((await one()).waitingForResult && tries++ < 200) await sleep(20);
    expect((await one()).waitingForResult).toBe(false);
    const events = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id).map((stored) => stored.event);
    const launch = events.find((event) => event.type === "tool.update" && event.task !== undefined) as { id: string; task: string };
    expect(launch.task).toMatch(/^a[0-9a-f]+$/);
    expect(events.find((event) => event.type === "message.delta" && event.parent === launch.id)).toMatchObject({ text: "All tests passed." });
    // The waiting list named the subagent by the same id, and no longer does.
    const waits = events.filter((event) => event.type === "waiting.update") as { items: { id: string }[] }[];
    expect(waits.some((wait) => wait.items.some((item) => item.id === launch.task))).toBe(true);
    expect(waits.at(-1)!.items.some((item) => item.id === launch.task)).toBe(false);
  });

  it("says which subagents a restart stopped", async () => {
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "subagent-background 60000");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const events = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id).map((stored) => stored.event);
    const launch = events.find((event) => event.type === "tool.update" && event.task !== undefined) as { task: string };
    expect(events.filter((event) => event.type === "waiting.update").at(-1)).toMatchObject({ items: [], unfinished: [launch.task] });
  });
});
