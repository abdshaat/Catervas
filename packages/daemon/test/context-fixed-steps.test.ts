import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import {
  FIXED_STEP_LIMITS,
  REPAIR_LIMIT,
  agentPaths,
  cardBranch,
  cardWorkNote,
  failingLines,
  finishRefusal,
  verifyCommandOf,
  type AcceptanceCheck,
  type ContextFile,
} from "@catervas/core";
import type { ContextList } from "../src/context/context-center.js";
import { OPEN_PULL_REQUEST_TOOL, repositoryOfRemote } from "../src/context/fixed-steps.js";
import type { AgentView, GroupView, KanbanCardDetail } from "../src/index.js";
import { WORKSPACE_TEXT } from "../src/workspace-mcp.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * The fixed steps around Cato's work on a card on the installed version (card kcard_d059620fee, spec "Context center:
 * each project's context for Cato", section "Fixed steps around Cato's work"): verify before a pull request, the
 * refusal to finish a card with a check that is not passed, the pull request that Catervas opens when a conversation
 * forgot it, and the stop after three failed repairs. The agent is the stand-in harness under a manifest marked as
 * Cato. Its project folder holds a real git repository whose origin is a GitHub address, sent to a bare repository on
 * this computer, and a stand-in `gh` that records what it was asked.
 */

describe("the parts of the fixed steps with no input or output", () => {
  it("finds a repository's verify command in the project description", () => {
    const project = [
      "# Shop",
      "",
      "Verify command: `pnpm lint && pnpm test`",
      "",
      "## Verify",
      "- acme/api: `cargo test`",
      "- `go test ./...` for acme/worker",
    ].join("\n");
    expect(verifyCommandOf(project, "acme/shop")).toBe("pnpm lint && pnpm test");
    expect(verifyCommandOf(project, "acme/api")).toBe("cargo test");
    expect(verifyCommandOf(project, "acme/worker")).toBe("go test ./...");
    expect(verifyCommandOf("## Base branch\n`develop`", "acme/shop")).toBeNull();
    expect(verifyCommandOf("Verify for acme/api: `cargo test`", "acme/shop")).toBeNull();
    expect(verifyCommandOf("The verify command of shop is `pnpm test`.", "acme/shop")).toBe("pnpm test");
    expect(verifyCommandOf("```\nverify `rm -rf /`\n```", "acme/shop")).toBeNull();
  });

  it("gives at most 4,000 characters of failing lines, with the summary at the end", () => {
    const noise = Array.from({ length: 3000 }, (_, n) => `ok ${n} passes`).join("\n");
    const failures = Array.from({ length: 300 }, (_, n) => `\u001b[31mFAIL\u001b[0m test ${n}: expected 21, got 0`).join("\n");
    const output = `${noise}\n${failures}\nTests: 300 failed, 3000 passed`;
    const lines = failingLines(output);
    expect(lines.length).toBeLessThanOrEqual(FIXED_STEP_LIMITS.failingLines);
    expect(lines).toContain("FAIL test 0: expected 21, got 0");
    expect(lines).not.toContain("\u001b[");
    expect(lines).not.toContain("ok 5 passes");
    expect(lines.endsWith("Tests: 300 failed, 3000 passed")).toBe(true);
    expect(failingLines("all quiet\nbut exit 1")).toBe("all quiet\nbut exit 1");
  });

  it("refuses to finish while a check is open or failed, names the card's branch and offers open_pull_request", () => {
    const check = (position: number, state: AcceptanceCheck["state"]): AcceptanceCheck => ({
      card: "kcard_0123456789",
      id: `chk_0000000${position}`,
      position,
      requirement: `Check ${position}`,
      howToCheck: "",
      state,
      evidence: state === "open" ? "" : "seen",
      setBy: state === "open" ? null : "Ada",
      createdAt: 0,
      createdBy: "Catervas",
      updatedAt: 0,
    });
    expect(finishRefusal("Tax", [check(1, "passed"), check(2, "passed")])).toBeNull();
    const refusal = finishRefusal("Tax", [check(1, "passed"), check(2, "open"), check(3, "failed")])!;
    expect(refusal).toContain("2 acceptance checks are not passed");
    expect(refusal).toContain("2. [open] Check 2 (chk_00000002)");
    expect(refusal).toContain("3. [failed] Check 3 (chk_00000003)");
    expect(cardWorkNote("kcard_0123456789", null, [])).toContain("`card/kcard_0123456789`");
    expect(repositoryOfRemote("https://github.com/acme/shop.git")).toBe("acme/shop");
    expect(repositoryOfRemote("git@github.com:acme/shop")).toBe("acme/shop");
    expect(repositoryOfRemote("/tmp/shop.git")).toBeNull();
    expect(WORKSPACE_TEXT.tools().map((tool) => tool.name)).toContain("open_pull_request");
    expect(OPEN_PULL_REQUEST_TOOL.description.length).toBeLessThanOrEqual(2048);
  });
});

describe("the fixed steps around Cato's work on the installed version", () => {
  let home: string;
  let client: Client;
  let group: GroupView;
  let cato: AgentView;
  let project: string;
  let repo: string;
  let bare: string;
  const originalPath = process.env.PATH;

  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } }).trim();
  const ghLog = () => (fs.existsSync(path.join(home, "gh.log")) ? fs.readFileSync(path.join(home, "gh.log"), "utf8") : "");
  const newCard = (fields: Record<string, unknown>) => client.call<KanbanCardDetail>("POST", `/api/groups/${group.id}/kanban/cards`, fields);
  const tool = (agentId: string, sessionId: string, name: string, args: Record<string, unknown> = {}) => client.ask(agentId, sessionId, `workspace-tool ${name} ${JSON.stringify(args)}`);
  const checks = async (cardId: string) => (await client.call<{ checks: AcceptanceCheck[] }>("GET", `/api/workspaces/${group.id}/cards/${cardId}/checks`)).checks;
  const card = (cardId: string) => client.call<KanbanCardDetail>("GET", `/api/groups/${group.id}/kanban/cards/${cardId}`);
  const steps = () => client.daemon.manager.fixedSteps;
  const done = async () => (await client.call<{ columns: { id: string; name: string }[] }>("GET", `/api/groups/${group.id}/kanban`)).columns.find((column) => column.name === "Done")!;

  /** A worktree of the repository on the card's branch, with one commit that passes verify, or fails it. */
  function workOn(cardId: string, passes: boolean): string {
    const folder = path.join(project, `shop-${cardId}`);
    git(repo, "worktree", "add", "--quiet", "-b", cardBranch(cardId), folder, "main");
    fs.writeFileSync(path.join(folder, "invoice.ts"), "export const tax = 21;\n");
    if (passes) fs.writeFileSync(path.join(folder, "fixed"), "yes\n");
    git(folder, "add", "-A");
    git(folder, "commit", "--quiet", "-m", "Show the tax");
    return folder;
  }

  /** The card's conversation, once the card's first message has gone in and its reply has ended. */
  async function conversationOf(cardId: string): Promise<string> {
    let sessionId: string | null = null;
    await client.waitForEvents(cato.id, (events) => {
      sessionId = client.daemon.manager.store.teamConversation(cato.id, `card:${cardId}`);
      return sessionId !== null && events.some((stored) => stored.sessionId === sessionId && stored.event.type === "turn.end");
    });
    await steps().settled();
    return sessionId!;
  }

  beforeAll(async () => {
    home = tempHome();
    const bin = path.join(home, "host-bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "cato-standin"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "cato-standin 1.0.0"; exit 0; fi\nexec "${process.execPath}" "${fakeAgentPath}"\n`, { mode: 0o755 });
    // A stand-in gh: it records each call, lists no pull request, and opens pull request 1, 2, ... in turn.
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!/bin/sh\nprintf '%s\\n' "$*" >> "${home}/gh.log"\nif [ "$1 $2" = "pr list" ]; then echo '[]'; exit 0; fi\nif [ "$1 $2" = "pr create" ]; then n=$(grep -c '^pr create' "${home}/gh.log"); echo "https://github.com/acme/shop/pull/$n"; exit 0; fi\nexit 1\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
    fs.mkdirSync(path.join(home, "manifests"), { recursive: true });
    fs.writeFileSync(
      path.join(home, "manifests", "cato-standin.json"),
      JSON.stringify({ id: "cato-standin", displayName: "Cato stand-in", binaries: ["cato-standin"], launch: { kind: "binary", args: [] }, cato: true }),
    );
    client = await boot(home);
    group = await client.call("POST", "/api/groups", { name: "Shop" });
    cato = await client.createAgent({ name: "cato", harness: { id: "cato-standin" }, groupId: group.id, approvals: "auto-all" });

    // The project description names the verify command: it fails until the file "fixed" is committed.
    const list = await client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`);
    const description = list.files.find((file) => file.kind === "project")!;
    await client.call<ContextFile>("PUT", `/api/workspaces/${group.id}/context/files/${description.id}`, { text: "# Shop\n\nThe base branch is `main`.\n\nVerify command: `sh verify.sh`\n" });

    // The agent's project folder holds the repository, whose origin is GitHub's address, sent to a bare repository here.
    project = agentPaths(cato.id, home).workspace;
    bare = path.join(home, "remote", "shop.git");
    fs.mkdirSync(bare, { recursive: true });
    git(bare, "init", "--quiet", "--bare", "-b", "main");
    repo = path.join(project, "shop");
    fs.mkdirSync(repo, { recursive: true });
    git(repo, "init", "--quiet", "-b", "main");
    git(repo, "config", `url.${bare}.insteadOf`, "https://github.com/acme/shop.git");
    git(repo, "remote", "add", "origin", "https://github.com/acme/shop.git");
    fs.writeFileSync(path.join(repo, "verify.sh"), 'if [ -f fixed ]; then echo "Tests: 4 passed"; else echo "ok 1 total"; echo "ok 2 rate"; echo "ok 3 page"; echo "ok 4 sum"; echo "FAIL invoice.test.ts: expected 21, got 0"; echo "Tests: 1 failed, 3 passed"; exit 1; fi\n');
    git(repo, "add", "-A");
    git(repo, "commit", "--quiet", "-m", "Start");
    git(repo, "push", "--quiet", "origin", "main");
  });

  afterEach(async () => {
    await steps().settled();
    client.daemon.manager.notices.release(group.id, "test");
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    process.env.PATH = originalPath;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("refuses Cato's finish with a check open, and opens the pull request that the conversation forgot (finished check 6)", async () => {
    const made = await newCard({ title: "Show tax on invoices", description: "- [ ] The total shows the tax\n- [ ] A test covers it", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    expect((await checks(made.id)).map((each) => each.state)).toEqual(["open", "open"]);

    // Cato commits on the card's branch and ends a reply with no pull request: Catervas runs verify and opens one.
    workOn(made.id, true);
    await client.ask(cato.id, sessionId, "I committed the tax.");
    await steps().settled();
    expect(ghLog()).toMatch(new RegExp(`^pr create --repo acme/shop --base main --head ${cardBranch(made.id)} --title Show tax on invoices --body Catervas opened this pull request`, "m"));
    expect(git(bare, "branch", "--list", cardBranch(made.id))).toContain(cardBranch(made.id));
    const after = await card(made.id);
    expect(after.comments?.at(-1)?.body ?? "").toMatch(/Catervas opened the pull request https:\/\/github\.com\/acme\/shop\/pull\/1, because the conversation ended with commits/);
    expect(steps().state(group.id, made.id)).toMatchObject({ verifyPassed: true, pullRequest: "https://github.com/acme/shop/pull/1", pullRequestBy: "Catervas", failures: 0 });

    // The next end of a reply opens no second pull request.
    await client.ask(cato.id, sessionId, "Anything else?");
    await steps().settled();
    expect(ghLog().match(/^pr create/gm)).toHaveLength(1);

    // Cato tries to finish the card with its checks open: both ways are refused, and the card stays where it is.
    expect(await tool(cato.id, sessionId, "move_board_card", { card: made.id, column: "Done" })).toMatch(/cannot be finished yet: 2 acceptance checks are not passed/);
    expect(await tool(cato.id, sessionId, "finish_task", { card: made.id, note: "Built." })).toMatch(/cannot be finished yet/);
    expect((await card(made.id)).columnId).toBe(made.columnId);

    // A person's move is never refused: the person is one of those who mark checks.
    expect((await client.call<KanbanCardDetail>("POST", `/api/groups/${group.id}/kanban/cards/${made.id}/move`, { columnId: (await done()).id })).columnId).toBe((await done()).id);
  });

  it("runs verify before open_pull_request, gives only the failing lines, and lets Cato finish once verify marked every check", async () => {
    const made = await newCard({ title: "Round the tax", description: "- [ ] Totals round to cents", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const [check] = await checks(made.id);
    const folder = workOn(made.id, false);
    // Held notices keep Catervas's message about the failure out of the conversation, so that this test decides
    // when the next reply happens. The next test lets such messages go.
    client.daemon.manager.notices.hold(group.id, "test");

    const failed = await tool(cato.id, sessionId, "open_pull_request", { title: "Round the tax", body: "Rounds totals.", checks: [{ check: check!.id, evidence: "invoice.test.ts" }] });
    expect(failed).toContain("Catervas ran the verify command `sh verify.sh`");
    expect(failed).toContain("FAIL invoice.test.ts: expected 21, got 0");
    expect(failed).toContain("No pull request was opened.");
    expect(failed).not.toContain("ok 1 total");
    expect((await checks(made.id))[0]!.state).toBe("open");
    // The reply that called the tool ended on the commit that failed. Cato saw the lines in the tool's answer, so the
    // end of that reply counts nothing: Catervas only tells Cato about the commit in the conversation.
    await steps().settled();
    expect(steps().state(group.id, made.id)).toMatchObject({ failures: 1, toldCommit: expect.stringMatching(/^[0-9a-f]{40}$/) });

    fs.writeFileSync(path.join(folder, "fixed"), "yes\n");
    git(folder, "add", "-A");
    git(folder, "commit", "--quiet", "-m", "Fix the rounding");
    const opened = await tool(cato.id, sessionId, "open_pull_request", { title: "Round the tax", body: "Rounds totals.", checks: [{ check: check!.id, evidence: "invoice.test.ts passed." }] });
    expect(opened).toMatch(/The pull request is open: https:\/\/github\.com\/acme\/shop\/pull\/\d+/);
    expect(opened).toContain("Verify marked check 1");
    expect((await checks(made.id))[0]).toMatchObject({ state: "passed", setBy: "Catervas verify", evidence: expect.stringContaining("Verify `sh verify.sh` passed at") });
    expect(steps().state(group.id, made.id)).toMatchObject({ failures: 0, pullRequestBy: "cato" });

    expect(await tool(cato.id, sessionId, "move_board_card", { card: made.id, column: "Done" })).not.toMatch(/cannot be finished/);
    expect((await card(made.id)).columnId).toBe((await done()).id);
    await steps().settled();
    client.daemon.manager.notices.release(group.id, "test");
  });

  it(`stops the card's work after ${REPAIR_LIMIT} failed repairs, writes the cause on the card and gives it to the person`, async () => {
    const made = await newCard({ title: "Show the rate", description: "- [ ] The page shows the rate", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    workOn(made.id, false);
    const before = ghLog();

    // The stand-in never repairs anything, so each message Catervas sends ends on the same failed commit.
    await client.ask(cato.id, sessionId, "I committed the rate.");
    const end = Date.now() + 20_000;
    while (steps().state(group.id, made.id).stoppedAt === null && Date.now() < end) {
      await steps().settled();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const state = steps().state(group.id, made.id);
    expect(state).toMatchObject({ failures: REPAIR_LIMIT + 1, verifyPassed: false });
    expect(state.stoppedAt).not.toBeNull();
    const after = await card(made.id);
    expect(after.assignee).toMatchObject({ kind: "owner" });
    expect(after.comments?.at(-1)?.body ?? "").toMatch(/Catervas stopped the work on this card: verify \(`sh verify.sh`\) failed after 3 repairs/);
    expect(ghLog()).toBe(before);
    const told = client.daemon.manager.store
      .recentEventsOfType(cato.id, "message.delta", 5000)
      .filter((stored) => stored.sessionId === sessionId && stored.event.type === "message.delta" && stored.event.role === "user" && stored.event.text.includes("Catervas ran the verify command"));
    expect(told.length).toBe(REPAIR_LIMIT);

    // A stopped card gets no more steps; open_pull_request says to stop.
    expect(await tool(cato.id, sessionId, "open_pull_request", { title: "x", body: "y" })).toMatch(/given to the person|stopped the work/);
  });

  it(`counts each failed commit once through open_pull_request, and stops at the ${REPAIR_LIMIT + 1}th`, async () => {
    const made = await newCard({ title: "Show the currency", description: "- [ ] The page shows the currency", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const folder = workOn(made.id, false);
    client.daemon.manager.notices.hold(group.id, "test");
    for (let attempt = 1; attempt <= REPAIR_LIMIT + 1; attempt++) {
      if (attempt > 1) {
        fs.writeFileSync(path.join(folder, "invoice.ts"), `export const tax = ${20 + attempt};\n`);
        git(folder, "commit", "--quiet", "-am", `Try ${attempt}`);
      }
      const answer = await tool(cato.id, sessionId, "open_pull_request", { title: "Currency", body: "Shows it." });
      // A second call on the same commit gives the same lines and counts nothing.
      if (attempt === 1) expect(await tool(cato.id, sessionId, "open_pull_request", { title: "Currency", body: "Shows it." })).toContain(`repair 1 of ${REPAIR_LIMIT}`);
      await steps().settled();
      expect(steps().state(group.id, made.id).failures).toBe(attempt);
      if (attempt <= REPAIR_LIMIT) expect(answer).toContain(`This is repair ${attempt} of ${REPAIR_LIMIT}`);
      else expect(answer).toMatch(/Catervas stopped the work on this card and gave it to the person/);
    }
    expect((await card(made.id)).assignee).toMatchObject({ kind: "owner" });
    client.daemon.manager.notices.release(group.id, "test");
  });

  it("opens a task of an epic's pull request into the epic's branch, made from the base branch when GitHub lacks it", async () => {
    await tool(cato.id, (await client.newSession(cato.id)).id, "create_page", { name: "Tax spec", markdown: "# Goal\n\nShow the tax." });
    const helperSession = (await client.newSession(cato.id)).id;
    const epic = JSON.parse(await tool(cato.id, helperSession, "create_epic", { title: "Tax epic", spec_page: "Tax spec", cards: [{ key: "a", title: "Show the tax line", done_when: ["the invoice shows a tax line"] }] }));
    const task = epic.keys.a as string;
    await client.call("PATCH", `/api/groups/${group.id}/kanban/cards/${task}`, { assignee: cato.id });
    const sessionId = await conversationOf(task);
    const branch = client.daemon.manager.kanban.epicBranchOf(group.id, task)!;
    expect(branch).toMatch(/^epic-tax-epic-/);
    workOn(task, true);
    const [check] = await checks(task);
    const opened = await tool(cato.id, sessionId, "open_pull_request", { title: "Tax line", body: "Adds it.", checks: [{ check: check!.id, evidence: "invoice.test.ts passed." }] });
    expect(opened).toContain("The pull request is open");
    expect(ghLog()).toMatch(new RegExp(`^pr create --repo acme/shop --base ${branch} --head ${cardBranch(task)} `, "m"));
    // The epic's branch was made on the remote from main.
    expect(git(bare, "rev-parse", branch)).toBe(git(bare, "rev-parse", "main"));
    expect(await tool(cato.id, sessionId, "finish_task", { card: task, note: "The tax line shows." })).not.toMatch(/cannot be finished/);
  });

  it("does not refuse Cato's finish of a card with no code, or with no verify command", async () => {
    const made = await newCard({ title: "Write the release notes", description: "- [ ] The notes are written", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    expect(await tool(cato.id, sessionId, "move_board_card", { card: made.id, column: "Done" })).not.toMatch(/cannot be finished/);
    expect((await card(made.id)).columnId).toBe((await done()).id);
  });

  it("leaves another program's moves alone", async () => {
    const other = await client.createAgent({ name: "helper", groupId: group.id, approvals: "auto-all" });
    const made = await newCard({ title: "Write the notes", description: "- [ ] The notes are written", assignee: other.id });
    const session = await client.newSession(other.id);
    expect(await tool(other.id, session.id, "move_board_card", { card: made.id, column: "Done" })).not.toMatch(/cannot be finished/);
    expect((await card(made.id)).columnId).toBe((await done()).id);
  });
});
