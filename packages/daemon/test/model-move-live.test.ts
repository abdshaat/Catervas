import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withoutWorkspaceNote, type ModelCenterView, type StoredEvent } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * A change of the model key that a running agent thinks with, with no new start of its program (owner,
 * 30 December 2026). The agent's address at Catervas names no key, and Catervas puts the key in use on each call.
 */

let home: string;
let client: Client;
let maker: http.Server;
/** The keys that the maker refuses at their usage limit, by their last four letters. */
const limited = new Set<string>();
/** The key of each call that reached the maker, by its last four letters. */
const calls: string[] = [];
/** The maker holds its next answer until the test lets it go, as a call that is under way when another one is refused. */
const hold = { next: false, release: null as (() => void) | null };
/** The keys that the maker refuses for another reason, by their last four letters, with its status and words. */
const refusedFor = new Map<string, { status: number; words: string }>();

const center = (agentId: string) => client.call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`);
const addKey = (agentId: string, key: string, label: string) => client.call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/keys`, { key, label });
const sourceOf = async (agentId: string, label: string) => (await center(agentId)).sources.find((each) => each.label === label)!;
const inThread = async (agentId: string, sessionId: string, from = 0) => (await client.events(agentId)).slice(from).filter((each: StoredEvent) => each.sessionId === sessionId);
const words = (events: StoredEvent[], role: "user" | "assistant") =>
  events.flatMap((each) => (each.event.type === "message.delta" && each.event.role === role ? [role === "user" ? withoutWorkspaceNote(each.event.text).body : each.event.text] : []));
const ends = (events: StoredEvent[]) => events.flatMap((each) => (each.event.type === "turn.end" ? [each.event.reason] : []));

/** An agent with two keys of one kind, started on the first. */
async function withTwoKeys(name: string, tails: [string, string]) {
  const group = await client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });
  const agent = await client.createAgent({ groupId: group.id, start: false });
  await addKey(agent.id, `sk-ant-api03-move-live-main-${tails[0]}`, "Main key");
  await addKey(agent.id, `sk-ant-api03-move-live-next-${tails[1]}`, "Fallback key");
  await client.call<AgentView>("POST", `/api/agents/${agent.id}/start`);
  const thread = await client.newSession(agent.id);
  return { agent, thread, pid: () => client.ask(agent.id, thread.id, "pid") };
}

/** Catervas again at the port that the agents know. A port that was closed a moment before can be refused at first. */
async function bootAt(port: number): Promise<Client> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await boot(home, undefined, { port });
    } catch (error) {
      if (attempt === 10 || !String((error as Error).message).includes("EADDRINUSE")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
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
      const tail = String(request.headers["x-api-key"] ?? "").slice(-4);
      calls.push(tail);
      if (hold.next) {
        hold.next = false;
        await new Promise<void>((release) => (hold.release = release));
      }
      const other = refusedFor.get(tail);
      if (other) {
        response.writeHead(other.status, { "content-type": "application/json" });
        response.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: other.words } }));
        return;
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

describe("the address that an agent calls its model at", () => {
  it("names no key, and each call leaves with the key that the agent thinks with", async () => {
    const { agent, thread } = await withTwoKeys("Address", ["ADR1", "ADR2"]);
    expect(await client.ask(agent.id, thread.id, "env FAKE_ANTHROPIC_HOST")).toMatch(new RegExp(`/agent/${agent.id}/model/anthropic/current$`));
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with ADR1");
  });

  it("still answers in its older form, which names the key, for an agent that an older Catervas started", async () => {
    const { agent, thread } = await withTwoKeys("Older address", ["OLD1", "OLD2"]);
    const address = await client.ask(agent.id, thread.id, "env FAKE_ANTHROPIC_HOST");
    const standIn = await client.ask(agent.id, thread.id, "env FAKE_ANTHROPIC_KEY");
    const next = await sourceOf(agent.id, "Fallback key");
    const answer = await fetch(`${address.replace(/\/[^/]+$/, `/${next.id}`)}/v1/messages`, { method: "POST", headers: { "x-api-key": standIn }, body: "{}" });
    expect(await answer.text()).toBe("answered with OLD2");
  });

  it("is refused for a kind of key that the agent does not think with", async () => {
    const { agent, thread } = await withTwoKeys("Other kind", ["KND1", "KND2"]);
    const address = await client.ask(agent.id, thread.id, "env FAKE_ANTHROPIC_HOST");
    // The agent's own secret, in the form of the other kind's stand-in, so that only the kind refuses the call.
    const secret = (await client.ask(agent.id, thread.id, "env FAKE_ANTHROPIC_KEY")).split("catervas-standin-")[1];
    const before = calls.length;
    const answer = await fetch(`${address.replace("/model/anthropic/current", "/model/openai/current")}/responses`, { method: "POST", headers: { authorization: `Bearer sk-catervas-standin-${secret}` }, body: "{}" });
    expect(answer.status).toBe(409);
    expect(calls.length).toBe(before);
  });
});

describe("a move to the next key of the same kind at a usage limit", () => {
  it("keeps the agent's program, sends the message again, and the next call leaves with the next key", async () => {
    const { agent, thread, pid } = await withTwoKeys("Limit", ["LIM1", "LIM2"]);
    const program = await pid();
    limited.add("LIM1");
    const events = await refusedThenAnswered(agent.id, thread.id);
    const said = words(events, "assistant").join("");
    expect(said).toContain("Main key reached its limit");
    expect(said).toContain("answered with LIM2");
    // The person's own message went again. No note of a restart went with it.
    expect(words(events, "user")).toEqual(["think", "think"]);
    expect(await pid()).toBe(program);
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Fallback key")).id);
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "think")).toBe("answered with LIM2");
  }, 60_000);

  it("lets the reply of another thread end by itself", async () => {
    const { agent, thread } = await withTwoKeys("Other thread", ["OTH1", "OTH2"]);
    const other = await client.newSession(agent.id);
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
  }, 60_000);

  it("does not rest the next key for a call of another thread that the first key refuses after the move", async () => {
    const { agent, thread } = await withTwoKeys("Late refusal", ["LAT1", "LAT2"]);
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
    expect((await sourceOf(agent.id, "Fallback key")).limitedUntil).toBeNull();
  }, 60_000);

  it("rests the next key, not the first one, when the next key refuses the message that was sent again", async () => {
    const { agent, thread } = await withTwoKeys("Next refuses", ["NXT1", "NXT2"]);
    limited.add("NXT1");
    refusedFor.set("NXT2", { status: 400, words: "Your credit balance is too low to access the Anthropic API." });
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, thread.id, "think");
    await expect.poll(async () => (await sourceOf(agent.id, "Fallback key")).limitedUntil, { timeout: 30_000 }).not.toBeNull();
    expect((await sourceOf(agent.id, "Fallback key")).lastProblem).toContain("credit balance");
    expect((await sourceOf(agent.id, "Main key")).lastProblem).toContain("Rate limit");
    // The message went again one time only, to the next key.
    expect(words(await inThread(agent.id, thread.id, before), "user")).toEqual(["think", "think"]);
  }, 60_000);

  it("rests no key for a refused call of a key that the person removed after the move", async () => {
    const { agent, thread } = await withTwoKeys("Removed key", ["RMV1", "RMV2"]);
    const other = await client.newSession(agent.id);
    limited.add("RMV1");
    await refusedThenAnswered(agent.id, thread.id);
    const main = await sourceOf(agent.id, "Main key");
    await client.call("DELETE", `/api/agents/${agent.id}/model-center/sources/${main.id}`);
    // A call of the other thread left with the removed key before the move, and the maker refuses it now.
    client.daemon.manager.modelCallRefused(agent.id, main.id);
    const before = (await client.events(agent.id)).length;
    await client.prompt(agent.id, other.id, "refused 429 Rate limit reached for requests. Try again in 60 minutes.");
    await client.waitForEvents(agent.id, (all) => ends(all.slice(before).filter((each) => each.sessionId === other.id)).length >= 1, 30_000);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect((await sourceOf(agent.id, "Fallback key")).limitedUntil).toBeNull();
    expect(words(await inThread(agent.id, other.id, before), "user")).toHaveLength(1);
  }, 60_000);

  it("goes back to the main key for the next message once its rest has ended, with the same program", async () => {
    const { agent, thread, pid } = await withTwoKeys("Back", ["BCK1", "BCK2"]);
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

  it("lays a refusal after the way back on the main key, not on the key that was refused a moment before", async () => {
    const { agent, thread } = await withTwoKeys("Back refused", ["BRF1", "BRF2"]);
    limited.add("BRF1");
    await refusedThenAnswered(agent.id, thread.id);
    // The maker refused a call of the next key, and the program went on by itself.
    client.daemon.manager.modelCallRefused(agent.id, (await sourceOf(agent.id, "Fallback key")).id);
    const main = await sourceOf(agent.id, "Main key");
    await client.call("PATCH", `/api/agents/${agent.id}/model-center/sources/${main.id}`, { tryAgain: true });
    const before = (await client.events(agent.id)).length;
    // The agent goes back to the main key before this message. Its refusal belongs to the main key, and the message
    // goes again one time, to the next key.
    await client.prompt(agent.id, thread.id, "refused 429 Rate limit reached for requests. Try again in 60 minutes.");
    await expect
      .poll(async () => [(await sourceOf(agent.id, "Main key")).limitedUntil, (await sourceOf(agent.id, "Fallback key")).limitedUntil].every((until) => until !== null), { timeout: 40_000 })
      .toBe(true);
    expect(words(await inThread(agent.id, thread.id, before), "user")).toHaveLength(2);
  }, 60_000);

  it("holds when Catervas itself starts again while the agent runs on", async () => {
    const { agent, thread, pid } = await withTwoKeys("Again", ["AGN1", "AGN2"]);
    const program = await pid();
    limited.add("AGN1");
    await refusedThenAnswered(agent.id, thread.id);
    // The agent keeps the address of this Catervas, so the next one listens at the same port.
    const port = Number(new URL(await client.ask(agent.id, thread.id, "env FAKE_ANTHROPIC_HOST")).port);
    await client.daemon.close();
    client = await bootAt(port);
    await client.waitForAgent(agent.id, (view) => view.state === "running");
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with AGN2");
    expect(await pid()).toBe(program);
  }, 60_000);
});

describe("a move to a key of another kind", () => {
  it("still starts the agent's program again, because the program reads that key only at its start", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `Kinds ${Date.now()}` });
    const agent = await client.createAgent({ groupId: group.id, start: false });
    await addKey(agent.id, "sk-ant-api03-move-live-main-KIN1", "Main key");
    await addKey(agent.id, "xai-move-live-next-KIN2", "Fallback key");
    await client.call<AgentView>("POST", `/api/agents/${agent.id}/start`);
    const thread = await client.newSession(agent.id);
    const program = await client.ask(agent.id, thread.id, "pid");
    limited.add("KIN1");
    await refusedThenAnswered(agent.id, thread.id);
    expect(await client.ask(agent.id, thread.id, "service")).toBe("xai");
    expect(await client.ask(agent.id, thread.id, "pid")).not.toBe(program);
  }, 60_000);
});

describe("the key that an agent thinks with is removed from its Model center", () => {
  it("takes the next key of the same kind with the next message, with the same program", async () => {
    const { agent, thread, pid } = await withTwoKeys("Removed", ["DEL1", "DEL2"]);
    const program = await pid();
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with DEL1");
    await client.call("DELETE", `/api/agents/${agent.id}/model-center/sources/${(await sourceOf(agent.id, "Main key")).id}`);
    expect(await client.ask(agent.id, thread.id, "think")).toBe("answered with DEL2");
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Fallback key")).id);
    expect(await pid()).toBe(program);
  }, 60_000);

  it("lets a reply that is under way go on with the next key of the same kind", async () => {
    const { agent, thread, pid } = await withTwoKeys("Removed at work", ["DLW1", "DLW2"]);
    const program = await pid();
    const before = (await client.events(agent.id)).length;
    // The reply makes two calls. The first one is under way when the person removes its key.
    hold.next = true;
    await client.prompt(agent.id, thread.id, "think 2");
    await expect.poll(() => hold.release !== null, { timeout: 10_000 }).toBe(true);
    await client.call("DELETE", `/api/agents/${agent.id}/model-center/sources/${(await sourceOf(agent.id, "Main key")).id}`);
    hold.release!();
    hold.release = null;
    await client.waitForEvents(agent.id, (all) => ends(all.slice(before).filter((each) => each.sessionId === thread.id)).length >= 1, 30_000);
    const mine = await inThread(agent.id, thread.id, before);
    expect(words(mine, "assistant").join("")).toBe("answered with DLW1answered with DLW2");
    expect(ends(mine)).toEqual(["done"]);
    expect((await center(agent.id)).agent.sourceId).toBe((await sourceOf(agent.id, "Fallback key")).id);
    expect(await pid()).toBe(program);
  }, 60_000);
});
