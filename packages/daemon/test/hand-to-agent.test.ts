import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type AgentView, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/**
 * hand_to_agent (owner, 19 December 2026; gap 1 of "Threads: plan for the four gaps before the merge"): an agent gives
 * work to another agent of its workspace in a new thread, and the result comes back to the sender's thread.
 */

let home: string;
let client: Client;
let group: GroupView;
let ada: AgentView;
let bob: AgentView;

const tool = (agentId: string, sessionId: string, name: string, args: unknown) => client.ask(agentId, sessionId, `workspace-tool ${name} ${JSON.stringify(args)}`);

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0, threadContinueMs: 600_000 }));
  group = await client.call("POST", "/api/groups", { name: "studio" });
  ada = await client.createAgent({ name: "ada", groupId: group.id });
  bob = await client.createAgent({ name: "bob", groupId: group.id });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const threadsOf = async (agentId: string) =>
  (await client.call<{ threads: { agentId: string; sessionId: string; title: string | null; requests: { words: string; state: string }[] }[] }>("GET", `/api/groups/${group.id}/threads`)).threads.filter(
    (thread) => thread.agentId === agentId,
  );

describe("hand_to_agent", () => {
  it("opens a thread in the other agent with the request, and gives the result back once it settles", async () => {
    const mine = await client.newSession(ada.id);
    const reply = await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "Check the invoice totals" });
    expect(reply).toMatch(/bob has the work in a new thread/);
    const handed = (await threadsOf(bob.id)).find((thread) => thread.title?.startsWith("From ada"));
    expect(handed?.requests).toMatchObject([{ words: "Check the invoice totals", state: "open" }]);
    const firstWords = (await client.events(bob.id)).find((stored) => stored.sessionId === handed!.sessionId && stored.event.type === "message.delta" && stored.event.role === "user");
    expect((firstWords?.event as { text: string }).text).toMatch(/ada, another agent of this workspace, hands you this work/);

    const request = (await client.ask(bob.id, handed!.sessionId, `workspace-tool read_requests {}`)).match(/req_[a-z0-9]+/)![0];
    await tool(bob.id, handed!.sessionId, "settle_request", { request, review: "unchanged", result: "The totals match." });
    await client.waitForEvents(ada.id, (events) =>
      events.some((stored) => stored.sessionId === mine.id && stored.event.type === "message.delta" && stored.event.role === "user" && stored.event.text.startsWith("From Catervas: bob finished")),
    );
    const back = (await client.events(ada.id)).filter((stored) => stored.sessionId === mine.id && stored.event.type === "message.delta" && stored.event.role === "user").at(-1);
    expect((back?.event as { text: string }).text).toContain("- Check the invoice totals: The totals match.");
  });

  it("refuses to hand work to itself, to an agent that is not there, and on from a handed thread", async () => {
    const mine = await client.newSession(ada.id);
    expect(await tool(ada.id, mine.id, "hand_to_agent", { agent: "ada", request: "Do it" })).toMatch(/cannot hand work to itself/);
    expect(await tool(ada.id, mine.id, "hand_to_agent", { agent: "carl", request: "Do it" })).toMatch(/no agent "carl"/);
    await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "Draft the reply" });
    const handed = (await threadsOf(bob.id)).find((thread) => thread.requests.some((each) => each.words === "Draft the reply"));
    expect(await tool(bob.id, handed!.sessionId, "hand_to_agent", { agent: "ada", request: "Pass it back" })).toMatch(/cannot hand work on again/);
  });

  it("keeps at most five handed threads open in a workspace", async () => {
    const mine = await client.newSession(ada.id);
    const open = async () => (await threadsOf(bob.id)).filter((thread) => thread.title?.startsWith("From ada") && thread.requests.some((each) => each.state === "open")).length;
    while ((await open()) < 5) await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: `Task ${await open()}` });
    expect(await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "One too many" })).toMatch(/5 threads handed between agents are open/);
  });
});
