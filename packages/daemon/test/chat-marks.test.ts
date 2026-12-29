import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { plainWords, type ChatMark, type StoredEvent } from "@catervas/core";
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

const marks = (agentId: string, sessionId: string, query = "") =>
  client.call<{ marks: ChatMark[] }>("GET", `/api/agents/${agentId}/sessions/${sessionId}/marks${query}`).then((read) => read.marks);

describe("the words of a text, for the search", () => {
  it("leaves out the marks of links, and keeps their words", () => {
    expect(plainWords("## See [the plan](https://a.example/x) and ![a drawing](files/f_1.png), or [1] (later)")).toBe("See the plan and a drawing, or [1] (later)");
  });

  it("are read in a moment, whatever an agent wrote", () => {
    // Each of these took from half a minute to several minutes, and Catervas answered nobody meanwhile.
    const start = Date.now();
    for (const piece of ["[", "![", "[a](", "[a]("  + "b".repeat(9), "[[]", "[a]"]) plainWords(piece.repeat(Math.ceil(200_000 / piece.length)));
    expect(Date.now() - start).toBeLessThan(2_000);
  });

  it("are read too when a link has a very long address", () => {
    // Read sign by sign, such an address took more room than a program has for it.
    expect(plainWords(`see [it](${"A".repeat(10_000_000)}) now`)).toBe("see it now");
    // Nor of one of only brackets, which stays as it is.
    expect(() => plainWords(`[it](${"]".repeat(8_000_000)})`)).not.toThrow();
  });
});

describe("the messages of a chat, for the message tree", () => {
  it("gives the person's messages of one conversation, and every message that holds the words of a search", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const other = await client.newSession(agent.id);
    await client.ask(agent.id, other.id, "/echo not in this chat");
    for (let turn = 1; turn <= 12; turn += 1) await client.ask(agent.id, session.id, `/echo answer ${turn}`);

    const all = await marks(agent.id, session.id);
    expect(all.map((each) => [each.kind, each.words])).toEqual(Array.from({ length: 12 }, (_, at) => ["person", `/echo answer ${at + 1}`]));
    const places = all.map((each) => each.key);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    // Only what is before a place, and only the messages that hold the words.
    expect(await marks(agent.id, session.id, `?before=${places[4]}`)).toEqual(all.slice(0, 4));
    expect((await marks(agent.id, session.id, "?words=ANSWER%2012")).map((each) => [each.kind, each.words])).toEqual([
      ["person", "/echo answer 12"],
      ["agent", "answer 12"],
    ]);
    expect(await marks(agent.id, session.id, "?words=not%20in%20this%20chat")).toEqual([]);
  });

  it("gives the pull requests that the conversation opened at their places, also those after the messages asked for", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "first message");
    await client.ask(agent.id, session.id, "shell gh pr create --fill => https://github.com/catervas/site/pull/12");
    await client.ask(agent.id, session.id, "last message");
    const all = await marks(agent.id, session.id);
    expect(all.map((each) => each.kind)).toEqual(["person", "person", "pull", "person"]);
    expect(all[2]).toMatchObject({ words: "Pull request #12", url: "https://github.com/catervas/site/pull/12" });
    expect((await marks(agent.id, session.id, `?before=${all[1]!.key}`)).map((each) => each.kind)).toEqual(["person", "pull"]);
    expect((await marks(agent.id, session.id, "?words=github")).map((each) => each.kind)).not.toContain("pull");
  });

  it("gives the history from a message on in one part", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    for (let turn = 1; turn <= 25; turn += 1) await client.ask(agent.id, session.id, `message ${turn}`);
    const [first] = await marks(agent.id, session.id);
    const url = `/api/agents/${agent.id}/sessions/${session.id}/history`;
    const latest = await client.call<{ events: StoredEvent[] }>("GET", url);
    const earlier = await client.call<{ events: StoredEvent[]; more: boolean }>("GET", `${url}?before=${latest.events[0]!.seq}&from=${first!.key}`);
    expect(earlier.events[0]!.seq).toBeLessThanOrEqual(first!.key);
    expect(earlier.more).toBe(false);
    const all = (await client.events(agent.id)).filter((stored) => stored.sessionId === session.id);
    expect([...earlier.events, ...latest.events]).toEqual(all);
  });
});
