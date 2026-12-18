import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import {
  FIXED_STEP_LIMITS,
  REPAIR_LIMIT,
  SECOND_CHECK_LIMITS,
  agentPaths,
  cardBranch,
  cardWorkNote,
  failingLines,
  finishRefusal,
  judgeRefusedWords,
  judgeStepText,
  verifyCommandOf,
  type AcceptanceCheck,
  type ContextFile,
} from "@catervas/core";
import type { ContextList } from "../src/context/context-center.js";
import { JUDGE_CHANGE_TOOL, MARK_CHECK_TOOL, OPEN_PULL_REQUEST_TOOL, repositoryOfRemote } from "../src/context/fixed-steps.js";
import type { AgentView, GroupView, KanbanCardDetail } from "../src/index.js";
import { isFinishStep, isSecondCheckTool } from "../src/job-runs.js";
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
    // A repository named in backticks on the line of its command (found by the real proof on 15 December 2026).
    const listed = "## Repositories\n\n- `acme/shop`. Verify command: `sh verify.sh`\n- `acme/api`: verify with `cargo test`";
    expect(verifyCommandOf(listed, "acme/shop")).toBe("sh verify.sh");
    expect(verifyCommandOf(listed, "acme/api")).toBe("cargo test");
    expect(verifyCommandOf("- `shop`: verify with `pnpm test`", "acme/shop")).toBe("pnpm test");
    expect(verifyCommandOf("Verify with `pnpm test` in `packages/web`.", "acme/shop")).toBe("pnpm test");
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
    expect(WORKSPACE_TEXT.tools().map((tool) => tool.name)).toEqual(expect.arrayContaining(["judge_change", "mark_acceptance_check"]));
    for (const each of [JUDGE_CHANGE_TOOL, MARK_CHECK_TOOL]) expect(each.description.length).toBeLessThanOrEqual(2048);
  });

  it("knows Catervas's own tools of a run by the title Goose gives them", () => {
    // Goose 1.62.0 gives no toolName in its approval requests, only a title in the call and the request.
    expect(isFinishStep(undefined, "catervas-jobs: finish step")).toBe(true);
    expect(isSecondCheckTool("context-judge", undefined, "catervas-workspace: judge change")).toBe(true);
    expect(isSecondCheckTool("context-evaluator", "catervas-workspace: mark acceptance check")).toBe(true);
    expect(isSecondCheckTool("context-evaluator", "catervas-workspace: judge change")).toBe(false);
    expect(isSecondCheckTool("weekly report", "mcp__catervas-workspace__judge_change")).toBe(false);
    expect(isFinishStep("shell · echo catervas-jobs finish_step")).toBe(false);
  });

  it("keeps the judge's step within a job step, with the card, its checks and as much of the change as fits", () => {
    const check: AcceptanceCheck = { card: "kcard_0123456789", id: "chk_0000000a", position: 1, requirement: "The total shows the tax", howToCheck: "", state: "open", evidence: "", setBy: null, createdAt: 0, createdBy: "Catervas", updatedAt: 0 };
    const step = judgeStepText({
      cardId: "kcard_0123456789",
      title: "Tax",
      description: "Show the tax.",
      checks: [check],
      named: [{ check: check.id, evidence: "tax.test.ts passed" }],
      repository: "acme/shop",
      base: "main",
      commit: "a".repeat(40),
      files: " invoice.ts | 2 +-",
      diff: `+${"x".repeat(50_000)}`,
    });
    expect(step.length).toBeLessThanOrEqual(SECOND_CHECK_LIMITS.step);
    expect(step).toContain("1. [open] The total shows the tax (chk_0000000a)");
    expect(step).toContain("- chk_0000000a: tax.test.ts passed");
    expect(step).toContain("the rest of the change is cut");
    expect(judgeRefusedWords({ commit: "b".repeat(40), reason: "It also rewrites the README.", repair: 2 })).toMatch(/refused the change at commit b{12}[^]*This is repair 2 of 3[^]*\(Catervas's judge sent this message\.\)$/);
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

  /** Wait until `check` gives something, such as the judge's run having answered. */
  async function until<T>(check: () => T | Promise<T>, ms = 20_000): Promise<NonNullable<T>> {
    const end = Date.now() + ms;
    for (;;) {
      await steps().settled();
      const value = await check();
      if (value) return value as NonNullable<T>;
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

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
    // The judge, a run of Catervas's own job in a conversation of its own, accepts the change first.
    await until(() => steps().state(group.id, made.id).pullRequest);
    const judge = steps().state(group.id, made.id).secondCheck.judge!;
    expect(judge).toMatchObject({ state: "accepted", ask: null });
    expect(judge.runId).not.toBeNull();
    expect([...client.daemon.manager.store.runSessions(cato.id)].find(([, run]) => run.runId === judge.runId)?.[0]).not.toBe(sessionId);
    expect(ghLog()).toMatch(new RegExp(`^pr create --repo acme/shop --base main --head ${cardBranch(made.id)} --title Show tax on invoices --body Catervas opened this pull request`, "m"));
    expect(git(bare, "branch", "--list", cardBranch(made.id))).toContain(cardBranch(made.id));
    const after = await card(made.id);
    expect(after.comments?.map((each) => each.body).join("\n") ?? "").toMatch(/Catervas opened the pull request https:\/\/github\.com\/acme\/shop\/pull\/1, because the conversation ended with commits.*Catervas's judge accepted the change/);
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

  it("refuses Cato's finish before verify ever ran on the commits of the card's branch (finished check 6)", async () => {
    // The real proof with Cato: Cato committed, moved the card to Done itself, and ended. Verify had not run on the card,
    // so Catervas allowed the move with the check still open (card kcard_8ebc4e38fb). Commits on the card's branch now
    // count as code work that verify must check first.
    const made = await newCard({ title: "Show the rate", description: "- [ ] The page shows the tax rate", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    workOn(made.id, true);
    expect(steps().state(group.id, made.id).verifyCommand).toBeNull();
    const refused = await tool(cato.id, sessionId, "move_board_card", { card: made.id, column: "Done" });
    expect(refused).toContain(`The card's branch ${cardBranch(made.id)} has 1 commit that verify has not checked yet.`);
    expect(refused).toMatch(/cannot be finished yet: one acceptance check is not passed/);
    expect((await card(made.id)).columnId).toBe(made.columnId);
    // The end of that reply ran verify, and the board's own guard refuses from then on.
    await steps().settled();
    expect(await tool(cato.id, sessionId, "finish_task", { card: made.id, note: "Built." })).toMatch(/cannot be finished yet/);
    expect((await card(made.id)).columnId).toBe(made.columnId);
    await until(() => steps().state(group.id, made.id).pullRequest);
  });

  it("opens the forgotten pull request of a card that is already in Done (finished check 6)", async () => {
    // A person's move is never refused, and a card in Done must not keep Catervas from opening the pull request.
    const made = await newCard({ title: "Show the rate twice", description: "- [ ] The page shows the tax rate twice", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    await client.call<KanbanCardDetail>("POST", `/api/groups/${group.id}/kanban/cards/${made.id}/move`, { columnId: (await done()).id });
    expect((await card(made.id)).columnId).toBe((await done()).id);
    workOn(made.id, true);
    await client.ask(cato.id, sessionId, "I committed the rate.");
    const url = await until(() => steps().state(group.id, made.id).pullRequest);
    expect(ghLog()).toMatch(new RegExp(`^pr create --repo acme/shop --base main --head ${cardBranch(made.id)} --title Show the rate twice --body Catervas opened this pull request`, "m"));
    expect(steps().state(group.id, made.id)).toMatchObject({ verifyPassed: true, pullRequestBy: "Catervas" });
    expect((await card(made.id)).comments?.map((each) => each.body).join("\n") ?? "").toContain(`Catervas opened the pull request ${url}`);
    // The next end of a reply in the finished card opens no second pull request.
    const opened = ghLog().match(/^pr create/gm)!.length;
    await client.ask(cato.id, sessionId, "Anything else?");
    await steps().settled();
    expect(ghLog().match(/^pr create/gm)).toHaveLength(opened);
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
    const asked = await tool(cato.id, sessionId, "open_pull_request", { title: "Round the tax", body: "Rounds totals.", checks: [{ check: check!.id, evidence: "invoice.test.ts passed." }] });
    expect(asked).toContain("Verify `sh verify.sh` passed at commit");
    expect(asked).toContain("No pull request is open yet");
    // Verify passed, but the failures count from zero only once the judge accepts.
    expect(steps().state(group.id, made.id).failures).toBe(1);
    await until(() => steps().state(group.id, made.id).pullRequest);
    expect(ghLog()).toMatch(/^pr create --repo acme\/shop --base main --head card\/\S+ --title Round the tax --body Rounds totals\.\n\nVerify: `sh verify\.sh` passed at commit [0-9a-f]{12}\.\nCatervas's judge accepted the change/m);
    expect((await checks(made.id))[0]).toMatchObject({ state: "passed", setBy: "Catervas verify", evidence: expect.stringContaining("The judge found the change meets it. Verify `sh verify.sh` passed at") });
    expect(steps().state(group.id, made.id)).toMatchObject({ failures: 0, pullRequestBy: "cato" });

    expect(await tool(cato.id, sessionId, "move_board_card", { card: made.id, column: "Done" })).not.toMatch(/cannot be finished/);
    expect((await card(made.id)).columnId).toBe((await done()).id);
    await steps().settled();
    client.daemon.manager.notices.release(group.id, "test");
  });

  it("names the steps after the pull request, the handover and the lesson, when it tells Cato the pull request is open", async () => {
    // The real proof with Cato on Haiku (card kcard_b30c87e789): told only "The pull request is open", Cato took it as
    // the end of the card and never proposed a lesson. The message must name what comes next.
    const made = await newCard({ title: "Show the total", description: "- [ ] The page shows the total", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const [check] = await checks(made.id);
    workOn(made.id, true);
    expect(await tool(cato.id, sessionId, "open_pull_request", { title: "Total", body: "Shows it.", checks: [{ check: check!.id, evidence: "total.test.ts passed." }] })).toContain("No pull request is open yet");
    await until(() => steps().state(group.id, made.id).pullRequest);
    const told = await until(() =>
      client.daemon.manager.store
        .recentEventsOfType(cato.id, "message.delta", 5000)
        .map((stored) => (stored.sessionId === sessionId && stored.event.type === "message.delta" && stored.event.role === "user" ? stored.event.text : ""))
        .find((text) => text.includes("The pull request is open")),
    );
    expect(told).toContain("write_card_handover");
    expect(told).toContain("propose_context_change");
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

  it("leaves the index of Cato's worktree alone while it reads the branch's facts, so that Cato's own commit never meets a lock", async () => {
    // A plain `git status` saves a refreshed index and holds the worktree's index.lock while it does. A commit that
    // Cato (or a test) makes at that moment then fails with "index.lock: File exists" (card kcard_826ec0fed1).
    const made = await newCard({ title: "Show the discount", description: "- [ ] The page shows the discount", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const folder = workOn(made.id, false);
    client.daemon.manager.notices.hold(group.id, "test");
    // Same contents, older times: the index's saved file times no longer match, so a `git status` that may write saves a new index.
    const past = new Date(Date.now() - 3_600_000);
    fs.utimesSync(path.join(folder, "invoice.ts"), past, past);
    const index = path.resolve(folder, git(folder, "rev-parse", "--git-path", "index"));
    const before = fs.readFileSync(index);
    expect(await tool(cato.id, sessionId, "open_pull_request", { title: "Discount", body: "Shows it." })).toContain("Catervas ran the verify command");
    await steps().settled();
    expect(fs.readFileSync(index).equals(before)).toBe(true);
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
    expect(await tool(cato.id, sessionId, "open_pull_request", { title: "Tax line", body: "Adds it.", checks: [{ check: check!.id, evidence: "invoice.test.ts passed." }] })).toContain("No pull request is open yet");
    await until(() => steps().state(group.id, task).pullRequest);
    expect(ghLog()).toMatch(new RegExp(`^pr create --repo acme/shop --base ${branch} --head ${cardBranch(task)} `, "m"));
    // The epic's branch was made on the remote from main.
    expect(git(bare, "rev-parse", branch)).toBe(git(bare, "rev-parse", "main"));
    expect(await tool(cato.id, sessionId, "finish_task", { card: task, note: "The tax line shows." })).not.toMatch(/cannot be finished/);
  });

  it("lets the judge refuse a change that goes beyond the card, counts the refusal as a repair, and opens the pull request once it accepts (finished check 5)", async () => {
    const made = await newCard({ title: "Show the tax rate", description: "- [ ] The rate shows\n\njudge: refuse, accept", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const [check] = await checks(made.id);
    const folder = workOn(made.id, true);
    client.daemon.manager.notices.hold(group.id, "test");
    const before = ghLog();

    expect(await tool(cato.id, sessionId, "open_pull_request", { title: "Rate", body: "Shows it.", checks: [{ check: check!.id, evidence: "rate.test.ts" }] })).toContain("No pull request is open yet");
    await until(() => steps().state(group.id, made.id).secondCheck.judge?.told);
    expect(steps().state(group.id, made.id)).toMatchObject({ failures: 1, pullRequest: null, secondCheck: { judge: { state: "refused", reason: expect.stringContaining("README") } } });
    expect(ghLog().match(/^pr create/gm)?.length ?? 0).toBe(before.match(/^pr create/gm)?.length ?? 0);
    expect((await card(made.id)).comments?.at(-1)?.body).toMatch(/^Catervas's judge refused the change at commit [0-9a-f]{12}: The change also rewrites the README/);
    expect((await checks(made.id))[0]!.state).toBe("open");
    // Asking again on the same commit gives the same refusal and counts nothing.
    const again = await tool(cato.id, sessionId, "open_pull_request", { title: "Rate", body: "Shows it." });
    expect(again).toContain("Catervas's judge refused the change at commit");
    expect(again).toContain("This is repair 1 of 3");
    expect(steps().state(group.id, made.id).failures).toBe(1);

    // Cato takes the extra part out and asks again: the judge of the new commit accepts.
    fs.writeFileSync(path.join(folder, "invoice.ts"), "export const tax = 21; // rate\n");
    git(folder, "commit", "--quiet", "-am", "Only the rate");
    expect(await tool(cato.id, sessionId, "open_pull_request", { title: "Rate", body: "Shows it.", checks: [{ check: check!.id, evidence: "rate.test.ts passed." }] })).toContain("No pull request is open yet");
    await until(() => steps().state(group.id, made.id).pullRequest);
    expect(steps().state(group.id, made.id)).toMatchObject({ failures: 0, secondCheck: { judge: { state: "accepted" } } });
    expect((await checks(made.id))[0]).toMatchObject({ state: "passed", setBy: "Catervas verify" });
    // Neither Cato's own conversation nor any other can answer for the judge or mark a check for the evaluator.
    expect(await tool(cato.id, sessionId, "judge_change", { verdict: "accept", reason: "Fine." })).toMatch(/Only Catervas's judge calls judge_change/);
    expect(await tool(cato.id, sessionId, "mark_acceptance_check", { check: check!.id, state: "passed", evidence: "Seen." })).toMatch(/Only Catervas's evaluator calls mark_acceptance_check/);
    client.daemon.manager.notices.release(group.id, "test");
  });

  it(`stops the card's work when the judge refused after ${REPAIR_LIMIT} repairs, counting a failed verify before it`, async () => {
    const made = await newCard({ title: "Show the date", description: "- [ ] The date shows\n\njudge: refuse", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const folder = workOn(made.id, false);
    client.daemon.manager.notices.hold(group.id, "test");
    expect(await tool(cato.id, sessionId, "open_pull_request", { title: "Date", body: "Shows it." })).toContain("This is repair 1 of 3");
    fs.writeFileSync(path.join(folder, "fixed"), "yes\n");
    for (let attempt = 1; attempt <= REPAIR_LIMIT; attempt++) {
      fs.writeFileSync(path.join(folder, "invoice.ts"), `export const tax = ${30 + attempt};\n`);
      git(folder, "add", "-A");
      git(folder, "commit", "--quiet", "-m", `Try ${attempt}`);
      await tool(cato.id, sessionId, "open_pull_request", { title: "Date", body: "Shows it." });
      await until(() => steps().state(group.id, made.id).secondCheck.judge?.told);
      expect(steps().state(group.id, made.id).failures).toBe(attempt + 1);
    }
    const after = await card(made.id);
    expect(after.assignee).toMatchObject({ kind: "owner" });
    expect(after.comments?.at(-1)?.body).toMatch(/^Catervas stopped the work on this card: the judge refused the change after 3 repairs/);
    expect(steps().state(group.id, made.id).pullRequest).toBeNull();
    client.daemon.manager.notices.release(group.id, "test");
  });

  it("tests a check with a screen in a separate evaluator conversation, which marks it with a screenshot on the card (finished check 8)", async () => {
    const made = await newCard({ title: "Show the tax line", description: "- [ ] The invoice screen shows the tax line\n- [ ] A test covers the tax line", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const [screen, test] = await checks(made.id);
    workOn(made.id, true);
    client.daemon.manager.notices.hold(group.id, "test");
    await tool(cato.id, sessionId, "open_pull_request", {
      title: "Tax line",
      body: "Adds it.",
      checks: [
        { check: screen!.id, evidence: "I looked at it." },
        { check: test!.id, evidence: "tax-line.test.ts passed." },
      ],
    });
    await until(() => steps().state(group.id, made.id).pullRequest);
    const judge = steps().state(group.id, made.id).secondCheck.judge!;
    expect(judge).toMatchObject({ state: "accepted", screen: [screen!.id] });
    // Verify marks the test check; the screen check waits for the evaluator, whatever Cato said about it.
    expect((await checks(made.id)).map((each) => [each.state, each.setBy])).toEqual([
      ["open", null],
      ["passed", "Catervas verify"],
    ]);

    const evaluator = await until(() => (steps().state(group.id, made.id).secondCheck.evaluator?.state === "done" ? steps().state(group.id, made.id).secondCheck.evaluator : null));
    expect(evaluator).toMatchObject({ commit: judge.commit, checks: [screen!.id], marked: [screen!.id], pullRequest: steps().state(group.id, made.id).pullRequest });
    const runs = client.daemon.manager.store.runSessions(cato.id);
    const evaluatorConversation = [...runs].find(([, run]) => run.runId === evaluator.runId)?.[0];
    const judgeConversation = [...runs].find(([, run]) => run.runId === judge.runId)?.[0];
    expect(new Set([evaluatorConversation, judgeConversation, sessionId]).size).toBe(3);
    const [marked] = await checks(made.id);
    expect(marked).toMatchObject({ state: "passed", setBy: "Catervas evaluator", evidence: expect.stringMatching(/the tax line shows 21 %\. Tested on a screen at commit [0-9a-f]{12}\. Screenshots on the card: chk_[0-9a-f]{8}\.png/) });
    const files = (await card(made.id)).files ?? [];
    expect(files.map((file) => file.name)).toContain(`${screen!.id}.png`);
    await until(async () => (await card(made.id)).comments?.some((each) => each.body.startsWith("Catervas's evaluator tested the change")));

    // Every check is passed, so Cato may finish the card.
    expect(await tool(cato.id, sessionId, "move_board_card", { card: made.id, column: "Done" })).not.toMatch(/cannot be finished/);
    client.daemon.manager.notices.release(group.id, "test");
  });

  it("counts a check that the evaluator found failed as a repair, and keeps the card from being finished", async () => {
    const made = await newCard({ title: "Show the total", description: "- [ ] The invoice screen shows the total (the stand-in finds it failed)", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const [screen] = await checks(made.id);
    workOn(made.id, true);
    client.daemon.manager.notices.hold(group.id, "test");
    await tool(cato.id, sessionId, "open_pull_request", { title: "Total", body: "Shows it.", checks: [{ check: screen!.id, evidence: "Looked." }] });
    await until(() => steps().state(group.id, made.id).secondCheck.evaluator?.state === "done");
    await until(async () => (await card(made.id)).comments?.some((each) => each.body.startsWith("Catervas's evaluator tested the change")));
    expect((await checks(made.id))[0]).toMatchObject({ state: "failed", setBy: "Catervas evaluator" });
    expect(steps().state(group.id, made.id).failures).toBe(1);
    expect(await tool(cato.id, sessionId, "move_board_card", { card: made.id, column: "Done" })).toMatch(/cannot be finished yet/);
    client.daemon.manager.notices.release(group.id, "test");
  });

  it("opens the pull request with no check marked when the judge's run ends with no answer", async () => {
    const made = await newCard({ title: "Show the name", description: "- [ ] The name shows\n\njudge: forget", assignee: cato.id });
    const sessionId = await conversationOf(made.id);
    const [check] = await checks(made.id);
    workOn(made.id, true);
    client.daemon.manager.notices.hold(group.id, "test");
    await tool(cato.id, sessionId, "open_pull_request", { title: "Name", body: "Shows it.", checks: [{ check: check!.id, evidence: "name.test.ts passed." }] });
    await until(() => steps().state(group.id, made.id).pullRequest);
    expect(steps().state(group.id, made.id).secondCheck.judge).toMatchObject({ state: "none", reason: "Its run ended with no answer." });
    expect(ghLog()).toMatch(/--title Name --body Shows it\.\n\nVerify: `sh verify\.sh` passed at commit [0-9a-f]{12}\.\nCatervas's judge gave no answer \(Its run ended with no answer\), so no check was marked\./);
    expect((await checks(made.id))[0]!.state).toBe("open");
    client.daemon.manager.notices.release(group.id, "test");
  });

  it("goes on with a judge that waited or ran when Catervas stopped, from what the card keeps", async () => {
    // The line of waiting judges is in memory only. A card's own state is what is left after a restart, so this test
    // writes that state directly, as a stopped Catervas left it, and lets the fixed steps find it.
    const waiting = await newCard({ title: "Show the VAT", description: "- [ ] The VAT shows", assignee: cato.id });
    const ran = await newCard({ title: "Show the fee", description: "- [ ] The fee shows", assignee: cato.id });
    const sessions = { [waiting.id]: await conversationOf(waiting.id), [ran.id]: await conversationOf(ran.id) };
    client.daemon.manager.notices.hold(group.id, "test");
    for (const [made, state] of [
      [waiting, "waiting"],
      [ran, "running"],
    ] as const) {
      const sessionId = sessions[made.id]!;
      const folder = workOn(made.id, true);
      const head = git(folder, "rev-parse", "HEAD");
      const checks = (await client.call<{ checks: AcceptanceCheck[] }>("GET", `/api/workspaces/${group.id}/cards/${made.id}/checks`)).checks;
      const step = judgeStepText({ cardId: made.id, title: made.title, description: made.description ?? "", checks, named: [], repository: "acme/shop", base: "main", commit: head, files: "", diff: "" });
      client.daemon.manager.context.keepFixedSteps(group.id, {
        ...steps().state(group.id, made.id),
        verifiedCommit: head,
        verifyPassed: true,
        verifyCommand: "sh verify.sh",
        secondCheck: { judge: { commit: head, state, runId: state === "running" ? "run_gone" : null, agentId: cato.id, conversation: sessionId, step, reason: "", met: [], screen: [], ask: null, told: false, at: Date.now() } },
      });
    }
    steps().onJobsChanged();
    // The waiting judge runs and accepts; the one whose run is gone counts as no answer. Both pull requests open.
    await until(() => steps().state(group.id, waiting.id).pullRequest && steps().state(group.id, ran.id).pullRequest);
    expect(steps().state(group.id, waiting.id).secondCheck.judge).toMatchObject({ state: "accepted" });
    expect(steps().state(group.id, ran.id).secondCheck.judge).toMatchObject({ state: "none", reason: "Its run ended with no answer." });
    client.daemon.manager.notices.release(group.id, "test");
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
