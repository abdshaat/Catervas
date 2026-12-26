import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { WorkspaceItems } from "../src/items.js";
import { Store } from "../src/store.js";
import { REMOVED_TOOLS, WORKSPACE_TEXT } from "../src/workspace-mcp.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Connected pages, stage 2a (2026-11-18): there are only pages. Pages sit inside pages, never in folders, have an
 * emoji, and are reached by agents through the page tools.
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

  async rpc(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: this.authorization },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.next++, method, params }),
    });
    const body = await response.json();
    if (body.error) throw new Error(body.error.message);
    return body.result;
  }

  /** Call a tool; a refusal comes back as `{ error }`. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const result = await this.rpc("tools/call", { name, arguments: args });
    const text = result.content[0].text as string;
    return result.isError ? { error: text } : JSON.parse(text);
  }
}

let client: Client;
let group: GroupView;
let mcp: Mcp;
let trusted: Mcp;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "tree" });
  // A workspace holds one agent that the person talks to, ada; tess only runs jobs.
  const tess = await client.jobsAgent({ name: "tess", groupId: group.id, approvals: "auto-all" });
  mcp = await Mcp.of(client, await client.createAgent({ name: "ada", groupId: group.id }));
  trusted = await Mcp.of(client, tess);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

const revisionOf = async (id: string) => ((await mcp.call("read_page", { page: id })) as { revision: number }).revision;
const versionOf = async (id: string) => ((await mcp.call("read_page", { page: id })) as { version: number }).version;
const markdownOf = async (id: string) => ((await mcp.call("read_page", { page: id })) as { markdown: string }).markdown;

describe("pages inside pages, through the agents' tools", () => {
  it("makes a page inside another, which read_page lists on a line of its own under the parent's text", async () => {
    const board = await mcp.call("create_page", { name: "Board", markdown: "# Board\n\nWhat the board decided." });
    const design = await mcp.call("create_page", { name: "Design", markdown: "Screens.", inside: "Board", emoji: "🎨" });
    expect(design).toMatchObject({ name: "Design", emoji: "🎨", inside: board.id, path: "Board/Design", version: 1 });
    expect(design.id).toMatch(/^page_/);
    expect(await markdownOf(board.id)).toBe("# Board\n\nWhat the board decided.\n\n↳ Design");
    const read = await mcp.call("read_page", { page: "Board/Design" });
    expect(read).toMatchObject({ id: design.id, emoji: "🎨", inside: board.id, path: "Board/Design", version: 1, markdown: "Screens." });
    // list_items gives each page its emoji and the page it is inside, and no folder.
    const listed = (await mcp.call("list_items")) as Record<string, unknown>[];
    const entry = listed.find((each) => each.id === design.id)!;
    expect(entry).toMatchObject({ kind: "page", emoji: "🎨", inside: board.id, path: "Board/Design" });
    expect(entry).not.toHaveProperty("folder");
  });

  it("reads a page whose id comes with invisible characters, a version 0 and an empty section, as a Cato agent sent them", async () => {
    const page = await mcp.call("create_page", { name: "Invisible", markdown: "Seen." });
    const read = await mcp.call("read_page", { page: `${page.id} \u200b\u200b`, version: 0, section: "", whole: true });
    expect(read).toMatchObject({ id: page.id, version: 1, markdown: "Seen." });
    expect(await mcp.call("read_page", { page: "\ufeffInvisible\u2060 " })).toMatchObject({ id: page.id });
    expect(await mcp.call("read_page", { page: page.id, version: -1 })).toEqual({ error: "A version is a whole number from 1." });
  });

  it("keeps the pages inside whatever a rewrite says, and leaves their lines out of the text", async () => {
    const parent = await mcp.call("create_page", { name: "Plan", markdown: "First.\n\nSecond." });
    const inner = await mcp.call("create_page", { name: "Costs", inside: parent.id });
    await mcp.call("write_page", { page: parent.id, markdown: "Rewritten.\n\nAgain." });
    expect(await markdownOf(parent.id)).toBe("Rewritten.\n\nAgain.\n\n↳ Costs");
    expect((await mcp.call("read_page", { page: inner.id })).inside).toBe(parent.id);
    // A line for a page inside is not text: written anywhere, in today's form or as it was written until 18 December
    // 2026, by name or by id, it is left out, and the page inside stays where it is.
    for (const line of ["↳ Costs", "↳ [[Costs]]", `↳ [[${inner.id}]]`, `↳ ${inner.id}`]) {
      const written = await mcp.call("write_page", { page: parent.id, markdown: `${line}\n\nRewritten.\n\nAgain.` });
      expect(written.error, line).toBeUndefined();
      expect(await markdownOf(parent.id), line).toBe("Rewritten.\n\nAgain.\n\n↳ Costs");
    }
    // edit_page works on what read_page gives, and the line stays out of the text.
    await mcp.call("edit_page", { page: parent.id, find: "Again.", replace: "Again, edited." });
    expect(await markdownOf(parent.id)).toBe("Rewritten.\n\nAgain, edited.\n\n↳ Costs");
    await mcp.call("append_to_page", { page: parent.id, markdown: "Last." });
    expect(await markdownOf(parent.id)).toBe("Rewritten.\n\nAgain, edited.\n\nLast.\n\n↳ Costs");
    const stored = await client.call<{ content: { markdown: string; blocks: { type: string }[] } }>("GET", `/api/items/${parent.id}`);
    expect(stored.content.markdown).toBe("Rewritten.\n\nAgain, edited.\n\nLast.");
    expect(stored.content.blocks.map((block) => block.type)).toEqual(["paragraph", "paragraph", "paragraph"]);
    // A line in a block of code is code, and is kept.
    await mcp.call("write_page", { page: parent.id, markdown: "```\n↳ Costs\n```" });
    expect(await markdownOf(parent.id)).toBe("```\n↳ Costs\n```\n\n↳ Costs");
  });

  it("keeps a line for a page that is not inside as text, and refuses nothing", async () => {
    const parent = await mcp.call("create_page", { name: "Lonely" });
    await mcp.call("create_page", { name: "Elsewhere" });
    const written = await mcp.call("write_page", { page: parent.id, markdown: "Text.\n\n↳ [[Elsewhere]]" });
    expect(written.error).toBeUndefined();
    expect(await markdownOf(parent.id)).toBe("Text.\n\n↳ Elsewhere");
    expect((await mcp.call("read_page", { page: "Elsewhere" })).inside).toBeNull();
    const made = await mcp.call("create_page", { name: "New", markdown: "↳ [[Elsewhere]]" });
    expect(made.error).toBeUndefined();
    expect(await markdownOf(made.id)).toBe("↳ Elsewhere");
  });

  it("lists two pages inside of one name with their ids, and leaves both lines out when they come back", async () => {
    const parent = await mcp.call("create_page", { name: "Twins" });
    const one = await mcp.call("create_page", { name: "Notes", inside: parent.id });
    const two = await mcp.call("create_page", { name: "Notes", inside: parent.id });
    const read = await markdownOf(parent.id);
    expect(read).toBe(`↳ Notes (${one.id})\n↳ Notes (${two.id})`);
    await mcp.call("write_page", { page: parent.id, markdown: `Intro.\n\n${read}` });
    expect(await markdownOf(parent.id)).toBe(`Intro.\n\n${read}`);
    expect((await mcp.call("write_page", { page: parent.id, markdown: "↳ Notes" })).error).toBeUndefined();
    expect(await markdownOf(parent.id)).toBe(read);
    // Both are found by their path only together, so the choices are given with their paths and ids.
    const ambiguous = (await mcp.call("read_page", { page: "Twins/Notes" })).error as string;
    expect(ambiguous).toContain(`"Twins/Notes" (${one.id})`);
    expect(ambiguous).toContain(`"Twins/Notes" (${two.id})`);
  });

  it("moves a page to another parent and to the top level, and never inside itself or its own inner page", async () => {
    const a = await mcp.call("create_page", { name: "Alpha" });
    const b = await mcp.call("create_page", { name: "Beta", inside: a.id });
    const c = await mcp.call("create_page", { name: "Gamma", inside: b.id });
    const other = await mcp.call("create_page", { name: "Other" });
    expect((await mcp.call("read_page", { page: "Alpha/Beta/Gamma" })).id).toBe(c.id);

    expect((await mcp.call("move_page", { page: a.id, inside: a.id })).error).toMatch(/cannot go inside itself or inside a page or design system that is inside it/);
    expect((await mcp.call("move_page", { page: a.id, inside: c.id })).error).toMatch(/cannot go inside itself/);

    // Beta moves with Gamma inside it.
    expect(await mcp.call("move_page", { page: "Alpha/Beta", inside: "Other" })).toMatchObject({ id: b.id, inside: other.id, path: "Other/Beta" });
    expect((await mcp.call("read_page", { page: c.id })).path).toBe("Other/Beta/Gamma");
    expect(await markdownOf(a.id)).toBe("");
    expect(await markdownOf(other.id)).toBe("↳ Beta");

    expect(await mcp.call("move_page", { page: b.id })).toMatchObject({ inside: null, path: "Beta" });
    expect(await markdownOf(other.id)).toBe("");
    // move_item left Catervas with folders, and an agent that still reaches for it is sent to move_page.
    expect((await mcp.call("move_item", { item: b.id, folder: "" })).error).toMatch(/move_page/);
  });

  it("files, moves and removes inner pages without a new version of the parent or a change to its revision", async () => {
    const parent = await mcp.call("create_page", { name: "Busy", markdown: "Being typed in." });
    const before = { revision: await revisionOf(parent.id), version: await versionOf(parent.id) };
    const inner = await mcp.call("create_page", { name: "Filed", inside: parent.id });
    const elsewhere = await mcp.call("create_page", { name: "Moved in" });
    await mcp.call("move_page", { page: elsewhere.id, inside: parent.id });
    await mcp.call("move_page", { page: inner.id });
    expect({ revision: await revisionOf(parent.id), version: await versionOf(parent.id) }).toEqual(before);
    expect(await markdownOf(parent.id)).toBe("Being typed in.\n\n↳ Moved in");
    // So the owner, who read the parent before, can still save; the inner page is kept where it was.
    const opened = await client.call<{ revision: number; content: { blocks: { type: string }[] } }>("GET", `/api/items/${parent.id}`);
    const typed = [{ type: "paragraph", content: [{ type: "text", text: "Being typed in, still.", styles: {} }] }];
    await client.call("PUT", `/api/items/${parent.id}/content`, { content: { markdown: "", blocks: typed }, revision: opened.revision });
    expect(await markdownOf(parent.id)).toBe("Being typed in, still.\n\n↳ Moved in");
    // A change to the parent's own text is a version, as before.
    expect(await versionOf(parent.id)).toBe(before.version + 1);
  });

  it("deletes a page with the pages inside it, and says how many", async () => {
    const top = await trusted.call("create_page", { name: "Old project" });
    const holder = await trusted.call("create_page", { name: "Holder" });
    const middle = await trusted.call("create_page", { name: "Old middle", inside: top.id });
    await trusted.call("create_page", { name: "Old leaf", inside: middle.id });
    await trusted.call("move_page", { page: top.id, inside: holder.id });
    const deleted = await trusted.call("delete_item", { item: top.id });
    expect(deleted).toMatchObject({ deleted: true, pagesInside: 2 });
    expect(deleted.message).toBe('The page "Old project" was put in the Deleted list, with the 2 pages inside it. undelete_page brings it back.');
    const names = ((await trusted.call("list_items")) as { name: string }[]).map((each) => each.name);
    expect(names).not.toContain("Old middle");
    expect(names).not.toContain("Old leaf");
    // It is no longer listed under the page it sat in.
    expect(await markdownOf(holder.id)).toBe("");
  });
});

describe("a page's emoji", () => {
  it("accepts exactly one emoji, refuses anything else, and makes a version", async () => {
    const page = await mcp.call("create_page", { name: "Emoji page" });
    const set = await mcp.call("set_page_emoji", { page: page.id, emoji: "📘" });
    expect(set).toMatchObject({ emoji: "📘", version: 2 });
    for (const emoji of ["🇳🇴", "1️⃣", "👩🏽‍💻"]) expect((await mcp.call("set_page_emoji", { page: page.id, emoji })).emoji).toBe(emoji);
    expect((await mcp.call("set_page_emoji", { page: page.id, emoji: "ab" })).error).toMatch(/more than one thing.*exactly one emoji/);
    expect((await mcp.call("set_page_emoji", { page: page.id, emoji: "📘📗" })).error).toMatch(/exactly one emoji/);
    expect((await mcp.call("set_page_emoji", { page: page.id, emoji: "a" })).error).toMatch(/is not an emoji/);
    expect((await mcp.call("create_page", { name: "Bad", emoji: "xy" })).error).toMatch(/exactly one emoji/);
    const cleared = await mcp.call("set_page_emoji", { page: page.id, emoji: "" });
    expect(cleared.emoji).toBeNull();
    // The first, then 📘, three more, and the one removing it: six versions, each holding its emoji.
    expect(cleared.version).toBe(6);
  });
});

describe("the agents' tools, as the requirements name them", () => {
  it("offers the page tools, and answers each old name with the one to use", async () => {
    const names = ((await mcp.rpc("tools/list")).tools as { name: string }[]).map((tool) => tool.name);
    for (const name of ["create_page", "read_page", "write_page", "edit_page", "append_to_page", "move_page", "set_page_emoji"]) {
      expect(names).toContain(name);
    }
    const old = ["create_document", "read_document", "write_document", "edit_document", "append_to_document", "add_page", "change_page", "delete_page"];
    // Email left Catervas on 16 December 2026 (owner: "Catervas agents will not be able to read or write emails"):
    // the tools of the Outlook mailbox and of the workspace's own domains are offered nowhere, and each old name
    // is answered with why.
    const email = ["list_email_folders", "list_emails", "read_email", "write_email", "reply_to_email", "change_email_draft", "delete_email_draft", "send_email", "list_domain_aliases", "list_domain_emails", "read_domain_email"];
    // Visibility's tools left with it on 13 December 2026.
    const visibilityLeft = ["read_visibility", "save_visibility_draft", "change_visibility_settings", "ask_ai_assistants", "read_visibility_answers", "choose_visibility_fix", "start_visibility_draft", "add_visibility_fix", "publish_visibility_draft", "create_visibility_job", "give_job_to_visibility"];
    // The tools of slides and creatives left with them on 13 December 2026.
    const designsLeft = ["create_design", "read_design", "add_slide", "change_slide", "delete_slide", "add_pieces", "change_pieces", "delete_pieces", "add_picture"];
    // Spreadsheets, folders and whiteboards left Catervas, and their tools went with them (tested in
    // sheets-folders-whiteboards-left.test.ts).
    const sheetsLeft = ["create_spreadsheet", "read_table", "add_records", "update_records", "delete_records", "add_field", "change_field", "add_table"];
    const foldersLeft = ["list_folders", "create_folder", "rename_folder", "move_folder", "delete_folder", "move_item"];
    const whiteboardsLeft = ["list_whiteboards", "read_whiteboard", "create_whiteboard", "rename_whiteboard", "draw_diagram", "redraw_diagram", "remove_diagram"];
    // Links between pages left Catervas on 18 December 2026, and the tool that listed them went with them.
    const linksLeft = ["read_page_connections"];
    // Catervas's own connectors left on 25 December 2026, and the tool that asked for a sign-in to one went with them.
    const connectorsLeft = ["ask_to_sign_in"];
    // The board, its cards and epics, and the software factory left Catervas with threads (owner, 19 December 2026).
    const boardLeft = [
      "create_board_card", "change_board_card", "move_board_card", "comment_on_board_card", "read_board_card", "read_task_board", "create_board_column",
      "create_epic", "read_epic", "finish_task", "read_card_handover", "write_card_handover", "read_acceptance_checks", "mark_acceptance_check",
      "judge_change", "open_pull_request", "report_blocker",
    ];
    const factoryLeft = [
      "get_run_context", "get_run_status", "record_evidence", "deliver_run", "start_repair", "finish_repair", "record_repair_evidence",
      "start_improvement", "finish_improvement", "record_improvement_evidence", "start_deployment", "verify_deployment", "start_recovery",
    ];
    expect(Object.keys(REMOVED_TOOLS).sort()).toEqual([...old, ...email, ...visibilityLeft, ...designsLeft, ...sheetsLeft, ...foldersLeft, ...whiteboardsLeft, ...linksLeft, ...connectorsLeft, ...boardLeft, ...factoryLeft].sort());
    for (const name of boardLeft) {
      expect(names).not.toContain(name);
      const answer = (await mcp.call(name, {})).error;
      expect(answer, name).toMatch(/The board, its cards and epics left Catervas/);
      expect(answer, name).toMatch(/add_request/);
    }
    for (const name of factoryLeft) {
      expect(names).not.toContain(name);
      expect((await mcp.call(name, {})).error, name).toMatch(/The software factory left Catervas/);
    }
    for (const name of linksLeft) {
      expect(names).not.toContain(name);
      const answer = (await mcp.call(name, { page: "Board" })).error;
      expect(answer, name).toMatch(/Links between pages left Catervas/);
      expect(answer, name).toMatch(/every page stands alone/);
      expect(answer, name).toMatch(/search_pages or list_items/);
    }
    for (const name of designsLeft) {
      expect(names).not.toContain(name);
      const answer = (await mcp.call(name, {})).error;
      expect(answer, name).toMatch(/Slides and creatives left Catervas/);
      expect(answer, name).toMatch(/pptx skill/);
      expect(answer, name).toMatch(/give_file/);
    }
    for (const name of visibilityLeft) {
      expect(names).not.toContain(name);
      expect((await mcp.call(name, {})).error, name).toMatch(/Visibility left Catervas/);
    }
    // The workspace's own calendar left Catervas on 13 December 2026, and its tool names went with it.
    for (const name of ["list_calendar_events", "create_calendar_event", "change_calendar_event", "delete_calendar_event"]) {
      expect(names).not.toContain(name);
      expect(REMOVED_TOOLS[name]).toBeUndefined();
    }
    for (const name of email) {
      expect(names).not.toContain(name);
      const answer = (await mcp.call(name, {})).error;
      expect(answer, name).toMatch(/Email left Catervas/);
      expect(answer, name).toMatch(/do not read, write or send email/);
    }
    for (const name of old) {
      expect(names).not.toContain(name);
      const answer = await mcp.call(name, {});
      expect(answer.error, name).toMatch(new RegExp(`^The tool ${name} no longer exists\\. (Use (create|read|write|edit|append_to)_page|To (make|change|delete) a page)`));
    }
    // An agent that means a page and reaches for an old page name is told the page tool.
    expect((await mcp.call("add_page", {})).error).toMatch(/To make a page, use create_page\./);
    expect((await mcp.call("change_page", {})).error).toMatch(/To change a page, use edit_page or write_page/);
    expect((await mcp.call("delete_page", {})).error).toMatch(/To delete a page, use delete_item: the page goes to the Deleted list, and undelete_page brings it back\./);
    // Stage 4 added these.
    for (const later of ["list_page_versions", "restore_page_version", "undelete_page"]) expect(names).toContain(later);
  });

  it("never says document, never says block, gives page only to page tools, and version only for pages", async () => {
    const known = WORKSPACE_TEXT.tools() as readonly { name: string; description: string; inputSchema: unknown }[];
    // The workspace's agent is served the goal's tools too (owner, 26 November 2026), so their words are checked as well.
    const tools = (await mcp.rpc("tools/list")).tools as { name: string; description: string; inputSchema: unknown }[];
    expect(tools.map((tool) => tool.name).sort()).toEqual(known.map((tool) => tool.name).sort());
    expect(known.map((tool) => tool.name)).toEqual(expect.arrayContaining(["read_goal", "report_goal"]));
    const instructions = WORKSPACE_TEXT.instructions();
    const initialized = await mcp.rpc("initialize", { protocolVersion: "2025-06-18" });
    expect(initialized.instructions).toBe(instructions);
    // Since the plan "Artifacts" (owner, 19 December 2026) pages and design systems are artifacts, and a page is an
    // artifact of the kind "document": the nine artifact tools and the instructions that teach them say so. No old
    // document tool is named, and every other tool still never says document.
    const artifactTools = ["list_artifacts", "create_artifact", "read_artifact", "edit_artifact", "rewrite_artifact", "rename_artifact", "move_artifact", "delete_artifact", "artifact_versions"];
    expect(instructions).toMatch(/Documents: make one with create_artifact/);
    expect(instructions).not.toMatch(/\b(create|read|write|edit|append_to)_document\b/);
    expect(instructions).not.toMatch(/\bblocks?\b/i);
    expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(artifactTools));
    for (const tool of tools) {
      const text = `${tool.name} ${tool.description} ${JSON.stringify(tool.inputSchema)}`;
      if (!artifactTools.includes(tool.name)) expect(text, tool.name).not.toMatch(/document/i);
      expect(text, tool.name).not.toMatch(/\bblocks?\b/i);
      // Every tool for pages has "page" in its name, and no other tool does.
      const forPages = /page/.test(tool.name);
      if (!forPages) expect(tool.name).not.toMatch(/page/);
      if (/version/i.test(text)) expect(tool.name, `${tool.name} speaks of versions`).toMatch(/page|rename_item|artifact|guide/);
    }
    const pageTools = tools.filter((tool) => tool.name.includes("page")).map((tool) => tool.name).sort();
    expect(pageTools).toEqual([
      "append_to_page",
      "create_page",
      "edit_page",
      "export_page",
      "list_page_versions",
      "move_page",
      "read_page",
      "restore_page_version",
      "search_pages",
      "set_page_emoji",
      "undelete_page",
      "write_page",
    ]);
  });

  it("refuses create_page with a folder, saying Catervas has no folders", async () => {
    expect((await mcp.call("create_page", { name: "Foldered", folder: "Somewhere" })).error).toMatch(/^Catervas has no folders/);
  });
});

describe("the changeover to pages", () => {
  const homes: string[] = [];
  afterEach(() => {
    for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
  });

  it("converts an old database's documents into pages at the top level, once, keeping their ids", () => {
    const home = tempHome();
    homes.push(home);
    const file = path.join(home, "catervas.db");
    const first = new Store(file);
    first.saveGroup({ id: "grp_old", ownerId: "local", name: "Old", connectors: [], skills: [], github: null } as never);
    first.insertFolder({ id: "fld_old", groupId: "grp_old", parentId: null, name: "Notes" }, "local");
    first.close();
    // A database from before stage 2: the step that renames the kind and makes page_parents has not run, and
    // a document saved before stage 1 is still kept as Markdown in a folder.
    const db = new Database(file);
    db.exec(`DROP TABLE page_parents`);
    // Back to before step 25, the step for pages inside pages. The steps after it, for the order of top-level
    // pages, for links between pages, for the Deleted list and what the owner has seen, for jobs kept on their
    // own and those that came later, only make tables and are left alone when they are there.
    db.pragma(`user_version = 24`);
    db.prepare(
      `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
       VALUES ('doc_old1', 'local', 'grp_old', 'fld_old', 'document', 'Minutes', ?, 3, 'alice', 1000, 2000)`,
    ).run(JSON.stringify({ markdown: "# Minutes\n\nWe met.", blocks: null }));
    db.close();

    const store = new Store(file);
    const items = new WorkspaceItems(store);
    const read = items.readPage("grp_old", "doc_old1");
    expect(read.markdown).toBe("# Minutes\n\nWe met.");
    expect(read.item).toMatchObject({ id: "doc_old1", kind: "page", parentId: null, path: "Minutes", emoji: null });
    expect(store.getItem("doc_old1")?.folderId).toBeNull();
    expect(read.version).toBe(1);
    // The changeover leaves folders alone; folders then left Catervas (owner, 18 December 2026), so the same start
    // deletes them.
    expect(store.listFolders("grp_old")).toEqual([]);
    store.close();

    // Opened again, nothing is converted again.
    fs.rmSync(`${file}.before-connected-pages`, { force: true });
    const again = new Store(file);
    expect(new WorkspaceItems(again).readPage("grp_old", "doc_old1").version).toBe(1);
    again.close();
    expect(fs.existsSync(`${file}.before-connected-pages`)).toBe(false);
  });

  it("moves pages converted at stage 1 out of their folders, and the spreadsheets and folders that left go", () => {
    const home = tempHome();
    homes.push(home);
    const file = path.join(home, "catervas.db");
    const first = new Store(file);
    first.saveGroup({ id: "grp_s1", ownerId: "local", name: "Stage one", connectors: [], skills: [], github: null } as never);
    first.insertFolder({ id: "fld_s1", groupId: "grp_s1", parentId: null, name: "Box" }, "local");
    const items = new WorkspaceItems(first);
    const page = items.createPage("grp_s1", "In a box", "alice", "Text.");
    // A spreadsheet, as Catervas kept them before they left it: written straight into the database.
    const sheet = first.insertItem(
      { id: "sht_s1", groupId: "grp_s1", folderId: "fld_s1", kind: "spreadsheet", name: "Sheet", content: JSON.stringify({ kind: "tables", tables: [] }), updatedBy: "alice" },
      "local",
    );
    first.close();
    // As stage 1 left it: a page stored as blocks, of the kind "document", in a folder.
    const db = new Database(file);
    db.prepare(`UPDATE workspace_items SET kind = 'document', folder_id = 'fld_s1' WHERE id = ?`).run(page.id);
    // Back to before stage 2, as above.
    db.pragma(`user_version = 24`);
    db.close();

    const store = new Store(file);
    const after = new WorkspaceItems(store);
    expect(after.get(page.id)).toMatchObject({ kind: "page" });
    expect(store.getItem(page.id)?.folderId).toBeNull();
    expect(after.readPage("grp_s1", page.id)).toMatchObject({ markdown: "Text.", version: 1 });
    // Spreadsheets and folders left Catervas (owner, 18 December 2026), so the same start deletes both.
    expect(store.getItem(sheet.id)).toBeUndefined();
    expect(store.listFolders("grp_s1")).toEqual([]);
    store.close();
  });
});
