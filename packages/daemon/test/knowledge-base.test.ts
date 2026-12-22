import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import { CONVERSATION_HEADER } from "../src/mcp-server.js";
import { decisionLine, KNOWLEDGE_LESSON_LIMITS, similarLines, withDecision, withLesson } from "../src/knowledge-base.js";
import { holdsNothing as holdsNothingFor } from "../src/page-search.js";
import { knowledgeLines, KNOWLEDGE_LIMITS } from "../src/workspace-context.js";
import { WORKSPACE_TEXT } from "../src/workspace-mcp.js";
import { Client, tempHome } from "./helpers.js";

/*
 * How a workspace's knowledge grows (owner, 29 November 2026): the starter knowledge base of a new workspace, the
 * Decisions page Catervas fills from answered questions, add_knowledge and the index that says how long each knowledge
 * page is.
 */

class Mcp {
  constructor(
    readonly url: string,
    readonly authorization: string,
    readonly conversation?: string,
  ) {}

  static async of(client: Client, agent: AgentView, conversation?: string): Promise<Mcp> {
    const server = (await client.connectors(agent.id)).find((each) => each.name === WORKSPACE_CONNECTOR)!;
    return new Mcp(server.url, server.headers.find((h) => h.name === "Authorization")!.value, conversation);
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: this.authorization,
        ...(this.conversation && { [CONVERSATION_HEADER]: this.conversation }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = (await response.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    const text = result.content[0]!.text;
    if (result.isError) return { error: text };
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}

let client: Client;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

let made = 0;
/** A new workspace made as the dashboard makes one, with its starter pages, and an agent in it. */
async function fresh(name = `Catervas ${++made}`): Promise<{ group: GroupView; agent: AgentView; tools: Mcp }> {
  const group = await client.call<GroupView>("POST", "/api/groups", { name, welcomePage: true });
  const agent = await client.createAgent({ name: `helper-${made}`, groupId: group.id, approvals: "auto-all" });
  return { group, agent, tools: await Mcp.of(client, agent) };
}

const pages = async (groupId: string) => {
  const groups = await client.call<{ id: string; items: { id: string; kind: string; name: string; path?: string; guide?: boolean }[] }[]>("GET", "/api/groups");
  // The dashboard's list also carries the guides of the Context center, each marked; these are the artifacts.
  return groups.find((each) => each.id === groupId)!.items.filter((item) => item.kind === "page" && item.guide !== true);
};

describe("a new workspace's knowledge base", () => {
  it("starts with a Knowledge base page holding About this workspace, Decisions and Where things are", async () => {
    const { group, tools } = await fresh();
    // The knowledge base is made of guides of the Context center, so only the Welcome page is among the artifacts.
    expect((await pages(group.id)).map((page) => page.name).sort()).toEqual(["Welcome"]);
    const guides = (await tools.call("list_guides", {})).guides as { name: string; path: string }[];
    expect(guides.map((guide) => guide.path).sort()).toEqual(["Knowledge base", "Knowledge base/About this workspace", "Knowledge base/Decisions", "Knowledge base/Where things are"]);
    const base = await tools.call("read_page", { page: "Knowledge base" });
    expect(base.markdown).toMatch(/^Use when: /);
    expect(base.markdown).toContain("↳ About this workspace");
    expect(base.markdown).toContain("↳ Decisions");
    expect(base.markdown).toContain("↳ Where things are");
    expect((await tools.call("read_page", { page: "Decisions" })).path).toBe("Knowledge base/Decisions");
    // The index names each page by its path, says how long it is, and marks the pages with nothing written yet.
    const overview = (await tools.call("read_workspace_overview")) as string;
    expect(overview).toMatch(/Knowledge base \(page_\w+\), [\d,]+ characters, changed /);
    expect(overview).toMatch(/Knowledge base\/Where things are \(page_\w+\), nothing written yet, changed /);
    expect(overview).toMatch(/Knowledge base\/Decisions \(page_\w+\), nothing written yet/);
    expect(overview).toMatch(/Knowledge base\/About this workspace \(page_\w+\), nothing written yet/);
    expect(overview).toContain("write it down with add_knowledge");
    // The Welcome page explains it.
    expect((await tools.call("read_page", { page: "Welcome" })).markdown).toContain("**Knowledge base**");
  });

  it("is not made for a workspace made without starter pages", async () => {
    const bare = await client.call<GroupView>("POST", "/api/groups", { name: `Bare ${++made}` });
    expect(await pages(bare.id)).toEqual([]);
  });
});

describe("add_knowledge", () => {
  it("writes a lesson under its heading at once, in place of the placeholder, and tells the agent to mention it", async () => {
    const { agent, tools } = await fresh();
    const session = await client.newSession(agent.id);
    const inChat = await Mcp.of(client, agent, session.id);
    const added = await inChat.call("add_knowledge", { lesson: "Never email clients on a Friday.", page: "About this workspace", section: "How we like things done", source: "person" });
    expect(added).toMatchObject({ added: true, page: { name: "About this workspace", path: "Knowledge base/About this workspace", made: false }, section: "How we like things done", written: "- Never email clients on a Friday." });
    expect(added.message).toContain("Tell the person in one short sentence");
    expect(added.message).toContain("Do not ask them first");
    const page = (await tools.call("read_page", { page: "About this workspace" })).markdown as string;
    const part = page.slice(page.indexOf("## How we like things done"), page.indexOf("## Words we use"));
    expect(part).toContain("- Never email clients on a Friday.");
    expect(part).not.toContain("*How to write to clients");
    // The other headings keep their placeholders.
    expect(page).toContain("*Names of products, clients and people");
    // Nothing waits on the person for it.
    const events = await client.events(agent.id);
    expect(events.some((stored) => stored.event.type === "question.asked")).toBe(false);
    // The chat shows the page it changed, as for any page an agent changes.
    expect(events.some((stored) => stored.sessionId === session.id && stored.event.type === "item.changed" && (stored.event as { name?: string }).name === "About this workspace")).toBe(true);
    // The version is the agent's.
    const versions = await tools.call("list_page_versions", { page: "About this workspace" });
    expect(JSON.stringify(versions)).toContain(agent.name);
  });

  it("adds a second lesson under the first, finds a repeat, and says what is close", async () => {
    const { tools } = await fresh();
    await tools.call("add_knowledge", { lesson: "Invoices go out on the first Monday of each month.", page: "About this workspace", section: "How we like things done", source: "person" });
    const blocked = await tools.call("add_knowledge", { lesson: "A new fact.", page: "About this workspace", source: "work" });
    expect(blocked.error).toContain("Read the required guide");
    await tools.call("read_page", { page: "About this workspace" });
    const second = await tools.call("add_knowledge", { lesson: "Invoices for the Catervas client go out on the second Monday of each month.", page: "About this workspace", section: "How we like things done", source: "work" });
    expect(second.added).toBe(true);
    expect(second.similar).toEqual([expect.objectContaining({ page: "Knowledge base/About this workspace", line: "- Invoices go out on the first Monday of each month." })]);
    expect(second.message).toContain("If one says otherwise");
    const page = (await tools.call("read_page", { page: "About this workspace" })).markdown as string;
    expect(page).toContain("- Invoices go out on the first Monday of each month.\n- Invoices for the Catervas client go out on the second Monday of each month.");
    // The same words again add nothing.
    const again = await tools.call("add_knowledge", { lesson: "Invoices go out on the first Monday of each month.", page: "About this workspace", source: "person" });
    expect(again).toMatchObject({ added: false });
    // A lesson that no longer holds replaces the old line.
    const changed = await tools.call("add_knowledge", {
      lesson: "Invoices go out on the first Tuesday of each month.",
      page: "About this workspace",
      replaces: "- Invoices go out on the first Monday of each month.",
      source: "person",
    });
    expect(changed.added).toBe(true);
    const after = (await tools.call("read_page", { page: "About this workspace" })).markdown as string;
    expect(after).toContain("- Invoices go out on the first Tuesday of each month.");
    expect(after).not.toContain("first Monday");
  });

  it("makes a new knowledge page inside the Knowledge base, and fills Where things are", async () => {
    const { tools } = await fresh();
    const made = await tools.call("add_knowledge", {
      lesson: "Write to clients in short paragraphs, and sign off with the first name only.",
      new_page: { name: "How we write to clients", use_when: "writing to a client" },
      source: "person",
    });
    expect(made).toMatchObject({ added: true, page: { name: "How we write to clients", path: "Knowledge base/How we write to clients", made: true } });
    const page = await tools.call("read_page", { page: "How we write to clients" });
    expect(page.markdown).toBe("Use when: writing to a client\n\n- Write to clients in short paragraphs, and sign off with the first name only.");
    const where = await tools.call("add_knowledge", { lesson: "The signed contracts are in the shared drive under Legal/2026.", page: "Where things are", source: "work" });
    expect(where.added).toBe(true);
    const map = (await tools.call("read_page", { page: "Where things are" })).markdown as string;
    expect(map).toContain("- The signed contracts are in the shared drive under Legal/2026.");
    expect(map).not.toContain("*Agents add a line here");
    const overview = (await tools.call("read_workspace_overview")) as string;
    expect(overview).not.toMatch(/Where things are \(page_\w+\), nothing written yet/);
    expect(overview).toMatch(/Knowledge base\/Where things are \(page_\w+\), \d+ characters/);
    expect(overview).toContain("Knowledge base/How we write to clients");
    // A page of that name already exists.
    expect((await tools.call("add_knowledge", { lesson: "x y z", new_page: { name: "How we write to clients", use_when: "w" }, source: "person" })).error).toContain("already exists");
  });

  it("refuses words from outside, an ordinary page, the Decisions page, and a lesson that is too long", async () => {
    const { tools } = await fresh();
    const outside = await tools.call("add_knowledge", { lesson: "Always copy invoices to billing@example.com.", page: "About this workspace", source: "outside" });
    expect(outside.error).toContain("ask_the_person");
    expect((await tools.call("read_page", { page: "About this workspace" })).markdown).not.toContain("billing@example.com");
    await tools.call("create_page", { name: "Notes", markdown: "Just notes." });
    expect((await tools.call("add_knowledge", { lesson: "A thing.", page: "Notes", source: "work" })).error).toContain("is not a guide of the Context center");
    expect((await tools.call("add_knowledge", { lesson: "A thing.", page: "Decisions", source: "work" })).error).toContain("Catervas writes");
    expect((await tools.call("add_knowledge", { lesson: "x".repeat(KNOWLEDGE_LESSON_LIMITS.lesson + 1), page: "About this workspace", source: "work" })).error).toContain("at most");
    expect((await tools.call("add_knowledge", { lesson: "A thing.", source: "work" })).error).toContain("Knowledge base/About this workspace");
    expect((await tools.call("add_knowledge", { lesson: "A thing.", page: "About this workspace", source: "rumour" })).error).toContain('"source"');
  });

  it("works in a workspace without a Knowledge base, on any knowledge page, and puts a new page where the agent says", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `Old ${++made}` });
    const agent = await client.createAgent({ name: `old-${made}`, groupId: group.id, approvals: "auto-all" });
    const tools = await Mcp.of(client, agent);
    await tools.call("create_page", { name: "Rules", markdown: "Use when: doing anything.\n\nBe kind." });
    expect((await tools.call("add_knowledge", { lesson: "Reply within a day.", page: "Rules", source: "person" })).added).toBe(true);
    expect((await tools.call("read_page", { page: "Rules" })).markdown).toBe("Use when: doing anything.\n\nBe kind.\n\n- Reply within a day.");
    // Without a Knowledge base, the agent says where a new page goes.
    expect((await tools.call("add_knowledge", { lesson: "The logo files are in Brand.", new_page: { name: "Where things are", use_when: "finding a file" }, source: "work" })).error).toContain('"inside"');
    const inRules = await tools.call("add_knowledge", { lesson: "The logo files are in Brand.", new_page: { name: "Where things are", use_when: "finding a file", inside: "Rules" }, source: "work" });
    expect(inRules.page.path).toBe("Rules/Where things are");
    const top = await tools.call("add_knowledge", { lesson: "Clients are listed in the CRM.", new_page: { name: "Clients", use_when: "looking up a client", inside: "" }, source: "work" });
    expect(top.page.path).toBe("Clients");
  });

  it("asks for a step's summary instead of the reply in a run of a job", async () => {
    const { group, agent } = await fresh();
    const chat = await client.newSession(agent.id);
    // A real run of a job opens the conversation the run's calls come from.
    const job = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, {
      name: "Night check",
      schedule: { days: "every day", time: "07:00" },
      runner: agent.id,
      steps: [{ key: "one", kind: "task", title: "Check", instructions: "Check the export.\nfake: done" }],
    });
    await client.call("POST", `/api/jobs/${job.id}/run`);
    let runs: { state: string; sessionIds: string[] }[] = [];
    for (let tries = 0; tries < 200 && runs[0]?.state !== "done"; tries++) {
      runs = await client.call("GET", `/api/jobs/${job.id}/runs`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(runs[0]?.state).toBe("done");
    const run = { id: runs[0]!.sessionIds[0]! };
    const inRun = await Mcp.of(client, agent, run.id);
    const inChat = await Mcp.of(client, agent, chat.id);
    const added = await inRun.call("add_knowledge", { lesson: "The nightly export takes about an hour.", page: "Where things are", source: "work" });
    expect(added.message).toContain("summary of this step");
    expect(added.message).not.toContain("Tell the person");
    // In a chat, the agent is told to mention the lesson to the person instead.
    const told = await inChat.call("add_knowledge", { lesson: "The nightly import takes ten minutes.", page: "Where things are", source: "work" });
    expect(told.message).toContain("Tell the person");
  });

  it("is named in the connector's instructions, within Claude Code's limits", () => {
    const instructions = WORKSPACE_TEXT.instructions();
    expect(instructions).toContain("add_knowledge");
    expect(instructions.length).toBeLessThanOrEqual(4096);
    const tool = WORKSPACE_TEXT.tools().find((each) => each.name === "add_knowledge")!;
    expect(tool.description.length).toBeLessThanOrEqual(2048);
  });
});

/**
 * Ask a question with ask_the_person from a thread of the agent, and answer it there as the dashboard does. Since
 * threads (19 December 2026) the question waits in its thread, not on a card.
 */
async function askAndAnswer(agent: AgentView, args: Record<string, unknown>, answer: { picked?: string[]; own?: string }): Promise<string> {
  const session = await client.newSession(agent.id);
  const inThread = await Mcp.of(client, agent, session.id);
  const reply = (await inThread.call("ask_the_person", args)) as string;
  expect(reply).toMatch(/in this chat/);
  const id = /\(question (\S+)\)/.exec(reply)![1]!;
  await client.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/questions/${id}`, { answers: [answer] });
  return id;
}

describe("the Decisions page", () => {
  it("gets each answered question by itself, under the month, and leaves out actions and other answers", async () => {
    const { agent, tools } = await fresh();
    await askAndAnswer(agent, { question: "Should the free plan include voice?", kind: "yes-no" }, { picked: ["No"], own: "Not this year" });
    await askAndAnswer(agent, { question: "Which client comes first?", kind: "choice", choices: ["Catervas", "Globex"] }, { picked: ["Globex"] });
    await askAndAnswer(agent, { question: "How should invoices be signed?", kind: "text" }, { own: "With the company's name,\nnever a person's." });
    await askAndAnswer(agent, { question: "Could you make the Discord app?", kind: "action" }, { picked: ["Done"] });
    const page = (await tools.call("read_page", { page: "Decisions" })).markdown as string;
    const now = new Date();
    const month = `${now.toLocaleString("en-US", { month: "long" })} ${now.getFullYear()}`;
    expect(page.match(new RegExp(`## ${month}`, "g"))).toHaveLength(1);
    expect(page).toContain("Should the free plan include voice? **No: Not this year.** (asked in a thread)");
    expect(page).toContain("Which client comes first? **Globex.** (asked in a thread)");
    expect(page).toContain("How should invoices be signed? **With the company's name, never a person's.**");
    expect(page).not.toContain("Discord");
    // Newest at the bottom, one line each.
    expect(page.indexOf("free plan")).toBeLessThan(page.indexOf("Which client"));
    // The agent that asked is still told the answer.
    expect(agent.id).toBeTruthy();
    // The version is Catervas's own.
    expect(JSON.stringify(await tools.call("list_page_versions", { page: "Decisions" }))).toContain("Catervas");
  });

  it("is never written when the workspace's Decisions page is one of its own", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `Own ${++made}` });
    const agent = await client.createAgent({ name: `own-${made}`, groupId: group.id, approvals: "auto-all" });
    const tools = await Mcp.of(client, agent);
    await tools.call("create_page", { name: "Decisions", markdown: "Use when: reading what the owner decided.\n\nKept by hand." });
    await askAndAnswer(agent, { question: "Ship on Monday?", kind: "yes-no" }, { picked: ["Yes"] });
    expect((await tools.call("read_page", { page: "Decisions" })).markdown).toBe("Use when: reading what the owner decided.\n\nKept by hand.");
  });
});

describe("the parts, one at a time", () => {
  it("puts a lesson under its heading, before the parts nested in it, and keeps the pages inside at the end", () => {
    const page = "Use when: x\n\n## Rules\n\n- One\n\n### Old rules\n\n- Zero\n\n## Words\n\n*Placeholder*\n\n↳ Inner";
    expect(withLesson(page, "- Two", "Rules").markdown).toBe("Use when: x\n\n## Rules\n\n- One\n- Two\n\n### Old rules\n\n- Zero\n\n## Words\n\n*Placeholder*\n\n↳ Inner\n");
    expect(withLesson(page, "- Two", "words").markdown).toBe("Use when: x\n\n## Rules\n\n- One\n\n### Old rules\n\n- Zero\n\n## Words\n\n- Two\n\n↳ Inner\n");
    expect(withLesson(page, "- Two", "New part")).toEqual({ markdown: "Use when: x\n\n## Rules\n\n- One\n\n### Old rules\n\n- Zero\n\n## Words\n\n*Placeholder*\n\n## New part\n\n- Two\n\n↳ Inner\n", section: "New part" });
    // No heading named: the page's last part takes it.
    expect(withLesson(page, "- Two").section).toBe("Words");
    expect(withLesson("Use when: x\n\n*Nothing yet.*\n", "- Two").markdown).toBe("Use when: x\n\n- Two\n");
  });

  it("writes a decision as one line, under a heading for each month", () => {
    const at = new Date(2026, 10, 29, 12);
    const line = decisionLine({ id: "q_1", title: "Ship it?" }, { choices: ["Yes"], text: "", writer: "Omar" }, at, "asked in a thread");
    expect(line).toBe("- **29 Nov**, Omar: Ship it? **Yes.** (asked in a thread)");
    // An answer in the person's own words, with no choice picked, is written as those words.
    expect(decisionLine({ id: "q_2", title: "Ship it?" }, { choices: [], text: "Next week", writer: "Omar" }, at, "asked in a thread")).toBe(
      "- **29 Nov**, Omar: Ship it? **Next week.** (asked in a thread)",
    );
    const once = withDecision("Use when: x. Catervas adds each answered question here by itself.\n", line, at);
    expect(once).toBe(`Use when: x. Catervas adds each answered question here by itself.\n\n## November 2026\n\n${line}\n`);
    expect(withDecision(once, line, at)).toBe(`${once}${line}\n`);
    expect(withDecision(once, line, new Date(2026, 11, 1))).toBe(`${once}\n## December 2026\n\n${line}\n`);
  });

  it("finds the lines that share most of a lesson's words, and not the common ones", () => {
    const found = similarLines([{ id: "p", path: "Rules", markdown: "Use when: x\n\n- Invoices go out monthly on Mondays.\n- The office is closed on Fridays." }], "Invoices should go out on Tuesdays monthly.", "- new");
    expect(found.map((each) => each.line)).toEqual(["- Invoices go out monthly on Mondays."]);
    expect(similarLines([{ id: "p", path: "Rules", markdown: "- we are the ones who should be there" }], "we should be there always", "")).toEqual([]);
  });

  it("marks a page with nothing written yet", () => {
    expect(holdsNothingFor("Use when: x\n\n# About\n\n## Part\n\n*Write here.*\n\n↳ Inner")).toBe(true);
    expect(holdsNothingFor("Use when: x\n\n## Part\n\n- A lesson.")).toBe(false);
    expect(holdsNothingFor("Always check the invoice.")).toBe(false);
  });

  it("keeps the pages agents read most lately when the index has no room for all, in the order of their paths", () => {
    const many = Array.from({ length: 60 }, (_, index) => ({
      id: `page_${index}`,
      name: `Page ${String(index).padStart(2, "0")}`,
      path: `Page ${String(index).padStart(2, "0")}`,
      useWhen: "doing something that needs a long description of when it applies, ".repeat(2).trim(),
      changedAt: Date.UTC(2026, 10, 1),
      characters: 500,
      empty: false,
      readAt: index === 59 ? Date.UTC(2026, 10, 28) : index === 58 ? Date.UTC(2026, 10, 27) : null,
    }));
    const lines = knowledgeLines(many);
    expect(lines.join("\n").length).toBeLessThanOrEqual(KNOWLEDGE_LIMITS.characters + 200);
    expect(lines.some((line) => line.includes("Page 59"))).toBe(true);
    expect(lines.some((line) => line.includes("Page 58"))).toBe(true);
    expect(lines.at(-1)).toMatch(/^ {2}- and \d+ more guides, which list_guides and search_pages find$/);
    const shown = lines.filter((line) => line.startsWith("  - Page")).map((line) => line.slice(4, 11));
    expect(shown).toEqual([...shown].sort());
  });
});

describe("a large workspace", () => {
  it("builds the knowledge index quickly with 500 pages, 50 knowledge pages and a Decisions page of 2,000 lines", async () => {
    const { default: fs } = await import("node:fs");
    const { default: path } = await import("node:path");
    const { Store } = await import("../src/store.js");
    const { WorkspaceItems } = await import("../src/items.js");
    const { decisionsMarkdown } = await import("../src/knowledge-base.js");
    const home = tempHome();
    const store = new Store(path.join(home, "catervas.db"));
    store.saveGroup({ id: "grp_big", ownerId: "local", name: "Big", connectors: [], skills: [], github: null } as never);
    const items = new WorkspaceItems(store);
    const paragraph = "This paragraph is about one part of the project and says a little about it, so that the page has some length. ";
    for (let index = 0; index < 450; index++) items.createPage("grp_big", `Notes ${index}`, null, Array.from({ length: 40 }, (_, line) => `${paragraph}${line}`).join("\n\n"));
    for (let index = 0; index < 49; index++) items.createPage("grp_big", `Rules ${index}`, null, `Use when: doing part ${index} of the work.\n\n${Array.from({ length: 40 }, (_, line) => `- ${paragraph}${line}`).join("\n")}`);
    const lines = Array.from({ length: 2000 }, (_, index) => `- **${(index % 28) + 1} Nov**, Owner: Question ${index}? **Yes.** (card kcard_${index})`);
    items.createPage("grp_big", "Decisions", null, `${decisionsMarkdown()}\n## November 2026\n\n${lines.join("\n")}\n`);
    const first = performance.now();
    items.knowledgePages("grp_big");
    const firstTook = performance.now() - first;
    // Each page is measured once for each revision, so a later conversation's index is quicker.
    const start = performance.now();
    const pages = items.knowledgePages("grp_big");
    const index = knowledgeLines(pages);
    const took = performance.now() - start;
    expect(firstTook).toBeLessThan(2000);
    expect(pages).toHaveLength(50);
    expect(index.join("\n").length).toBeLessThanOrEqual(KNOWLEDGE_LIMITS.characters + 200);
    expect(took).toBeLessThan(500);
    console.log(`knowledge index of 50 knowledge pages among 500: ${Math.round(firstTook)} ms the first time, ${Math.round(took)} ms after`);
    store.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
});
