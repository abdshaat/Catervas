import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { conversationOverview, writesNotion, type AgentEvent, type ConversationOverview } from "@catervas/core";
import { startDaemon, type GroupView } from "../src/index.js";
import type { SqlDatabase } from "../src/sql.js";
import type { Store } from "../src/store.js";
import { Client, tempHome } from "./helpers.js";

/*
 * A question with a small answer reads only what the answer needs (26 December 2026). These tests count the work,
 * because its time differs from computer to computer.
 */

let client: Client;
let store: Store;
/** The rows that the database gave, and the statements that it was asked, since the last `counted`. */
let rows = 0;
let statements: string[] = [];

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0, historyTrim: false }));
  store = (client.daemon.manager as unknown as { store: Store }).store;
  const db = (store as unknown as { db: SqlDatabase }).db;
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const statement = prepare(sql);
    statements.push(sql);
    return {
      run: (...values) => statement.run(...values),
      get: (...values) => {
        rows += 1;
        return statement.get(...values);
      },
      all: (...values) => {
        const found = statement.all(...values);
        rows += found.length;
        return found;
      },
    };
  };
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

async function counted<T>(work: () => T | Promise<T>): Promise<{ answer: T; rows: number; statements: string[] }> {
  rows = 0;
  statements = [];
  const answer = await work();
  return { answer, rows, statements };
}

let clock = 1;
/** A thread of an agent that never starts, with a way to add events to it. */
async function thread(name: string) {
  const agent = await client.createAgent({ name, start: false });
  const id = `ses_${name}`;
  store.insertSession({ agentId: agent.id, id, harnessSessionId: name, title: null, epoch: 0, createdAt: 1 }, "owner");
  return {
    agentId: agent.id,
    id,
    add: (...events: AgentEvent[]) => {
      for (const event of events) store.insertEvent(agent.id, { seq: store.maxSeq(agent.id) + 1, sessionId: id, ts: (clock += 1), event });
    },
    overview: () => client.call<ConversationOverview>("GET", `/api/agents/${agent.id}/sessions/${id}/overview`),
    /** The answer from a read of the whole thread. */
    whole: () => conversationOverview(store.overviewEvents(agent.id, id, writesNotion)),
  };
}

const call = (id: string, name: string, input?: unknown, kind: "fetch" | "other" = "other"): AgentEvent => ({ type: "tool.call", id, name, kind, ...(input !== undefined && { input }) });
const update = (id: string, status: "running" | "ok" | "failed", more: { name?: string; input?: unknown; output?: unknown } = {}): AgentEvent => ({ type: "tool.update", id, status, ...more });
const said = (text: string): AgentEvent => ({ type: "message.delta", role: "user", text });
const PAGE = "https://www.notion.so/Call-notes-2a9b3c4d5e6f4a1b8c2d3e4f5a6b7c8d";
/** An answer whose link is in the middle, which goes when it is shortened. */
const LONG = `${"x".repeat(4000)} ${PAGE} ${"y".repeat(4000)}`;
const NOTION = "mcp__notion__notion-update-page";

describe("the overview of a thread that was read before", () => {
  it("reads only the events that came since", async () => {
    const long = await thread("Long");
    for (let at = 0; at < 300; at += 1) long.add(said(`Step ${at}`), call(`c${at}`, "Web search", undefined, "fetch"), update(`c${at}`, "ok"));
    expect((await counted(long.overview)).answer.searches).toBe(300);
    long.add(call("new", "Web search", undefined, "fetch"), update("new", "ok"));
    const again = await counted(long.overview);
    expect(again.answer.searches).toBe(301);
    expect(again.rows).toBeLessThan(30);
  });

  it("joins a call that began before the last read with its end", async () => {
    const cut = await thread("Cut");
    cut.add(call("a", NOTION, { page_id: "2a9b3c4d5e6f4a1b8c2d3e4f5a6b7c8d" }));
    expect((await cut.overview()).outputs).toEqual([]);
    cut.add(update("a", "ok", { output: "Done." }));
    expect(await cut.overview()).toEqual(cut.whole());
    expect((await cut.overview()).outputs).toMatchObject([{ kind: "outside", link: { url: "https://www.notion.so/2a9b3c4d5e6f4a1b8c2d3e4f5a6b7c8d" } }]);
  });

  it("reads the call again when its new name makes its input matter, or no longer matter", async () => {
    const named = await thread("Named");
    named.add(call("a", "Tool", { page_id: "2a9b3c4d5e6f4a1b8c2d3e4f5a6b7c8d" }), call("b", NOTION), update("b", "ok", { output: PAGE }));
    expect((await named.overview()).outputs).toHaveLength(1);
    named.add(update("a", "ok", { name: NOTION, output: "Done." }), update("b", "ok", { name: "Tool" }));
    expect(await named.overview()).toEqual(named.whole());
    expect((await named.overview()).outputs).toMatchObject([{ link: { title: "Notion page" } }]);
  });

  it("joins a person's message that came in two parts, one before the last read", async () => {
    const parts = await thread("Parts");
    parts.add(said("Look at this.\n\nThe person attached two files:\n- plan.pdf (2 KB): /tmp/plan.pdf"));
    expect((await parts.overview()).uploads).toEqual(["plan.pdf"]);
    parts.add(said("\n- notes.txt (1 KB): /tmp/notes.txt"));
    expect((await parts.overview()).uploads).toEqual(["plan.pdf", "notes.txt"]);
  });

  it("is empty after the thread is deleted, and follows a thread that loses its oldest events", async () => {
    const gone = await thread("Gone");
    for (let at = 0; at < 10; at += 1) gone.add(call(`c${at}`, "Web search", undefined, "fetch"));
    expect((await gone.overview()).searches).toBe(10);
    store.deleteSomeEvents(gone.agentId, gone.id, 4);
    expect((await gone.overview()).searches).toBe(6);
    await client.call("DELETE", `/api/agents/${gone.agentId}/sessions/${gone.id}`);
    expect((await gone.overview()).searches).toBe(0);
  });

  it("follows the shortening of old tool output, which can take a link away", async () => {
    const old = await thread("Old");
    old.add(call("a", NOTION), update("a", "ok", { output: LONG }), { type: "turn.end", reason: "done" });
    expect((await old.overview()).outputs).toHaveLength(1);
    expect(store.trimToolOutput(Number.MAX_SAFE_INTEGER, 100).events).toBe(1);
    expect(old.whole().outputs).toEqual([]);
    expect(await old.overview()).toEqual(old.whole());
  });

  it("gives the same answer as a read of the whole thread, whatever happens between two reads", async () => {
    let state = 11;
    // The same steps in each run. The high bits are used, because the low ones repeat after a few numbers.
    const below = (n: number) => Math.floor(((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x80000000) * n);
    const one = <T>(from: T[]): T => from[below(from.length)]!;
    const NAMES = [NOTION, "mcp__notion__notion-create-pages", "mcp__notion__notion-search", "mcp__slack__post", "Load skill: offers", "Load skill", "Web search", "Read https://example.com", "mcp__catervas-workspace__read_page"];
    const inputs = [undefined, { page_id: "2a9b3c4d5e6f4a1b8c2d3e4f5a6b7c8d" }, { data: { pageId: "11112222333344445555666677778888", parent: { page_id: "99992222333344445555666677778888" } } }];
    const outputs = [undefined, "Done.", PAGE, { content: [{ text: `{"title": "Plan", "url": "https://www.notion.so/Plan-0a9b3c4d5e6f4a1b8c2d3e4f5a6b7c8d"}` }] }, LONG, LONG];
    const words = ["Please read this.", "\n\nThe person attached ", "two files:", "\n- plan.pdf (2 KB): /tmp/plan.pdf", "\n- notes.txt (1 KB): /tmp/notes.txt"];
    const event = (): AgentEvent => {
      const id = `c${below(6)}`;
      switch (below(8)) {
        case 0:
        case 1:
          return call(id, one(NAMES), one(inputs), one(["fetch", "other"]));
        case 2:
        case 3:
        case 4:
          return update(id, one(["running", "ok", "ok", "failed"]), {
            ...(below(3) === 0 && { name: one(NAMES) }),
            ...(below(3) === 0 && { input: one(inputs) }),
            ...(below(2) === 0 && { output: one(outputs) }),
          });
        case 5:
          return below(3) === 0 ? { type: "message.delta", role: "assistant", text: "Hello" } : said(one(words));
        case 6:
          return { type: "item.changed", groupId: "g", itemId: `page_${below(4)}`, name: `Page ${below(9)}`, kind: "page", made: below(2) === 0 };
        default:
          return below(2) === 0 ? { type: "file.given", groupId: "g", fileId: `file_${below(3)}`, name: "a.pdf", bytes: 1, fileType: "application/pdf", note: null } : { type: "turn.end", reason: "done" };
      }
    };
    const manager = client.daemon.manager;
    for (let round = 0; round < 12; round += 1) {
      const mixed = await thread(`Mixed${round}`);
      for (let step = 0; step < 150; step += 1) {
        for (let more = below(5); more > 0; more -= 1) mixed.add(event());
        if (below(25) === 0) store.deleteSomeEvents(mixed.agentId, mixed.id, 1 + below(8));
        if (below(15) === 0) store.trimToolOutput(Number.MAX_SAFE_INTEGER, 100);
        expect(manager.overview(mixed.agentId, mixed.id), `round ${round}, step ${step}`).toEqual(mixed.whole());
      }
    }
  });

  it("keeps the last threads read, and no more", async () => {
    const threads = [];
    for (let at = 0; at < 30; at += 1) {
      const each = await thread(`Many${at}`);
      each.add(...Array.from({ length: 40 }, (_, n) => said(`Message ${n}`)));
      await each.overview();
      threads.push(each);
    }
    expect((await counted(threads.at(-1)!.overview)).rows).toBeLessThan(30);
    expect((await counted(threads[0]!.overview)).rows).toBeGreaterThan(40);
  });
});

describe("who has a page open", () => {
  it("is answered without the text of the page, and refused as before where there is no page", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Pages" });
    const page = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Plan" });
    const system = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/design-systems`, { name: "Look" });
    const viewers = (id: string) => client.call("GET", `/api/items/${id}/viewers`);
    const asked = await counted(() => viewers(page.id));
    expect(asked.answer).toEqual({ itemId: page.id, people: [], agents: [] });
    expect(asked.statements.filter((sql) => /page_(objects|blocks|versions)/.test(sql))).toEqual([]);
    // A page in the Deleted list can still be read, so it still has viewers. Removed for good, it is not found.
    await client.call("DELETE", `/api/items/${page.id}`);
    expect(await viewers(page.id)).toEqual({ itemId: page.id, people: [], agents: [] });
    await client.call("DELETE", `/api/items/${page.id}/for-good`);
    for (const id of [page.id, "page_none", system.id]) await expect(viewers(id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("the routes of one workspace", () => {
  const ROUTES = ["notices", "activity", "files", "spending-by-month", "export", "design-systems", "pages/search?words=plan"];

  it("do not read the other workspaces, and still refuse a workspace that is not there", async () => {
    const mine = await client.call<GroupView>("POST", "/api/groups", { name: "Mine" });
    const count = async (route: string) => (await counted(() => client.call("GET", `/api/groups/${mine.id}/${route}`))).statements.length;
    const before = new Map<string, number>();
    for (const route of ROUTES) before.set(route, (await count(route), await count(route)));
    for (let at = 0; at < 5; at += 1) await client.call("POST", "/api/groups", { name: `Other ${at}` });
    for (const route of ROUTES) expect(await count(route), route).toBe(before.get(route));
    for (const route of ROUTES) await expect(client.call("GET", `/api/groups/grp_none/${route}`), route).rejects.toMatchObject({ status: 404 });
  });
});
