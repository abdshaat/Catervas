import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type PageConnections, type WorkspaceItem } from "../src/index.js";
import { closestNames } from "../src/items.js";
import { blocksToMarkdown, markdownToBlocks, type PageBlock } from "../src/page-markdown.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Connected pages, stage 3 (2026-11-18): links between pages and what a page is connected to. A link is written
 * [[Name]] by agents, kept against the page itself, and listed both ways by read_page_connections.
 */

/** The workspace connector, the way the agent's harness would reach it. */
class Mcp {
  private next = 1;
  constructor(
    readonly url: string,
    readonly authorization: string,
  ) {}

  static async of(client: Client, agent: AgentView): Promise<Mcp> {
    const session = await client.newSession(agent.id);
    const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
    const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
    return new Mcp(server.url, server.headers.find((h) => h.name === "Authorization")!.value);
  }

  /** Call a tool; a refusal comes back as `{ error }`. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: this.authorization },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.next++, method: "tools/call", params: { name, arguments: args } }),
    });
    const body = await response.json();
    if (body.error) throw new Error(body.error.message);
    const text = body.result.content[0].text as string;
    return body.result.isError ? { error: text } : JSON.parse(text);
  }
}

let client: Client;
let group: GroupView;
let other: GroupView;
let mcp: Mcp;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "links" });
  other = await client.call<GroupView>("POST", "/api/groups", { name: "elsewhere" });
  mcp = await Mcp.of(client, await client.createAgent({ name: "ada", groupId: group.id, approvals: "auto-all" }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

const markdownOf = async (page: string) => ((await mcp.call("read_page", { page })) as { markdown: string }).markdown;
const item = (id: string) => client.call<WorkspaceItem>("GET", `/api/items/${id}`);
/** The page links in a page's blocks, as the editor gets them. */
const linksIn = (blocks: PageBlock[] | null): { pageId: string; name?: string }[] =>
  (blocks ?? []).flatMap((block) => [
    ...(Array.isArray(block.content) ? block.content.flatMap((run) => (run.type === "pageLink" ? [run.props] : [])) : []),
    ...linksIn(block.children ?? null),
  ]);

describe("links between pages, written by agents", () => {
  let cloud: { id: string };
  let board: { id: string };
  let design: { id: string };

  it("finds a link by a name only one page has, keeps it by the page's id, and reads it back the same", async () => {
    cloud = await mcp.call("create_page", { name: "Cloud plan", markdown: "Where Catervas runs." });
    board = await mcp.call("create_page", { name: "Board", markdown: "The board." });
    design = await mcp.call("create_page", { name: "Design", inside: "Board", markdown: "Screens." });
    const notes = await mcp.call("create_page", { name: "Notes", markdown: "See [[Cloud plan]] for the costs, and **[[Design]]** too." });
    expect(notes.error).toBeUndefined();
    const read = await item(notes.id);
    expect(linksIn((read.content as { blocks: PageBlock[] }).blocks).map((link) => link.pageId)).toEqual([cloud.id, design.id]);
    // A link carries no bold or italic of its own, so the stars around it go.
    expect(await markdownOf("Notes")).toBe("See [[Cloud plan]] for the costs, and [[Design]] too.");
  });

  it("finds a link by the page's path through its parents, or by its id", async () => {
    const page = await mcp.call("create_page", { name: "By path", markdown: `[[Board/Design]] and [[ Board / Design ]] and [[${cloud.id}]].` });
    expect(page.error).toBeUndefined();
    expect(linksIn(((await item(page.id)).content as { blocks: PageBlock[] }).blocks).map((link) => link.pageId)).toEqual([design.id, design.id, cloud.id]);
    // Read back by name, as each name here belongs to one page.
    expect(await markdownOf("By path")).toBe("[[Design]] and [[Design]] and [[Cloud plan]].");
  });

  it("refuses a name that matches nothing, offering the closest names", async () => {
    const refused = await mcp.call("create_page", { name: "Typo", markdown: "See [[Cloud plna]]." });
    expect(refused.error).toMatch(/no page called "Cloud plna"/);
    expect(refused.error).toMatch(/closest is "Cloud plan"|closest are "Cloud plan"/);
    expect(refused.error).toMatch(/create_page/);
    // Nothing was made.
    expect((await mcp.call("read_page", { page: "Typo" })).error).toBeDefined();
    const far = await mcp.call("create_page", { name: "Far", markdown: "See [[Zebra crossing quarterly]]." });
    expect(far.error).toMatch(/no page has a name close to it/);
  });

  it("refuses a name several pages have, giving each one's path and id, and reads such a link back by its path", async () => {
    const team = await mcp.call("create_page", { name: "Team" });
    const jobsA = await mcp.call("create_page", { name: "Jobs", inside: "Board" });
    const jobsB = await mcp.call("create_page", { name: "Jobs", inside: "Team" });
    expect(team.error).toBeUndefined();
    const refused = await mcp.call("write_page", { page: "Notes", markdown: "Read [[Jobs]]." });
    expect(refused.error).toContain(`"Board/Jobs" (${jobsA.id})`);
    expect(refused.error).toContain(`"Team/Jobs" (${jobsB.id})`);
    expect(await markdownOf("Notes")).toContain("[[Cloud plan]]");
    // Written by path, it reads back by path, which finds the same page again.
    const written = await mcp.call("write_page", { page: "Notes", markdown: "Read [[Team/Jobs]] and [[Board/Jobs]]." });
    expect(written.error).toBeUndefined();
    expect(await markdownOf("Notes")).toBe("Read [[Team/Jobs]] and [[Board/Jobs]].");
  });

  it("refuses a link to a spreadsheet, as pages link only to pages", async () => {
    // Agents no longer make spreadsheets, but one made earlier in the dashboard can still be there.
    await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "spreadsheet", name: "Budget" });
    const refused = await mcp.call("create_page", { name: "Money", markdown: "See [[Budget]]." });
    expect(refused.error).toMatch(/"Budget" is a spreadsheet, and a page links only to other pages/);
  });

  it("gives back what it read unchanged when an agent writes it back", async () => {
    const markdown = [
      "# Plan",
      "",
      "See [[Cloud plan]], and [[Team/Jobs]] in a sentence.",
      "",
      "- an item linking [[Design]]",
      "",
      "| Page | Why |",
      "| ---- | --- |",
      "| [[Board]] | the board |",
      "",
      "Brackets that are only text: \\[\\[not a link]] and `[[code]]`.",
      "",
      "A [web link](https://catervas.com) stays a web link.",
    ].join("\n");
    const page = await mcp.call("create_page", { name: "Round trip", markdown });
    expect(page.error).toBeUndefined();
    await mcp.call("create_page", { name: "Inner", inside: "Round trip" });
    const first = await markdownOf("Round trip");
    expect(first).toContain("↳ [[Inner]]");
    const again = await mcp.call("write_page", { page: "Round trip", markdown: first });
    expect(again.error).toBeUndefined();
    expect(await markdownOf("Round trip")).toBe(first);
    // The brackets that were text stay text.
    expect(linksIn(((await item(page.id)).content as { blocks: PageBlock[] }).blocks).map((link) => link.pageId)).toEqual([cloud.id, expect.any(String), design.id]);
    expect(first).toContain("\\[\\[not a link]]");
  });

  it("adds a link with edit_page and append_to_page", async () => {
    expect((await mcp.call("edit_page", { page: "Cloud plan", find: "Where Catervas runs.", replace: "Where Catervas runs; see [[Board]]." })).error).toBeUndefined();
    expect((await mcp.call("append_to_page", { page: "Cloud plan", markdown: "Also [[Design]]." })).error).toBeUndefined();
    expect(await markdownOf("Cloud plan")).toBe("Where Catervas runs; see [[Board]].\n\nAlso [[Design]].");
  });
});

describe("what a page is connected to", () => {
  it("lists the page it sits inside, the pages inside, its links and the pages linking to it, with id, name, emoji and path", async () => {
    const hub = await mcp.call("create_page", { name: "Hub", emoji: "🧭", markdown: "The hub." });
    const spoke = await mcp.call("create_page", { name: "Spoke", inside: "Hub", emoji: "🛞", markdown: "Back to [[Hub]] and on to [[Rim]]." }).catch(() => null);
    // Rim does not exist yet, so that was refused; make Rim, then the spoke.
    expect(spoke?.error).toMatch(/no page called "Rim"/);
    const rim = await mcp.call("create_page", { name: "Rim", markdown: "The rim." });
    const made = await mcp.call("create_page", { name: "Spoke", inside: "Hub", emoji: "🛞", markdown: "Back to [[Hub]] and on to [[Rim]]." });
    const reader = await mcp.call("create_page", { name: "Reader", markdown: "I read [[Spoke]] and [[Spoke]] again." });
    const connected = await mcp.call("read_page_connections", { page: "Hub/Spoke" });
    expect(connected).toMatchObject({
      id: made.id,
      name: "Spoke",
      emoji: "🛞",
      path: "Hub/Spoke",
      inside: { id: hub.id, name: "Hub", emoji: "🧭", path: "Hub" },
      pagesInside: [],
      linksTo: [
        { id: hub.id, name: "Hub", emoji: "🧭", path: "Hub" },
        { id: rim.id, name: "Rim", emoji: null, path: "Rim" },
      ],
      linkedFrom: [{ id: reader.id, name: "Reader", emoji: null, path: "Reader" }],
    });
    const ofHub = await mcp.call("read_page_connections", { page: "Hub" });
    expect(ofHub.inside).toBeNull();
    expect(ofHub.pagesInside.map((page: { id: string }) => page.id)).toEqual([made.id]);
    expect(ofHub.linkedFrom.map((page: { id: string }) => page.id)).toEqual([made.id]);
    // The dashboard reads the same.
    const route = await client.call<PageConnections>("GET", `/api/items/${made.id}/connections`);
    expect(route.linksTo.map((page) => page.id)).toEqual([hub.id, rim.id]);
  });

  it("keeps every link and the linked-from list when a page is renamed and moved", async () => {
    const target = await mcp.call("create_page", { name: "Target", markdown: "Linked to." });
    const a = await mcp.call("create_page", { name: "Linker A", markdown: "To [[Target]]." });
    const b = await mcp.call("create_page", { name: "Linker B", markdown: "Also [[Target]]." });
    const before = await mcp.call("read_page_connections", { page: target.id });
    expect(before.linkedFrom.map((page: { id: string }) => page.id)).toEqual([a.id, b.id]);
    await mcp.call("rename_item", { item: target.id, name: "Moved target" });
    await mcp.call("move_page", { page: target.id, inside: "Hub" });
    const after = await mcp.call("read_page_connections", { page: target.id });
    expect(after.linkedFrom).toEqual(before.linkedFrom);
    expect(after.path).toBe("Hub/Moved target");
    // Each link still opens the page, and reads with its new name.
    expect(await markdownOf("Linker A")).toBe("To [[Moved target]].");
    const blocks = ((await item(a.id)).content as { blocks: PageBlock[] }).blocks;
    expect(linksIn(blocks)[0]!.pageId).toBe(target.id);
  });

  it("forgets the links of a deleted page, and writes a link to a page no longer there as plain text", async () => {
    const gone = await mcp.call("create_page", { name: "Going", markdown: "Soon gone." });
    const stays = await mcp.call("create_page", { name: "Stays", markdown: "Links to [[Going]]." });
    const linker = await mcp.call("create_page", { name: "Linker of stays", markdown: "Links to [[Stays]]." });
    expect((await mcp.call("delete_item", { item: gone.id })).error).toBeUndefined();
    expect(await markdownOf("Stays")).toBe("Links to Going.");
    expect((await mcp.call("read_page_connections", { page: "Stays" })).linksTo).toEqual([]);
    await mcp.call("delete_item", { item: linker.id });
    expect((await mcp.call("read_page_connections", { page: stays.id })).linkedFrom).toEqual([]);
  });
});

describe("links the owner makes in the editor", () => {
  it("keeps a link to a page of this workspace, and turns one to another workspace's page into its name", async () => {
    const mine = await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Owner's page" });
    const theirs = await client.call<WorkspaceItem>("POST", `/api/groups/${other.id}/items`, { kind: "page", name: "Their page" });
    const cloud = (await mcp.call("read_page", { page: "Cloud plan" })) as { id: string };
    const blocks = [
      {
        id: "p1",
        type: "paragraph",
        content: [
          { type: "text", text: "See ", styles: {} },
          { type: "pageLink", props: { pageId: cloud.id, name: "Cloud plan" } },
          { type: "text", text: " and ", styles: {} },
          { type: "pageLink", props: { pageId: theirs.id, name: "Their page" } },
          // The editor leaves a space after a link it puts in; Markdown does not show it.
          { type: "text", text: " ", styles: {} },
        ],
      },
    ];
    const saved = await client.call<WorkspaceItem>("PUT", `/api/items/${mine.id}/content`, { content: { markdown: "", blocks }, revision: mine.revision });
    expect((saved.content as { markdown: string }).markdown).toBe("See [[Cloud plan]] and Their page");
    const connections = await client.call<PageConnections>("GET", `/api/items/${mine.id}/connections`);
    expect(connections.linksTo.map((page) => page.id)).toEqual([cloud.id]);
    expect((await client.call<PageConnections>("GET", `/api/items/${theirs.id}/connections`)).linkedFrom).toEqual([]);
  });
});

describe("the Markdown form of a link", () => {
  it("reads [[X]] inside a sentence as a link waiting to be found, and leaves escaped brackets, code and web links alone", () => {
    const [block] = markdownToBlocks("A [[Page]] b \\[\\[Text]] `[[code]]` [x [[y]]](https://a.b)");
    const runs = block!.content as { type: string; props?: { ref?: string } }[];
    expect(runs.filter((run) => run.type === "pageLink").map((run) => run.props!.ref)).toEqual(["Page"]);
  });

  it("writes a link by the label it is given, and as plain text when the page is gone", () => {
    const blocks = [{ id: "a", type: "paragraph", content: [{ type: "pageLink" as const, props: { pageId: "page_1", name: "Old" } }] }];
    expect(blocksToMarkdown(blocks, undefined, () => "Design")).toBe("[[Design]]");
    expect(blocksToMarkdown(blocks, undefined, () => null)).toBe("Old");
  });

  it("offers the closest names, nearest first", () => {
    expect(closestNames("desing", ["Design", "Designs", "Budget", "Board"])).toEqual(["Design", "Designs"]);
    expect(closestNames("Board", ["board", "Boards", "Hub"])[0]).toBe("board");
  });
});
