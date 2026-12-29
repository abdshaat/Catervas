import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StoredEvent } from "@catervas/core";
import { startDaemon, type AgentView, type GroupView } from "../src/index.js";
import type { Store } from "../src/store.js";
import { Client, sleep, tempHome } from "./helpers.js";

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

  it("keeps the name that says which agent handed the work over", async () => {
    const mine = await client.newSession(ada.id);
    await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "Count the chairs" });
    const handed = async () => (await threadsOf(bob.id)).find((thread) => thread.requests.some((each) => each.words === "Count the chairs"))!;
    const { sessionId } = await handed();
    await client.ask(bob.id, sessionId, "titled Automatic messaging system");
    expect((await handed()).title).toBe("From ada: Count the chairs");
    // Only a few handed threads can be open at once, so the next tests need this one settled.
    await client.call("POST", `/api/agents/${bob.id}/sessions/${sessionId}/settle`, {});
  });

  it("ties the two threads together, so that each one names the other, its state and its result", async () => {
    const row = async (agentId: string, sessionId: string) =>
      (await client.call<{ threads: Record<string, unknown>[] }>("GET", `/api/groups/${group.id}/threads`)).threads.find((thread) => thread.agentId === agentId && thread.sessionId === sessionId)!;
    const mine = await client.newSession(ada.id);
    await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "Review pull request 1\nLook at the tests." });
    const handed = (await threadsOf(bob.id)).find((thread) => thread.requests.some((each) => each.words === "Review pull request 1"))!;
    await client.waitForAgent(bob.id, (view) => view.activity === "idle");
    expect((await row(bob.id, handed.sessionId)).handedFrom).toEqual({ agentId: ada.id, agentName: "ada", sessionId: mine.id });
    expect((await row(ada.id, mine.id)).handed).toEqual([{ agentId: bob.id, agentName: "bob", sessionId: handed.sessionId, words: "Review pull request 1", state: "idle", result: null }]);
    expect((await row(ada.id, mine.id)).handedFrom).toBeUndefined();

    const request = (await client.ask(bob.id, handed.sessionId, `workspace-tool read_requests {}`)).match(/req_[a-z0-9]+/)![0];
    await tool(bob.id, handed.sessionId, "settle_request", { request, review: "unchanged", result: "One test fails." });
    await client.waitForEvents(ada.id, (events) => events.some((stored) => stored.sessionId === mine.id && stored.event.type === "message.delta" && stored.event.text.includes("One test fails.")));
    expect((await row(ada.id, mine.id)).handed).toMatchObject([{ state: "settled", result: "One test fails." }]);
  });

  it("refuses to hand work to itself, to an agent that is not there, and on from a handed thread", async () => {
    const mine = await client.newSession(ada.id);
    expect(await tool(ada.id, mine.id, "hand_to_agent", { agent: "ada", request: "Do it" })).toMatch(/cannot hand work to itself/);
    expect(await tool(ada.id, mine.id, "hand_to_agent", { agent: "carl", request: "Do it" })).toMatch(/no agent "carl"/);
    await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "Draft the reply" });
    const handed = (await threadsOf(bob.id)).find((thread) => thread.requests.some((each) => each.words === "Draft the reply"));
    expect(await tool(bob.id, handed!.sessionId, "hand_to_agent", { agent: "ada", request: "Pass it back" })).toMatch(/cannot hand work on again/);
  });

  it("asks the person before work goes from a container to an agent on this computer", async () => {
    // Ada counts as an agent in a container here, while her program goes on, because these tests have no Docker.
    const { store } = client.daemon.manager as unknown as { store: Store };
    const spec = store.getAgent(ada.id)!.spec;
    const places = async () => (await threadsOf(bob.id)).filter((thread) => thread.requests.some((each) => each.words === "Read the letters")).length;
    const question = async () => {
      const view = await client.waitForAgent(ada.id, (each) => each.pendingPermissions.length > 0);
      expect(view.pendingPermissions).toHaveLength(1);
      expect(view.pendingPermissions[0]!.tool).toContain("hand work to bob, which runs on this computer and not in a container. The work: Read the letters");
      return view.pendingPermissions[0]!.id;
    };
    const told = (text: string) => (events: StoredEvent[]) =>
      events.some((stored) => stored.event.type === "message.delta" && stored.event.role === "user" && stored.event.text.includes(text));
    store.updateSpec({ ...spec, runtime: { ...spec.runtime, type: "docker" } });
    try {
      const mine = await client.newSession(ada.id);
      expect(await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "Read the letters" })).toMatch(/the person is asked first/);
      expect(await places()).toBe(0);
      await client.call("POST", `/api/agents/${ada.id}/permissions/${encodeURIComponent(await question())}`, { optionId: "reject" });
      await client.waitForEvents(ada.id, told("the person said no, so bob did not get the work"));
      expect(await places()).toBe(0);

      await client.waitForAgent(ada.id, (view) => view.activity === "idle");
      expect(await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "Read the letters" })).toMatch(/the person is asked first/);
      await client.call("POST", `/api/agents/${ada.id}/permissions/${encodeURIComponent(await question())}`, { optionId: "allow" });
      const deadline = Date.now() + 10_000;
      while ((await places()) === 0 && Date.now() < deadline) await sleep(50);
      expect(await places()).toBe(1);
    } finally {
      store.updateSpec({ ...store.getAgent(ada.id)!.spec, runtime: spec.runtime });
    }
  }, 30_000);

  it("keeps at most five handed threads open in a workspace", async () => {
    const mine = await client.newSession(ada.id);
    const open = async () => (await threadsOf(bob.id)).filter((thread) => thread.title?.startsWith("From ada") && thread.requests.some((each) => each.state === "open")).length;
    while ((await open()) < 5) await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: `Task ${await open()}` });
    expect(await tool(ada.id, mine.id, "hand_to_agent", { agent: "bob", request: "One too many" })).toMatch(/5 threads handed between agents are open/);
  });
});
