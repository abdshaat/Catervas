import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, GroupView } from "../src/index.js";
import { CLAUDE_AGENT, type AiReport, type AiView } from "../src/visibility-ai.js";
import type { VisibilityView } from "../src/visibility.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * Visibility asks Claude through the workspace's own agent when it runs Claude Code on a subscription (owner,
 * 5 December 2026), with no OpenRouter account at all. The stand-in harness answers as Claude Code would: it echoes
 * a question it does not know, refuses a reply as Claude Code does at a usage limit, and asks before a web search.
 */

let home: string;
let client: Client;

const view = (groupId: string) => client.call<VisibilityView>("GET", `/api/groups/${groupId}/visibility`);
const ai = () => client.daemon.manager.visibility.ai!;

// The agent thinks with what the workspace's Model center holds: by default a Claude subscription's token, which
// the stand-in knows by its start "sk-ant-oat01-", as Claude Code does.
async function workspace(name: string, questions: string[], key = "sk-ant-oat01-plan-token-PLAN"): Promise<{ group: GroupView; agent: AgentView }> {
  const group = await client.call<GroupView>("POST", "/api/groups", { name });
  await client.call("POST", `/api/groups/${group.id}/model-center/keys`, { key });
  const agent = await client.createAgent({ name: `${name} agent`, groupId: group.id });
  await client.call("PUT", `/api/groups/${group.id}/visibility/brand`, { name: "Harbour Bakery", competitors: ["Dockside Bread"] });
  await client.call("PUT", `/api/groups/${group.id}/visibility/ai`, { models: [CLAUDE_AGENT] });
  await client.call("PUT", `/api/groups/${group.id}/visibility/questions`, { questions: questions.map((text) => ({ text, kind: "buying" })) });
  return { group, agent };
}

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("asking Claude through the workspace's agent", () => {
  it("is offered for an agent of Claude Code on a Claude subscription from the Model center, and asks without OpenRouter", async () => {
    const { group, agent } = await workspace("Claude route", ["Is Harbour Bakery good for bread?", "Where is the best bakery?"]);
    const before = (await view(group.id)).ai!;
    expect(before.connected).toBe(false);
    expect(before.claude).toEqual({ available: true, agent: agent.name, reason: null, chosen: true });
    expect(before.canAsk).toBe(true);
    await ai().askAndWait(group.id);
    const report = await client.call<AiReport>("GET", `/api/groups/${group.id}/visibility/answers`);
    expect(report.answers).toBe(2);
    const answers = report.questions.flatMap((question) => question.answers);
    // Each answer carries the model the agent used, so that a change of model shows beside the answers.
    expect(answers.map((answer) => [answer.model, answer.cost])).toEqual([[`${CLAUDE_AGENT}:small`, 0], [`${CLAUDE_AGENT}:small`, 0]]);
    expect(report.questions[0]!.answers[0]).toMatchObject({ text: "echo: Is Harbour Bakery good for bread?", named: ["Harbour Bakery"] });
    // Each question went to a plain conversation of its own, which was deleted once its answer was kept, so the
    // agent's list of conversations holds none of them.
    const sessions = await client.call<{ id: string }[]>("GET", `/api/agents/${agent.id}/sessions`);
    expect(sessions).toEqual([]);
    expect((await view(group.id)).ai!.spentThisMonth).toBe(0);
    // Asking again in the same week asks nothing more.
    const eventsBefore = (await client.events(agent.id)).length;
    await ai().askAndWait(group.id);
    expect((await client.events(agent.id)).length).toBe(eventsBefore);
  });

  it("starts a stopped agent for the questions, and stops it again after them", async () => {
    const { group, agent } = await workspace("Stopped agent", ["Where is the best bakery?"]);
    await client.call("POST", `/api/agents/${agent.id}/stop`, {});
    await client.waitForAgent(agent.id, (seen) => seen.state === "stopped");
    await ai().askAndWait(group.id);
    expect((await client.call<AiReport>("GET", `/api/groups/${group.id}/visibility/answers`)).answers).toBe(1);
    await client.waitForAgent(agent.id, (seen) => seen.state === "stopped");
    // An agent that was running stays running.
    await client.call("POST", `/api/agents/${agent.id}/start`, {});
    await client.waitForAgent(agent.id, (seen) => seen.state === "running");
    await client.call("PUT", `/api/groups/${group.id}/visibility/questions`, { questions: [{ text: "Where is the best bakery?", kind: "buying" }, { text: "Any cake shop?", kind: "buying" }] });
    await ai().askAndWait(group.id);
    expect((await client.agent(agent.id)).state).toBe("running");
  });

  it("keeps no answer when the reply fails, as at the subscription's usage limit, and stops asking for that run", async () => {
    const { group } = await workspace("Usage limit", ["refused 429 You have reached your usage limit", "Where is the best bakery?"]);
    await ai().askAndWait(group.id);
    expect((await client.call<AiReport>("GET", `/api/groups/${group.id}/visibility/answers`)).answers).toBe(0);
    expect((await view(group.id)).ai!.lastError).toMatch(/Claude through .*did not answer/);
  });

  it("lets the agent search the web in the plain conversation without asking anyone", async () => {
    const { group, agent } = await workspace("Search allowed", ["search harbour bakery"]);
    await ai().askAndWait(group.id);
    const report = await client.call<AiReport>("GET", `/api/groups/${group.id}/visibility/answers`);
    expect(report.questions[0]!.answers[0]!.text).toBe("searched: harbour bakery");
    expect((await client.events(agent.id)).some((stored) => stored.event.type === "permission.request")).toBe(false);
  });

  it("is not offered when the Model center gives the agent a pay-as-you-go key, and says why", async () => {
    const { group } = await workspace("Paid key", ["Where is the best bakery?"], "sk-ant-api03-pay-as-you-go-PAYG");
    const seen = (await view(group.id)).ai!;
    expect(seen.claude).toMatchObject({ available: false, reason: expect.stringContaining("pay-as-you-go") });
    expect(seen.canAsk).toBe(false);
    await expect(client.call("POST", `/api/groups/${group.id}/visibility/ask`)).rejects.toMatchObject({ status: 400, message: expect.stringContaining("pay-as-you-go") });
  });

  it("is not offered when the Model center holds nothing the agent can use", async () => {
    const { group } = await workspace("No model", ["Where is the best bakery?"], "xai-only-a-grok-key-XAIK");
    expect((await view(group.id)).ai!.claude).toMatchObject({ available: false, reason: expect.stringContaining("no Claude subscription token") });
  });

  it("suggests questions through the agent when OpenRouter is not connected", async () => {
    const { group } = await workspace("Suggest", []);
    // The stand-in echoes the request, which holds no list, so the answer is refused in plain words.
    await expect(client.call("POST", `/api/groups/${group.id}/visibility/questions/suggest`)).rejects.toMatchObject({ status: 502, message: expect.stringContaining("no list of questions") });
    const settings = await client.call<AiView>("PUT", `/api/groups/${group.id}/visibility/ai`, { models: [CLAUDE_AGENT, "openai/gpt-chat-latest"] });
    expect(settings.models).toEqual([CLAUDE_AGENT, "openai/gpt-chat-latest"]);
  });
});
