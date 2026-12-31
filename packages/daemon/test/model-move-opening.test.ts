import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAdapter, registerAdapter } from "@catervas/adapters";
import { withoutWorkspaceNote, type ModelCenterView, type StoredEvent } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * A program that reads its model key from the settings of each conversation that opens, as Claude Code does
 * (`settings.env`). Catervas starts it with no key variable, so an agent changes between kinds of keys, and takes its
 * first key, while its program runs on (owner, 30 December 2026). Measured on the real bridge on 31 December 2026.
 */
registerAdapter({ ...fakeAdapter, id: "fake-opening", keysAtOpening: true });

let home: string;
let client: Client;
let maker: http.Server;
/** The keys that the maker refuses at their usage limit, by their last four letters. */
const limited = new Set<string>();
/** The maker holds its next answer until the test lets it go, as a call that is under way when another one is refused. */
const hold = { next: false, release: null as (() => void) | null };

const center = (agentId: string) => client.call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`);
const addKey = (agentId: string, key: string, label: string) => client.call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/keys`, { key, label });
const sourceOf = async (agentId: string, label: string) => (await center(agentId)).sources.find((each) => each.label === label)!;
const inThread = async (agentId: string, sessionId: string, from = 0) => (await client.events(agentId)).slice(from).filter((each: StoredEvent) => each.sessionId === sessionId);
const words = (events: StoredEvent[], role: "user" | "assistant") =>
  events.flatMap((each) => (each.event.type === "message.delta" && each.event.role === role ? [role === "user" ? withoutWorkspaceNote(each.event.text).body : each.event.text] : []));
const ends = (events: StoredEvent[]) => events.flatMap((each) => (each.event.type === "turn.end" ? [each.event.reason] : []));
/** The parts of Catervas that no address reaches. */
type Inside = {
  live: Map<string, { stale: Set<string>; canRest: boolean }>;
  applyLive(id: string, what: string[]): Promise<void>;
  refusedCalls: Map<string, unknown>;
  refusedSource(agentId: string, sessionId: string | null): { sourceId: string } | null;
  modelMovingFrom: Map<string, { centerId: string; sourceId: string; kind: string; label: string } | null>;
  restThread(agentId: string, sessionId: string, gently: boolean): Promise<boolean>;
};
const inside = () => client.daemon.manager as unknown as Inside;
/** A program that the agent runs now, read in a thread of its own. Null while the agent starts. */
async function programNow(agentId: string): Promise<string | null> {
  try {
    if ((await client.agent(agentId)).state !== "running") return null;
    return await client.ask(agentId, (await client.newSession(agentId)).id, "pid");
  } catch {
    return null;
  }
}

/** An agent on the program that takes its key at each opening, with an API key first and a pasted token of another kind after it. */
async function withKeyAndToken(name: string, tails: [string, string]) {
  const group = await client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });
  const agent = await client.createAgent({ groupId: group.id, harness: { id: "fake-opening" }, start: false });
  await addKey(agent.id, `sk-ant-api03-opening-main-${tails[0]}`, "Main key");
  await addKey(agent.id, `sk-ant-oat01-opening-next-${tails[1]}`, "Pasted token");
  await client.call<AgentView>("POST", `/api/agents/${agent.id}/start`);
  const thread = await client.newSession(agent.id);
  return { agent, thread, pid: () => client.ask(agent.id, thread.id, "pid") };
}

/** The reply to "think" was refused at the limit of the main key, and the message was answered after the move. */
async function refusedThenAnswered(agentId: string, sessionId: string) {
  const before = (await client.events(agentId)).length;
  await client.prompt(agentId, sessionId, "think");
  await client.waitForEvents(agentId, (all) => ends(all.slice(before).filter((each) => each.sessionId === sessionId)).length >= 2, 30_000);
  return inThread(agentId, sessionId, before);
}

beforeAll(async () => {
  // A stand-in for the maker: it refuses a key at its limit as Anthropic does, and says which key each other call had.
  maker = http.createServer((request, response) => {
    request.resume().on("end", async () => {
      const tail = String(request.headers["x-api-key"] ?? request.headers.authorization ?? "").slice(-4);
      if (hold.next) {
        hold.next = false;
        await new Promise<void>((release) => (hold.release = release));
      }
      if (limited.has(tail)) {
        response.writeHead(429, { "content-type": "application/json" });
        response.end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "This request would exceed your account's rate limit." } }));
        return;
      }
      response.writeHead(200, { "content-type": "text/plain" });
      response.end(`answered with ${tail}`);
    });
  });
  await new Promise<void>((done) => maker.listen(0, "127.0.0.1", done));
  process.env.CATERVAS_MODEL_UPSTREAM = `http://127.0.0.1:${(maker.address() as AddressInfo).port}`;
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  delete process.env.CATERVAS_MODEL_UPSTREAM;
  maker.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a program that takes its model key at each opening of a conversation", () => {
  it("starts with no key variable, and each conversation thinks with the key that its opening gave it", async () => {
    const { agent, thread } = await withKeyAndToken("Start", ["STA1", "STA2"]);
    expect(await client.ask(agent.id, thread.id, "process-env FAKE_ANTHROPIC_KEY")).toBe("(unset)");
    expect(await client.ask(agent.id, thread.id, "process-env FAKE_ANTHROPIC_HOST")).toBe("(unset)");
    expect(await client.ask(agent.id, thread.id, "env FAKE_ANTHROPIC_HOST")).toMatch(new RegExp(`/agent/${agent.id}/model/anthropic/current$`));
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with STA1");
  });

  it("takes its first key at the next message, with the same program", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `First key ${Date.now()}` });
    const agent = await client.createAgent({ groupId: group.id, harness: { id: "fake-opening" } });
    const thread = await client.newSession(agent.id);
    const program = await client.ask(agent.id, thread.id, "pid");
    expect(await client.ask(agent.id, thread.id, "think")).toBe("(no model address)");
    await addKey(agent.id, "sk-ant-api03-opening-first-FST1", "First key");
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with FST1");
    expect(await client.ask(agent.id, thread.id, "pid")).toBe(program);
    // A thread that opens now has the key too.
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "think")).toBe("answered with FST1");
  }, 60_000);

  it("takes its first key when the key is saved, so that the panel that asked for it needs no new start", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `Saved key ${Date.now()}` });
    const agent = await client.createAgent({ groupId: group.id, harness: { id: "fake-opening" } });
    const thread = await client.newSession(agent.id);
    const program = await client.ask(agent.id, thread.id, "pid");
    const saved = await addKey(agent.id, "sk-ant-api03-opening-saved-SVD1", "Saved key");
    expect(saved.agent.sourceId).toBe(saved.sources[0]!.id);
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with SVD1");
    expect(await client.ask(agent.id, thread.id, "pid")).toBe(program);
  }, 60_000);
});

describe("a move to a key of another kind at a usage limit", () => {
  it("keeps the agent's program, sends the message again, and the thread thinks with the next key", async () => {
    const { agent, thread, pid } = await withKeyAndToken("Limit", ["LIM1", "LIM2"]);
    const program = await pid();
    limited.add("LIM1");
    const events = await refusedThenAnswered(agent.id, thread.id);
    const said = words(events, "assistant").join("");
    expect(said).toContain("Main key reached its limit");
    expect(said).toContain("answered with LIM2");
    // The person's own message went again. No note of a restart went with it.
    expect(words(events, "user")).toEqual(["think", "think"]);
    expect(await pid()).toBe(program);
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Pasted token")).id);
    expect(await client.ask(agent.id, thread.id, "service")).toBe("claude");
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "think")).toBe("answered with LIM2");
  }, 60_000);

  it("lets the reply of another thread end by itself, and that thread thinks with the next key from its next message", async () => {
    const { agent, thread } = await withKeyAndToken("Other thread", ["OTH1", "OTH2"]);
    const other = await client.newSession(agent.id);
    expect(await client.ask(agent.id, other.id, "think")).toBe("answered with OTH1");
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, other.id, "stream 200 30");
    await client.waitForEvents(agent.id, (all) => words(all.slice(before).filter((each) => each.sessionId === other.id), "assistant").join("").includes("chunk 2 "));
    limited.add("OTH1");
    await refusedThenAnswered(agent.id, thread.id);
    await client.waitForEvents(agent.id, (all) => ends(all.slice(before).filter((each) => each.sessionId === other.id)).length >= 1, 30_000);
    const theirs = await inThread(agent.id, other.id, before);
    expect(ends(theirs)).toEqual(["done"]);
    expect(words(theirs, "assistant").join("")).toContain("chunk 200 ");
    expect(words(theirs, "user")).toEqual(["stream 200 30"]);
    expect(await client.ask(agent.id, other.id, "think")).toBe("answered with OTH2");
  }, 60_000);

  it("still answers a reply that is under way with the key of its kind, for each call that the reply still makes", async () => {
    const { agent, thread, pid } = await withKeyAndToken("Under way", ["UND1", "UND2"]);
    const program = await pid();
    const other = await client.newSession(agent.id);
    const before = (await client.events(agent.id)).length;
    // The other thread's reply makes two calls. The first one is under way when the agent moves.
    hold.next = true;
    await client.prompt(agent.id, other.id, "think 2");
    await expect.poll(() => hold.release !== null, { timeout: 10_000 }).toBe(true);
    limited.add("UND1");
    await refusedThenAnswered(agent.id, thread.id);
    // The main key answers again. The reply under way never got the next key, and its second call leaves after the move.
    limited.delete("UND1");
    hold.release!();
    hold.release = null;
    await client.waitForEvents(agent.id, (all) => ends(all.slice(before).filter((each) => each.sessionId === other.id)).length >= 1, 30_000);
    const theirs = await inThread(agent.id, other.id, before);
    expect(words(theirs, "assistant").join("")).toBe("answered with UND1answered with UND1");
    expect(ends(theirs)).toEqual(["done"]);
    expect(await pid()).toBe(program);
  }, 60_000);

  it("goes back to the main key for the next message once its rest has ended, with the same program", async () => {
    const { agent, thread, pid } = await withKeyAndToken("Back", ["BCK1", "BCK2"]);
    const program = await pid();
    limited.add("BCK1");
    await refusedThenAnswered(agent.id, thread.id);
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with BCK2");
    limited.delete("BCK1");
    const main = await sourceOf(agent.id, "Main key");
    await client.call("PATCH", `/api/agents/${agent.id}/model-center/sources/${main.id}`, { tryAgain: true });
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with BCK1");
    expect((await center(agent.id)).agent.sourceId).toBe(main.id);
    expect(await pid()).toBe(program);
  }, 60_000);

  it("starts the program again when the refused thread cannot take the next key, because a command of it still runs", async () => {
    const { agent, thread, pid } = await withKeyAndToken("Command", ["CMD1", "CMD2"]);
    const program = await pid();
    expect(await client.ask(agent.id, thread.id, "background 60000")).toMatch(/^started /);
    limited.add("CMD1");
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, thread.id, "think");
    // A rest would have ended the command, so the thread could not take the key by a pick-up.
    await expect.poll(async () => (await programNow(agent.id)) ?? program, { timeout: 60_000, interval: 1_000 }).not.toBe(program);
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Pasted token")).id);
    // The message did not go again and again into a conversation that still held the first key.
    expect(words(await inThread(agent.id, thread.id, before), "user").filter((each) => each === "think").length).toBeLessThanOrEqual(2);
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "think")).toBe("answered with CMD2");
  }, 90_000);

  it("sends the message of another thread again with the next key, when the first key refuses its reply after the move", async () => {
    const { agent, thread } = await withKeyAndToken("Late refusal", ["LAT1", "LAT2"]);
    const other = await client.newSession(agent.id);
    const before = (await client.events(agent.id)).length;
    hold.next = true;
    await client.prompt(agent.id, other.id, "think");
    await expect.poll(() => hold.release !== null, { timeout: 10_000 }).toBe(true);
    limited.add("LAT1");
    await refusedThenAnswered(agent.id, thread.id);
    // The call of the other thread left with the first key before the move. Its refusal arrives now.
    hold.release!();
    hold.release = null;
    await client.waitForEvents(agent.id, (all) => ends(all.slice(before).filter((each) => each.sessionId === other.id)).length >= 2, 30_000);
    const theirs = await inThread(agent.id, other.id, before);
    expect(words(theirs, "assistant").join("")).toContain("answered with LAT2");
    expect(words(theirs, "user")).toEqual(["think", "think"]);
    expect((await sourceOf(agent.id, "Pasted token")).limitedUntil).toBeNull();
  }, 60_000);

  it("lays a refusal on the key that the thread's conversation was opened with, when no call through Catervas names it", async () => {
    const { agent, thread } = await withKeyAndToken("Held key", ["HLD1", "HLD2"]);
    // This thread cannot rest, so it keeps the conversation that was opened with the main key.
    const keeps = await client.newSession(agent.id);
    expect(await client.ask(agent.id, keeps.id, "background 60000")).toMatch(/^started /);
    limited.add("HLD1");
    await refusedThenAnswered(agent.id, thread.id);
    // As a refusal of the agent's own sign-in, which no call through Catervas reports.
    inside().refusedCalls.delete(agent.id);
    expect(inside().refusedSource(agent.id, keeps.id)?.sourceId).toBe((await sourceOf(agent.id, "Main key")).id);
    expect(inside().refusedSource(agent.id, thread.id)?.sourceId).toBe((await sourceOf(agent.id, "Pasted token")).id);
  }, 60_000);

  it("lays a refusal on the key of the thread's own opening, also while that thread goes to rest", async () => {
    const { agent, thread } = await withKeyAndToken("Rest under way", ["RUW1", "RUW2"]);
    const keeps = await client.newSession(agent.id);
    expect(await client.ask(agent.id, keeps.id, "background 60000")).toMatch(/^started /);
    limited.add("RUW1");
    await refusedThenAnswered(agent.id, thread.id);
    inside().refusedCalls.delete(agent.id);
    // The end of a command sends the thread to rest. The program starts a turn of its own at that moment, and the
    // refusal of that turn arrives before the program answered the rest.
    const main = (await sourceOf(agent.id, "Main key")).id;
    const rest = inside().restThread(agent.id, keeps.id, false);
    // Asked before the program answers the rest.
    const laidOn = inside().refusedSource(agent.id, keeps.id)?.sourceId;
    await rest;
    expect(laidOn).toBe(main);
  }, 60_000);

  it("lays a refusal on the key of the thread's own opening, also while the agent moves on to a third key", async () => {
    const { agent, thread } = await withKeyAndToken("Second move", ["SEC1", "SEC2"]);
    const keeps = await client.newSession(agent.id);
    expect(await client.ask(agent.id, keeps.id, "background 60000")).toMatch(/^started /);
    limited.add("SEC1");
    await refusedThenAnswered(agent.id, thread.id);
    inside().refusedCalls.delete(agent.id);
    // A second move is under way, away from the pasted token. This thread never held that token.
    const token = await sourceOf(agent.id, "Pasted token");
    inside().modelMovingFrom.set(agent.id, { centerId: agent.id, sourceId: token.id, kind: token.kind, label: token.label });
    try {
      expect(inside().refusedSource(agent.id, keeps.id)?.sourceId).toBe((await sourceOf(agent.id, "Main key")).id);
      // A thread that took the token holds it until the runner has the move.
      expect(inside().refusedSource(agent.id, thread.id)?.sourceId).toBe(token.id);
    } finally {
      inside().modelMovingFrom.delete(agent.id);
    }
  }, 60_000);

  it("waits for the end of a reply that a subscription limit refused, and then moves with the same program", async () => {
    const { agent, thread, pid } = await withKeyAndToken("Slow end", ["SLW1", "SLW2"]);
    const program = await pid();
    const before = (await client.events(agent.id)).length;
    // The program says the limit while the reply is still open, and the reply takes 1.5 s to end after its cancel.
    await client.prompt(agent.id, thread.id, "limit-hit 1500");
    await expect.poll(async () => (await sourceOf(agent.id, "Pasted token")).limitedUntil, { timeout: 40_000 }).not.toBeNull();
    await client.waitForEvents(agent.id, (all) => ends(all.slice(before).filter((each) => each.sessionId === thread.id)).length >= 2, 30_000);
    const mine = await inThread(agent.id, thread.id, before);
    // The message went again one time, to the next key, after the first reply had ended.
    expect(words(mine, "user")).toEqual(["limit-hit 1500", "limit-hit 1500"]);
    expect((await sourceOf(agent.id, "Main key")).limitedUntil).not.toBeNull();
    expect(await programNow(agent.id)).toBe(program);
  }, 90_000);

  it("starts the program again for a key of a kind that does not go through Catervas, and gives that key at the start", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `Other kind ${Date.now()}` });
    const agent = await client.createAgent({ groupId: group.id, harness: { id: "fake-opening" }, start: false });
    await addKey(agent.id, "sk-ant-api03-opening-main-UNP1", "Main key");
    await addKey(agent.id, "xai-opening-other-kind-UNP2", "Other kind");
    await client.call<AgentView>("POST", `/api/agents/${agent.id}/start`);
    const thread = await client.newSession(agent.id);
    const program = await client.ask(agent.id, thread.id, "pid");
    // The main key goes through Catervas, so the program got no key variable at its start.
    expect(await client.ask(agent.id, thread.id, "process-env FAKE_ANTHROPIC_KEY")).toBe("(unset)");
    limited.add("UNP1");
    await client.prompt(agent.id, thread.id, "think");
    await expect.poll(async () => (await programNow(agent.id)) ?? program, { timeout: 60_000, interval: 1_000 }).not.toBe(program);
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Other kind")).id);
    // A real key never travels in the settings of a conversation, so this one is in the start of the program.
    const fresh = await client.newSession(agent.id);
    expect(await client.ask(agent.id, fresh.id, "process-env FAKE_XAI_KEY")).toBe("xai-opening-other-kind-UNP2");
    expect(await client.ask(agent.id, fresh.id, "service")).toBe("xai");
  }, 90_000);
});

describe("a move between two keys of one kind, for a program that reads its key only at its start", () => {
  /** An agent on the plain stand-in program with two keys of one kind. */
  async function withTwoKeys(name: string, tails: [string, string]) {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });
    const agent = await client.createAgent({ groupId: group.id, start: false });
    await addKey(agent.id, `sk-ant-api03-same-kind-main-${tails[0]}`, "Main key");
    await addKey(agent.id, `sk-ant-api03-same-kind-next-${tails[1]}`, "Fallback key");
    await client.call<AgentView>("POST", `/api/agents/${agent.id}/start`);
    return { agent, thread: await client.newSession(agent.id) };
  }

  it("does not start the program again for a thread that waits for another change, such as a connector, while a command of it runs", async () => {
    const { agent, thread } = await withTwoKeys("Stale", ["STL1", "STL2"]);
    const program = await client.ask(agent.id, thread.id, "pid");
    expect(await client.ask(agent.id, thread.id, "background 60000")).toMatch(/^started /);
    // A change of the agent's tools leaves this thread with its older conversation, because a rest would end the command.
    await client.call("PATCH", `/api/agents/${agent.id}`, { makesAgents: false });
    await inside().applyLive(agent.id, ["its own tools"]);
    await expect.poll(() => inside().live.get(agent.id)?.stale.size ?? 0, { timeout: 15_000 }).toBeGreaterThan(0);
    limited.add("STL1");
    const events = await refusedThenAnswered(agent.id, thread.id);
    expect(words(events, "assistant").join("")).toContain("answered with STL2");
    expect(await client.ask(agent.id, thread.id, "pid")).toBe(program);
  }, 60_000);

  it("waits for the end of a reply that a subscription limit refused, before the message goes again", async () => {
    const { agent, thread } = await withTwoKeys("Slow end", ["SSE1", "SSE2"]);
    const program = await client.ask(agent.id, thread.id, "pid");
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, thread.id, "limit-hit 1500");
    await expect.poll(async () => (await sourceOf(agent.id, "Fallback key")).limitedUntil, { timeout: 40_000 }).not.toBeNull();
    await client.waitForEvents(agent.id, (all) => ends(all.slice(before).filter((each) => each.sessionId === thread.id)).length >= 2, 30_000);
    const mine = await inThread(agent.id, thread.id, before);
    expect(words(mine, "user")).toEqual(["limit-hit 1500", "limit-hit 1500"]);
    // Each reply ended one time, and the second one began after the first had ended.
    const order = mine.flatMap((each) => (each.event.type === "turn.start" || each.event.type === "turn.end" ? [each.event.type] : []));
    expect(order).toEqual(["turn.start", "turn.end", "turn.start", "turn.end"]);
    expect(await programNow(agent.id)).toBe(program);
  }, 90_000);

  it("leaves the agent stopped when the person stops it while the refused reply still ends", async () => {
    const { agent, thread } = await withTwoKeys("Stopped", ["STP1", "STP2"]);
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, thread.id, "limit-hit 4000");
    await expect.poll(async () => (await sourceOf(agent.id, "Main key")).limitedUntil, { timeout: 40_000 }).not.toBeNull();
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    // Longer than a new start of the agent takes.
    await new Promise((done) => setTimeout(done, 4_000));
    expect((await client.agent(agent.id)).state).toBe("stopped");
    expect(words(await inThread(agent.id, thread.id, before), "user")).toEqual(["limit-hit 4000"]);
  }, 60_000);
});

describe("the key that an agent thinks with is removed from its Model center", () => {
  it("takes the next key of another kind with the next message, with the same program", async () => {
    const { agent, thread, pid } = await withKeyAndToken("Removed", ["RMO1", "RMO2"]);
    const program = await pid();
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with RMO1");
    await client.call("DELETE", `/api/agents/${agent.id}/model-center/sources/${(await sourceOf(agent.id, "Main key")).id}`);
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with RMO2");
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Pasted token")).id);
    expect(await pid()).toBe(program);
  }, 60_000);

  it("moves at the removal, before the next message, with the same program", async () => {
    const { agent, thread, pid } = await withKeyAndToken("Removed at once", ["RAO1", "RAO2"]);
    const program = await pid();
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with RAO1");
    await client.call("DELETE", `/api/agents/${agent.id}/model-center/sources/${(await sourceOf(agent.id, "Main key")).id}`);
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Pasted token")).id);
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with RAO2");
    expect(await pid()).toBe(program);
  }, 60_000);

  it("starts the program again with the next message, when the program could not take the next key at the removal", async () => {
    const { agent, thread, pid } = await withKeyAndToken("Removed, no rest", ["RNR1", "RNR2"]);
    const program = await pid();
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with RNR1");
    // A program that cannot rest a conversation takes no key as it runs.
    inside().live.get(agent.id)!.canRest = false;
    await client.call("DELETE", `/api/agents/${agent.id}/model-center/sources/${(await sourceOf(agent.id, "Main key")).id}`);
    // The agent still holds the key that is gone, so its next message starts it again with the next key.
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with RNR2");
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Pasted token")).id);
    expect(await pid()).not.toBe(program);
  }, 90_000);
});
