import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DesignSystem, openAddress } from "../src/design-system.js";
import { WorkspaceItems, type WorkspaceItemSummary } from "../src/items.js";
import { DESIGN_SYSTEM_ITEMS_STEP, STANDALONE_PAGES_STEP, Store } from "../src/store.js";
import { knowledgeLines } from "../src/workspace-context.js";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type DeletedPage, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Design systems are artifacts (owner, 18 December 2026, plan "Artifacts"): each design system has a row of the kind
 * "design_system" in `workspace_items`, so that it can sit inside a page or hold pages, take a place among the
 * artifacts beside it, go to the Deleted list and be found by search. Its content stays in the Design System, and no
 * page tool, export or knowledge line ever reads it as a page. The kind is read from the row, never from the id.
 */

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

const person = { name: "Owner", agent: false } as const;

function fresh() {
  const home = tempHome();
  homes.push(home);
  const store = new Store(path.join(home, "catervas.db"));
  store.saveGroup({ id: "grp_a", ownerId: "local", name: "Alpha", connectors: [], skills: [], github: null } as never);
  const items = new WorkspaceItems(store);
  const designs = new DesignSystem(store, null, () => null, items);
  return { store, items, designs };
}

/** The names of the artifacts inside one, or at the top level with null, in the order the sidebar shows them. */
function order(items: WorkspaceItems, groupId: string, parentId: string | null): string[] {
  return items
    .artifacts(groupId)
    .filter((each) => (each.parentId ?? null) === parentId)
    .sort((a, b) => a.position! - b.position!)
    .map((each) => each.name);
}

function entry(items: WorkspaceItems, groupId: string, id: string): WorkspaceItemSummary {
  const found = items.artifacts(groupId).find((each) => each.id === id);
  if (!found) throw new Error(`${id} is not listed`);
  return found;
}

/**
 * A database as Catervas left it before design systems had rows among the artifacts, at layout `version`: two pages
 * with ids that start with "doc_", which the changeover of documents turns into pages, the workspace's first design
 * system with the id "dsy_" and the workspace's id, and a second one, each with an Overview and an item.
 */
function oldDatabase(version: number, pageOrder: "artifact_order" | "page_top_order") {
  const home = tempHome();
  homes.push(home);
  const file = path.join(home, "catervas.db");
  new Store(file).close();
  const db = new Database(file);
  db.prepare(`INSERT INTO groups (id, owner_id, name, spec, created_at) VALUES (?, ?, ?, ?, ?)`).run("grp_old", "owner", "Old", JSON.stringify({ id: "grp_old" }), 1);
  const page = db.prepare(
    `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at) VALUES (?, 'owner', 'grp_old', NULL, 'document', ?, ?, 1, NULL, 2, 2)`,
  );
  page.run("doc_zulu", "Zulu notes", JSON.stringify({ markdown: "Zulu text." }));
  page.run("doc_alpha", "Alpha notes", JSON.stringify({ markdown: "Alpha text." }));
  // The owner's order of the top level: Zulu first, though Alpha comes first by name.
  const place = db.prepare(pageOrder === "artifact_order" ? `INSERT INTO artifact_order (id, position) VALUES (?, ?)` : `INSERT INTO page_top_order (page_id, position) VALUES (?, ?)`);
  place.run("doc_zulu", 0);
  place.run("doc_alpha", 1);
  const system = db.prepare(`INSERT INTO design_systems (id, group_id, name, position, created_at, created_by) VALUES (?, 'grp_old', ?, ?, ?, ?)`);
  system.run("dsy_grp_old", "Brand", 1, 3, null);
  system.run("dsy_phone", "Phone app", 2, 4, "Owner");
  db.prepare(`INSERT INTO design_systems_sections (system_id, group_id, section, notes, data, changed_at, changed_by) VALUES (?, 'grp_old', 'overview', '', ?, 5, 'Owner')`).run(
    "dsy_grp_old",
    JSON.stringify({ summary: "The look of the bakery's website." }),
  );
  db.prepare(`INSERT INTO design_systems_entries (id, system_id, group_id, section, name, position, data, changed_at, changed_by) VALUES (?, ?, 'grp_old', 'components', ?, 1, ?, 6, 'alice')`).run(
    "dse_carousel",
    "dsy_phone",
    "Carousel",
    JSON.stringify({ description: "Swipes through the photos.", html: "<div></div>" }),
  );
  db.pragma(`user_version = ${version}`);
  db.close();
  return file;
}

describe("the step that gives each design system its row among the artifacts", () => {
  it("adds a row of the kind design_system for each one, at the end of the top level in the library's order, once", () => {
    expect(DESIGN_SYSTEM_ITEMS_STEP).toBeGreaterThan(STANDALONE_PAGES_STEP);
    const file = oldDatabase(DESIGN_SYSTEM_ITEMS_STEP, "artifact_order");
    const check = () => {
      const store = new Store(file);
      const items = new WorkspaceItems(store);
      // The kind is the stored one: a page whose id starts with "doc_" stays a page, and "dsy_grp_old" is a design system.
      expect(store.getItem("doc_zulu")?.kind).toBe("page");
      expect(store.getItem("doc_alpha")?.kind).toBe("page");
      expect(store.getItem("dsy_grp_old")).toMatchObject({ kind: "design_system", name: "Brand", groupId: "grp_old" });
      expect(store.getItem("dsy_phone")).toMatchObject({ kind: "design_system", name: "Phone app" });
      expect(order(items, "grp_old", null)).toEqual(["Zulu notes", "Alpha notes", "Brand", "Phone app"]);
      expect(items.artifacts("grp_old").map((each) => [each.id, each.kind])).toEqual([
        ["doc_alpha", "page"],
        ["doc_zulu", "page"],
        ["dsy_grp_old", "design_system"],
        ["dsy_phone", "design_system"],
      ]);
      expect(items.summaries("grp_old").map((each) => each.id).sort()).toEqual(["doc_alpha", "doc_zulu"]);
      const rows = store.listItems("grp_old").filter((each) => each.kind === "design_system").length;
      const positions = items.artifacts("grp_old").map((each) => [each.id, each.position]);
      store.close();
      return { rows, positions };
    };
    const first = check();
    expect(first.rows).toBe(2);
    // Run the step again, as a later test that replays the steps does: nothing is added twice, and nothing moves.
    const again = new Database(file);
    again.pragma(`user_version = ${DESIGN_SYSTEM_ITEMS_STEP}`);
    again.close();
    expect(check()).toEqual(first);
  });

  it("puts them after the pages when the changeover of standalone pages runs at the same start", () => {
    // A database from before pages stood alone, whose top level is still kept in page_top_order: the order of the pages
    // is written at the first start, after the steps of the layout, and the design systems still come after them.
    const file = oldDatabase(STANDALONE_PAGES_STEP, "page_top_order");
    const store = new Store(file);
    const items = new WorkspaceItems(store);
    expect(order(items, "grp_old", null)).toEqual(["Zulu notes", "Alpha notes", "Brand", "Phone app"]);
    expect(new Set(items.artifacts("grp_old").map((each) => each.position)).size).toBe(4);
    store.close();
  });

  it("keeps the old design systems working: their sections and items, and their search", () => {
    const file = oldDatabase(DESIGN_SYSTEM_ITEMS_STEP, "artifact_order");
    const store = new Store(file);
    const items = new WorkspaceItems(store);
    const designs = new DesignSystem(store, null, () => null, items);
    expect(designs.view("grp_old", "dsy_phone").entries.map((each) => each.name)).toEqual(["Carousel"]);
    expect(designs.findSystem("grp_old", "Brand").id).toBe("dsy_grp_old");
    store.close();
  });
});

describe("one name for a design system", () => {
  it("keeps the name of its row the same as its own on every create and rename", () => {
    const { store, items, designs } = fresh();
    const made = designs.createSystem("grp_a", { name: "Brand" }, person);
    expect(store.getItem(made.id)).toMatchObject({ kind: "design_system", name: "Brand" });
    const unnamed = designs.createSystem("grp_a", {}, person);
    expect(store.getItem(unnamed.id)?.name).toBe("Design system");
    designs.renameSystem("grp_a", made.id, "Bakery look");
    expect(store.getItem(made.id)?.name).toBe("Bakery look");
    expect(store.designSystems("grp_a").find((each) => each.id === made.id)?.name).toBe("Bakery look");
    // The Overview's name renames the design system itself.
    designs.saveSection("grp_a", made.id, "overview", { data: { name: "Bakery brand", summary: "Warm." } }, person);
    expect(store.getItem(made.id)?.name).toBe("Bakery brand");
    expect(entry(items, "grp_a", made.id).name).toBe("Bakery brand");
    // A design system's name is never changed as a page's would be.
    expect(() => items.rename(made.id, "Other")).toThrow(/nothing with the id/);
    expect(store.getItem(made.id)?.name).toBe("Bakery brand");
  });

  it("places a new one at the end of the top level, after the pages", () => {
    const { items, designs } = fresh();
    items.createPage("grp_a", "Plan", null);
    const made = designs.createSystem("grp_a", { name: "Brand" }, person);
    items.createPage("grp_a", "Later", null);
    expect(order(items, "grp_a", null)).toEqual(["Plan", "Brand", "Later"]);
    expect(entry(items, "grp_a", made.id)).toMatchObject({ kind: "design_system", parentId: null, position: 1, emoji: null });
  });
});

describe("design systems in the tree", () => {
  it("sit inside a page and hold pages, and move and reorder there", () => {
    const { items, designs } = fresh();
    const plan = items.createPage("grp_a", "Plan", null);
    const brand = designs.createSystem("grp_a", { name: "Brand" }, person);
    const notes = items.createPage("grp_a", "Notes", null, "", plan.id);
    // A design system inside a page, after the page there.
    items.move(brand.id, plan.id);
    expect(order(items, "grp_a", plan.id)).toEqual(["Notes", "Brand"]);
    expect(entry(items, "grp_a", brand.id)).toMatchObject({ parentId: plan.id, path: "Plan/Brand" });
    // A page inside the design system, made there and moved there.
    const colours = items.createPage("grp_a", "Colour notes", null, "", brand.id);
    expect(entry(items, "grp_a", colours.id)).toMatchObject({ parentId: brand.id, path: "Plan/Brand/Colour notes" });
    expect(items.get(colours.id).path).toBe("Plan/Brand/Colour notes");
    const extra = items.createPage("grp_a", "Extra", null);
    items.movePage(extra.id, brand.id, undefined, colours.id);
    expect(order(items, "grp_a", brand.id)).toEqual(["Extra", "Colour notes"]);
    // A page is found by its path through the design system.
    expect(items.resolve("grp_a", "Plan/Brand/Colour notes").id).toBe(colours.id);
    // Reordered among the pages beside it: before a page, and a page before it.
    items.move(brand.id, plan.id, undefined, notes.id);
    expect(order(items, "grp_a", plan.id)).toEqual(["Brand", "Notes"]);
    items.move(notes.id, plan.id, undefined, brand.id);
    expect(order(items, "grp_a", plan.id)).toEqual(["Notes", "Brand"]);
    // To the top level, with what is inside it.
    items.move(brand.id, null, undefined, plan.id);
    expect(order(items, "grp_a", null)).toEqual(["Brand", "Plan"]);
    expect(entry(items, "grp_a", colours.id).path).toBe("Brand/Colour notes");
    // A page's text never shows a design system: read_page names only the pages inside.
    items.move(brand.id, plan.id);
    expect(items.readPage("grp_a", plan.id).markdown).toBe("↳ Notes");
  });

  it("never goes inside itself or inside something that is inside it", () => {
    const { items, designs } = fresh();
    const plan = items.createPage("grp_a", "Plan", null);
    const brand = designs.createSystem("grp_a", { name: "Brand" }, person);
    items.move(brand.id, plan.id);
    const inner = items.createPage("grp_a", "Inner", null, "", brand.id);
    expect(() => items.move(brand.id, brand.id)).toThrow(/cannot go inside itself/);
    expect(() => items.move(brand.id, inner.id)).toThrow(/cannot go inside itself or inside a page or design system that is inside it/);
    expect(() => items.movePage(plan.id, inner.id)).toThrow(/cannot go inside itself/);
    expect(() => items.movePage(plan.id, brand.id)).toThrow(/cannot go inside itself/);
    expect(entry(items, "grp_a", brand.id).parentId).toBe(plan.id);
  });
});

describe("a design system is never read as a page", () => {
  it("is refused by every page read and change, and left out of page lists, knowledge lines and the briefing", () => {
    const { items, designs } = fresh();
    const brand = designs.createSystem("grp_a", { name: "Use when brand" }, person);
    items.createPage("grp_a", "Rules", null, "Use when: writing anything.\n\nBe kind.");
    expect(() => items.get(brand.id)).toThrow(/nothing with the id/);
    expect(() => items.readPage("grp_a", brand.id)).toThrow(/nothing/);
    expect(() => items.readPage("grp_a", "Use when brand")).toThrow(/nothing called/);
    expect(() => items.writePage("grp_a", brand.id, "Hello", "alice")).toThrow(/nothing/);
    expect(() => items.versions(brand.id)).toThrow(/nothing with the id/);
    expect(() => items.setEmoji(brand.id, "📘")).toThrow(/nothing with the id/);
    expect(() => items.saveFromDashboard(brand.id, { markdown: "x", blocks: null }, 1)).toThrow(/nothing with the id/);
    expect(() => items.seen(brand.id)).toThrow(/nothing with the id/);
    expect(() => items.undelete(brand.id)).toThrow(/nothing with the id/);
    expect(items.pageVersionOf("grp_a", brand.id)).toBeNull();
    expect(items.summaries("grp_a").map((each) => each.name)).toEqual(["Rules"]);
    expect(items.summaryOne(brand.id)).toBeNull();
    const knowledge = items.knowledgePages("grp_a");
    expect(knowledge.map((each) => each.name)).toEqual(["Rules"]);
    expect(knowledgeLines(knowledge).join("\n")).not.toContain("Use when brand");
  });
});

describe("the Deleted list for design systems", () => {
  it("takes a deleted design system with the pages inside it, refuses it everywhere, and brings it back to its place", async () => {
    const { store, items, designs } = fresh();
    const plan = items.createPage("grp_a", "Plan", null);
    const brand = designs.createSystem("grp_a", { name: "Brand" }, person);
    designs.saveEntry("grp_a", brand.id, "components", { name: "Button", data: { html: "<button>Go</button>", description: "The main button." } }, person);
    const comment = designs.comment("grp_a", brand.id, { target: "section:colours", text: "Warmer?" }, person);
    const later = items.createPage("grp_a", "Later", null, "", plan.id);
    items.move(brand.id, plan.id, undefined, later.id);
    const inner = items.createPage("grp_a", "Inner", null, "", brand.id);
    const button = designs.findEntry("grp_a", brand.id, "Button");

    expect(designs.deleteSystem("grp_a", brand.id)).toEqual({ inside: 1 });
    const deleted = items.deletedPages("grp_a");
    expect(deleted.map((each: DeletedPage) => [each.name, each.kind, each.rootId, each.pagesInside])).toEqual([
      ["Brand", "design_system", brand.id, 1],
      ["Inner", "page", brand.id, 0],
    ]);
    expect(deleted[0]!.wasInside).toEqual({ id: plan.id, name: "Plan" });
    expect(items.artifacts("grp_a").map((each) => each.name)).toEqual(["Later", "Plan"]);
    expect(designs.systems("grp_a")).toEqual([]);
    // Its content stays until it is removed for good.
    expect(store.designSystemEntries("grp_a", brand.id)).toHaveLength(1);

    // Every way in refuses it, with words that name the Deleted list.
    expect(() => designs.view("grp_a", brand.id)).toThrow(/is in the Deleted list/);
    expect(() => designs.findSystem("grp_a", "Brand")).toThrow(/is in the Deleted list/);
    expect(() => designs.forAgent("grp_a", { system: brand.id })).toThrow(/"Brand".*is in the Deleted list/);
    expect(() => designs.forAgent("grp_a", { system: "Brand" })).toThrow(/is in the Deleted list/);
    expect(() => designs.writeForAgent("grp_a", "alice", { system: "Brand", section: "colours", notes: "x" })).toThrow(/is in the Deleted list/);
    // Not made again under its name either.
    expect(() => designs.writeForAgent("grp_a", "alice", { system: "Brand", create: true, section: "colours", notes: "x" })).toThrow(/is in the Deleted list/);
    expect(() => designs.commentForAgent("grp_a", "alice", { system: brand.id, section: "colours", text: "Hi" })).toThrow(/is in the Deleted list/);
    expect(() => designs.commentForAgent("grp_a", "alice", { reply_to: comment.id, text: "Done", close: true })).toThrow(/is in the Deleted list/);
    await expect(designs.frameHtml("grp_a", brand.id, button.id, undefined)).rejects.toThrow(/is in the Deleted list/);
    expect(() => designs.saveEntry("grp_a", brand.id, "colours", { name: "Ink", data: { light: "#000" } }, person)).toThrow(/is in the Deleted list/);
    expect(() => items.move(brand.id, null)).toThrow(/is in the Deleted list/);
    // With no live design system, reading without a name says there is none.
    expect(designs.forAgent("grp_a", {})).toMatchObject({ designSystems: [] });

    // Brought back, with the page inside it, to where it sat: inside Plan, before Later.
    expect(items.bringBack(brand.id)).toEqual({ id: brand.id, kind: "design_system", inside: 1 });
    expect(order(items, "grp_a", plan.id)).toEqual(["Brand", "Later"]);
    expect(order(items, "grp_a", brand.id)).toEqual(["Inner"]);
    expect(designs.view("grp_a", brand.id).entries.map((each) => each.name)).toEqual(["Button"]);
    expect(items.deletedPages("grp_a")).toEqual([]);
  });

  it("removes a design system for good with its sections, entries and comments, and the pages that went with it", () => {
    const { store, items, designs } = fresh();
    const brand = designs.createSystem("grp_a", { name: "Brand" }, person);
    designs.saveSection("grp_a", brand.id, "overview", { data: { summary: "Warm." } }, person);
    designs.saveEntry("grp_a", brand.id, "colours", { name: "Ink", data: { light: "#000" } }, person);
    designs.comment("grp_a", brand.id, { target: "section:colours", text: "Warmer?" }, person);
    const inner = items.createPage("grp_a", "Inner", null, "Text.", brand.id);
    designs.deleteSystem("grp_a", brand.id);
    expect(() => items.removeForGood(inner.id)).toThrow(/not a page in the Deleted list/);
    expect(items.removeForGood(brand.id)).toEqual({ removed: 2 });
    expect(store.getItem(brand.id)).toBeUndefined();
    expect(store.getItem(inner.id)).toBeUndefined();
    expect(store.designSystems("grp_a", true)).toEqual([]);
    expect(store.designSystemSections("grp_a", brand.id)).toEqual([]);
    expect(store.designSystemEntries("grp_a", brand.id)).toEqual([]);
    expect(store.designSystemComments("grp_a", brand.id)).toEqual([]);
    expect(items.deletedPages("grp_a")).toEqual([]);
  });

  it("takes a design system along when the page it sits inside is deleted, and removes it for good with that page", () => {
    const { store, items, designs } = fresh();
    const plan = items.createPage("grp_a", "Plan", null);
    const brand = designs.createSystem("grp_a", { name: "Brand" }, person);
    designs.saveEntry("grp_a", brand.id, "colours", { name: "Ink", data: { light: "#000" } }, person);
    items.move(brand.id, plan.id);
    expect(items.remove(plan.id)).toEqual({ inside: 1 });
    expect(designs.systems("grp_a")).toEqual([]);
    expect(() => designs.view("grp_a", brand.id)).toThrow(/is in the Deleted list/);
    // Brought back by itself, it goes to the top level, as a page that went with another does.
    items.bringBack(brand.id);
    expect(entry(items, "grp_a", brand.id).parentId).toBeNull();
    items.bringBack(plan.id);
    items.move(brand.id, plan.id);
    items.remove(plan.id);
    items.removeForGood(plan.id);
    expect(store.getItem(brand.id)).toBeUndefined();
    expect(store.designSystems("grp_a", true)).toEqual([]);
    expect(store.designSystemEntries("grp_a", brand.id)).toEqual([]);
  });

  it("counts only live design systems towards the limit of 50, and refuses to bring one back past it", () => {
    const { items, designs } = fresh();
    const brand = designs.createSystem("grp_a", { name: "Brand" }, person);
    designs.deleteSystem("grp_a", brand.id);
    const made: string[] = [];
    for (let index = 0; index < 50; index++) made.push(designs.createSystem("grp_a", { name: `System ${index}` }, person).id);
    expect(() => designs.createSystem("grp_a", { name: "One more" }, person)).toThrow(/at most 50 design systems/);
    expect(() => items.bringBack(brand.id)).toThrow(/at most 50 design systems, and this one holds 50/);
    designs.deleteSystem("grp_a", made[0]!);
    expect(items.bringBack(brand.id).kind).toBe("design_system");
    expect(designs.systems("grp_a")).toHaveLength(50);
  });

  it("gives one brought back a free name when a live one took its name", () => {
    const { store, items, designs } = fresh();
    const brand = designs.createSystem("grp_a", { name: "Brand" }, person);
    designs.deleteSystem("grp_a", brand.id);
    designs.createSystem("grp_a", { name: "brand" }, person);
    items.bringBack(brand.id);
    expect(store.getItem(brand.id)?.name).toBe("Brand 2");
    expect(designs.findSystem("grp_a", brand.id).name).toBe("Brand 2");
  });
});

describe("search finds design systems", () => {
  it("by a component's name and by the Overview's summary, with its kind and address, and not once deleted", () => {
    const { items, designs } = fresh();
    items.createPage("grp_a", "Plan", null, "Nothing about it here.");
    const brand = designs.createSystem("grp_a", { name: "Brand" }, person);
    designs.saveSection("grp_a", brand.id, "overview", { data: { summary: "The look of the bakery's website." } }, person);
    designs.saveSection("grp_a", brand.id, "voice", { notes: "Speak plainly to hungry people." }, person);
    designs.saveEntry("grp_a", brand.id, "components", { name: "Carousel", data: { html: "<div></div>", description: "Swipes through photos." } }, person);
    designs.saveEntry("grp_a", brand.id, "colours", { name: "Crust brown", data: { light: "#8a5a2b", usage: "Headings." } }, person);
    designs.saveEntry("grp_a", brand.id, "mockups", { name: "Order screen", data: { html: "<main></main>", description: "Where a customer orders a cake." } }, person);

    const byComponent = items.searchPages("grp_a", "carousel").found;
    expect(byComponent).toHaveLength(1);
    expect(byComponent[0]).toMatchObject({ id: brand.id, name: "Brand", kind: "design_system", open: openAddress("grp_a", brand.id) });
    expect(byComponent[0]!.lines[0]).toMatchObject({ section: "Components", text: expect.stringContaining("Carousel") });
    expect(items.searchPages("grp_a", "bakery").found[0]).toMatchObject({ id: brand.id, lines: [{ section: "Overview" }] });
    expect(items.searchPages("grp_a", "crust").found[0]?.id).toBe(brand.id);
    expect(items.searchPages("grp_a", "cake").found[0]?.id).toBe(brand.id);
    expect(items.searchPages("grp_a", "hungry").found[0]?.id).toBe(brand.id);
    expect(items.searchPages("grp_a", "nothing").found.map((each) => each.kind)).toEqual([undefined]);
    designs.deleteSystem("grp_a", brand.id);
    expect(items.searchPages("grp_a", "carousel").found).toEqual([]);
  });
});

describe("design systems through the daemon", () => {
  let home: string;
  let client: Client;
  let launch: GroupView;
  let agent: AgentView;
  let server: { url: string; headers: { name: string; value: string }[] };

  async function tool(name: string, args: Record<string, unknown>): Promise<{ data?: Record<string, unknown> & unknown; error?: string }> {
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result;
    const text = result.content[0].text as string;
    if (result.isError) return { error: text };
    return { data: JSON.parse(text.split("\n\n---")[0]!) };
  }

  const group = async () => (await client.call<GroupView[]>("GET", "/api/groups")).find((each) => each.id === launch.id)!;

  beforeAll(async () => {
    home = tempHome();
    client = new Client(await startDaemon({ home, port: 0 }));
    launch = await client.call("POST", "/api/groups", { name: "launch" });
    agent = await client.createAgent({ name: "alice", groupId: launch.id });
    const session = await client.newSession(agent.id);
    const servers = JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
    server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("lists a design system in the workspace's view with its kind, parent and place, and moves, renames and deletes it by its item routes", async () => {
    const plan = await client.call<{ id: string }>("POST", `/api/groups/${launch.id}/items`, { kind: "page", name: "Plan" });
    const brand = await client.call<{ id: string }>("POST", `/api/groups/${launch.id}/design-systems`, { name: "Brand" });
    let listed = (await group()).items.find((each) => each.id === brand.id);
    expect(listed).toMatchObject({ kind: "design_system", name: "Brand", parentId: null, position: 1, emoji: null });

    await client.call("PATCH", `/api/items/${brand.id}`, { parentId: plan.id });
    await client.call("PATCH", `/api/items/${brand.id}`, { name: "Bakery brand" });
    listed = (await group()).items.find((each) => each.id === brand.id);
    expect(listed).toMatchObject({ kind: "design_system", name: "Bakery brand", parentId: plan.id, position: 0, path: "Plan/Bakery brand" });
    await expect(client.call("PATCH", `/api/items/${brand.id}`, { emoji: "📘" })).rejects.toMatchObject({ status: 400 });
    await expect(client.call("GET", `/api/items/${brand.id}`)).rejects.toMatchObject({ status: 404 });
    // The library the Design System shows today still lists it, under its new name.
    expect((await client.call<{ systems: { id: string; name: string }[] }>("GET", `/api/groups/${launch.id}/design-systems`)).systems).toEqual([
      expect.objectContaining({ id: brand.id, name: "Bakery brand" }),
    ]);

    await expect(client.call("GET", `/api/items/${brand.id}/export?format=docx`)).rejects.toMatchObject({ status: 404 });
    // A page inside the design system is still a page everywhere.
    const inner = await client.call<{ id: string }>("POST", `/api/groups/${launch.id}/items`, { kind: "page", name: "Inner", parentId: brand.id });
    expect((await group()).items.find((each) => each.id === inner.id)).toMatchObject({ kind: "page", parentId: brand.id, path: "Plan/Bakery brand/Inner" });

    // The agent's page tools see pages only, and refuse the design system by its id and by its name.
    const pages = (await tool("list_items", { deleted: true })).data as unknown as { id: string; kind: string; inside: string | null }[];
    expect(pages.map((each) => [each.id, each.kind])).toEqual([
      [inner.id, "page"],
      [plan.id, "page"],
    ]);
    expect(pages.find((each) => each.id === inner.id)?.inside).toBe(brand.id);
    for (const named of [brand.id, "Bakery brand"]) {
      expect((await tool("read_page", { page: named })).error).toMatch(/nothing/);
      expect((await tool("export_page", { page: named, format: "docx" })).error).toMatch(/nothing/);
      expect((await tool("delete_item", { item: named })).error).toMatch(/nothing/);
      expect((await tool("rename_item", { item: named, name: "Renamed" })).error).toMatch(/nothing/);
      expect((await tool("write_page", { page: named, markdown: "Hello" })).error).toMatch(/nothing/);
    }
    // The workspace's export holds the pages only, the one inside the design system too.
    expect(
      client.daemon.manager.workspaces
        .exportSource(launch.id)
        .pages.map((each) => each.path)
        .sort(),
    ).toEqual(["Plan", "Plan/Bakery brand/Inner"]);
    await client.call("DELETE", `/api/items/${inner.id}`);
    await client.call("DELETE", `/api/items/${inner.id}/for-good`);

    // Deleted from the Design System, it goes to the Deleted list; brought back and removed for good by the item routes.
    await client.call("DELETE", `/api/groups/${launch.id}/design-systems/${brand.id}`);
    let view = await group();
    expect(view.items.some((each) => each.id === brand.id)).toBe(false);
    expect(view.deletedPages.find((each) => each.id === brand.id)).toMatchObject({ kind: "design_system", wasInside: { id: plan.id, name: "Plan" } });
    expect((await tool("list_items", { deleted: true })).data).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: brand.id })]));
    expect((await tool("read_design_system", { system: brand.id })).error).toMatch(/is in the Deleted list/);
    expect((await tool("write_design_system", { system: brand.id, section: "colours", notes: "x" })).error).toMatch(/is in the Deleted list/);
    await client.call("POST", `/api/items/${brand.id}/undelete`);
    expect((await group()).items.find((each) => each.id === brand.id)).toMatchObject({ parentId: plan.id });
    await client.call("DELETE", `/api/items/${brand.id}`);
    await client.call("DELETE", `/api/items/${brand.id}/for-good`);
    view = await group();
    expect(view.deletedPages).toEqual([]);
    expect((await client.call<{ systems: unknown[] }>("GET", `/api/groups/${launch.id}/design-systems`)).systems).toEqual([]);
  });

  it("finds a design system with search_pages and the command bar's search, saying it is one", async () => {
    const made = await tool("write_design_system", {
      system: "Shop look",
      create: true,
      section: "components",
      items: [{ name: "Price tag", description: "Shows what a cake costs.", html: "<span>£3</span>" }],
    });
    const systemId = (made.data as { system: { id: string } }).system.id;
    const found = (await tool("search_pages", { words: "price tag" })).data as { pages: Record<string, unknown>[]; message: string };
    expect(found.pages[0]).toMatchObject({ id: systemId, name: "Shop look", kind: "design system", open: expect.stringContaining(`/design-system/${systemId}`) });
    expect(found.message).toContain("read_design_system");
    const hits = await client.call<{ pages: { id: string; kind?: string }[] }>("GET", `/api/groups/${launch.id}/pages/search?words=price`);
    expect(hits.pages).toEqual([expect.objectContaining({ id: systemId, kind: "design_system" })]);
  });
});
