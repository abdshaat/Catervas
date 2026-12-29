import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FirstUseView } from "../src/index.js";
import { FirstUse } from "../src/first-use.js";
import { boot, Client, tempHome } from "./helpers.js";

let home: string;
let client: Client;

const view = () => client.call<FirstUseView>("GET", "/api/first-use");
const change = (body: Record<string, unknown>) => client.call<FirstUseView>("PUT", "/api/first-use", body);

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the first-use question and its checklist", () => {
  it("has not been asked on a new installation", async () => {
    expect(await view()).toEqual({ use: null, words: null, asked: false, hidden: false, ticks: {}, replies: {} });
  });

  it("refuses a kind of project it does not offer, and an answer to the earlier question", async () => {
    await expect(change({ use: "gardening" })).rejects.toThrow();
    await expect(change({ use: "writing" })).rejects.toThrow();
    await expect(change({ words: "x".repeat(301) })).rejects.toThrow();
  });

  it("keeps the person's own words until they change or remove them", async () => {
    expect((await change({ use: "content", words: "  help me with my thesis  " })).words).toBe("help me with my thesis");
    expect((await view()).words).toBe("help me with my thesis");
    expect((await change({ words: "summaries for my thesis" })).words).toBe("summaries for my thesis");
    expect((await change({ words: "   " })).words).toBeNull();
    await change({ words: "my thesis" });
    expect((await change({ words: null })).words).toBeNull();
  });

  it("keeps the first time a step was seen done, and starts again for a new answer", async () => {
    await change({ use: "finance", asked: true });
    const first = await change({ ticked: ["workspace"] });
    const firstTime = first.ticks.workspace!;
    expect(firstTime).toBeGreaterThan(0);
    const again = await change({ ticked: ["workspace", "agent"] });
    expect(again.ticks.workspace).toBe(firstTime);
    expect(again.ticks.agent).toBeGreaterThanOrEqual(firstTime);
    await expect(change({ ticked: ["Not a step!"] })).rejects.toThrow();
    expect((await change({ use: "marketing" })).ticks).toEqual({});
  });

  it("records when an agent finishes a reply while there is a checklist, and stops when it is hidden", async () => {
    await change({ use: "other", asked: true, hidden: false });
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    const replied = (await view()).replies[agent.id];
    expect(replied).toBeGreaterThan(0);

    await change({ hidden: true });
    await change({ ticked: ["later"] });
    await client.ask(agent.id, session.id, "hello again");
    expect((await view()).replies[agent.id]).toBe(replied);
  });
});

describe("an answer kept from the earlier question", () => {
  // Until 6 December 2026 the question asked for a kind of work. Each earlier answer now counts as the kind of
  // project with the same steps, so a checklist under way keeps its ticks.
  function kept(use: string): FirstUseView {
    const saved = new Map([["first-use", JSON.stringify({ use, asked: true, ticks: { workspace: 1, page: 2 } })]]);
    const vault = { get: (key: string) => saved.get(key) ?? null, set: (key: string, value: string) => saved.set(key, value) };
    return new FirstUse(vault as never).view();
  }

  it("counts as the kind of project that took its place", () => {
    expect(kept("writing").use).toBe("content");
    expect(kept("tools").use).toBe("finance");
    // The kinds of 6 December 2026 that the ready-made spaces replaced.
    expect(kept("business").use).toBe("finance");
    expect(kept("research").use).toBe("content");
    expect(kept("schedule").use).toBe("marketing");
    expect(kept("explore").use).toBe("other");
    expect(kept("software").use).toBe("software");
    expect(kept("team").use).toBeNull();
    expect(kept("writing").ticks).toEqual({ workspace: 1, page: 2 });
  });
});

describe("the first hello", () => {
  function checklist() {
    const saved = new Map([["first-use", JSON.stringify({ use: "other", asked: true })]]);
    const vault = { get: (key: string) => saved.get(key) ?? null, set: (key: string, value: string) => saved.set(key, value) };
    return new FirstUse(vault as never);
  }
  // A refused reply has words too: Claude Code writes "Invalid API key" as the reply, and then ends the turn as an error.
  const turn = (firstUse: FirstUse, words: string, reason: "done" | "error") => {
    for (const event of [{ type: "message.delta", role: "assistant", text: words }, { type: "turn.end", reason }]) firstUse.observe("ag_1", { sessionId: "ses_1", event } as never);
    return firstUse.view().replies.ag_1;
  };

  it("counts a reply only when it worked", () => {
    const firstUse = checklist();
    expect(turn(firstUse, "Invalid API key · Fix external API key", "error")).toBeUndefined();
    expect(turn(firstUse, "Hello.", "done")).toBeGreaterThan(0);
  });
});

describe("the step about where agents ask", () => {
  const checklist = (use: string | null = "other") => {
    const saved = new Map([["first-use", JSON.stringify({ use, asked: true })]]);
    const vault = { get: (key: string) => saved.get(key) ?? null, set: (key: string, value: string) => saved.set(key, value) };
    const firstUse = new FirstUse(vault as never);
    const see = (agentId: string, event: Record<string, unknown>) => firstUse.observe(agentId, { sessionId: "ses_1", event } as never);
    return { see, ticked: () => firstUse.view().ticks["waiting-on-you"] };
  };

  it("is done once the person answered an agent, wherever they answered", () => {
    const { see, ticked } = checklist();
    see("ag_1", { type: "permission.request", id: "1", tool: "npm test" });
    expect(ticked()).toBeUndefined();
    see("ag_1", { type: "permission.resolved", id: "1", choice: "allow" });
    expect(ticked()).toBeGreaterThan(0);

    const other = checklist();
    other.see("ag_1", { type: "question.answered", id: "q1", answers: [], personId: null, name: null });
    expect(other.ticked()).toBeGreaterThan(0);
  });

  it("stays open for a request that nobody answered, that Catervas answered, or that another agent has", () => {
    const { see, ticked } = checklist();
    see("ag_1", { type: "permission.request", id: "1", tool: "npm test" });
    see("ag_1", { type: "permission.resolved", id: "1", choice: null });
    see("ag_1", { type: "permission.request", id: "2", tool: "report_goal", auto: true });
    see("ag_1", { type: "permission.resolved", id: "2", choice: "allow" });
    see("ag_1", { type: "permission.request", id: "3", tool: "npm test" });
    see("ag_2", { type: "permission.resolved", id: "3", choice: "allow" });
    expect(ticked()).toBeUndefined();
  });

  it("writes nothing when the person chose no kind of project", () => {
    const { see, ticked } = checklist(null);
    see("ag_1", { type: "question.answered", id: "q1", answers: [], personId: null, name: null });
    expect(ticked()).toBeUndefined();
  });
});
