import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { READY_MADE_SPACE_IDS } from "@catervas/core";
import { ECOSYSTEMS, READY_MADE_SPACES, startDaemon, type GroupView } from "../src/index.js";
import { parseJobSave } from "../src/job-book.js";
import { DECISIONS_NAME, KNOWLEDGE_BASE_NAME, WHERE_NAME } from "../src/knowledge-base.js";
import { ABOUT_PAGE_NAME, WELCOME_PAGE_NAME } from "../src/welcome-page.js";
import { Client, tempHome } from "./helpers.js";

/**
 * A ready-made space starts a new workspace set up for one kind of work (card kcard_f85a081cd1; the owner chose the
 * four kinds on 8 December 2026): starter pages, an ecosystem for its first agent and a job saved switched off. Since
 * threads (19 December 2026) a space has no board columns.
 */

describe("the ready-made spaces", () => {
  it("are the four the owner chose, each naming only things that exist", () => {
    expect(READY_MADE_SPACES.map((space) => space.id)).toEqual([...READY_MADE_SPACE_IDS]);
    expect(READY_MADE_SPACES.map((space) => space.title)).toEqual(["Software product", "Financial management", "Content generation", "Marketing"]);
    const taken = new Set([WELCOME_PAGE_NAME, KNOWLEDGE_BASE_NAME, ABOUT_PAGE_NAME, DECISIONS_NAME, WHERE_NAME]);
    for (const space of READY_MADE_SPACES) {
      expect(ECOSYSTEMS.some((ecosystem) => ecosystem.id === space.ecosystem), space.id).toBe(true);
      // A page name the workspace already has would make lookups by name ambiguous.
      for (const page of space.pages) expect(taken.has(page.name), `${space.id}: ${page.name}`).toBe(false);
      for (const job of space.jobs) expect(() => parseJobSave(job), `${space.id}: ${job.name}`).not.toThrow();
    }
  });
});

describe("a workspace made as a ready-made space", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
    await client.createAgent({ name: "earlier", start: false });
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
  });

  const pagesOf = async (group: GroupView) =>
    (await client.call<GroupView[]>("GET", "/api/groups"))
      .find((each) => each.id === group.id)!
      .items!.filter((item) => item.kind === "page" && item.parentId === null)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((item) => item.name);

  it("gets the space's pages, ecosystem and a job that is switched off", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Books", welcomePage: true, firstAgent: true, agentHarness: "fake", space: "finance" });
    const space = READY_MADE_SPACES.find((each) => each.id === "finance")!;

    const pages = await pagesOf(group);
    expect(pages).toEqual(expect.arrayContaining([WELCOME_PAGE_NAME, ...space.pages.map((page) => page.name)]));
    // The Welcome page stays first.
    expect(pages[0]).toBe(WELCOME_PAGE_NAME);

    const agent = await client.agent(group.members[0]!);
    expect(agent.state).toBe("running");
    expect(agent.ecosystems).toEqual(["accounting"]);
    const accounting = ECOSYSTEMS.find((each) => each.id === "accounting")!;
    expect(agent.skills).toEqual(expect.arrayContaining(accounting.skills.core));

    const jobs = await client.call<{ name: string; on: boolean; runner: { id: string } | null }[]>("GET", `/api/groups/${group.id}/jobs`);
    expect(jobs.map((job) => [job.name, job.on])).toEqual([["Monday money check", false]]);
  });

  it("works for every space: its pages, ecosystem and switched-off job", async () => {
    for (const space of READY_MADE_SPACES) {
      const group = await client.call<GroupView>("POST", "/api/groups", { name: `Every ${space.id}`, welcomePage: true, firstAgent: true, agentHarness: "fake", space: space.id });
      expect(await pagesOf(group), space.id).toEqual(expect.arrayContaining(space.pages.map((page) => page.name)));
      const agent = await client.agent(group.members[0]!);
      expect(agent.state, space.id).toBe("running");
      expect(agent.ecosystems, space.id).toEqual([space.ecosystem]);
      const jobs = await client.call<{ name: string; on: boolean }[]>("GET", `/api/groups/${group.id}/jobs`);
      expect(jobs.map((job) => [job.name, job.on]), space.id).toEqual(space.jobs.map((job) => [job.name, false]));
    }
  });

  it("still gets its pages when it has no agent", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Words", welcomePage: true, space: "content" });
    const space = READY_MADE_SPACES.find((each) => each.id === "content")!;
    expect(group.members).toEqual([]);
    expect(await pagesOf(group)).toEqual(expect.arrayContaining(space.pages.map((page) => page.name)));
    expect(await client.call<unknown[]>("GET", `/api/groups/${group.id}/jobs`)).toEqual([]);
  });

  it("starts empty, as before, without a space", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Plain", welcomePage: true });
    const spacePages = READY_MADE_SPACES.flatMap((space) => space.pages.map((page) => page.name));
    expect((await pagesOf(group)).filter((name) => spacePages.includes(name))).toEqual([]);
    expect(await client.call<unknown[]>("GET", `/api/groups/${group.id}/jobs`)).toEqual([]);
  });

  it("refuses a space it does not know", async () => {
    await expect(client.call("POST", "/api/groups", { name: "Odd", space: "gardening" })).rejects.toMatchObject({ status: 400 });
  });
});
