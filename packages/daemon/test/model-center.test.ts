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
const ensureHelper = async (catervasHome: string) => path.join(catervasHome, "bridges", "stand-in", "program");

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
  client = await boot(home, undefined, { ensureHelper });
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
    const openaiSource = (await center(agent.id)).sources.find((each) => each.kind === "openai")!.id;
    expect(await ask(agent.id, "env FAKE_OPENAI_HOST")).toBe(`${client.daemon.url}/agent/${agent.id}/model/openai/${openaiSource}`);
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("openai");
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
    expect(await ask(first.id, "env FAKE_OPENAI_HOST")).toBe(`${client.daemon.url}/agent/${first.id}/model/openai/${mine.id}`);
    expect(await ask(second.id, "env FAKE_OPENAI_HOST")).toBe(`${client.daemon.url}/agent/${second.id}/model/openai/${theirs.id}`);
    // The second agent's xAI key is not at hand for the first, not even to pick up an old conversation.
    expect(await ask(first.id, "env FAKE_XAI_KEY")).toBe("(unset)");
    expect((await center(first.id)).agent.sourceId).toBe(mine.id);
    expect((await center(second.id)).agent.sourceId).toBe(theirs.id);
    // The first agent's stand-in, sent to the second agent's source, is refused, and the second's source is not in the
    // first agent's Model center at all.
    const standIn = await ask(first.id, "env FAKE_OPENAI_KEY");
    const across = await fetch(`${client.daemon.url}/agent/${first.id}/model/openai/${theirs.id}/responses`, { method: "POST", headers: { authorization: `Bearer ${standIn}` }, body: "{}" });
    expect(across.status).toBe(409);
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
    // The message sent again was answered in the same conversation, which was picked up and moved to the new service.
    expect(said).not.toContain("could not be picked up");
    // The person's own message went again, not the general note that the agent was restarted.
    const sent = events
      .slice(before)
      .filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "message.delta" && each.event.role === "user")
      .map((each: StoredEvent) => (each.event.type === "message.delta" ? withoutWorkspaceNote(each.event.text).body : ""));
    // The first carries Catervas's note about the thread, as every first message in a workspace does since threads.
    expect(sent).toEqual(["limited-if FAKE_ANTHROPIC_KEY", "limited-if FAKE_ANTHROPIC_KEY"]);
    expect(await client.ask(agent.id, session.id, "service")).toBe("xai");
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("xai");
    const view = await center(agent.id);
    const main = view.sources.find((source) => source.label === "Main key")!;
    expect(main.limitedUntil).toBeGreaterThan(Date.now());
    expect(main.lastProblem).toContain("Rate limit");
    // "Try now" puts it back, and the next start uses it again.
    await client.call("PATCH", `/api/agents/${agent.id}/model-center/sources/${main.id}`, { tryAgain: true });
    await client.call<AgentView>("POST", `/api/agents/${agent.id}/restart`);
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("anthropic");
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
    // Set to stop, the program keeps its own wait at a limit.
    expect(await ask(agent.id, "env FAKE_SKIP_WAIT")).toBe("(unset)");
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("anthropic");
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
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("xai");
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

  it("lists every model of every key the agent can use under the chat box, and starts on the one chosen", async () => {
    const group = await newGroup("Picks");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-picks-anthropic-ANTH", undefined, "Claude key");
    await addKey(agent.id, "sk-proj-picks-openai-OPEN", undefined, "OpenAI key");
    await wake(agent);
    await ask(agent.id, "env FAKE_SERVICE");
    let view = await client.call<AgentView>("GET", `/api/agents/${agent.id}`);
    const { order } = await center(agent.id);
    // No Google key yet, so no Gemini model; each entry names its key.
    expect(view.modelPicks?.choices.map((each) => [each.name, each.description])).toEqual([
      ["Fake Claude Large", "Claude key"],
      ["Fake Claude Small", "Claude key"],
      ["Fake GPT", "OpenAI key"],
    ]);
    expect(view.modelPicks?.value).toBe(`${order[0]} fake-claude-large`);
    expect(await ask(agent.id, "env FAKE_MODEL")).toBe("fake-claude-large");
    // With a next key to move to, the program is told to report a limit at once instead of waiting it out.
    expect(await ask(agent.id, "env FAKE_SKIP_WAIT")).toBe("1");
    // The harness's own model choice gives way to the Model center's list.
    expect(view.options.some((option) => option.category === "model")).toBe(false);

    await client.call<AgentView>("PUT", `/api/agents/${agent.id}/model-pick`, { value: `${order[1]} fake-gpt` });
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("openai");
    expect(await ask(agent.id, "env FAKE_MODEL")).toBe("fake-gpt");
    view = await client.call<AgentView>("GET", `/api/agents/${agent.id}`);
    expect(view.modelPicks?.value).toBe(`${order[1]} fake-gpt`);

    // A Google key adds its models to the list.
    await addKey(agent.id, "AIzaPicksGoogleKeyGOOG", undefined, "Gemini key");
    view = await client.call<AgentView>("GET", `/api/agents/${agent.id}`);
    expect(view.modelPicks?.choices.map((each) => each.name)).toContain("Fake Gemini");

    await expect(client.call("PUT", `/api/agents/${agent.id}/model-pick`, { value: `${order[1]} fake-claude-large` })).rejects.toMatchObject({ status: 400 });

    // On a Claude subscription, the Anthropic key is not at hand, so that Claude Code does not bill it instead.
    const plan = (await addKey(agent.id, "sk-ant-oat01-picks-claude-plan-PLAN", undefined, "Claude plan")).sources.find((each) => each.label === "Claude plan")!;
    await client.call<AgentView>("PUT", `/api/agents/${agent.id}/model-pick`, { value: `${plan.id} fake-claude-plan` });
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("claude");
    expect(await ask(agent.id, "env FAKE_LONG_SIGN_IN")).toMatch(/^sk-ant-oat01-catervas-standin-/);
    expect(await ask(agent.id, "env FAKE_ANTHROPIC_KEY")).toBe("(unset)");
    // Any other kind's key is at hand, for picking up conversations that began on it.
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toMatch(/^sk-catervas-standin-/);
  });

  it("runs another model of the same key in one thread alone, with no restart, and keeps it after one", async () => {
    const group = await newGroup("Thread models");
    const agent = await idle(group);
    await addKey(agent.id, "sk-ant-api03-thread-models-ANTH", undefined, "Claude key");
    await addKey(agent.id, "sk-proj-thread-models-openai-OPEN", undefined, "OpenAI key");
    const { order } = await center(agent.id);
    await wake(agent);
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);
    expect(await client.ask(agent.id, first.id, "model")).toBe("fake-claude-large");

    await client.call<AgentView>("PUT", `/api/agents/${agent.id}/sessions/${first.id}/model-pick`, { value: `${order[0]} fake-claude-small` });
    expect(await client.ask(agent.id, first.id, "model")).toBe("fake-claude-small");
    expect(await client.ask(agent.id, second.id, "model")).toBe("fake-claude-large");
    const threads = await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`);
    // No restart: both threads are still open in the same run of the agent.
    expect(threads.filter((each) => each.id === first.id || each.id === second.id).map((each) => each.live)).toEqual([true, true]);
    expect(threads.find((each) => each.id === first.id)?.choices?.["catervas.model"]).toBe(`${order[0]} fake-claude-small`);
    expect(threads.find((each) => each.id === second.id)?.choices?.["catervas.model"]).toBe(`${order[0]} fake-claude-large`);
    // The agent's own entry, for new threads, stays as it was.
    expect((await client.call<AgentView>("GET", `/api/agents/${agent.id}`)).modelPicks?.value).toBe(`${order[0]} fake-claude-large`);

    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, first.id, "model")).toBe("fake-claude-small");
    expect(await client.ask(agent.id, second.id, "model")).toBe("fake-claude-large");

    // Another key moves the whole agent, as before; the thread keeps the entry it chose.
    await client.call<AgentView>("PUT", `/api/agents/${agent.id}/sessions/${second.id}/model-pick`, { value: `${order[1]} fake-gpt` });
    expect(await client.ask(agent.id, second.id, "service")).toBe("openai");
    expect(await client.ask(agent.id, second.id, "model")).toBe("fake-gpt");
    // The first thread chose a model of the other key, so it runs on the key in use now and its first model.
    expect(await client.ask(agent.id, first.id, "service")).toBe("openai");
    expect(await client.ask(agent.id, first.id, "model")).toBe("fake-gpt");
    // Back on the first key, the first thread runs on the model it chose there, not on that key's first model.
    await client.call<AgentView>("PUT", `/api/agents/${agent.id}/sessions/${second.id}/model-pick`, { value: `${order[0]} fake-claude-large` });
    expect(await client.ask(agent.id, second.id, "model")).toBe("fake-claude-large");
    expect(await client.ask(agent.id, first.id, "service")).toBe("anthropic");
    expect(await client.ask(agent.id, first.id, "model")).toBe("fake-claude-small");
  });

  it.each([["the dashboard", "model-pick", {}], ["a phone", "choice", { what: "model" }]])("keeps a model that %s chose for one thread of a stopped agent with that thread alone", async (_, route, extra) => {
    const agent = await idle(await newGroup("Stopped choice"));
    await addKey(agent.id, "sk-ant-api03-stopped-choice-STOP", undefined, "Claude key");
    const { order } = await center(agent.id);
    await wake(agent);
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);
    for (const each of [first, second]) expect(await client.ask(agent.id, each.id, "model")).toBe("fake-claude-large");
    await client.call("POST", `/api/agents/${agent.id}/stop`);

    await client.call("PUT", `/api/agents/${agent.id}/sessions/${first.id}/${route}`, { ...extra, value: `${order[0]} fake-claude-small` });
    const view = await client.call<AgentView>("GET", `/api/agents/${agent.id}`);
    expect(view.state).toBe("stopped");
    expect(view.modelPicks?.value).toBe(`${order[0]} fake-claude-large`);
    await wake(agent);
    expect(await client.ask(agent.id, first.id, "model")).toBe("fake-claude-small");
    expect(await client.ask(agent.id, second.id, "model")).toBe("fake-claude-large");
    expect(await ask(agent.id, "model")).toBe("fake-claude-large");
  });

  it("lets a phone choose for one thread of a running agent, and never start the whole agent again", async () => {
    const agent = await idle(await newGroup("Phone choice"));
    await addKey(agent.id, "sk-ant-api03-phone-choice-PHON", undefined, "Claude key");
    await addKey(agent.id, "sk-proj-phone-choice-openai-PHOP", undefined, "OpenAI key");
    const { order } = await center(agent.id);
    await wake(agent);
    const own = await client.newSession(agent.id);
    const choice = `/api/agents/${agent.id}/sessions/${own.id}/choice`;
    await client.call("PUT", choice, { what: "model", value: `${order[0]} fake-claude-small` });
    expect(await client.ask(agent.id, own.id, "model")).toBe("fake-claude-small");
    expect((await client.call<AgentView>("GET", `/api/agents/${agent.id}`)).modelPicks?.value).toBe(`${order[0]} fake-claude-large`);
    // Another key would move the whole agent.
    await expect(client.call("PUT", choice, { what: "model", value: `${order[1]} fake-gpt` })).rejects.toMatchObject({ status: 400 });

    // An agent that runs on its program's own sign-in uses a key only after a new start, which is for the computer.
    const bare = await idle(await newGroup("Phone choice without a key"));
    await wake(bare);
    const open = await client.newSession(bare.id);
    await addKey(bare.id, "sk-ant-api03-phone-choice-later-LATE");
    const later = await center(bare.id);
    await expect(client.call("PUT", `/api/agents/${bare.id}/sessions/${open.id}/choice`, { what: "model", value: `${later.order[0]} fake-claude-small` })).rejects.toMatchObject({ status: 409 });
    const threads = await client.call<SessionView[]>("GET", `/api/agents/${bare.id}/sessions`);
    expect(threads.find((each) => each.id === open.id)?.live).toBe(true);
  });

  it("moves from the model chosen in the chat to the next key in the order at its limit, on that key's first model", async () => {
    const group = await newGroup("Picked fallback");
    const agent = await idle(group);
    await addKey(agent.id, "xai-first-in-order-FRST", undefined, "First key");
    await addKey(agent.id, "sk-ant-api03-picked-anthropic-PICK", undefined, "Chosen key");
    await addKey(agent.id, "sk-proj-after-openai-AFTR", undefined, "After key");
    const { order } = await center(agent.id);
    await wake(agent);
    await client.call<AgentView>("PUT", `/api/agents/${agent.id}/model-pick`, { value: `${order[1]} fake-claude-small` });
    expect(await ask(agent.id, "env FAKE_MODEL")).toBe("fake-claude-small");
    const session = await client.newSession(agent.id);
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, session.id, "limited-if FAKE_ANTHROPIC_KEY");
    const events = await client.waitForEvents(agent.id, (all) => all.slice(before).filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "turn.end").length >= 2, 30_000);
    const said = events
      .slice(before)
      .filter((each: StoredEvent) => each.sessionId === session.id && each.event.type === "message.delta" && each.event.role === "assistant")
      .map((each: StoredEvent) => (each.event.type === "message.delta" ? each.event.text : ""))
      .join("");
    expect(said).toContain("Chosen key reached its limit");
    expect(await client.ask(agent.id, session.id, "service")).toBe("xai");
    // The order decides at a limit: number 1, an xAI key, which has no model list of its own in the stand-in.
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("xai");
    expect(await ask(agent.id, "env FAKE_MODEL")).toBe("(unset)");
    const view = await client.call<AgentView>("GET", `/api/agents/${agent.id}`);
    expect(view.modelPicks?.choices.find((each) => each.value === `${order[1]} fake-claude-small`)?.description).toContain("at its limit");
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
      await addKey(agent.id, "sk-ant-api03-real-anthropic-key-REAL", undefined, "Real key");
      await addKey(agent.id, "sk-proj-real-openai-key-OPNR", undefined, "OpenAI key");
      await wake(agent);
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
      const openai = await ask(agent.id, "env FAKE_OPENAI_KEY");
      const viaOpenai = await fetch(`${await ask(agent.id, "env FAKE_OPENAI_HOST")}/responses`, { method: "POST", headers: { authorization: `Bearer ${openai}` }, body: "{}" });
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
