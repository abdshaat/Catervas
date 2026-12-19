import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView, type WorkspaceItem } from "../src/index.js";
import { blocksToMarkdown, markdownToBlocks, standAlone, type PageBlock } from "../src/page-markdown.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Every page stands alone (owner, 18 December 2026), so that it exports on its own: a page's text never shows another
 * page. A name an agent writes between double square brackets is plain text, every save drops links and the lines of
 * pages inside, and the "Connected" area and its tool are gone. Links made before were turned into names once at
 * start (standalone-changeover.test.ts).
 */

/** The workspace connector, the way the agent's harness would reach it. */
class Mcp {
  private next = 1;
  constructor(
    readonly url: string,
    readonly authorization: string,
  ) {}

  static async of(client: Client, agent: AgentView): Promise<Mcp> {
    const servers = await client.connectors(agent.id);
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
  group = await client.call<GroupView>("POST", "/api/groups", { name: "alone" });
  other = await client.call<GroupView>("POST", "/api/groups", { name: "elsewhere" });
  mcp = await Mcp.of(client, await client.createAgent({ name: "ada", groupId: group.id }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

const markdownOf = async (page: string) => ((await mcp.call("read_page", { page })) as { markdown: string }).markdown;
const item = (id: string) => client.call<WorkspaceItem>("GET", `/api/items/${id}`);
const stored = async (id: string) => JSON.stringify((await item(id)).content.blocks);

describe("a name an agent writes between double square brackets", () => {
  it("is plain text with the name inside, with no error and nothing looked up, and code keeps its brackets", async () => {
    await mcp.call("create_page", { name: "Cloud plan", markdown: "Where Catervas runs." });
    const markdown = [
      "See [[Cloud plan]], [[No such page]] and [[Board/Design]].",
      "",
      "- an item naming [[Cloud plan]]",
      "",
      "| Page | Why |",
      "| ---- | --- |",
      "| [[Cloud plan]] | the plan |",
      "",
      "Brackets that are only text: \\[\\[not a name]] and `[[code]]`.",
      "",
      "```",
      "[[in a block of code]]",
      "```",
    ].join("\n");
    const page = await mcp.call("create_page", { name: "Notes", markdown });
    expect(page.error).toBeUndefined();
    const read = await markdownOf("Notes");
    expect(read).toContain("See Cloud plan, No such page and Board/Design.");
    expect(read).toContain("- an item naming Cloud plan");
    expect(read).toMatch(/\| Cloud plan +\| the plan \|/);
    expect(read).toContain("\\[\\[not a name]]");
    expect(read).toContain("`[[code]]`");
    expect(read).toContain("```\n[[in a block of code]]\n```");
    expect(await stored(page.id)).not.toMatch(/pageLink/);
    // What was read is written back unchanged.
    expect((await mcp.call("write_page", { page: "Notes", markdown: read })).error).toBeUndefined();
    expect(await markdownOf("Notes")).toBe(read);
  });

  it("is plain text from write_page, edit_page and append_to_page too", async () => {
    const page = await mcp.call("create_page", { name: "Diary" });
    expect((await mcp.call("write_page", { page: "Diary", markdown: "Read [[Cloud plan]]." })).error).toBeUndefined();
    expect((await mcp.call("edit_page", { page: "Diary", find: "Read Cloud plan.", replace: "Read [[Cloud plan]] and [[Missing]]." })).error).toBeUndefined();
    expect((await mcp.call("append_to_page", { page: "Diary", markdown: "Also [[Notes]]." })).error).toBeUndefined();
    expect(await markdownOf("Diary")).toBe("Read Cloud plan and Missing.\n\nAlso Notes.");
    expect(await stored(page.id)).not.toMatch(/pageLink/);
  });
});

describe("a save from the owner's editor", () => {
  it("keeps each link as the name of its page now, or the name it showed, and drops the lines of pages inside", async () => {
    const mine = await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Owner's page" });
    const theirs = await client.call<WorkspaceItem>("POST", `/api/groups/${other.id}/items`, { kind: "page", name: "Their page" });
    const inner = await client.call<WorkspaceItem>("POST", `/api/groups/${group.id}/items`, { kind: "page", name: "Inner", parentId: mine.id });
    const cloud = (await mcp.call("read_page", { page: "Cloud plan" })) as { id: string };
    const blocks = [
      {
        id: "p1",
        type: "paragraph",
        content: [
          { type: "text", text: "See ", styles: {} },
          // An editor from before shows the name the page had when the link was made.
          { type: "pageLink", props: { pageId: cloud.id, name: "Old cloud" } },
          { type: "text", text: ", ", styles: {} },
          { type: "pageLink", props: { pageId: theirs.id, name: "Their page" } },
          { type: "text", text: " and ", styles: {} },
          { type: "pageLink", props: { pageId: "page_gone", name: "A gone page" } },
          { type: "text", text: ".", styles: {} },
        ],
      },
      { id: "line", type: "page", props: { pageId: inner.id } },
      { id: "item", type: "bulletListItem", content: [{ type: "text", text: "Item", styles: {} }], children: [{ id: "deep", type: "page", props: { pageId: inner.id } }] },
    ];
    const saved = await client.call<WorkspaceItem>("PUT", `/api/items/${mine.id}/content`, { content: { markdown: "", blocks }, revision: mine.revision });
    expect(saved.content.markdown).toBe("See Cloud plan, Their page and A gone page.\n\n- Item");
    const kept = saved.content.blocks as PageBlock[];
    expect(kept.map((block) => block.type)).toEqual(["paragraph", "bulletListItem"]);
    expect(kept[0]!.content).toEqual([{ type: "text", text: "See Cloud plan, Their page and A gone page.", styles: {} }]);
    expect(kept[1]!.children).toBeUndefined();
    // The page inside stays inside: it is an order, not a line of text.
    expect((await item(inner.id)).parentId).toBe(mine.id);
    expect(await markdownOf("Owner's page")).toBe("See Cloud plan, Their page and A gone page.\n\n- Item\n\n↳ Inner");
  });
});

describe("the Connected area", () => {
  it("is gone: its route answers 404, and its tool answers with the removed tool's words", async () => {
    const page = (await mcp.call("read_page", { page: "Cloud plan" })) as { id: string };
    await expect(client.call("GET", `/api/items/${page.id}/connections`)).rejects.toMatchObject({ status: 404 });
    const answer = await mcp.call("read_page_connections", { page: "Cloud plan" });
    expect(answer.error).toBe(
      "Links between pages left Catervas, and read_page_connections went with them: every page stands alone. Find a page by name with search_pages or list_items; read_page lists the pages inside a page under its text.",
    );
  });
});

describe("standAlone", () => {
  it("turns links into names by the page's name now, falls back to the name shown, and drops blocks of pages inside at any depth", () => {
    const names: Record<string, string> = { page_a: "Alpha now" };
    const nameOf = (id: string) => names[id] ?? null;
    const untouched: PageBlock = { id: "u", type: "paragraph", content: [{ type: "text", text: "Plain", styles: { bold: true } }] };
    const blocks: PageBlock[] = [
      untouched,
      { id: "l", type: "paragraph", content: [{ type: "text", text: "To ", styles: {} }, { type: "pageLink", props: { pageId: "page_a", name: "Alpha" } }, { type: "pageLink", props: { pageId: "page_x", name: "" } }, { type: "pageLink", props: { pageId: "", ref: "Typed" } }] },
      { id: "i", type: "page", props: { pageId: "page_a" } },
      {
        id: "t",
        type: "table",
        content: { type: "tableContent", rows: [{ cells: [[{ type: "pageLink", props: { pageId: "page_gone", name: "Gone" } }], { type: "tableCell", content: [{ type: "text", text: "x", styles: {} }] }] }] },
        children: [{ id: "deep", type: "page", props: { pageId: "page_a" } }],
      },
    ];
    const alone = standAlone(blocks, nameOf);
    expect(alone[0]).toEqual(untouched);
    expect(alone[1]!.content).toEqual([{ type: "text", text: "To Alpha nowTyped", styles: {} }]);
    expect(alone.map((block) => block.type)).toEqual(["paragraph", "paragraph", "table"]);
    expect(alone[2]!.children).toBeUndefined();
    expect(JSON.stringify(alone[2]!.content)).toBe(
      JSON.stringify({ type: "tableContent", rows: [{ cells: [[{ type: "text", text: "Gone", styles: {} }], { type: "tableCell", content: [{ type: "text", text: "x", styles: {} }] }] }] }),
    );
    // Markdown written from a link kept from before is the page's name.
    expect(blocksToMarkdown([{ id: "a", type: "paragraph", content: [{ type: "pageLink", props: { pageId: "page_1", name: "Old" } }] }, { id: "b", type: "page", props: { pageId: "page_1" } }])).toBe("Old");
  });

  it("reads [[X]] in Markdown as the text X, and leaves escaped brackets, code and web links alone", () => {
    const [block] = markdownToBlocks("A [[Page]] b \\[\\[Text]] `[[code]]` [x [[y]]](https://a.b)");
    expect(block!.content).toEqual([
      { type: "text", text: "A Page b [[Text]] ", styles: {} },
      { type: "text", text: "[[code]]", styles: { code: true } },
      { type: "text", text: " ", styles: {} },
      { type: "link", href: "https://a.b", content: [{ type: "text", text: "x [[y]]", styles: {} }] },
    ]);
  });
});
