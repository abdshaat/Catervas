import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTEXT_LIMITS, DEFAULT_WORKFLOWS, contextSizeRefusal, itemLine, projectSections, type ContextFile, type ContextProposal, type ContextVersion } from "@catervas/core";
import { startDaemon, type GroupView } from "../src/index.js";
import { ContextCenter } from "../src/context/context-center.js";
import type { ContextList } from "../src/context/context-center.js";
import { Store } from "../src/store.js";
import { Client, tempHome } from "./helpers.js";

/** The status and refusal of a call that is expected to fail. */
async function refusal(call: Promise<unknown>): Promise<{ status: number; message: string }> {
  try {
    await call;
  } catch (error) {
    return { status: (error as { status: number }).status, message: (error as Error).message };
  }
  throw new Error("The call was not refused.");
}

describe("the Context center on the installed version", () => {
  let home: string;
  let client: Client;
  let a: GroupView;
  let b: GroupView;
  const files = (group: GroupView) => client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`);
  const fileUrl = (group: GroupView, fileId: string) => `/api/workspaces/${group.id}/context/files/${fileId}`;
  const idOf = async (group: GroupView, kind: string, name = kind) => (await files(group)).files.find((file) => file.kind === kind && file.name === name)!.id;

  beforeAll(async () => {
    home = tempHome();
    client = new Client(await startDaemon({ home, port: 0 }));
    a = await client.call("POST", "/api/groups", { name: "Alpha" });
    b = await client.call("POST", "/api/groups", { name: "Beta" });
  });

  afterAll(async () => {
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("starts each workspace with an empty project description and memory, and the three default workflows", async () => {
    const list = await files(a);
    expect(list.files.map((file) => [file.kind, file.name, file.version]).sort()).toEqual(
      [
        ["memory", "memory", 1],
        ["project", "project", 1],
        ["workflow", "fix-bug", 1],
        ["workflow", "new-app", 1],
        ["workflow", "new-feature", 1],
      ].sort(),
    );
    expect(list.sizes.alwaysLoaded).toEqual({ characters: 0, limit: 12000 });
    const bug = await client.call<ContextFile>("GET", fileUrl(a, await idOf(a, "workflow", "fix-bug")));
    expect(bug.text).toBe(DEFAULT_WORKFLOWS["fix-bug"].text);
    expect(bug.updatedBy).toBe("Catervas");
  });

  it("moves an untouched default workflow of an earlier Catervas to the text of today, and leaves a changed or emptied one", async () => {
    const context = client.daemon.manager.context;
    const old = await client.call<GroupView>("POST", "/api/groups", { name: "Earlier" });
    const read = (name: string) => context.byName(old.id, "workflow", name)!;
    // The text of 15 December 2026, as a workspace of that day holds it.
    const steps = [
      "# Build a feature",
      "",
      "1. Make a new worktree from the card's branch, or from the base branch for new work.",
      "2. Read the card's handover and its acceptance checks, then the project description, the code map index and the notes of the areas that the work touches.",
      "3. Run verify once before any change, and fix an old fault first.",
      "4. Build the feature, one acceptance check at a time.",
      "5. Write and run unit tests.",
      "6. If the feature has a screen, open it in Chromium, try it as a person does and save screenshots as evidence.",
      "7. Commit with a message that describes the work.",
      "8. Open a pull request against the base branch, with the evidence. Catervas runs verify and the judge first.",
      "9. Update the handover with `write_card_handover`: what is finished, what is open and what failed.",
      "10. Propose what the next conversation must know with `propose_context_change`: one item at a time, each with its evidence.",
    ].join("\n");
    context.save(old.id, read("new-feature").id, { text: steps }, "Catervas");
    expect(read("new-feature").text).toBe(DEFAULT_WORKFLOWS["new-feature"].text);
    expect(read("new-feature").updatedBy).toBe("Catervas");
    const version = read("new-feature").version;
    expect(read("new-feature").version).toBe(version);
    context.save(old.id, read("fix-bug").id, { text: `${steps}\n11. Tell Ada.` }, "Owner");
    context.save(old.id, read("new-app").id, { text: "" }, "Owner");
    expect(read("fix-bug").text).toContain("11. Tell Ada.");
    expect(read("new-app").text).toBe("");
  });

  it("names no part that left Catervas in its default workflows", () => {
    for (const { text, description } of Object.values(DEFAULT_WORKFLOWS)) {
      expect(`${description} ${text}`).not.toMatch(/\bcards?\b|handover|\bepic\b|acceptance check|the judge|\bverify\b/i);
      expect(text.length).toBeLessThan(CONTEXT_LIMITS.files.workflow);
    }
  });

  it("makes a new version with each save, and keeps both after the daemon restarts", async () => {
    const project = await idOf(a, "project");
    const saved = await client.call<ContextFile>("PUT", fileUrl(a, project), { text: "# Alpha\n\nA shop for bicycles.", version: 1 });
    expect(saved.version).toBe(2);
    expect(saved.updatedBy).toBe("Owner");

    await client.daemon.close();
    client = new Client(await startDaemon({ home, port: 0 }));

    const { versions } = await client.call<{ versions: ContextVersion[] }>("GET", `${fileUrl(a, project)}/versions`);
    expect(versions.map((version) => [version.version, version.text, version.savedBy])).toEqual([
      [2, "# Alpha\n\nA shop for bicycles.", "Owner"],
      [1, "", "Catervas"],
    ]);
    expect((await client.call<ContextFile>("GET", fileUrl(a, project))).text).toBe("# Alpha\n\nA shop for bicycles.");
    expect((await files(a)).sizes.alwaysLoaded.characters).toBe("# Alpha\n\nA shop for bicycles.".length);
  });

  it("refuses a save from an editor that opened an older version", async () => {
    const project = await idOf(a, "project");
    expect(await refusal(client.call("PUT", fileUrl(a, project), { text: "Late", version: 1 }))).toMatchObject({ status: 409 });
  });

  it("refuses a save over the kind's limit and keeps the old version", async () => {
    const project = await idOf(a, "project");
    const before = await client.call<ContextFile>("GET", fileUrl(a, project));
    const refused = await refusal(client.call("PUT", fileUrl(a, project), { text: "x".repeat(4001) }));
    expect(refused).toEqual({ status: 413, message: "The project description can hold at most 4,000 characters, and this text has 4,001. Make it shorter and save again." });
    const after = await client.call<ContextFile>("GET", fileUrl(a, project));
    expect(after).toEqual(before);
    expect((await client.call<{ versions: ContextVersion[] }>("GET", `${fileUrl(a, project)}/versions`)).versions).toHaveLength(2);
    // A text of exactly the limit is saved.
    expect((await client.call<ContextFile>("PUT", fileUrl(a, project), { text: "y".repeat(4000) })).version).toBe(3);
  });

  it("saves the memory as items, each with its id, kind and date, and checks each one", async () => {
    const memory = await idOf(a, "memory");
    const saved = await client.call<ContextFile>("PUT", fileUrl(a, memory), { items: [{ text: "Never push to main.", kind: "person-rule" }, { text: "The tests need Docker.", kind: "trap" }] });
    expect(saved.items).toHaveLength(2);
    expect(saved.items![0]).toMatchObject({ text: "Never push to main.", kind: "person-rule", source: "person" });
    expect(saved.items![0]!.id).toMatch(/^ctx_[a-z0-9]{8}$/);
    expect(saved.text).toBe(saved.items!.map(itemLine).join("\n"));
    // An item keeps its id, date and source when the person changes another one.
    const again = await client.call<ContextFile>("PUT", fileUrl(a, memory), { items: [saved.items![0], { id: saved.items![1]!.id, text: "The tests need Docker running." }] });
    expect(again.items![0]).toEqual(saved.items![0]);
    expect(again.items![1]).toMatchObject({ id: saved.items![1]!.id, kind: "trap", text: "The tests need Docker running." });
    expect(await refusal(client.call("PUT", fileUrl(a, memory), { items: [{ text: "x", kind: "codemap" }] }))).toMatchObject({ status: 400 });
    expect(await refusal(client.call("PUT", fileUrl(a, memory), { text: "plain text" }))).toMatchObject({ status: 400 });
    expect(await refusal(client.call("PUT", fileUrl(a, memory), { items: [{ text: "One.\n\nTwo.", kind: "trap" }] }))).toMatchObject({ status: 400 });
  });

  it("never reads or saves a file of workspace A through the routes of workspace B", async () => {
    const project = await idOf(a, "project");
    const before = await client.call<ContextFile>("GET", fileUrl(a, project));
    expect(await refusal(client.call("GET", fileUrl(b, project)))).toEqual({ status: 404, message: "That context file is not in this workspace." });
    expect(await refusal(client.call("PUT", fileUrl(b, project), { text: "Taken over" }))).toMatchObject({ status: 404 });
    expect(await refusal(client.call("GET", `${fileUrl(b, project)}/versions`))).toMatchObject({ status: 404 });
    expect(await client.call<ContextFile>("GET", fileUrl(a, project))).toEqual(before);
    // B's own files are its own.
    expect((await files(b)).files.map((file) => file.id)).not.toContain(project);
    expect((await files(b)).sizes.alwaysLoaded.characters).toBe(0);
    // An item id of A's memory, sent with B's memory, makes a new item in B and leaves A's item as it is.
    const aMemory = await client.call<ContextFile>("GET", fileUrl(a, await idOf(a, "memory")));
    const taken = aMemory.items![0]!;
    const bMemory = await client.call<ContextFile>("PUT", fileUrl(b, await idOf(b, "memory")), { items: [{ id: taken.id, text: "Taken over", kind: "trap" }] });
    expect(bMemory.items).toHaveLength(1);
    expect(bMemory.items![0]!.id).not.toBe(taken.id);
    expect((await client.call<ContextFile>("GET", fileUrl(a, await idOf(a, "memory")))).items![0]).toEqual(taken);
  });

  it("applies an approved proposal as a new version, and leaves the file as it is after a refusal", async () => {
    const memory = await idOf(a, "memory");
    const before = await client.call<ContextFile>("GET", fileUrl(a, memory));
    const proposed = client.daemon.manager.context.propose(a.id, {
      file: memory,
      action: "add",
      text: "Run pnpm build before the tests.",
      reason: "The tests read the built files.",
      evidence: "Card kcard_test, run 2 failed without it.",
      kind: "trap",
      conversation: "ses_one",
      source: "card kcard_test",
    });
    const other = client.daemon.manager.context.propose(a.id, {
      file: memory,
      action: "remove",
      item: before.items![0]!.id,
      reason: "No longer true.",
      evidence: "PR 12",
      kind: "person-rule",
      source: "card kcard_test",
    });
    const waiting = await client.call<{ proposals: ContextProposal[] }>("GET", `/api/workspaces/${a.id}/context/proposals?state=waiting`);
    expect(waiting.proposals.map((each) => each.id)).toEqual([proposed.id, other.id]);
    expect((await files(a)).waitingProposals).toBe(2);
    // The proposals of A are not reached through B.
    expect(await refusal(client.call("POST", `/api/workspaces/${b.id}/context/proposals/${proposed.id}/approve`, {}))).toMatchObject({ status: 404 });

    const approved = await client.call<{ proposal: ContextProposal; file: ContextFile }>("POST", `/api/workspaces/${a.id}/context/proposals/${proposed.id}/approve`, {});
    expect(approved.proposal).toMatchObject({ state: "approved", decidedBy: "Owner", appliedVersion: before.version + 1 });
    expect(approved.file.items!.map((item) => [item.text, item.kind, item.source])).toEqual([
      ...before.items!.map((item) => [item.text, item.kind, item.source]),
      ["Run pnpm build before the tests.", "trap", "card kcard_test"],
    ]);
    const { versions } = await client.call<{ versions: ContextVersion[] }>("GET", `${fileUrl(a, memory)}/versions`);
    expect(versions[0]).toMatchObject({ version: before.version + 1, proposalId: proposed.id });
    expect(await refusal(client.call("POST", `/api/workspaces/${a.id}/context/proposals/${proposed.id}/approve`, {}))).toMatchObject({ status: 409 });

    const refused = await client.call<{ proposal: ContextProposal }>("POST", `/api/workspaces/${a.id}/context/proposals/${other.id}/refuse`, {});
    expect(refused.proposal.state).toBe("refused");
    expect((await client.call<ContextFile>("GET", fileUrl(a, memory))).version).toBe(before.version + 1);
  });

  it("refuses a proposal with no evidence, of a kind that does not fit, that rewrites a whole file, or that breaks a limit", async () => {
    const context = client.daemon.manager.context;
    const project = await idOf(a, "project");
    const memory = await idOf(a, "memory");
    const workflow = await idOf(a, "workflow", "fix-bug");
    const base = { reason: "Because.", evidence: "PR 1", source: "card kcard_test" };
    expect(() => context.propose(a.id, { ...base, file: memory, action: "add", text: "A rule.", kind: "trap", evidence: " " })).toThrow("needs its evidence");
    expect(() => context.propose(a.id, { ...base, file: memory, action: "add", text: "A rule.", kind: "lesson" })).toThrow("one of these kinds");
    expect(() => context.propose(a.id, { ...base, file: memory, action: "add", text: "A rule.", kind: "codemap" })).toThrow("takes proposals of these kinds");
    expect(() => context.propose(a.id, { ...base, file: workflow, action: "add", text: "A step.", kind: "trap" })).toThrow("Only the person changes a workflow.");
    expect(() => context.propose(a.id, { ...base, file: memory, action: "rewrite", text: "All.", kind: "trap" })).toThrow("add, change or remove");
    expect(() => context.propose(a.id, { ...base, file: project, action: "add", text: "## Users\n\nShops.\n\n## Rules\n\nNone.", kind: "project-fact" })).toThrow("more than one heading");
    expect(() => context.propose(a.id, { ...base, file: memory, action: "change", item: "ctx_00000000", text: "New.", kind: "trap" })).toThrow("no item");
    // The project description is full (4,000 characters), so a new section takes it over its limit.
    expect(() => context.propose(a.id, { ...base, file: project, action: "add", text: "## Users\n\nShops.", kind: "project-fact" })).toThrow("at most 4,000 characters");
  });

  it("changes one section of the project description at a time", async () => {
    const context = client.daemon.manager.context;
    const project = await idOf(b, "project");
    await client.call("PUT", fileUrl(b, project), { text: "# Beta\n\nA bakery.\n\n## Users\n\nBakers.\n\n## Base branch\n\nmain" });
    const base = { reason: "Because.", evidence: "PR 2", source: "card kcard_test", kind: "project-fact" };
    const change = context.propose(b.id, { ...base, file: project, action: "change", item: "Users", text: "Bakers and their customers." });
    expect(context.approve(b.id, change.id, "Owner").file.text).toBe("# Beta\n\nA bakery.\n\n## Users\n\nBakers and their customers.\n\n## Base branch\n\nmain");
    const remove = context.propose(b.id, { ...base, file: project, action: "remove", item: "Base branch" });
    expect(context.removedShare(b.id, remove.id)).toBeGreaterThan(0);
    const add = context.propose(b.id, { ...base, file: project, action: "add", text: "## Verify\n\npnpm test" });
    context.approve(b.id, remove.id, "Owner");
    const after = context.approve(b.id, add.id, "Owner").file.text;
    expect(projectSections(after).map((section) => section.heading)).toEqual(["Beta", "Users", "Verify"]);
  });
});

describe("the shared limit of the text that loads on every call", () => {
  it("refuses a save that takes the project description, the code map indexes and the memory over 12,000 characters together", () => {
    const home = tempHome();
    try {
      const store = new Store(path.join(home, "catervas.db"));
      store.saveGroup({ id: "grp_one", ownerId: "local", name: "One", connectors: [], skills: [], github: null } as never);
      // Larger file limits than the defaults, so that the files alone can reach the shared limit of 12,000.
      const limits = { ...CONTEXT_LIMITS, files: { ...CONTEXT_LIMITS.files, project: 8000, memory: 8000 } };
      const context = new ContextCenter(store.context, { limits });
      context.ensureDefaults("grp_one");
      const project = context.byName("grp_one", "project", "project")!;
      const memory = context.byName("grp_one", "memory", "memory")!;
      context.save("grp_one", project.id, { text: "p".repeat(7000) }, "Owner");
      context.saveCodemap("grp_one", { kind: "codemap-index", repository: "catervas/shop", name: "index", text: "i".repeat(3000), describesCommit: "abc123" });
      const items = [{ text: "m".repeat(900), kind: "trap" }, { text: "n".repeat(900), kind: "trap" }, { text: "o".repeat(900), kind: "trap" }];
      expect(() => context.save("grp_one", memory.id, { items }, "Owner")).toThrow(/load on every call to the model, and together they can hold at most 12,000 characters/);
      expect(context.read("grp_one", memory.id)).toMatchObject({ version: 1, text: "", items: [] });
      expect(context.versions("grp_one", memory.id)).toHaveLength(1);
      // One item fits: 7,000 + 3,000 + about 930 is under 12,000.
      expect(context.save("grp_one", memory.id, { items: items.slice(0, 1) }, "Owner").version).toBe(2);
      expect(context.list("grp_one").sizes.alwaysLoaded.characters).toBeLessThanOrEqual(12000);
      store.close();
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("counts the code map indexes of all repositories together", () => {
    const files = [{ id: "one", kind: "codemap-index" as const, text: "a".repeat(3000) }];
    expect(contextSizeRefusal(files, { id: "two", kind: "codemap-index", text: "b".repeat(1001) })).toMatch(/all repositories can hold at most 4,000 characters together/);
    expect(contextSizeRefusal(files, { id: "two", kind: "codemap-index", text: "b".repeat(1000) })).toBeNull();
    // A workflow loads only when an agent opens it, so it never counts towards the shared limit.
    const full = [{ id: "p", kind: "project" as const, text: "p".repeat(4000) }, { id: "m", kind: "memory" as const, text: "m".repeat(4000) }, ...files];
    expect(contextSizeRefusal(full, { id: "w", kind: "workflow", text: "w".repeat(6000) })).toBeNull();
  });

  it("marks a code map note old, and keeps its items when the program writes its structure again", () => {
    const home = tempHome();
    try {
      const store = new Store(path.join(home, "catervas.db"));
      store.saveGroup({ id: "grp_two", ownerId: "local", name: "Two", connectors: [], skills: [], github: null } as never);
      const context = new ContextCenter(store.context);
      const note = context.saveCodemap("grp_two", { kind: "codemap-note", repository: "catervas/shop", name: "web", text: "- src/web/main.ts", describesCommit: "c1" });
      const proposal = context.propose("grp_two", { file: note.id, action: "add", text: "Never import the database from the web code.", reason: "A fault.", evidence: "PR 3", kind: "codemap", source: "card kcard_x" });
      context.approve("grp_two", proposal.id, "Owner");
      context.markOld("grp_two", note.id, true);
      expect(context.read("grp_two", note.id).old).toBe(true);
      const rebuilt = context.saveCodemap("grp_two", { kind: "codemap-note", repository: "catervas/shop", name: "web", text: "- src/web/app.ts", describesCommit: "c2" });
      expect(rebuilt).toMatchObject({ old: false, describesCommit: "c2", structure: "- src/web/app.ts", version: 3 });
      expect(rebuilt.items!.map((item) => item.text)).toEqual(["Never import the database from the web code."]);
      expect(rebuilt.text.startsWith("## Structure\n\n- src/web/app.ts\n\n## Notes\n\n- [ctx_")).toBe(true);
      store.close();
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
