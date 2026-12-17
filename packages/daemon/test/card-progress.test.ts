import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUG_FIRST_CHECK, catervasOpening, cardWorkNote, checksFromCard, withoutWorkspaceNote, type AcceptanceCheck, type Handover, type StoredEvent } from "@catervas/core";
import { startDaemon, type AgentView, type GroupView, type KanbanCardDetail } from "../src/index.js";
import { CARD_PROGRESS_TOOLS } from "../src/context/card-progress-tools.js";
import { WORKSPACE_TEXT } from "../src/workspace-mcp.js";
import { Client, tempHome } from "./helpers.js";

/*
 * A card's acceptance checks and handover on the installed version (card kcard_e069c1c8b5, spec "Context center: each
 * project's context for Cato", sections "Acceptance checks" and "The handover between conversations"). The last test
 * is the spec's finished check 7 with the stand-in agent: a card's conversation stops half-way, and the card's next
 * conversation starts from the handover and the first open check.
 */

const card = "kcard_0123456789";
const check = (position: number, state: AcceptanceCheck["state"], requirement: string, evidence = ""): AcceptanceCheck => ({
  card,
  id: `chk_0000000${position}`,
  position,
  requirement,
  howToCheck: "",
  state,
  evidence,
  setBy: state === "open" ? null : "Ada",
  createdAt: 0,
  createdBy: "Catervas",
  updatedAt: 0,
});

describe("the checks Catervas makes from a card, and the note a card's new conversation reads", () => {
  it("makes a check of each checklist line, else of each sentence that starts with Done when, else none", () => {
    expect(checksFromCard("Fix the invoice page.\n\n- [ ] The total shows the tax\n- [x] The page loads in under a second\n* [ ] A test covers it").map((each) => each.requirement)).toEqual([
      "The total shows the tax",
      "The page loads in under a second",
      "A test covers it",
    ]);
    expect(checksFromCard("Build the tables. Done when a new conversation of a stopped card goes on from the open check (finished check 7 of the spec).")).toEqual([
      { requirement: "Done when a new conversation of a stopped card goes on from the open check (finished check 7 of the spec).", howToCheck: "" },
    ]);
    expect(checksFromCard("Chase the late invoices.")).toEqual([]);
    expect(checksFromCard(Array.from({ length: 30 }, (_, n) => `- [ ] Check ${n}`).join("\n"))).toHaveLength(20);
  });

  it("puts a failing test first on a card labelled Bug, and only there (card kcard_bb599cb2ae)", () => {
    const failing = BUG_FIRST_CHECK.requirement;
    expect(failing).toBe("A test reproduces the bug and fails before the fix");
    // A bug card with no checklist and no Done-when sentence still gets the failing test.
    expect(checksFromCard("The invoice total adds the tax twice.", ["Bug"])).toEqual([BUG_FIRST_CHECK]);
    // The label is found in any case and with spaces around it.
    expect(checksFromCard("The total is wrong.", ["Website", " bug "]).map((each) => each.requirement)).toEqual([failing]);
    // The failing test comes before the card's own checks.
    expect(checksFromCard("- [ ] The total shows the tax once\n- [ ] The page loads", ["Bug"]).map((each) => each.requirement)).toEqual([failing, "The total shows the tax once", "The page loads"]);
    // The limit of 20 checks holds, with the failing test first.
    const many = checksFromCard(Array.from({ length: 30 }, (_, n) => `- [ ] Check ${n}`).join("\n"), ["Bug"]);
    expect(many).toHaveLength(20);
    expect(many[0]!.requirement).toBe(failing);
    expect(many[19]!.requirement).toBe("Check 18");
    // A card without the label, or with a label that only holds the word, is not a bug card.
    expect(checksFromCard("Chase the late invoices.", ["Debugging", "Website"])).toEqual([]);
    expect(checksFromCard("Chase the late invoices.")).toEqual([]);
  });

  it("names the handover, every check with its state and the next check, and always asks for the handover at the end", () => {
    const handover: Handover = { card, note: "Check 1 is finished on branch fix-tax. Check 2 is open.", lastCommit: "1a2b3c4", updatedAt: Date.UTC(2026, 11, 14), updatedBy: "cato" };
    const note = cardWorkNote(card, handover, [check(1, "passed", "The total shows the tax", "pnpm test: tax.test.ts passed"), check(2, "open", "A test covers it")]);
    expect(note).toContain("The card's handover, written 2026-12-14 by cato, at commit 1a2b3c4:\nCheck 1 is finished on branch fix-tax. Check 2 is open.");
    expect(note).toContain("1. [passed] The total shows the tax Evidence (Ada): pnpm test: tax.test.ts passed (chk_00000001)");
    expect(note).toContain("2. [open] A test covers it (chk_00000002)");
    expect(note).toContain("The next check to work on is 2 (chk_00000002).");
    expect(note).toMatch(/write_card_handover/);
    const bare = cardWorkNote(card, null, []);
    expect(bare).not.toContain("acceptance checks");
    expect(bare).toMatch(/^Before this conversation ends, write how the card's work stands with write_card_handover/);
  });

  it("offers no tool that adds, changes, marks or removes a check, and keeps each description within the connector's limit", () => {
    const names = WORKSPACE_TEXT.tools().map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["read_acceptance_checks", "read_card_handover", "write_card_handover"]));
    // The one tool that marks a check is Catervas's evaluator's, which refuses every conversation but the evaluator's own
    // run (test/context-fixed-steps.test.ts).
    expect(names.filter((name) => /check/.test(name))).toEqual(["read_acceptance_checks", "mark_acceptance_check"]);
    for (const tool of CARD_PROGRESS_TOOLS) expect(tool.description.length).toBeLessThanOrEqual(2048);
    expect(WORKSPACE_TEXT.instructions().length).toBeLessThan(4096);
  });
});

describe("a card's checks and handover on the installed version", () => {
  let home: string;
  let client: Client;
  let group: GroupView;
  let other: GroupView;
  let agent: AgentView;

  const checks = (cardId: string, groupId = group.id) => `/api/workspaces/${groupId}/cards/${cardId}/checks`;
  const handover = (cardId: string, groupId = group.id) => `/api/workspaces/${groupId}/cards/${cardId}/handover`;
  const newCard = (fields: Record<string, unknown>, groupId = group.id) => client.call<KanbanCardDetail>("POST", `/api/groups/${groupId}/kanban/cards`, fields);
  const tool = (sessionId: string, name: string, args: Record<string, unknown> = {}) => client.ask(agent.id, sessionId, `workspace-tool ${name} ${JSON.stringify(args)}`);

  /** Everything the agent was sent by Catervas, whole and in order, with the conversation each went into. */
  function received(events: StoredEvent[]): { text: string; sessionId: string }[] {
    const out: { text: string; sessionId: string }[] = [];
    let open = false;
    for (const { event, sessionId } of events) {
      if (event.type === "message.delta" && event.role === "user") {
        if (open) out[out.length - 1]!.text += event.text;
        else out.push({ text: event.text, sessionId: sessionId! });
        open = true;
      } else {
        open = false;
      }
    }
    return out.filter((each) => catervasOpening(each.text) !== null);
  }
  async function waitForNotice(words: string): Promise<{ text: string; sessionId: string }> {
    const events = await client.waitForEvents(agent.id, (all) => received(all).some((each) => each.text.includes(words)), 10_000);
    const found = received(events).find((each) => each.text.includes(words))!;
    return { text: withoutWorkspaceNote(found.text).body, sessionId: found.sessionId };
  }

  beforeAll(async () => {
    home = tempHome();
    client = new Client(await startDaemon({ home, port: 0, notices: { limits: { tickMs: 300 } } }));
    group = await client.call("POST", "/api/groups", { name: "Shop" });
    other = await client.call("POST", "/api/groups", { name: "Office" });
    agent = await client.createAgent({ name: "cato", groupId: group.id, approvals: "auto-all" });
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("lets the person add, change, mark and remove a card's checks, and refuses a mark with no evidence", async () => {
    const made = await newCard({ title: "Tax on invoices" });
    expect((await client.call<{ checks: AcceptanceCheck[] }>("GET", checks(made.id))).checks).toEqual([]);
    const first = (await client.call<{ check: AcceptanceCheck }>("POST", checks(made.id), { requirement: "The total shows the tax", howToCheck: "tax.test.ts" })).check;
    const second = (await client.call<{ check: AcceptanceCheck }>("POST", checks(made.id), { requirement: "The page shows the tax rate" })).check;
    expect(first).toMatchObject({ card: made.id, position: 1, state: "open", evidence: "", setBy: null, createdBy: expect.any(String) });
    expect(first.id).toMatch(/^chk_[0-9a-f]{8}$/);
    expect(second.position).toBe(2);

    await expect(client.call("PUT", `${checks(made.id)}/${first.id}`, { state: "passed" })).rejects.toMatchObject({ status: 400 });
    const passed = (await client.call<{ check: AcceptanceCheck }>("PUT", `${checks(made.id)}/${first.id}`, { state: "passed", evidence: "pnpm test: tax.test.ts passed" })).check;
    expect(passed).toMatchObject({ state: "passed", evidence: "pnpm test: tax.test.ts passed", setBy: expect.any(String) });
    const reworded = (await client.call<{ check: AcceptanceCheck }>("PUT", `${checks(made.id)}/${first.id}`, { requirement: "The total shows the tax, rounded" })).check;
    expect(reworded).toMatchObject({ requirement: "The total shows the tax, rounded", state: "passed" });
    const reopened = (await client.call<{ check: AcceptanceCheck }>("PUT", `${checks(made.id)}/${first.id}`, { state: "open" })).check;
    expect(reopened).toMatchObject({ state: "open", evidence: "", setBy: null });

    await expect(client.call("POST", checks(made.id), { requirement: "x".repeat(501) })).rejects.toMatchObject({ status: 413 });
    await expect(client.call("POST", checks(made.id), { requirement: "  " })).rejects.toMatchObject({ status: 400 });
    await client.call("DELETE", `${checks(made.id)}/${first.id}`);
    expect((await client.call<{ checks: AcceptanceCheck[] }>("GET", checks(made.id))).checks.map((each) => [each.position, each.id])).toEqual([[1, second.id]]);
  });

  it("keeps a card's checks and handover inside its own workspace", async () => {
    const made = await newCard({ title: "Kept apart" });
    await client.call("POST", checks(made.id), { requirement: "It stays here" });
    await expect(client.call("GET", checks(made.id, other.id))).rejects.toMatchObject({ status: 404 });
    await expect(client.call("POST", checks(made.id, other.id), { requirement: "Sneaked in" })).rejects.toMatchObject({ status: 404 });
    await expect(client.call("PUT", handover(made.id, other.id), { note: "Sneaked in" })).rejects.toMatchObject({ status: 404 });
    await expect(client.call("GET", checks("kcard_nothere00"))).rejects.toMatchObject({ status: 404 });
    expect((await client.call<{ handover: Handover | null }>("GET", handover(made.id))).handover).toBeNull();
  });

  it("refuses the handover tools in a conversation that no card opened, and for a card that did not open it", async () => {
    const plain = (await client.newSession(agent.id)).id;
    expect(await tool(plain, "read_acceptance_checks")).toMatch(/No card opened this conversation/);
    expect(await tool(plain, "write_card_handover", { note: "Done." })).toMatch(/No card opened this conversation/);

    const mine = await newCard({ title: "Mine" });
    const theirs = await newCard({ title: "Theirs" });
    const session = (await client.newSession(agent.id)).id;
    client.daemon.manager.store.setTeamConversation(agent.id, `card:${mine.id}`, session);
    expect(await tool(session, "write_card_handover", { card: theirs.id, note: "Done." })).toMatch(/did not open this conversation/);
    expect(await tool(session, "write_card_handover", { note: "Half done.", last_commit: "not-a-commit" })).toMatch(/7 to 40 hex/);
    expect(await tool(session, "write_card_handover", { note: "The key is sk-abcdefghijklmnop." })).toMatch(/looks like a key/);
    expect((await client.call<{ handover: Handover | null }>("GET", handover(theirs.id))).handover).toBeNull();

    // A card that goes on in an earlier card's conversation: the call names one of the two.
    client.daemon.manager.store.setTeamConversation(agent.id, `card:${theirs.id}`, session);
    expect(await tool(session, "read_card_handover")).toMatch(/belongs to several cards/);
    expect(await tool(session, "read_card_handover", { card: theirs.id })).toMatch(/has no handover yet/);
  });

  it("starts a stopped card's new conversation from its handover and its first open check (finished check 7)", async () => {
    // The person gives the agent a card whose description lists three checks.
    const made = await newCard({
      title: "Show tax on invoices",
      description: "Show the tax on each invoice.\n\n- [ ] The total shows the tax\n- [ ] The page shows the tax rate\n- [ ] A test covers both",
      assignee: agent.id,
    });
    const listed = (await client.call<{ checks: AcceptanceCheck[] }>("GET", checks(made.id))).checks;
    expect(listed.map((each) => [each.position, each.requirement, each.state, each.createdBy])).toEqual([
      [1, "The total shows the tax", "open", "Catervas"],
      [2, "The page shows the tax rate", "open", "Catervas"],
      [3, "A test covers both", "open", "Catervas"],
    ]);
    const first = await waitForNotice("Show tax on invoices");
    expect(first.text).toContain("1. [open] The total shows the tax");
    expect(first.text).toContain(`The next check to work on is 1 (${listed[0]!.id}).`);
    expect(first.text).toContain("write_card_handover");

    // The first conversation reads its checks, finishes check 1, writes the handover, and then stops half-way.
    expect(await tool(first.sessionId, "read_acceptance_checks")).toContain("3. [open] A test covers both");
    // A question to the person from the card's conversation follows the same conversation; the tools still find the work card.
    expect(await tool(first.sessionId, "ask_the_person", { question: "Should the rate show two decimals?", kind: "yes-no" })).not.toMatch(/error/i);
    expect(client.daemon.manager.store.cardsOfConversation(agent.id, first.sessionId).length).toBe(2);
    expect(await tool(first.sessionId, "read_acceptance_checks")).toContain(`The acceptance checks of card ${made.id}:`);
    expect(await tool(first.sessionId, "write_card_handover", { note: "Check 1 is finished on branch tax, in invoice.ts. Check 2 is next: the rate is not on the page yet.", last_commit: "1a2b3c4d" })).toMatch(/is saved/);
    await client.call("PUT", `${checks(made.id)}/${listed[0]!.id}`, { state: "passed", evidence: "pnpm test: invoice.test.ts passed at 1a2b3c4d" });
    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${first.sessionId}`);

    // Something new on the card opens the card's next conversation, which starts from where the first one stopped.
    await client.call("POST", `/api/groups/${group.id}/kanban/cards/${made.id}/comments`, { body: "Please go on with this card." });
    const next = await waitForNotice("Please go on with this card.");
    expect(next.sessionId).not.toBe(first.sessionId);
    expect(next.text).toContain("Check 1 is finished on branch tax, in invoice.ts. Check 2 is next: the rate is not on the page yet.");
    expect(next.text).toContain("at commit 1a2b3c4d");
    expect(next.text).toContain("1. [passed] The total shows the tax Evidence");
    expect(next.text).toContain(`The next check to work on is 2 (${listed[1]!.id}).`);
    expect(next.text).toMatch(/do not repeat the work that the handover says is finished/);
    expect(JSON.parse(await tool(next.sessionId, "read_card_handover"))).toMatchObject({ card: made.id, lastCommit: "1a2b3c4d", updatedBy: "cato" });

    // Giving the card again does not make its checks a second time.
    await client.call("PATCH", `/api/groups/${group.id}/kanban/cards/${made.id}`, { assignee: null });
    await client.call("PATCH", `/api/groups/${group.id}/kanban/cards/${made.id}`, { assignee: agent.id });
    expect((await client.call<{ checks: AcceptanceCheck[] }>("GET", checks(made.id))).checks).toHaveLength(3);
  });

  it("gives a card labelled Bug the failing test as its first check when the work starts (card kcard_bb599cb2ae)", async () => {
    const made = await newCard({ title: "Tax counted twice", description: "The invoice total adds the tax twice.\n\n- [ ] The total adds the tax once", labels: ["Bug"], assignee: agent.id });
    const listed = (await client.call<{ checks: AcceptanceCheck[] }>("GET", checks(made.id))).checks;
    expect(listed.map((each) => [each.position, each.requirement, each.state, each.createdBy])).toEqual([
      [1, "A test reproduces the bug and fails before the fix", "open", "Catervas"],
      [2, "The total adds the tax once", "open", "Catervas"],
    ]);
    expect(listed[0]!.howToCheck).toMatch(/fails on the code before the fix/);
    const first = await waitForNotice("Tax counted twice");
    expect(first.text).toContain("1. [open] A test reproduces the bug and fails before the fix");
    expect(first.text).toContain(`The next check to work on is 1 (${listed[0]!.id}).`);
  });

  it("gives the handover to the card's next conversation when the old one cannot be picked up after a restart", async () => {
    const made = await newCard({ title: "Rename the export", description: "Done when the export file is called report.xlsx.", assignee: agent.id });
    const first = await waitForNotice("Rename the export");
    expect(first.text).toContain("1. [open] Done when the export file is called report.xlsx.");
    await tool(first.sessionId, "write_card_handover", { note: "The rename is half done: export.ts changed, the test is not." });
    // The harness keeps no conversation over a restart, so Catervas still names the old one, finds it gone, and opens another.
    await client.ask(agent.id, (await client.newSession(agent.id)).id, "write .fake/no-resume yes");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await client.call("POST", `/api/groups/${group.id}/kanban/cards/${made.id}/comments`, { body: "Go on with the rename." });
    const next = await waitForNotice("Go on with the rename.");
    expect(next.sessionId).not.toBe(first.sessionId);
    expect(next.text).toContain("The rename is half done: export.ts changed, the test is not.");
    expect(next.text).toContain("The next check to work on is 1");
  });

  it("deletes a card's checks and handover with the card", async () => {
    const made = await newCard({ title: "Gone soon" });
    await client.call("POST", checks(made.id), { requirement: "It goes" });
    await client.call("PUT", handover(made.id), { note: "Half done." });
    await client.call("DELETE", `/api/groups/${group.id}/kanban/cards/${made.id}`);
    const db = (client.daemon.manager.store as unknown as { db: { prepare(sql: string): { get(...args: unknown[]): { n: number } } } }).db;
    expect(db.prepare(`SELECT COUNT(*) AS n FROM acceptance_checks WHERE card_id = ?`).get(made.id).n).toBe(0);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM card_handovers WHERE card_id = ?`).get(made.id).n).toBe(0);
  });
});
