import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withoutWorkspaceNote, type ModelCenterView, type StoredEvent } from "@catervas/core";
import type { AgentView, GroupView, SessionView } from "../src/index.js";
import type { ModelCenterStore } from "../src/model-center.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

const ask = async (agentId: string, text: string) => client.ask(agentId, (await client.newSession(agentId)).id, text);
// Each agent has a Model center of its own (owner, 20 December 2026), so every call names the agent.
const center = (agentId: string) => client.call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`);
const addKey = (agentId: string, key: string, kind?: string, label?: string) =>
  client.call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/keys`, { key, ...(kind && { kind }), ...(label && { label }) });
const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });
/** An agent of the workspace that is made but not started, so that its keys are in place before its first start. */
const idle = (group: GroupView) => client.createAgent({ groupId: group.id, start: false });
const wake = (agent: AgentView) => client.call<AgentView>("POST", `/api/agents/${agent.id}/start`);

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the Model center of an agent", () => {
  it("defaults to automatic continuation for new agents and old Model center settings", async () => {
    const agent = await idle(await newGroup("Old settings"));
    const manager = client.daemon.manager;
    expect(manager.modelCenter.read(agent.id).continueAfterLimit).toBe(true);
    const store = (manager as unknown as { store: ModelCenterStore }).store;
    store.setHostSetting(`model-center/${agent.id}`, JSON.stringify({ sources: [], order: [], atLimit: "stop" }));
    expect(manager.modelCenter.read(agent.id)).toMatchObject({ atLimit: "stop", continueAfterLimit: true });
  });

  it("says in plain words what an agent runs on that was started without a key", async () => {
    const agent = await client.createAgent({ groupId: (await newGroup("No key")).id });
    expect((await center(agent.id)).agent).toMatchObject({ sourceId: null, why: "This agent runs without a key or a plan from its Model center. When you add one, the agent uses it from its next message." });
  });

  it("changes automatic continuation for only one agent and refuses non-boolean values", async () => {
    const group = await newGroup("Continuation");
    const agent = await idle(group);
    const other = await idle(group);
    const url = `/api/agents/${agent.id}/model-center/continue-after-limit`;
    const change = (body: object) => client.call<ModelCenterView>("PUT", url, body);
    const events: string[] = [];
    const changed = (groupId: string, agentId: string) => events.push(`${groupId} ${agentId}`);
    client.daemon.manager.on("model-center", changed);
    try {
      expect((await change({ continueAfterLimit: false })).continueAfterLimit).toBe(false);
      expect(events).toEqual([`${group.id} ${agent.id}`]);
      for (const invalid of [{}, { continueAfterLimit: "false" }, { continueAfterLimit: 0 }, { continueAfterLimit: null }]) {
        await expect(change(invalid)).rejects.toMatchObject({ status: 400 });
      }
      expect(await center(agent.id)).toMatchObject({ continueAfterLimit: false, atLimit: "fallback" });
      expect((await center(other.id)).continueAfterLimit).toBe(true);
      expect((await change({ continueAfterLimit: true })).continueAfterLimit).toBe(true);
    } finally {
      client.daemon.manager.off("model-center", changed);
    }
  });

  it("keeps any number of keys of each kind, in one order of any length, and shows only their ends", async () => {
    const agent = await idle(await newGroup("Keys"));
    await addKey(agent.id, "sk-ant-api03-first-anthropic-AAAA");
    await addKey(agent.id, "sk-ant-usr-1-second-anthropic-BBBB");
    await addKey(agent.id, "sk-proj-openai-one-CCCC");
    await addKey(agent.id, "sk-proj-openai-two-DDDD");
    await addKey(agent.id, "AIzaSyGoogleKey-EEEE");
    await addKey(agent.id, "xai-grok-key-FFFF");
    await addKey(agent.id, "sk-ant-oat01-claude-one-GGGG");
    const view = await addKey(agent.id, "sk-ant-oat01-claude-two-HHHH");
    expect(view.sources.map((source) => [source.kind, source.end])).toEqual([
      ["anthropic", "AAAA"],
      ["anthropic", "BBBB"],
      ["openai", "CCCC"],
      ["openai", "DDDD"],
      ["google", "EEEE"],
      ["xai", "FFFF"],
      ["claude", "GGGG"],
      ["claude", "HHHH"],
    ]);
    // Each new key joins the end of the order: one main and seven fallbacks.
    expect(view.order).toEqual(view.sources.map((source) => source.id));
    expect(view.atLimit).toBe("fallback");
    const text = JSON.stringify(await center(agent.id));
    expect(text).not.toContain("first-anthropic");
    expect(fs.readFileSync(path.join(home, "catervas.db")).toString("latin1")).not.toContain("first-anthropic");
  });

  it("refuses a key whose start belongs to another kind, or to none, instead of sending it elsewhere", async () => {
    const agent = await idle(await newGroup("Refusals"));
    // An OpenRouter key is a kind of its own since 12 December 2026, and never taken for an OpenAI key.
    expect((await addKey(agent.id, "sk-or-v1-openrouter-key")).sources.map((source) => source.kind)).toEqual(["openrouter"]);
    await expect(addKey(agent.id, "sk-or-v1-other-openrouter-key", "openai")).rejects.toMatchObject({ status: 400, message: expect.stringContaining("OpenRouter") });
    await expect(addKey(agent.id, "hello-not-a-key-at-all")).rejects.toMatchObject({ status: 400 });
    await expect(addKey(agent.id, "sk-ant-api03-anthropic", "openai")).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Anthropic") });
    await addKey(agent.id, "xai-the-same-key-twice");
    await expect(addKey(agent.id, "xai-the-same-key-twice")).rejects.toMatchObject({ status: 409 });
    expect((await center(agent.id)).sources).toHaveLength(2);
  });

  it("changes the order, takes a key out of it, renames and removes", async () => {
    const agent = await idle(await newGroup("Order"));
    await addKey(agent.id, "sk-ant-api03-order-one-1111", undefined, "Team key");
    await addKey(agent.id, "sk-proj-order-two-2222");
    const view = await addKey(agent.id, "AIza-order-three-3333");
    const [a, b, c] = view.order;
    let next = await client.call<ModelCenterView>("PUT", `/api/agents/${agent.id}/model-center/order`, { order: [c, a] });
    expect(next.order).toEqual([c, a]);
    next = await client.call<ModelCenterView>("PATCH", `/api/agents/${agent.id}/model-center/sources/${b}`, { label: "Spare" });
    expect(next.sources.find((source) => source.id === b)?.label).toBe("Spare");
    expect(next.sources.find((source) => source.id === a)?.label).toBe("Team key");
    next = await client.call<ModelCenterView>("DELETE", `/api/agents/${agent.id}/model-center/sources/${c}`);
    expect(next.order).toEqual([a]);
    await expect(client.call("PUT", `/api/agents/${agent.id}/model-center/order`, { order: [a, a] })).rejects.toMatchObject({ status: 400 });
    next = await client.call<ModelCenterView>("PUT", `/api/agents/${agent.id}/model-center/at-limit`, { atLimit: "stop" });
    expect(next.atLimit).toBe("stop");
  });

  it("starts an agent with no key of its own on number 1 of the order, through its kind's own variable", async () => {
    const group = await newGroup("Start");
    const agent = await idle(group);
    await addKey(agent.id, "sk-proj-start-openai-OPEN");
    await addKey(agent.id, "sk-ant-api03-start-anthropic-ANTH");
    await wake(agent);
    // The agent holds only a stand-in and Catervas's address; the real key stays with Catervas.
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toMatch(/^sk-catervas-standin-[0-9a-f]+$/);
    // The address names no key: Catervas puts the key in use on each call, so the key can change while the agent runs.
    expect(await ask(agent.id, "env FAKE_OPENAI_HOST")).toBe(`${client.daemon.url}/agent/${agent.id}/model/openai/current`);
    expect(await ask(agent.id, "service")).toBe("openai");
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
    const view = await center(agent.id);
    expect(view.agent).toMatchObject({ id: agent.id, name: agent.name, sourceId: view.order[0], why: null });
    expect(view.agent.kinds).toContain("openai");
  });

  it("gives each agent of a workspace only its own keys, and never another agent's", async () => {
    const group = await newGroup("Own keys");
    const first = await idle(group);
    const second = await idle(group);
    const mine = (await addKey(first.id, "sk-proj-first-openai-FRST", undefined, "First's key")).sources[0]!;
    const theirs = (await addKey(second.id, "sk-proj-second-openai-SCND", undefined, "Second's key")).sources[0]!;
    await addKey(second.id, "xai-second-only-key-XSEC");
    await wake(first);
    await wake(second);
    for (const agent of [first, second]) {
      expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toMatch(/^sk-catervas-standin-[0-9a-f]+$/);
      expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
    }
    expect(await ask(first.id, "env FAKE_OPENAI_HOST")).toBe(`${client.daemon.url}/agent/${first.id}/model/openai/current`);
    expect(await ask(second.id, "env FAKE_OPENAI_HOST")).toBe(`${client.daemon.url}/agent/${second.id}/model/openai/current`);
    // The second agent's xAI key is not at hand for the first.
    expect(await ask(first.id, "env FAKE_XAI_KEY")).toBe("(unset)");
    expect((await center(first.id)).agent.sourceId).toBe(mine.id);
    expect((await center(second.id)).agent.sourceId).toBe(theirs.id);
    // The first agent's stand-in, sent to the second agent's source, is refused, and the second's source is not in the
    // first agent's Model center at all.
    const standIn = await ask(first.id, "env FAKE_OPENAI_KEY");
    const across = await fetch(`${client.daemon.url}/agent/${first.id}/model/openai/${theirs.id}/responses`, { method: "POST", headers: { authorization: `Bearer ${standIn}` }, body: "{}" });
    expect(across.status).toBe(409);
    // Nor does it open the second agent's own address, which names no key.
    const theirAddress = await fetch(`${client.daemon.url}/agent/${second.id}/model/openai/current/responses`, { method: "POST", headers: { authorization: `Bearer ${standIn}` }, body: "{}" });
    expect(theirAddress.status).toBe(401);
    await expect(client.call("PATCH", `/api/agents/${first.id}/model-center/sources/${theirs.id}`, { label: "Taken" })).rejects.toMatchObject({ status: 404 });
    await expect(client.call("DELETE", `/api/agents/${first.id}/model-center/sources/${theirs.id}`)).rejects.toMatchObject({ status: 404 });
    expect((await center(second.id)).sources.map((each) => each.label)).toContain("Second's key");
  });

  it("refuses a key that the agent's program cannot use, and says what it can use", async () => {
    // The stand-in program takes every kind of key, and no ChatGPT plan: like Claude Code, it is told plainly.
    const agent = await idle(await newGroup("Cannot use"));
    const view = await center(agent.id);
    expect(view.agent.kinds).not.toContain("chatgpt");
    await expect(client.call("POST", `/api/agents/${agent.id}/model-center/chatgpt`, {})).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("cannot use a ChatGPT plan"),
    });
    expect((await center(agent.id)).sources).toEqual([]);
  });

  it("moves to the next in the order at a limit, and sends the message again in the same conversation", async () => {
    const group = await newGroup("Fallback");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-limited-anthropic-LIMT", undefined, "Main key");
    await addKey(agent.id, "xai-fallback-key-NEXT", undefined, "Fallback key");
    await wake(agent);
    const session = await client.newSession(agent.id);
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, session.id, "limited-if FAKE_ANTHROPIC_KEY");
    // The first reply is refused for its limit; the agent starts again on the xAI key and answers the same message.
    const events = await client.waitForEvents(agent.id, (all) => all.slice(before).filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "turn.end").length >= 2, 30_000);
    const said = events
      .slice(before)
      .filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "message.delta" && each.event.role === "assistant")
      .map((each: StoredEvent) => (each.event.type === "message.delta" ? each.event.text : ""))
      .join("");
    expect(said).toContain("Main key reached its limit");
    expect(said).toContain("Fallback key");
    // The message sent again was answered in the same conversation, which was picked up on the new key.
    expect(said).not.toContain("could not be picked up");
    // The person's own message went again, not the general note that the agent was restarted.
    const sent = events
      .slice(before)
      .filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "message.delta" && each.event.role === "user")
      .map((each: StoredEvent) => (each.event.type === "message.delta" ? withoutWorkspaceNote(each.event.text).body : ""));
    // The first carries Catervas's note about the thread, as every first message in a workspace does since threads.
    expect(sent).toEqual(["limited-if FAKE_ANTHROPIC_KEY", "limited-if FAKE_ANTHROPIC_KEY"]);
    expect(await client.ask(agent.id, session.id, "service")).toBe("xai");
    expect(await ask(agent.id, "service")).toBe("xai");
    const view = await center(agent.id);
    const main = view.sources.find((source) => source.label === "Main key")!;
    expect(main.limitedUntil).toBeGreaterThan(Date.now());
    expect(main.lastProblem).toContain("Rate limit");
    // "Try now" puts it back, and the next start uses it again.
    await client.call("PATCH", `/api/agents/${agent.id}/model-center/sources/${main.id}`, { tryAgain: true });
    await client.call<AgentView>("POST", `/api/agents/${agent.id}/restart`);
    expect(await ask(agent.id, "service")).toBe("anthropic");
  });

  it("stops at a limit when the workspace says so, and says why in the conversation", async () => {
    const group = await newGroup("Stop");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-stop-anthropic-STOP", undefined, "Only key");
    await addKey(agent.id, "xai-never-used-key-XXXX");
    await client.call("PUT", `/api/agents/${agent.id}/model-center/at-limit`, { atLimit: "stop" });
    await wake(agent);
    const said = await ask(agent.id, "limited-if FAKE_ANTHROPIC_KEY");
    expect(said).toContain("set to stop");
    expect(await ask(agent.id, "service")).toBe("anthropic");
  });

  // The owner's fault of 19 December 2026: after a Claude limit reset, agents answered "Authentication required".
  const refuse = async (agentId: string, words = "") => {
    const session = await client.newSession(agentId);
    const before = (await client.events(agentId)).length;
    await client.prompt(agentId, session.id, `limited-if FAKE_ANTHROPIC_KEY ${words}`.trim());
    const events = await client.waitForEvents(
      agentId,
      (all) => all.slice(before).some((each: StoredEvent) => each.sessionId === session.id && each.event.type === "message.delta" && each.event.text.includes("reached its limit")),
      30_000,
    );
    const said = events
      .slice(before)
      .filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "message.delta" && each.event.role === "assistant")
      .map((each: StoredEvent) => (each.event.type === "message.delta" ? each.event.text : ""))
      .join("");
    return { session, said };
  };
  const running = async (agentId: string) => {
    for (let i = 0; i < 200 && (await client.call<AgentView>("GET", `/api/agents/${agentId}`)).state !== "running"; i++) await new Promise((done) => setTimeout(done, 50));
  };

  it("rests a key until the reset time its maker gave, with a few minutes more, and says so", async () => {
    const group = await newGroup("Reset time");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-reset-anthropic-RSET", undefined, "Only key");
    await wake(agent);
    const resets = new Date(Date.now() + 2 * 60 * 60 * 1000);
    resets.setUTCSeconds(0, 0);
    const words = `Usage limit reached: the model refuses more work for now. It resets at ${resets.toISOString().slice(0, 16).replace("T", " ")} UTC.`;
    const { said } = await refuse(agent.id, words);
    const rested = (await center(agent.id)).sources[0]!;
    expect(rested.limitedUntil).toBe(resets.getTime() + 5 * 60 * 1000);
    expect(said).toContain("Catervas tries it again from");
  });

  it("takes Claude Code's own words for a limit, and moves to the next key", async () => {
    const group = await newGroup("Claude words");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-words-anthropic-WRDS", undefined, "Subscription");
    await addKey(agent.id, "xai-words-fallback-NEXT", undefined, "Fallback key");
    await wake(agent);
    // Claude Code's words name a time of day on New York's clock, here two hours from now.
    const resets = Math.floor((Date.now() + 2 * 60 * 60 * 1000) / 60_000) * 60_000;
    const clock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(resets).replace(" ", "").toLowerCase();
    const { said } = await refuse(agent.id, `You've hit your 5-hour limit · resets ${clock} (America/New_York)`);
    expect(said).toContain("Subscription reached its limit");
    expect(said).toContain("moves to Fallback key");
    await running(agent.id);
    expect(await ask(agent.id, "service")).toBe("xai");
    // The rest ends five minutes after that reset.
    const rested = (await center(agent.id)).sources.find((each) => each.label === "Subscription")!;
    expect(rested.limitedUntil).toBe(resets + 5 * 60 * 1000);
  });

  it("takes the reset time of the newest refusal, not of an earlier one in the same conversation", async () => {
    const group = await newGroup("Newest time");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-newest-anthropic-NEWT", undefined, "Only key");
    await wake(agent);
    const utc = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");
    const soon = Math.floor((Date.now() + 60 * 60 * 1000) / 60_000) * 60_000;
    const { session } = await refuse(agent.id, `Usage limit reached. It resets at ${utc(soon)} UTC.`);
    const source = (await center(agent.id)).sources[0]!;
    expect(source.limitedUntil).toBe(soon + 5 * 60 * 1000);
    await client.call("PATCH", `/api/agents/${agent.id}/model-center/sources/${source.id}`, { tryAgain: true });
    // A second refusal in the same conversation, whose earlier words still hold the first time.
    const later = soon + 3 * 24 * 60 * 60 * 1000;
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, session.id, `limited-if FAKE_ANTHROPIC_KEY Weekly limit reached. It resets at ${utc(later)} UTC.`);
    await client.waitForEvents(agent.id, (all) => all.slice(before).some((each: StoredEvent) => each.sessionId === session.id && each.event.type === "message.delta" && each.event.text.includes("reached its limit")), 30_000);
    expect((await center(agent.id)).sources[0]!.limitedUntil).toBe(later + 5 * 60 * 1000);
  });

  it("starts an agent on a resting key rather than with none, when every key it can use rests", async () => {
    const group = await newGroup("All resting");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-resting-anthropic-REST", undefined, "Only key");
    await wake(agent);
    await refuse(agent.id);
    await running(agent.id);
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    const view = await center(agent.id);
    expect(view.sources[0]!.limitedUntil).toBeGreaterThan(Date.now());
    expect(view.agent.why).toContain("at its limit");
    // As Catervas-All-in-one did at 21:09:28: an agent that starts while the only key rests. It used to get no key.
    await wake(agent);
    expect(await ask(agent.id, "env FAKE_ANTHROPIC_KEY")).toMatch(/^sk-ant-api03-catervas-standin-[0-9a-f]+$/);
    expect((await center(agent.id)).agent.sourceId).toBe(view.sources[0]!.id);
  });

  it("goes back to the main key before the next message once its rest has ended, with no restart by hand", async () => {
    const group = await newGroup("Return");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-return-anthropic-MAIN", undefined, "Main key");
    await addKey(agent.id, "xai-return-fallback-NEXT", undefined, "Fallback key");
    await wake(agent);
    const before = (await client.events(agent.id)).length;
    const { session } = await refuse(agent.id);
    // The refused reply and the one to the message sent again on the fallback.
    await client.waitForEvents(agent.id, (all) => all.slice(before).filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "turn.end").length >= 2, 30_000);
    expect(await client.ask(agent.id, session.id, "service")).toBe("xai");
    // While the main key rests, a message stays on the fallback.
    expect(await client.ask(agent.id, session.id, "service")).toBe("xai");
    const main = (await center(agent.id)).sources.find((each) => each.label === "Main key")!;
    await client.call("PATCH", `/api/agents/${agent.id}/model-center/sources/${main.id}`, { tryAgain: true });
    // The next message moves the agent back, in the same conversation.
    expect(await client.ask(agent.id, session.id, "service")).toBe("anthropic");
    expect((await center(agent.id)).agent.sourceId).toBe(main.id);
  });

  it("lets a second message sent during a move wait for it, instead of failing", async () => {
    const group = await newGroup("Two at once");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-twice-anthropic-TWCE", undefined, "Main key");
    await addKey(agent.id, "xai-twice-fallback-NEXT", undefined, "Fallback key");
    await wake(agent);
    const before = (await client.events(agent.id)).length;
    const { session } = await refuse(agent.id);
    await client.waitForEvents(agent.id, (all) => all.slice(before).filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "turn.end").length >= 2, 30_000);
    const main = (await center(agent.id)).sources.find((each) => each.label === "Main key")!;
    await client.call("PATCH", `/api/agents/${agent.id}/model-center/sources/${main.id}`, { tryAgain: true });
    // Two conversations written to at once, as the owner wrote "continue" to two of them seconds apart.
    const one = await client.newSession(agent.id);
    const two = await client.newSession(agent.id);
    const answers = await Promise.all([client.ask(agent.id, one.id, "service"), client.ask(agent.id, two.id, "service")]);
    expect(answers).toEqual(["anthropic", "anthropic"]);
  });

  it("gives a running agent the key in use alone, so that Claude Code never bills an Anthropic key for a subscription", async () => {
    const agent = await idle(await newGroup("One key"));
    await addKey(agent.id, "sk-ant-oat01-one-claude-plan-PLAN", undefined, "Claude plan");
    await addKey(agent.id, "sk-ant-api03-one-anthropic-ANTH", undefined, "Anthropic key");
    await addKey(agent.id, "sk-proj-one-openai-OPEN", undefined, "OpenAI key");
    await wake(agent);
    expect(await ask(agent.id, "service")).toBe("claude");
    expect(await ask(agent.id, "env FAKE_LONG_SIGN_IN")).toMatch(/^sk-ant-oat01-catervas-standin-/);
    expect(await ask(agent.id, "env FAKE_ANTHROPIC_KEY")).toBe("(unset)");
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toBe("(unset)");
  });

  it("keeps the model of each thread over a restart and a move to the next key", async () => {
    const agent = await idle(await newGroup("Thread models"));
    await addKey(agent.id, "sk-ant-api03-thread-models-ANTH", undefined, "Main key");
    await addKey(agent.id, "xai-thread-models-NEXT", undefined, "Fallback key");
    await wake(agent);
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);
    const option = `/api/agents/${agent.id}/sessions/${first.id}/options/model`;
    expect((await client.call<SessionView>("PUT", option, { value: "large" })).choices).toMatchObject({ model: "large" });
    const models = async () => [await client.ask(agent.id, first.id, "model"), await client.ask(agent.id, second.id, "model")];
    expect(await models()).toEqual(["large", "small"]);
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await models()).toEqual(["large", "small"]);
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, first.id, "limited-if FAKE_ANTHROPIC_KEY");
    await client.waitForEvents(agent.id, (all) => all.slice(before).filter((each: StoredEvent) => each.sessionId === first.id && each.event.type === "turn.end").length >= 2, 30_000);
    expect(await client.ask(agent.id, first.id, "service")).toBe("xai");
    expect(await models()).toEqual(["large", "small"]);
  });

  it.each([["the dashboard", "options/model", {}], ["a phone", "choice", { what: "model" }]])("keeps a model that %s chose for one thread of a stopped agent with that thread alone", async (_, route, extra) => {
    const agent = await idle(await newGroup("Stopped choice"));
    await addKey(agent.id, "sk-ant-api03-stopped-choice-STOP", undefined, "Claude key");
    await wake(agent);
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);
    for (const each of [first, second]) expect(await client.ask(agent.id, each.id, "model")).toBe("small");
    await client.call("POST", `/api/agents/${agent.id}/stop`);

    await client.call("PUT", `/api/agents/${agent.id}/sessions/${first.id}/${route}`, { ...extra, value: "large" });
    expect((await client.call<AgentView>("GET", `/api/agents/${agent.id}`)).state).toBe("stopped");
    await wake(agent);
    expect(await client.ask(agent.id, first.id, "model")).toBe("large");
    expect(await client.ask(agent.id, second.id, "model")).toBe("small");
    expect(await ask(agent.id, "model")).toBe("small");
  });

  it("sends model calls through Catervas, which puts the real key on them, and refuses a wrong stand-in", async () => {
    // A stand-in for the maker, which notes what it was sent and streams a short answer.
    const seen: { url: string; key: string | undefined; auth: string | undefined; body: string }[] = [];
    const maker = http.createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        seen.push({ url: request.url ?? "", key: request.headers["x-api-key"] as string | undefined, auth: request.headers.authorization, body });
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write("data: one\n\n");
        response.end("data: two\n\n");
      });
    });
    await new Promise<void>((done) => maker.listen(0, "127.0.0.1", done));
    process.env.CATERVAS_MODEL_UPSTREAM = `http://127.0.0.1:${(maker.address() as AddressInfo).port}`;
    try {
      const group = await newGroup("Proxy");
      const agent = await idle(group);
      const onOpenai = await idle(group);
      await addKey(agent.id, "sk-ant-api03-real-anthropic-key-REAL", undefined, "Real key");
      await addKey(onOpenai.id, "sk-proj-real-openai-key-OPNR", undefined, "OpenAI key");
      await wake(agent);
      await wake(onOpenai);
      const standIn = await ask(agent.id, "env FAKE_ANTHROPIC_KEY");
      const address = await ask(agent.id, "env FAKE_ANTHROPIC_HOST");
      expect(standIn).not.toContain("REAL");

      const answer = await fetch(`${address}/v1/messages?beta=true`, {
        method: "POST",
        headers: { "x-api-key": standIn, "content-type": "application/json", "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: "m", stream: true }),
      });
      expect(answer.status).toBe(200);
      expect(await answer.text()).toBe("data: one\n\ndata: two\n\n");
      expect(seen.at(-1)).toMatchObject({ url: "/v1/messages?beta=true", key: "sk-ant-api03-real-anthropic-key-REAL", body: JSON.stringify({ model: "m", stream: true }) });

      // The OpenAI key goes as a bearer token, to the path under the maker's own /v1.
      const openai = await ask(onOpenai.id, "env FAKE_OPENAI_KEY");
      const viaOpenai = await fetch(`${await ask(onOpenai.id, "env FAKE_OPENAI_HOST")}/responses`, { method: "POST", headers: { authorization: `Bearer ${openai}` }, body: "{}" });
      expect(viaOpenai.status).toBe(200);
      expect(seen.at(-1)).toMatchObject({ url: "/v1/responses", auth: "Bearer sk-proj-real-openai-key-OPNR" });

      // Another agent's secret, a made-up one, or none at all: refused, and nothing reaches the maker.
      const before = seen.length;
      for (const key of [undefined, "sk-ant-api03-catervas-standin-0000", "sk-ant-api03-real-anthropic-key-REAL"]) {
        const refused = await fetch(`${address}/v1/messages`, { method: "POST", headers: { ...(key && { "x-api-key": key }) }, body: "{}" });
        expect(refused.status).toBe(401);
      }
      expect(seen.length).toBe(before);
      // The secret is checked before the body: this body never ends, and the refusal comes all the same.
      const early = await new Promise<number>((done, fail) => {
        const endless = http.request(`${address}/v1/messages`, { method: "POST" }, (refusal) => (done(refusal.statusCode!), endless.destroy()));
        endless.on("error", fail).write("{");
      });
      expect(early).toBe(401);

      // Large requests stay in memory until the maker answers, so an agent can have only so many of them at once.
      const large = () => {
        const request = http.request(`${address}/v1/messages`, { method: "POST", headers: { "x-api-key": standIn, "content-type": "application/json", "content-length": 60 * 1024 * 1024 } });
        request.on("error", () => {});
        request.write("{");
        return request;
      };
      const small = () => fetch(`${address}/v1/messages`, { method: "POST", headers: { "x-api-key": standIn }, body: JSON.stringify({ text: "x".repeat(45 * 1024 * 1024) }) }).then((each) => (each.body?.cancel(), each.status), () => 429);
      // The small one goes on a connection that is open already, so each large one gets some time to arrive before it.
      const waiting: http.ClientRequest[] = [];
      const next = async () => {
        waiting.push(large());
        await new Promise((resolve) => setTimeout(resolve, 200));
        return small();
      };
      await expect.poll(next, { timeout: 10_000 }).toBe(429);
      for (const each of waiting) each.destroy();
      await expect.poll(small, { timeout: 10_000 }).toBe(200);
      seen.length = before;

      // A source taken out of the Model center can no longer be called, even by an agent that started on it.
      const real = (await center(agent.id)).sources.find((each) => each.label === "Real key")!;
      await client.call("DELETE", `/api/agents/${agent.id}/model-center/sources/${real.id}`);
      const gone = await fetch(`${address}/v1/messages`, { method: "POST", headers: { "x-api-key": standIn }, body: "{}" });
      expect(gone.status).toBe(409);
      expect(seen.length).toBe(before);
    } finally {
      delete process.env.CATERVAS_MODEL_UPSTREAM;
      maker.close();
    }
  });

  it("is forgotten with its agent", async () => {
    const agent = await idle(await newGroup("Gone"));
    const source = (await addKey(agent.id, "xai-forgotten-with-agent")).sources[0]!;
    await client.call("DELETE", `/api/agents/${agent.id}`);
    await expect(center(agent.id)).rejects.toMatchObject({ status: 404 });
    const vault = (client.daemon.manager as unknown as { vault: { get(key: string): string | undefined } }).vault;
    expect(client.daemon.manager.modelCenter.read(agent.id).sources).toEqual([]);
    expect(vault.get(`model-center/${agent.id}/${source.id}`)).toBeUndefined();
  });
});
