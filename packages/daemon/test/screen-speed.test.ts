import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Card kcard_39c9d2e84a: a check that the screens a person opens most answer fast, with a time limit for the slowest
 * ones, on a busy workspace. Until threads (19 December 2026) it held 1,000 cards; now it holds 200 threads. The limits are generous, so that a busy test computer does not fail them; a
 * screen that takes several times as long as today fails.
 */
let client: Client;
let group: GroupView;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "Busy" });
  const agent = await client.createAgent({ name: "busy-bee", groupId: group.id });
  for (let at = 0; at < 200; at++) await client.newSession(agent.id);
  // 300 pages for the command bar's search inside pages (card kcard_c288074ce2).
  for (let at = 0; at < 300; at++) {
    const page = await client.call<{ id: string; revision: number }>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: `Page ${at}` });
    const markdown = `# Notes ${at}\n\n## The plan\n\nThe team meets on Thursday to talk through the plan for the month.\n\n${"- A thing to do this week.\n".repeat(20)}`;
    await client.call("PUT", `/api/items/${page.id}/content`, { content: { markdown, blocks: null }, revision: page.revision });
  }
}, 120_000);

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

/** The slowest of three reads of a route, in milliseconds. */
async function slowest(route: string): Promise<number> {
  let worst = 0;
  for (let round = 0; round < 3; round++) {
    const began = performance.now();
    await client.call("GET", route);
    worst = Math.max(worst, performance.now() - began);
  }
  return worst;
}

describe("how fast the most used screens answer", () => {
  it("answers the threads, a page search, the workspaces and the agents in time", async () => {
    const { threads } = await client.call<{ threads: unknown[] }>("GET", `/api/groups/${group.id}/threads`);
    expect(threads.length).toBe(200);
    expect(await slowest(`/api/groups/${group.id}/threads`)).toBeLessThan(1500);
    // A short search that every page holds, as the command bar sends from the third letter typed.
    const pages = await client.call<{ pages: unknown[] }>("GET", `/api/groups/${group.id}/pages/search?words=the`);
    expect(pages.pages.length).toBe(8);
    expect(await slowest(`/api/groups/${group.id}/pages/search?words=the`)).toBeLessThan(1500);
    expect(await slowest("/api/groups")).toBeLessThan(1000);
    expect(await slowest("/api/agents")).toBeLessThan(1000);
  });
});
