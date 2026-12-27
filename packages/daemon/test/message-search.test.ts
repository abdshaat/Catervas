import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MessageHit, StoredEvent } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { MessageSearch } from "../src/message-search.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
});

afterEach(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const find = (place: string, words: string) => client.call<{ found: MessageHit[] }>("GET", `/api/${place}/messages/search?words=${encodeURIComponent(words)}`).then((read) => read.found);
const workspace = async (name: string): Promise<{ group: GroupView; agent: AgentView }> => {
  const group = await client.call<GroupView>("POST", "/api/groups", { name });
  return { group, agent: await client.createAgent({ name: `${name}-agent`, groupId: group.id }) };
};

describe("the search inside the messages of threads", () => {
  it("finds the thread, the writer and the line, in the workspace asked and in no other", async () => {
    const bakery = await workspace("Bakery");
    const garden = await workspace("Garden");
    const session = await client.newSession(bakery.agent.id);
    await client.ask(bakery.agent.id, session.id, "/echo first words");
    await client.ask(bakery.agent.id, session.id, "/echo the oven needs **rye flour** today");
    await client.ask(bakery.agent.id, session.id, "/echo last words");
    const other = await client.newSession(garden.agent.id);
    await client.ask(garden.agent.id, other.id, "/echo rye flour for the birds");

    const [hit, ...more] = await find(`groups/${bakery.group.id}`, "RYE Flour");
    expect(more).toEqual([]);
    expect(hit).toMatchObject({ agentId: bakery.agent.id, sessionId: session.id, who: "agent", line: "the oven needs rye flour today", count: 2 });
    // It is the place that the message tree goes to.
    const { marks } = await client.call<{ marks: { key: number; words: string }[] }>("GET", `/api/agents/${bakery.agent.id}/sessions/${session.id}/marks?words=rye%20flour`);
    expect(hit!.key).toBe(marks.at(-1)!.key);

    expect((await find(`groups/${garden.group.id}`, "rye flour")).map((each) => each.sessionId)).toEqual([other.id]);
    expect((await find(`agents/${bakery.agent.id}`, "rye flour")).map((each) => each.sessionId)).toEqual([session.id]);
    expect(await find(`groups/${garden.group.id}`, "oven")).toEqual([]);
  });

  it("finds new messages at once, and a deleted thread never", async () => {
    const { group, agent } = await workspace("Bakery");
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "/echo hello");
    expect(await find(`groups/${group.id}`, "sourdough")).toEqual([]);
    await client.ask(agent.id, session.id, "/echo sourdough");
    expect(await find(`groups/${group.id}`, "sourdough")).toHaveLength(1);
    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${session.id}`);
    expect(await find(`groups/${group.id}`, "sourdough")).toEqual([]);
  });

  it("does not find the notes that Catervas writes for the agent", async () => {
    const { group, agent } = await workspace("Bakery");
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    const said = (await client.events(agent.id)).flatMap((stored) => (stored.event.type === "message.delta" && stored.event.role === "user" ? [stored.event.text] : [])).join("");
    expect(said).toContain("Catervas added this note");
    const hits = await find(`groups/${group.id}`, "Catervas added this note");
    expect(hits.filter((hit) => hit.who === "person")).toEqual([]);
  });
});

describe("the reading of a search", () => {
  const said = (seq: number, sessionId: string, role: "user" | "assistant", text: string): StoredEvent => ({ seq, sessionId, ts: 0, event: { type: "message.delta", role, text } });
  /** A store that counts how often a thread is read. */
  const storeOf = (events: StoredEvent[]) => {
    const reads: string[] = [];
    const part = (sessionId: string, after: number, limit: number) => events.filter((each) => each.sessionId === sessionId && each.seq > after).slice(0, limit);
    return {
      reads,
      store: {
        messageEvents: (_agent: string, sessionId: string, after: number, _before: number, limit: number) => part(sessionId, after, limit),
        saidEvents: (_agent: string, sessionId: string, after: number, limit: number) => (reads.push(sessionId), part(sessionId, after, limit)),
        newestMessage: (_agent: string, sessionId: string) => part(sessionId, 0, Infinity).at(-1)?.seq ?? 0,
      },
    };
  };
  const threads = ["a", "b"].map((sessionId) => ({ agentId: "x", sessionId }));

  it("finds words that a reply gave in several parts, and reads a thread again only when it changed", async () => {
    const events = [said(1, "a", "assistant", "the opening ho"), said(2, "a", "assistant", "urs of the shop"), said(3, "b", "user", "something else")];
    const { store, reads } = storeOf(events);
    const search = new MessageSearch(store);
    expect((await search.find(threads, "opening hours")).map((hit) => [hit.sessionId, hit.key])).toEqual([["a", 1]]);
    expect(await search.find(threads, "opening hours of the week")).toEqual([]);
    expect(reads).toEqual(["a", "b"]);
    events.push(said(4, "b", "assistant", "the opening hours"));
    expect((await search.find(threads, "opening hours")).map((hit) => hit.sessionId)).toEqual(["a", "b"]);
    expect(reads).toEqual(["a", "b", "b"]);
    search.clear();
  });

  it("ends when the same search box asks again, and reads nothing for one letter", async () => {
    const { store, reads } = storeOf([said(1, "a", "user", "bread"), said(2, "b", "user", "bread")]);
    const search = new MessageSearch(store);
    expect(await search.find(threads, " b ")).toEqual([]);
    expect(reads).toEqual([]);
    // The person types on in the same box while the first thread is read, and in another box at the same time.
    let next: Promise<unknown> | undefined;
    const typed = { ...store, saidEvents: (...given: Parameters<typeof store.saidEvents>) => ((next ??= busy.find([], "bread roll", "box")), store.saidEvents(...given)) };
    const busy = new MessageSearch(typed);
    expect(await busy.find(threads, "bread", "box")).toHaveLength(1);
    expect(reads).toEqual(["a"]);
    await next;
    expect(await Promise.all([search.find(threads, "bread", "box"), search.find(threads, "bread", "other box")])).toMatchObject([{ length: 2 }, { length: 2 }]);
    busy.clear();
    search.clear();
  });
});
