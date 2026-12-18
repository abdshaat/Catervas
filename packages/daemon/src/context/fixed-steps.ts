import {
  ACCEPTANCE_SETTERS,
  EVALUATOR_JOB,
  JUDGE_JOB,
  JUDGE_REFUSED_END,
  JUDGE_REFUSED_MARK,
  SECOND_CHECK_LIMITS,
  VERIFY_FAILED_END,
  FIXED_STEP_LIMITS,
  REPAIR_LIMIT,
  baseBranchOf,
  cardBranch,
  evaluatorStepText,
  evaluatorStoppedWords,
  failingLines,
  finishRefusal,
  judgeRefusedWords,
  judgeStepText,
  judgeStoppedWords,
  stoppedWords,
  unverifiedFinishRefusal,
  verifyCommandOf,
  verifyFailedWords,
  type EvaluatorState,
  type JudgeState,
  type PullRequestAsk,
  type SecondCheck,
} from "@catervas/core";
import { CatervasError } from "../errors.js";
import { parseJobSave, type JobBook } from "../job-book.js";
import type { Kanban } from "../kanban.js";
import type { McpTool } from "../mcp-server.js";
import type { Notices, TurnNews } from "../notices.js";
import { cardOf, type ConversationCards } from "./card-progress-tools.js";
import type { ContextCenter } from "./context-center.js";
import type { CardFixedSteps } from "./context-data.js";

/*
 * The fixed steps around Cato's work on a card (core fixed-steps.ts; spec "Context center: each project's context for
 * Cato", section "Fixed steps around Cato's work"), the same on both hosts. Catervas runs them itself, in the agent's
 * own environment, where the agent's own commands run: a program on the person's computer (or the agent's Docker
 * container), or the agent's container in the cloud. Each host gives only FixedStepsHost.run and where the agent's
 * project folder is.
 *
 * Where the card's work is. Catervas names the branch in the card's first message: `card/<card id>` (cardBranch).
 * Catervas looks for it in every git repository of the agent's project folder, at most four folders deep, and in each
 * of their worktrees. The branch checked out in a worktree is used there; a branch that no worktree has checked out is
 * checked out for verify in a worktree that Catervas makes and removes again.
 *
 * When the steps run:
 * - open_pull_request (OPEN_PULL_REQUEST_TOOL): Cato asks for the pull request. Catervas runs verify at the branch's
 *   last commit, and opens the pull request only when verify passes. On a failure Cato gets the failing lines.
 * - A normal end of a reply in the card's conversation, by an agent on Cato that holds the card (onTurnNews). With
 *   commits on the card's branch, Catervas runs verify if no run passed at that commit. A failure goes to Cato in the
 *   card's conversation. A pass with no pull request opens the forgotten pull request, and Catervas says so on the card.
 * - A move of a card to the finished column by an agent on Cato (Kanban.setFinishGuard): refused while a check is
 *   open or failed, on a card whose code work verify has checked (its row holds a verify command). Before verify ran,
 *   the workspace's tools ask first (unverifiedFinishRefusal), because the board's guard cannot look at git: commits on
 *   the card's branch that the base branch lacks are code work too. Only verify marks a check, and no screen marks one
 *   yet, so a card with no code, or a project whose description names no verify command, is not refused: it would never
 *   be finished. A person's move is never refused.
 *
 * The base branch. A task of an epic opens its pull request into the epic's branch (Kanban.epicBranchOf), which
 * Catervas makes from the project's base branch when GitHub does not have it yet. Every other card uses the project's
 * base branch (baseBranchOf).
 *
 * The repair limit. Each failed commit counts once. A reply that ends on a commit that already failed counts too, but
 * only when Catervas's own message about the failure started that reply, because that reply was the repair that did
 * not come. A reply to a person on the same commit, and open_pull_request on the same commit, count nothing.
 * Catervas tells Cato about a failed commit once (toldCommit), and again after each counted reply. Once the failures pass REPAIR_LIMIT,
 * the first being the fault itself, Catervas stops the card's work: it writes the cause on the card, gives the card to
 * the person, and runs no more steps for it until the card is given to an agent again. A pass counts from zero again.
 *
 * The second check (core second-check.ts). Where the host gives a job book, verify's pass is not the end: Catervas asks
 * the judge, a run of its own job context-judge on the card's agent, to compare the change with the card. The pull
 * request opens only once the judge accepts, or once its run ended with no answer (said in the pull request). A
 * refusal counts as a failed repair, and so does a check that the evaluator found failed. Verify marks passed only the
 * checks that Cato named and the judge found met. The checks the judge says need a screen go to the evaluator, a run of the job
 * context-evaluator, once the pull request is open; it marks them with its screenshots. One run of each job goes at a
 * time in a workspace; the others wait in `waiting`, a line made again from the cards' own state at each change of the
 * jobs and at the start, and start when the running one ends (onJobsChanged). Catervas
 * tells Cato each answer in the card's conversation. The failures count from zero again only after the judge accepts.
 */

/** What the fixed steps need of the host. */
export interface FixedStepsHost {
  /** The workspace an agent belongs to, or null. */
  groupOf(agentId: string): string | null;
  /** Whether the agent runs on Cato. The steps after a reply and the finish refusal are for Cato only. */
  isCato(agentId: string): boolean;
  /** The agents of a workspace, for a card move that names the agent by its name. */
  members(groupId: string): { id: string; name: string }[];
  /**
   * The cards whose conversation this is, from the host's own record (store.cardsOfConversation). A conversation can
   * also be the one where the agent last heard from Catervas, so its first peer is not always its card.
   */
  cardsOf(agentId: string, sessionId: string): string[];
  /** The newest message given to the agent in a conversation, by a person or by Catervas, or null. */
  lastMessage(agentId: string, sessionId: string): Promise<string | null>;
  /** The agent's project folder on its own computer, where its repositories and worktrees are. */
  project(agentId: string): string;
  /**
   * Run a program in the agent's own environment, as its own commands run, in a folder of its computer. `conversation`
   * is the card's conversation, for a host that gives each conversation its own container.
   */
  run(agentId: string, command: string, args: string[], options: { cwd: string; timeoutMs: number; conversation: string | null }): Promise<RunAnswer>;
  /**
   * The job book, in which Catervas makes and starts its jobs context-judge and context-evaluator, and whether a run
   * of a job is going. Left out, there is no second check: verify's pass opens the pull request, as before it.
   */
  jobs?: { book: Pick<JobBook, "create" | "save" | "runNow" | "list">; going(jobId: string): boolean };
}

/** What a command gave: its exit code (null when it was stopped), what it printed, and `notRun` when it never started. */
export interface RunAnswer {
  code: number | null;
  output: string;
  /** The command did not run at all, such as when the agent's container is asleep. Never counts as a failure. */
  notRun?: boolean;
}

/** The card's branch as Catervas found it in the agent's project folder. */
export interface CardWorkCopy {
  /** The card's conversation, whose computer holds the copy. */
  conversation: string | null;
  /** The worktree that has the branch checked out, or the repository that holds it. */
  folder: string;
  /** Whether `folder` has the branch checked out. */
  checkedOut: boolean;
  branch: string;
  head: string;
  /** owner/name of the origin remote on GitHub. */
  repository: string;
  /** The branch the pull request goes into: the epic's branch for a task of an epic, else the project's base branch. */
  base: string;
  /** The project's base branch, from which Catervas makes an epic's branch that GitHub does not have yet. */
  projectBase: string;
  /** Whether GitHub has the base branch. */
  baseOnRemote: boolean;
  /** Commits on the branch that the base branch does not have. */
  ahead: number;
  /** Files changed and not committed, in a checked-out worktree. */
  uncommitted: number;
}

export type VerifyResult =
  | { kind: "passed"; command: string; commit: string; output: string }
  | { kind: "failed"; command: string; commit: string; failing: string; failures: number; stopped: boolean; counted: boolean }
  | { kind: "no-command"; commit: string }
  | { kind: "not-run"; why: string }
  | { kind: "stopped"; cause: string };

// Finds the card's branch: in a worktree that has it checked out, else in a repository that holds it. The answer is
// lines of name=value. Exit code 3: no repository holds the branch.
const LOCATE_SCRIPT = `branch="$1"
find . -maxdepth 4 \\( -name node_modules -o -name .pnpm-store -o -name .cache \\) -prune -o -name .git -print 2>/dev/null | {
  held=""
  while IFS= read -r g; do
    r=$(dirname "$g")
    w=$(git -C "$r" worktree list --porcelain 2>/dev/null | awk -v b="branch refs/heads/$branch" '/^worktree /{w=substr($0,10)} $0==b {print w; exit}')
    if [ -n "$w" ]; then printf 'folder=%s\\ncheckedout=1\\n' "$w"; exit 0; fi
    if [ -z "$held" ] && git -C "$r" rev-parse --verify -q "refs/heads/$branch" >/dev/null 2>&1; then held="$r"; fi
  done
  if [ -n "$held" ]; then printf 'folder=%s\\ncheckedout=0\\n' "$(cd "$held" && pwd)"; exit 0; fi
  exit 3
}`;

// Facts about the branch in the folder found: $1 the branch, $2 the base branch, $3 1 when the folder has it checked
// out, $4 the project's base branch, which an epic's branch is made from when GitHub does not have it yet.
// `--no-optional-locks`: a plain `git status` saves a refreshed index and holds the worktree's index.lock meanwhile, so
// a commit that Cato makes in its worktree at that moment failed with "index.lock: File exists" (card kcard_826ec0fed1).
const FACTS_SCRIPT = `branch="$1"; base="$2"; project="$4"
git fetch --quiet origin "$base" >/dev/null 2>&1 || true
[ "$project" != "$base" ] && { git fetch --quiet origin "$project" >/dev/null 2>&1 || true; }
printf 'head=%s\\n' "$(git rev-parse "refs/heads/$branch")"
printf 'origin=%s\\n' "$(git config --get remote.origin.url 2>/dev/null)"
if git ls-remote --exit-code --heads origin "$base" >/dev/null 2>&1; then echo onremote=1; else echo onremote=0; fi
if git rev-parse --verify -q "refs/remotes/origin/$base" >/dev/null; then from="origin/$base"
elif git rev-parse --verify -q "refs/remotes/origin/$project" >/dev/null; then from="origin/$project"
else from="$base"; fi
printf 'ahead=%s\\n' "$(git rev-list --count "$from..refs/heads/$branch" 2>/dev/null || echo 0)"
if [ "$3" = 1 ]; then printf 'uncommitted=%s\\n' "$(git --no-optional-locks status --porcelain 2>/dev/null | wc -l | tr -d ' ')"; else echo uncommitted=0; fi`;

function lines(output: string): Record<string, string> {
  const facts: Record<string, string> = {};
  for (const line of output.split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) facts[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return facts;
}

/** owner/name of a GitHub remote address, or null. */
export function repositoryOfRemote(remote: string): string | null {
  const found = /github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(remote.trim());
  return found ? `${found[1]}/${found[2]}` : null;
}

const MINUTE = 60_000;

// The changed files and the change between the base branch and the card's last commit: $1 the base branch, $2 the
// project's base branch, $3 the commit. It reads commits only, so the branch need not be checked out.
const CHANGE_SCRIPT = `base="$1"; project="$2"; head="$3"
if git rev-parse --verify -q "refs/remotes/origin/$base" >/dev/null; then from="origin/$base"
elif git rev-parse --verify -q "refs/remotes/origin/$project" >/dev/null; then from="origin/$project"
else from="$base"; fi
mb=$(git merge-base "$from" "$head" 2>/dev/null || echo "$from")
git diff --stat=160 "$mb" "$head" 2>/dev/null | head -c ${SECOND_CHECK_LIMITS.files}
echo "@@catervas-change@@"
git diff --no-color "$mb" "$head" 2>/dev/null | head -c 20000`;

/** Words in Catervas's message about a refusal of the judge, by which the reply to it is known. */
const JUDGE_MARKS = [JUDGE_REFUSED_MARK, JUDGE_REFUSED_END];

type CheckingKind = "judge" | "evaluator";
const JOB_OF: Record<CheckingKind, string> = { judge: JUDGE_JOB, evaluator: EVALUATOR_JOB };

/** Words at the start of Catervas's message about a failed verify (core verifyFailedWords), by which its reply is known. */
const VERIFY_FAILED_MARK = "Catervas ran the verify command";

/**
 * The steps after the pull request, the last two of every default workflow (core context.ts). Told only that the pull
 * request is open, Cato on Haiku took it as the end of the card and proposed no lesson in 0 of 3 runs (card
 * kcard_b30c87e789), so each message that says the pull request is open ends with them.
 */
export const AFTER_PULL_REQUEST_WORDS =
  "Before you end your reply, do the last steps of the card: write how its work stands with write_card_handover, then propose what the next conversation must know about the code, tests or repository with propose_context_change, one item at a time, each with its evidence.";

export class FixedSteps {
  private readonly running = new Map<string, Promise<unknown>>();
  private readonly now: () => number;
  /** True while a run starts: the job runner tells of the change at once, and that news must not start a second run. */
  private starting = false;
  /** The cards whose judge or evaluator waits for its run, by workspace, the oldest first. */
  private readonly waiting: Record<CheckingKind, Map<string, string[]>> = { judge: new Map(), evaluator: new Map() };

  constructor(
    private readonly host: FixedStepsHost,
    private readonly context: ContextCenter,
    private readonly kanban: Kanban,
    private readonly notices: Pick<Notices, "tellAboutCard">,
    options: { now?: () => number } = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  /** Have the board ask before an agent moves a card to the finished column. */
  guardFinish(): void {
    this.kanban.setFinishGuard((groupId, cardId, by) => this.finishRefusalFor(groupId, cardId, by));
  }

  /**
   * Why an agent on Cato may not move the card to the finished column yet, or null when it may: an acceptance check of
   * the card is open or failed. A move by a person, by Catervas or by another program is not refused.
   */
  finishRefusalFor(groupId: string, cardId: string, by: string): string | null {
    const agent = this.host.members(groupId).find((member) => member.name === by);
    if (!agent || !this.host.isCato(agent.id)) return null;
    // Only a card whose code work verify checked: no other step marks a check, and no screen does yet.
    if (this.context.fixedSteps(groupId, cardId)?.verifyCommand == null) return null;
    const card = this.kanban.card(groupId, cardId);
    return finishRefusal(card.title, this.context.cards.checks(groupId, cardId));
  }

  /**
   * Why an agent on Cato may not finish a card with move_board_card or finish_task before verify ever ran on it, or null
   * when it may. The board's guard (finishRefusalFor) knows code work only from a verify run, and it cannot look at git,
   * because a move of a card does not wait. So the workspace's tools ask this first: commits on the card's branch that
   * the base branch lacks are code work that verify must check (card kcard_8ebc4e38fb). A card with no such commits, or
   * a project whose description names no verify command, is left to the board's guard.
   */
  async unverifiedFinishRefusal(caller: { groupId: string; agentId: string; conversation?: string | null }, name: string, args: Record<string, unknown>): Promise<string | null> {
    if (name !== "move_board_card" && name !== "finish_task") return null;
    const { groupId, agentId } = caller;
    if (typeof args.card !== "string" || !this.host.isCato(agentId)) return null;
    let cardId: string;
    try {
      const card = this.kanban.findCard(groupId, args.card);
      const finished = this.kanban.finishedColumnId(groupId);
      const target = name === "finish_task" ? finished : typeof args.column === "string" ? this.kanban.findColumn(groupId, args.column).id : null;
      if (finished === null || target !== finished || card.columnId === finished) return null;
      cardId = card.id;
    } catch {
      // A card or column that is not there: the tool itself gives the error.
      return null;
    }
    // Once verify ran, the board's guard refuses by itself.
    if (this.context.fixedSteps(groupId, cardId)?.verifyCommand != null) return null;
    const title = this.kanban.card(groupId, cardId).title;
    const checks = this.context.cards.checks(groupId, cardId);
    if (finishRefusal(title, checks) === null) return null;
    const copy = await this.locate(groupId, agentId, cardId, caller.conversation ?? null).catch(() => null);
    if (!copy || copy.ahead === 0) return null;
    const description = this.context.byName(groupId, "project", "project")?.text ?? "";
    if (verifyCommandOf(description, copy.repository) === null) return null;
    return unverifiedFinishRefusal(title, copy.branch, copy.ahead, checks);
  }

  /** The state of the card's fixed steps, or a fresh one. */
  state(groupId: string, cardId: string): CardFixedSteps {
    return (
      this.context.fixedSteps(groupId, cardId) ?? {
        card: cardId,
        verifiedCommit: null,
        verifyPassed: null,
        verifyCommand: null,
        verifyFailing: "",
        verifiedAt: null,
        failures: 0,
        toldCommit: null,
        stoppedAt: null,
        stopCause: null,
        pullRequest: null,
        pullRequestBy: null,
        secondCheck: {},
      }
    );
  }

  private keepSecond(groupId: string, cardId: string, change: (second: SecondCheck) => SecondCheck): SecondCheck {
    const before = this.state(groupId, cardId);
    const secondCheck = change(before.secondCheck ?? {});
    this.keep(groupId, { ...before, secondCheck });
    return secondCheck;
  }

  /** Whether the host runs the second check. */
  get judging(): boolean {
    return this.host.jobs !== undefined;
  }

  private keep(groupId: string, state: CardFixedSteps): void {
    this.context.keepFixedSteps(groupId, state);
  }

  /** The card was given to an agent again: work that Catervas stopped may go on, with the failures counted from zero. */
  restart(groupId: string, cardId: string): void {
    const state = this.context.fixedSteps(groupId, cardId);
    if (state?.stoppedAt) this.keep(groupId, { ...state, stoppedAt: null, stopCause: null, failures: 0 });
  }

  /** Find the card's branch in the agent's project folder, with what the steps need to know of it, or null. */
  async locate(groupId: string, agentId: string, cardId: string, conversation: string | null): Promise<CardWorkCopy | null> {
    const project = this.host.project(agentId);
    const branch = cardBranch(cardId);
    const found = await this.host.run(agentId, "sh", ["-c", LOCATE_SCRIPT, "sh", branch], { cwd: project, timeoutMs: MINUTE, conversation });
    if (found.code !== 0) return null;
    const where = lines(found.output);
    if (!where.folder) return null;
    const checkedOut = where.checkedout === "1";
    const description = this.context.byName(groupId, "project", "project")?.text ?? "";
    const projectBase = baseBranchOf(description);
    const base = this.kanban.epicBranchOf(groupId, cardId) ?? projectBase;
    const facts = lines((await this.host.run(agentId, "sh", ["-c", FACTS_SCRIPT, "sh", branch, base, checkedOut ? "1" : "0", projectBase], { cwd: where.folder, timeoutMs: 2 * MINUTE, conversation })).output);
    const repository = repositoryOfRemote(facts.origin ?? "");
    if (!facts.head || !/^[0-9a-f]{40}$/.test(facts.head) || !repository) return null;
    return {
      conversation,
      folder: where.folder,
      checkedOut,
      branch,
      head: facts.head,
      repository,
      base,
      projectBase,
      baseOnRemote: facts.onremote === "1",
      ahead: Number.parseInt(facts.ahead ?? "0", 10) || 0,
      uncommitted: Number.parseInt(facts.uncommitted ?? "0", 10) || 0,
    };
  }

  /**
   * Run the repository's verify command at the branch's last commit, unless a run already passed there. A new failed
   * commit counts as one failure. A commit that already failed is not run again: from open_pull_request (`by` "tool")
   * it gives the same lines and counts nothing; from the end of a reply it counts only when Catervas's message about
   * the failure started that reply (`startedByVerify`).
   */
  async verify(groupId: string, cardId: string, agentId: string, copy: CardWorkCopy, conversation: string | null, by: "reply" | "tool", startedByVerify = false): Promise<VerifyResult> {
    const before = this.state(groupId, cardId);
    if (before.stoppedAt) return { kind: "stopped", cause: before.stopCause ?? "Catervas stopped the work on this card." };
    if (before.verifiedCommit === copy.head && before.verifyPassed === true) return { kind: "passed", command: before.verifyCommand ?? "", commit: copy.head, output: "" };
    const description = this.context.byName(groupId, "project", "project")?.text ?? "";
    const command = verifyCommandOf(description, copy.repository);
    if (command === null) return { kind: "no-command", commit: copy.head };
    let failing: string;
    if (before.verifiedCommit === copy.head && before.verifyPassed === false && before.verifyCommand === command) {
      if (by === "tool" || !startedByVerify) return { kind: "failed", command, commit: copy.head, failing: before.verifyFailing, failures: before.failures, stopped: false, counted: false };
      failing = before.verifyFailing;
    } else {
      const result = await this.inCheckout(agentId, copy, (folder) => this.host.run(agentId, "sh", ["-c", command], { cwd: folder, timeoutMs: FIXED_STEP_LIMITS.verifyMs, conversation: copy.conversation }));
      // A command that never started, such as in a container that sleeps, says nothing about the work.
      if (result.notRun) return { kind: "not-run", why: result.output };
      if (result.code === 0) {
        // With the second check, the failures count from zero only once the judge accepts, so that its refusals add up.
        this.keep(groupId, { ...before, verifiedCommit: copy.head, verifyPassed: true, verifyCommand: command, verifyFailing: "", verifiedAt: this.now(), failures: this.judging ? before.failures : 0, toldCommit: null });
        return { kind: "passed", command, commit: copy.head, output: result.output };
      }
      failing = failingLines(result.output || `The command ended with exit code ${result.code ?? "unknown (it was stopped at its time limit)"} and printed nothing.`);
      this.keep(groupId, { ...before, verifiedCommit: copy.head, verifyPassed: false, verifyCommand: command, verifyFailing: failing, verifiedAt: this.now() });
    }
    const counted = this.addRepair(groupId, cardId, conversation, stoppedWords({ command, commit: copy.head, failing }), `Verify failed: ${failing.slice(0, 400)}`);
    return { kind: "failed", command, commit: copy.head, failing, failures: counted.failures, stopped: counted.stopped, counted: true };
  }

  /**
   * Count one failed repair of the card's work, such as a failed verify or, in the next task, a refusal of the judge.
   * Past REPAIR_LIMIT, Catervas stops the card's work with `cause` (at most 600 characters) on the card. `fault` is the
   * line the learning job reads (context/learn.ts reads context_faults).
   */
  addRepair(groupId: string, cardId: string, conversation: string | null, cause: string, fault: string): { failures: number; stopped: boolean } {
    const before = this.state(groupId, cardId);
    if (before.stoppedAt) return { failures: before.failures, stopped: true };
    const failures = before.failures + 1;
    const stopped = failures > REPAIR_LIMIT;
    this.keep(groupId, { ...before, failures, stoppedAt: stopped ? this.now() : null, stopCause: stopped ? cause : null });
    if (conversation) this.context.recordFault(groupId, { fault: `repair ${cardId}`, conversation, text: `${fault} (failure ${failures} of ${REPAIR_LIMIT + 1})`, source: `card ${cardId}` });
    if (stopped) this.stop(groupId, cardId, cause);
    return { failures, stopped };
  }

  /** Stop the card's work: the cause goes on the card, and the card goes to the person. */
  private stop(groupId: string, cardId: string, cause: string): void {
    this.kanban.note(groupId, cardId, cause);
    try {
      this.kanban.changeCard(groupId, cardId, { assignee: "owner" }, "Catervas");
    } catch (error) {
      console.error(`catervas: fixed steps: card ${cardId} could not go to the person: ${(error as Error).message}`);
    }
  }

  /** Run `work` in a folder that has the branch checked out: Cato's worktree, or one Catervas makes and removes again. */
  private async inCheckout<T>(agentId: string, copy: CardWorkCopy, work: (folder: string) => Promise<T>): Promise<T> {
    if (copy.checkedOut) return work(copy.folder);
    const folder = `${copy.folder}/.git/catervas-verify-${copy.head.slice(0, 12)}`;
    await this.host.run(agentId, "git", ["worktree", "add", "--quiet", "--detach", folder, copy.head], { cwd: copy.folder, timeoutMs: 2 * MINUTE, conversation: copy.conversation });
    try {
      return await work(folder);
    } finally {
      await this.host.run(agentId, "git", ["worktree", "remove", "--force", folder], { cwd: copy.folder, timeoutMs: MINUTE, conversation: copy.conversation }).catch(() => undefined);
    }
  }

  /** The open or merged pull request of the card's branch, by its address, or null. */
  private async pullRequestOf(agentId: string, copy: CardWorkCopy): Promise<string | null> {
    const listed = await this.host.run(agentId, "gh", ["pr", "list", "--repo", copy.repository, "--head", copy.branch, "--state", "all", "--json", "url,state", "--limit", "5"], {
      cwd: copy.folder,
      timeoutMs: MINUTE,
      conversation: copy.conversation,
    });
    if (listed.code !== 0) throw new CatervasError(502, `GitHub did not list the pull requests of ${copy.branch}: ${listed.output.trim().split("\n").pop() ?? ""}`);
    try {
      const found = (JSON.parse(listed.output) as { url: string; state: string }[]).find((each) => each.state === "OPEN" || each.state === "MERGED");
      return found?.url ?? null;
    } catch {
      return null;
    }
  }

  /** Push the branch and open its pull request against the base branch. Gives its address. */
  private async openPullRequest(agentId: string, copy: CardWorkCopy, title: string, body: string): Promise<string> {
    // An epic's branch that GitHub does not have yet is made from the project's base branch, as the epic's words ask.
    if (!copy.baseOnRemote && copy.base !== copy.projectBase) {
      const made = await this.host.run(agentId, "git", ["push", "--quiet", "origin", `refs/remotes/origin/${copy.projectBase}:refs/heads/${copy.base}`], { cwd: copy.folder, timeoutMs: 5 * MINUTE, conversation: copy.conversation });
      if (made.code !== 0) throw new CatervasError(502, `Catervas could not make the branch ${copy.base} from ${copy.projectBase}: ${made.output.trim().split("\n").pop() ?? ""}`);
    }
    const pushed = await this.host.run(agentId, "git", ["push", "--quiet", "origin", `refs/heads/${copy.branch}:refs/heads/${copy.branch}`], { cwd: copy.folder, timeoutMs: 5 * MINUTE, conversation: copy.conversation });
    if (pushed.code !== 0) throw new CatervasError(502, `Catervas could not push ${copy.branch}: ${pushed.output.trim().split("\n").pop() ?? ""}`);
    const made = await this.host.run(agentId, "gh", ["pr", "create", "--repo", copy.repository, "--base", copy.base, "--head", copy.branch, "--title", title.slice(0, 250), "--body", body.slice(0, 60_000)], {
      cwd: copy.folder,
      timeoutMs: 2 * MINUTE,
      conversation: copy.conversation,
    });
    const url = /https:\/\/\S+\/pull\/\d+/.exec(made.output)?.[0];
    if (made.code !== 0 || !url) throw new CatervasError(502, `GitHub did not open the pull request: ${made.output.trim().split("\n").pop() ?? ""}`);
    return url;
  }

  /** One step at a time for each card, so that two ends of replies never run verify or open a pull request twice. */
  private queue<T>(cardId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.running.get(cardId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.running.set(cardId, next);
    void next.catch(() => undefined).then(() => {
      if (this.running.get(cardId) === next) this.running.delete(cardId);
    });
    return next;
  }

  /** Resolves once every step that has begun is over. For tests. */
  async settled(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running.values()]);
  }

  /** A reply ended in one of the agent's conversations: a card's conversation on Cato gets the steps after a reply. */
  onTurnNews(agentId: string, news: TurnNews): Promise<void> | undefined {
    if (news.kind !== "ended" || news.reason !== "done") return undefined;
    const groupId = this.host.groupOf(agentId);
    if (!groupId || !this.host.isCato(agentId)) return undefined;
    // The card of this conversation that the agent holds. A question card it gave the person follows the same conversation.
    const cardId = this.host.cardsOf(agentId, news.sessionId).find((id) => {
      try {
        const card = this.kanban.card(groupId, id);
        return card.assignee?.kind === "agent" && card.assignee.id === agentId;
      } catch {
        return false;
      }
    });
    if (!cardId) return undefined;
    // Never refused: a fault here is only logged, and the next end of a reply tries again.
    return this.queue(cardId, () => this.afterReply(groupId, agentId, cardId, news.sessionId)).catch((error) => {
      console.error(`catervas: fixed steps after a reply on card ${cardId}: ${(error as Error).message}`);
    });
  }

  /** The steps after a normal end of a reply in a card's conversation. */
  async afterReply(groupId: string, agentId: string, cardId: string, conversation: string): Promise<void> {
    let card;
    try {
      card = this.kanban.card(groupId, cardId);
    } catch {
      return;
    }
    // Only the card's own agent, and not after Catervas stopped its work. A finished card counts only while its work has
    // no pull request: Cato can move a card to Done before verify ever ran (the refusal waits for verify), and its
    // commits must still reach a pull request.
    if (card.assignee?.kind !== "agent" || card.assignee.id !== agentId) return;
    if (this.kanban.isFinishedColumn(groupId, card.columnId) && this.state(groupId, cardId).pullRequest) return;
    // Work that Catervas stopped gave the card to the person; given to the agent again, it goes on.
    this.restart(groupId, cardId);
    const copy = await this.locate(groupId, agentId, cardId, conversation);
    if (!copy || copy.ahead === 0) return;
    const last = await this.host.lastMessage(agentId, conversation).catch(() => null);
    const startedByVerify = last !== null && (last.includes(VERIFY_FAILED_MARK) || last.includes(VERIFY_FAILED_END));
    const verified = await this.verify(groupId, cardId, agentId, copy, conversation, "reply", startedByVerify);
    if (verified.kind === "stopped" || verified.kind === "not-run") return;
    if (verified.kind === "failed") {
      if (verified.stopped) return;
      // Catervas tells Cato about a failed commit once, and again after each reply to that message that did not repair it.
      if (!verified.counted && this.state(groupId, cardId).toldCommit === verified.commit) return;
      this.keep(groupId, { ...this.state(groupId, cardId), toldCommit: verified.commit });
      const words = verifyFailedWords({ command: verified.command, commit: verified.commit, failing: verified.failing, repair: verified.failures });
      this.notices.tellAboutCard(groupId, agentId, words, `Verify failed on card "${card.title}"; repair ${verified.failures} of ${REPAIR_LIMIT}.`, { cardId });
      return;
    }
    // Verify passed, or the project names no verify command: a branch with commits and no pull request gets one.
    const state = this.state(groupId, cardId);
    if (state.pullRequest) return;
    const existing = await this.pullRequestOf(agentId, copy);
    if (existing) {
      this.keep(groupId, { ...this.state(groupId, cardId), pullRequest: existing, pullRequestBy: this.state(groupId, cardId).pullRequestBy ?? "Cato" });
      return;
    }
    if (verified.kind === "passed" && this.judging) {
      const startedByJudge = last !== null && JUDGE_MARKS.some((mark) => last.includes(mark));
      const judge = await this.judgeFor(groupId, cardId, agentId, conversation, copy, null, startedByJudge);
      if (judge.state !== "accepted" && judge.state !== "none") return;
      // The judge accepted, or gave no answer, before this reply ended, or while the card's computer slept: the pull
      // request opens now. When Cato asked for it, Cato was told that Catervas tells it the judge's answer, and the steps
      // after the pull request are still to do, so it is told here, as afterJudge tells it. A forgotten pull request is
      // only noted on the card, as one opened with no judge is.
      const opened = await this.openAfterJudge(groupId, cardId, copy, judge, verified);
      this.kanban.note(groupId, cardId, opened.note);
      if (judge.ask) this.notices.tellAboutCard(groupId, agentId, opened.words, `The judge answered on card "${card.title}".`, { cardId });
      return;
    }
    const url = await this.openPullRequest(agentId, copy, card.title, this.forgottenBody(groupId, card.title, cardId, copy, [verifyLine(verified)]));
    this.keep(groupId, { ...this.state(groupId, cardId), pullRequest: url, pullRequestBy: "Catervas" });
    this.kanban.note(groupId, cardId, `Catervas opened the pull request ${url}, because the conversation ended with commits on ${copy.branch} and no pull request. ${verifyLine(verified)}`);
  }

  /** The body of a pull request that the card's conversation forgot. */
  private forgottenBody(groupId: string, title: string, cardId: string, copy: CardWorkCopy, lines: string[]): string {
    const handover = this.context.cards.handover(groupId, cardId);
    return [
      `Catervas opened this pull request for the card "${title}" (${cardId}), because the card's conversation ended with ${copy.ahead === 1 ? "1 commit" : `${copy.ahead} commits`} on \`${copy.branch}\` and no pull request.`,
      "",
      ...lines,
      ...(copy.uncommitted > 0 ? ["", `${copy.uncommitted === 1 ? "1 changed file was" : `${copy.uncommitted} changed files were`} left uncommitted in the working copy and are not in this pull request.`] : []),
      ...(handover ? ["", "The card's handover:", "", handover.note] : []),
    ].join("\n");
  }

  /** open_pull_request: verify first, then the judge, then the pull request, with the checks it covers marked by verify. */
  async openForCard(
    groupId: string,
    agentId: string,
    agentName: string,
    cardId: string,
    conversation: string | null,
    args: { title: string; body: string; checks: { check: string; evidence: string }[] },
  ): Promise<string> {
    return this.queue(cardId, async () => {
      const card = this.kanban.card(groupId, cardId);
      if (card.assignee?.kind === "agent") this.restart(groupId, cardId);
      const before = this.state(groupId, cardId);
      if (before.stoppedAt) throw new CatervasError(409, `${before.stopCause ?? "Catervas stopped the work on this card."} Stop here and wait for the person.`);
      const known = new Map(this.context.cards.checks(groupId, cardId).map((check) => [check.id, check]));
      for (const each of args.checks) if (!known.has(each.check)) throw new CatervasError(400, `Card ${cardId} has no acceptance check ${each.check}. Read them with read_acceptance_checks.`);
      const copy = await this.locate(groupId, agentId, cardId, conversation);
      if (!copy) throw new CatervasError(409, `Catervas found no branch ${cardBranch(cardId)} in a repository of your project folder. Make a worktree on that branch, commit the work there, and call open_pull_request again.`);
      if (copy.ahead === 0) throw new CatervasError(409, `The branch ${copy.branch} has no commit that ${copy.base} lacks. Commit the work first.`);
      const verified = await this.verify(groupId, cardId, agentId, copy, conversation, "tool");
      if (verified.kind === "stopped") throw new CatervasError(409, `${verified.cause} Stop here and wait for the person.`);
      if (verified.kind === "not-run") throw new CatervasError(503, `Catervas could not run verify: ${verified.why} Try open_pull_request again in a moment.`);
      if (verified.kind === "failed") {
        if (verified.stopped) return `Verify failed again, so Catervas stopped the work on this card and gave it to the person. Stop here.\n\nThe failing lines:\n${verified.failing}`;
        return `${verifyFailedWords({ command: verified.command, commit: verified.commit, failing: verified.failing, repair: verified.failures })}\n\nNo pull request was opened.`;
      }
      if (verified.kind === "passed" && this.judging) {
        const ask: PullRequestAsk = { title: args.title, body: args.body, checks: args.checks, by: agentName };
        const judge = await this.judgeFor(groupId, cardId, agentId, conversation, copy, ask, false);
        if (judge.state === "refused") {
          return `${judgeRefusedWords({ commit: judge.commit, reason: judge.reason, repair: this.state(groupId, cardId).failures })}\n\nNo pull request was opened.`;
        }
        if (judge.state === "waiting" || judge.state === "running") {
          return [
            `Verify \`${verified.command}\` passed at commit ${verified.commit.slice(0, 12)}.`,
            "Catervas's judge now compares the change with the card, its acceptance checks and its scope. No pull request is open yet.",
            "End your reply now. Catervas tells you the judge's answer in this conversation, and opens the pull request when the judge accepts.",
          ].join("\n");
        }
        const opened = await this.openAfterJudge(groupId, cardId, copy, judge, verified);
        this.kanban.note(groupId, cardId, opened.note);
        return opened.words;
      }
      const url = await this.pullRequestFor(agentId, groupId, cardId, copy, args.title, [args.body.trim(), "", verifyLine(verified)].join("\n"));
      this.keep(groupId, { ...this.state(groupId, cardId), pullRequest: url, pullRequestBy: agentName });
      const marked: string[] = [];
      if (verified.kind === "passed") {
        for (const each of args.checks) {
          const evidence = `${each.evidence.trim()} Verify \`${verified.command}\` passed at ${verified.commit.slice(0, 12)}. Pull request: ${url}`;
          this.context.cards.mark(groupId, cardId, each.check, { state: "passed", evidence: evidence.slice(0, 1000) }, ACCEPTANCE_SETTERS.verify);
          marked.push(`${known.get(each.check)!.position} (${each.check})`);
        }
      }
      this.kanban.note(groupId, cardId, `${agentName} opened the pull request ${url}. ${verifyLine(verified)}${marked.length > 0 ? ` Verify marked check ${marked.join(", ")} passed.` : ""}`);
      return [
        `The pull request is open: ${url}`,
        verifyLine(verified),
        verified.kind === "passed"
          ? marked.length > 0
            ? `Verify marked check ${marked.join(", ")} passed.`
            : "No check was named, so no check was marked."
          : "No check was marked, because verify did not run.",
        AFTER_PULL_REQUEST_WORDS,
      ].join("\n");
    });
  }

  /**
   * The card's pull request: the one Catervas knows or GitHub lists, with the branch pushed again so that it holds the
   * new commits, or a new one.
   */
  private async pullRequestFor(agentId: string, groupId: string, cardId: string, copy: CardWorkCopy, title: string, body: string): Promise<string> {
    const known = this.state(groupId, cardId).pullRequest ?? (await this.pullRequestOf(agentId, copy));
    if (!known) return this.openPullRequest(agentId, copy, title, body);
    const pushed = await this.host.run(agentId, "git", ["push", "--quiet", "origin", `refs/heads/${copy.branch}:refs/heads/${copy.branch}`], { cwd: copy.folder, timeoutMs: 5 * MINUTE, conversation: copy.conversation });
    if (pushed.code !== 0) throw new CatervasError(502, `Catervas could not push ${copy.branch}: ${pushed.output.trim().split("\n").pop() ?? ""}`);
    return known;
  }

  // ---- The second check: the judge and the evaluator (core second-check.ts) ----

  /**
   * The judge of the branch's last commit: its answer when it gave one, or a new request, which waits for its run. A
   * refusal that a reply to Catervas's message about it did not repair counts again, as a failed verify does.
   */
  private async judgeFor(groupId: string, cardId: string, agentId: string, conversation: string | null, copy: CardWorkCopy, ask: PullRequestAsk | null, startedByJudge: boolean): Promise<JudgeState> {
    const kept = this.state(groupId, cardId).secondCheck.judge;
    // A judge that gave no answer is asked again when Cato asks for the pull request again.
    if (kept && kept.commit === copy.head && !(kept.state === "none" && ask)) {
      if (kept.state === "waiting" || kept.state === "running") {
        // A newer ask of Cato's replaces the older one. A run that is not going any more, such as after a restart, starts
        // again, and a waiting one is put in line again, in case the line was lost with a restart.
        const stale = kept.state === "running" && !this.runGoing(groupId, "judge", kept.runId);
        const judge = this.keepSecond(groupId, cardId, (second) => ({ ...second, judge: { ...kept, ...(ask && { ask }), ...(stale && { state: "waiting" as const, runId: null }) } })).judge!;
        if (judge.state === "waiting") this.enqueue(groupId, "judge", cardId);
        return this.state(groupId, cardId).secondCheck.judge!;
      }
      if (kept.state === "refused" && startedByJudge) {
        const counted = this.addRepair(groupId, cardId, conversation, judgeStoppedWords({ commit: kept.commit, reason: kept.reason }), `Judge refused: ${kept.reason.slice(0, 400)}`);
        if (!counted.stopped) this.tellJudgeRefused(groupId, cardId, kept, counted.failures);
      }
      return ask && (kept.state === "accepted" || kept.state === "none") ? this.keepSecond(groupId, cardId, (second) => ({ ...second, judge: { ...kept, ask } })).judge! : kept;
    }
    const card = this.kanban.card(groupId, cardId);
    const change = await this.host.run(agentId, "sh", ["-c", CHANGE_SCRIPT, "sh", copy.base, copy.projectBase, copy.head], { cwd: copy.folder, timeoutMs: 2 * MINUTE, conversation: copy.conversation });
    const [files = "", diff = ""] = change.output.split("@@catervas-change@@\n");
    const step = judgeStepText({
      cardId,
      title: card.title,
      description: card.description ?? "",
      checks: this.context.cards.checks(groupId, cardId),
      named: ask?.checks ?? [],
      repository: copy.repository,
      base: copy.base,
      commit: copy.head,
      files,
      diff,
    });
    const judge: JudgeState = { commit: copy.head, state: "waiting", runId: null, agentId, conversation, step, reason: "", met: [], screen: [], ask, told: false, at: this.now() };
    this.keepSecond(groupId, cardId, (second) => ({ ...second, judge, evaluator: undefined }));
    this.enqueue(groupId, "judge", cardId);
    return this.state(groupId, cardId).secondCheck.judge!;
  }

  private runGoing(groupId: string, kind: CheckingKind, runId: string | null): boolean {
    const kept = this.context.contextJob(groupId, JOB_OF[kind]);
    return runId !== null && kept?.runId === runId && this.host.jobs!.going(kept.jobId);
  }

  /** Put a card in line for its judge or evaluator, and start the run when none goes. */
  private enqueue(groupId: string, kind: CheckingKind, cardId: string): void {
    this.addToLine(groupId, kind, cardId);
    this.startNext(groupId, kind);
  }

  private addToLine(groupId: string, kind: CheckingKind, cardId: string): void {
    const line = this.waiting[kind].get(groupId) ?? [];
    if (!line.includes(cardId)) line.push(cardId);
    this.waiting[kind].set(groupId, line);
  }

  /** Start the next run of a workspace's judge or evaluator, when none of it goes. */
  private startNext(groupId: string, kind: CheckingKind): void {
    const jobs = this.host.jobs;
    if (!jobs || this.starting) return;
    const name = JOB_OF[kind];
    const kept = this.context.contextJob(groupId, name);
    if (kept && jobs.going(kept.jobId)) return;
    const line = this.waiting[kind].get(groupId) ?? [];
    while (line.length > 0) {
      const cardId = line.shift()!;
      const wanted = this.state(groupId, cardId).secondCheck[kind];
      if (!wanted || wanted.state !== "waiting") continue;
      let runId: string;
      this.starting = true;
      try {
        const jobId = this.writeJob(groupId, kind, wanted, kept?.jobId ?? null, cardId);
        runId = jobs.book.runNow(jobId, { groupId }).id;
      } catch (error) {
        this.starting = false;
        // A judge or evaluator that cannot start holds nothing back: the work goes on, and says so.
        const why = error instanceof Error ? error.message : String(error);
        this.keepSecond(groupId, cardId, (second) => ({ ...second, [kind]: { ...wanted, state: "none", reason: `Its run could not start: ${why}` } }));
        void this.queue(cardId, () => (kind === "judge" ? this.afterJudge(groupId, cardId) : this.afterEvaluator(groupId, cardId))).catch((fault) => console.error(`catervas: fixed steps: ${kind} of card ${cardId}: ${(fault as Error).message}`));
        continue;
      }
      this.context.contextJobStarted(groupId, name, runId, {});
      this.keepSecond(groupId, cardId, (second) => ({ ...second, [kind]: { ...second[kind]!, state: "running", runId } }));
      this.starting = false;
      break;
    }
    this.waiting[kind].set(groupId, line);
  }

  /** Make the job, or write its one step again for this card. Gives back its id. */
  private writeJob(groupId: string, kind: CheckingKind, wanted: JudgeState | EvaluatorState, jobId: string | null, cardId: string): string {
    const title = this.kanban.card(groupId, cardId).title;
    const input = parseJobSave({
      name: JOB_OF[kind],
      // Catervas starts it itself; it stays off, so that it never wakes on this schedule (a job needs one way to wake).
      schedule: { days: "every day", time: "03:00" },
      steps: [{ key: kind, kind: "task" as const, title: `${kind === "judge" ? "Judge" : "Test on a screen"}: ${title}`.slice(0, 80), instructions: wanted.step }],
      runner: wanted.agentId,
    });
    const book = this.host.jobs!.book;
    const exists = jobId !== null && book.list({ groupId }).some((job) => job.id === jobId);
    if (exists) return book.save(jobId, input, { groupId }).id;
    const made = book.create({ groupId }, input, { on: false });
    this.context.keepContextJob(groupId, JOB_OF[kind], made.id);
    return made.id;
  }

  /**
   * A job's runs changed, or Catervas started: the line of waiting judges and evaluators is made again from what the
   * cards keep, so that it outlives a restart. A run that is not going any more and gave no answer counts as none, even
   * one that ended while Catervas was down, and the next one starts.
   */
  onJobsChanged(): void {
    if (!this.host.jobs || this.starting) return;
    for (const { groupId, cardId } of this.context.checkingCards()) {
      for (const kind of ["judge", "evaluator"] as const) {
        const kept = this.state(groupId, cardId).secondCheck[kind];
        if (kept?.state === "waiting") this.addToLine(groupId, kind, cardId);
        if (kept?.state !== "running" || this.runGoing(groupId, kind, kept.runId)) continue;
        this.keepSecond(groupId, cardId, (second) => ({ ...second, [kind]: { ...kept, state: "none", ...(kind === "judge" && { reason: "Its run ended with no answer." }) } }));
        void this.queue(cardId, () => (kind === "judge" ? this.afterJudge(groupId, cardId) : this.afterEvaluator(groupId, cardId))).catch((fault) => console.error(`catervas: fixed steps: ${kind} of card ${cardId}: ${(fault as Error).message}`));
      }
    }
    for (const kind of ["judge", "evaluator"] as const) for (const groupId of [...this.waiting[kind].keys()]) this.startNext(groupId, kind);
  }

  /** The card whose judge or evaluator this run is, or a refusal for a call from any other conversation. */
  checkingCard(groupId: string, run: string | null, kind: CheckingKind): { cardId: string; state: JudgeState | EvaluatorState } {
    const tool = kind === "judge" ? "judge_change" : "mark_acceptance_check";
    const who = kind === "judge" ? "judge" : "evaluator";
    const cardId = this.context.cardOfCheckingRun(groupId, run);
    const state = cardId ? this.state(groupId, cardId).secondCheck[kind] : undefined;
    if (!cardId || !state || state.runId !== run) {
      throw new CatervasError(403, `Only Catervas's ${who} calls ${tool}: a run that Catervas started for a card's change. This conversation is not one.`);
    }
    if (state.state !== "running" && state.state !== "waiting") throw new CatervasError(409, `The ${who} of this change already finished. Report the step with finish_step.`);
    return { cardId, state };
  }

  /** judge_change: keep the judge's one answer, and act on it once the call has answered. */
  judgeChange(groupId: string, run: string | null, args: Record<string, unknown>): string {
    const { cardId, state } = this.checkingCard(groupId, run, "judge");
    const judge = state as JudgeState;
    const verdict = args.verdict === "accept" ? "accepted" : args.verdict === "refuse" ? "refused" : null;
    if (!verdict) throw new CatervasError(400, 'Give the verdict as "accept" or "refuse".');
    const reason = typeof args.reason === "string" ? args.reason.trim() : "";
    if (reason === "") throw new CatervasError(400, "Give the reason in one or two sentences.");
    const known = new Set(this.context.cards.checks(groupId, cardId).map((check) => check.id));
    const ids = (field: string) => {
      const value = args[field];
      if (value === undefined || value === null) return [];
      if (!Array.isArray(value) || value.some((each) => typeof each !== "string")) throw new CatervasError(400, `Give ${field} as a list of check ids.`);
      const list = [...new Set((value as string[]).map((each) => each.trim()))];
      const unknown = list.filter((each) => !known.has(each));
      if (unknown.length > 0) throw new CatervasError(400, `The card has no check ${unknown.join(", ")}. Use the ids in the step, chk_ and 8 hex characters.`);
      return list;
    };
    const met = ids("met");
    const screen = ids("screen");
    this.keepSecond(groupId, cardId, (second) => ({ ...second, judge: { ...judge, state: verdict, reason: reason.slice(0, SECOND_CHECK_LIMITS.reason), met, screen } }));
    void this.queue(cardId, () => this.afterJudge(groupId, cardId)).catch((fault) => console.error(`catervas: fixed steps: judge of card ${cardId}: ${(fault as Error).message}`));
    return "Catervas has your answer. Report the step with finish_step now.";
  }

  private tellJudgeRefused(groupId: string, cardId: string, judge: JudgeState, repair: number): void {
    const title = this.kanban.card(groupId, cardId).title;
    this.notices.tellAboutCard(groupId, judge.agentId, judgeRefusedWords({ commit: judge.commit, reason: judge.reason, repair }), `The judge refused the change on card "${title}"; repair ${repair} of ${REPAIR_LIMIT}.`, { cardId });
  }

  /** The steps after the judge answered, or its run gave no answer: a refusal counts, an acceptance opens the pull request. */
  private async afterJudge(groupId: string, cardId: string): Promise<void> {
    const judge = this.state(groupId, cardId).secondCheck.judge;
    if (!judge || judge.told || (judge.state !== "accepted" && judge.state !== "refused" && judge.state !== "none")) return;
    this.keepSecond(groupId, cardId, (second) => ({ ...second, judge: { ...judge, told: true } }));
    if (judge.state === "refused") {
      this.kanban.note(groupId, cardId, `Catervas's judge refused the change at commit ${judge.commit.slice(0, 12)}: ${judge.reason}`.slice(0, 600));
      const counted = this.addRepair(groupId, cardId, judge.conversation, judgeStoppedWords({ commit: judge.commit, reason: judge.reason }), `Judge refused: ${judge.reason.slice(0, 400)}`);
      if (!counted.stopped) this.tellJudgeRefused(groupId, cardId, judge, counted.failures);
      return;
    }
    if (this.state(groupId, cardId).stoppedAt) return;
    const title = this.kanban.card(groupId, cardId).title;
    const copy = await this.locate(groupId, judge.agentId, cardId, judge.conversation);
    const verdict = judgeLine(judge);
    if (!copy || copy.head !== judge.commit) {
      // The card's computer sleeps, or the branch moved on: the end of the next reply opens the pull request, or judges anew.
      const words = copy
        ? `${verdict} The branch has newer commits since, so Catervas checks them first. Open the pull request with open_pull_request.`
        : `${verdict} Catervas opens the pull request at the end of your next reply. End your reply now.`;
      this.notices.tellAboutCard(groupId, judge.agentId, words, `The judge answered on card "${title}".`, { cardId });
      return;
    }
    const state = this.state(groupId, cardId);
    const verified: VerifyResult = { kind: "passed", command: state.verifyCommand ?? "", commit: judge.commit, output: "" };
    const opened = await this.openAfterJudge(groupId, cardId, copy, judge, verified);
    this.kanban.note(groupId, cardId, opened.note);
    this.notices.tellAboutCard(groupId, judge.agentId, opened.words, `The judge answered on card "${title}".`, { cardId });
  }

  /**
   * Open the pull request after the judge accepted, or gave no answer: with Cato's title and body, or as a forgotten one.
   * Verify marks the checks that Cato named and the judge found met, except those that need a screen, which go to the
   * evaluator.
   */
  private async openAfterJudge(groupId: string, cardId: string, copy: CardWorkCopy, judge: JudgeState, verified: VerifyResult): Promise<{ words: string; note: string }> {
    const card = this.kanban.card(groupId, cardId);
    if (judge.state === "accepted") this.keep(groupId, { ...this.state(groupId, cardId), failures: 0 });
    this.keepSecond(groupId, cardId, (second) => ({ ...second, judge: { ...second.judge!, told: true } }));
    const verdict = judgeLine(judge);
    const by = judge.ask?.by ?? "Catervas";
    const body = judge.ask
      ? [judge.ask.body.trim(), "", verifyLine(verified), verdict].join("\n")
      : this.forgottenBody(groupId, card.title, cardId, copy, [verifyLine(verified), verdict]);
    const url = await this.pullRequestFor(judge.agentId, groupId, cardId, copy, judge.ask?.title ?? card.title, body);
    this.keep(groupId, { ...this.state(groupId, cardId), pullRequest: url, pullRequestBy: this.state(groupId, cardId).pullRequestBy ?? by });
    const checks = this.context.cards.checks(groupId, cardId);
    const position = new Map(checks.map((check) => [check.id, check.position]));
    const named = new Map((judge.ask?.checks ?? []).map((each) => [each.check, each.evidence.trim()]));
    const marked: string[] = [];
    if (judge.state === "accepted") {
      // Only the checks Cato named with its evidence, and only those the judge found met in the change.
      for (const id of named.keys()) {
        if (!judge.met.includes(id) || judge.screen.includes(id)) continue;
        const evidence = `${named.get(id) ?? ""} The judge found the change meets it. Verify \`${verified.kind === "passed" ? verified.command : ""}\` passed at ${judge.commit.slice(0, 12)}. Pull request: ${url}`.trim();
        this.context.cards.mark(groupId, cardId, id, { state: "passed", evidence: evidence.slice(0, 1000) }, ACCEPTANCE_SETTERS.verify);
        marked.push(`${position.get(id)} (${id})`);
      }
    }
    const notMet = [...named.keys()].filter((id) => !(judge.state === "accepted" && judge.met.includes(id)) && !judge.screen.includes(id)).map((id) => `${position.get(id)} (${id})`);
    const screen = judge.state === "accepted" ? checks.filter((check) => judge.screen.includes(check.id) && check.state !== "passed") : [];
    // An evaluator of this commit that waits, runs or finished is kept: its marks stay its own.
    const evaluating = this.state(groupId, cardId).secondCheck.evaluator;
    const sameEvaluator = evaluating !== undefined && evaluating.commit === judge.commit && evaluating.state !== "none";
    if (screen.length > 0 && !sameEvaluator) this.requestEvaluator(groupId, cardId, judge, copy, url, screen.map((check) => check.id));
    const opener = judge.ask ? `${by} opened the pull request ${url}.` : `Catervas opened the pull request ${url}, because the conversation ended with commits on ${copy.branch} and no pull request.`;
    const lines = [
      `The pull request is open: ${url}`,
      verifyLine(verified),
      verdict,
      marked.length > 0 ? `Verify marked check ${marked.join(", ")} passed.` : "No check was marked.",
      ...(notMet.length > 0 ? [`Check ${notMet.join(", ")} stays open, because the judge did not find it met in the change.`] : []),
      ...(screen.length > 0 && !sameEvaluator ? [`Catervas's evaluator now tests check ${screen.map((check) => `${check.position} (${check.id})`).join(", ")} on a screen. Catervas tells you what it finds.`] : []),
      AFTER_PULL_REQUEST_WORDS,
    ];
    return { words: lines.join("\n"), note: `${opener} ${verifyLine(verified)} ${verdict}${marked.length > 0 ? ` Verify marked check ${marked.join(", ")} passed.` : ""}`.slice(0, 600) };
  }

  /** Put the evaluator of the tested commit in line, for the checks that need a screen. */
  private requestEvaluator(groupId: string, cardId: string, judge: JudgeState, copy: CardWorkCopy, pullRequest: string, checks: string[]): void {
    const card = this.kanban.card(groupId, cardId);
    const step = evaluatorStepText({
      cardId,
      title: card.title,
      repository: copy.repository,
      branch: copy.branch,
      commit: judge.commit,
      pullRequest,
      checks: this.context.cards.checks(groupId, cardId).filter((check) => checks.includes(check.id)),
    });
    const evaluator: EvaluatorState = { commit: judge.commit, state: "waiting", runId: null, agentId: judge.agentId, conversation: judge.conversation, step, checks, marked: [], pullRequest, at: this.now() };
    this.keepSecond(groupId, cardId, (second) => ({ ...second, evaluator }));
    this.enqueue(groupId, "evaluator", cardId);
  }

  /** mark_acceptance_check: the evaluator marks one check it tested, with its evidence and the screenshots on the card. */
  markByEvaluator(groupId: string, run: string | null, args: { check: string; state: string; evidence: string; screenshots: string[] }, onlyCheck = false): string {
    const { cardId, state } = this.checkingCard(groupId, run, "evaluator");
    const evaluator = state as EvaluatorState;
    if (!evaluator.checks.includes(args.check)) throw new CatervasError(400, `Check ${args.check} is not one of those you test: ${evaluator.checks.join(", ")}.`);
    if (evaluator.marked.includes(args.check)) throw new CatervasError(409, `You already marked check ${args.check}. Mark each check once.`);
    if (args.state !== "passed" && args.state !== "failed") throw new CatervasError(400, 'Give the state as "passed" or "failed".');
    const evidence = args.evidence.trim();
    if (evidence === "") throw new CatervasError(400, "Give the evidence: what you did and what you saw.");
    if (onlyCheck) return "";
    const shots = args.screenshots.length > 0 ? ` Screenshots on the card: ${args.screenshots.join(", ")}.` : "";
    const text = `${evidence.slice(0, SECOND_CHECK_LIMITS.reason)} Tested on a screen at commit ${evaluator.commit.slice(0, 12)}.${shots}`;
    const marked = this.context.cards.mark(groupId, cardId, args.check, { state: args.state as "passed" | "failed", evidence: text.slice(0, 1000) }, ACCEPTANCE_SETTERS.evaluator);
    const after = this.keepSecond(groupId, cardId, (second) => {
      const list = [...second.evaluator!.marked, args.check];
      return { ...second, evaluator: { ...second.evaluator!, marked: list, state: list.length >= second.evaluator!.checks.length ? "done" : second.evaluator!.state } };
    }).evaluator!;
    if (after.state === "done") void this.queue(cardId, () => this.afterEvaluator(groupId, cardId)).catch((fault) => console.error(`catervas: fixed steps: evaluator of card ${cardId}: ${(fault as Error).message}`));
    const left = after.checks.filter((id) => !after.marked.includes(id));
    return `Catervas marked check ${marked.position} (${args.check}) ${args.state}.${left.length > 0 ? ` Still to test: ${left.join(", ")}.` : " Every check is marked: stop the app, remove the worktree and report the step with finish_step."}`;
  }

  /** The card that the evaluator of this run tests, for the screenshots it attaches, or a refusal. */
  evaluatedCard(groupId: string, run: string | null): string {
    return this.checkingCard(groupId, run, "evaluator").cardId;
  }

  /** The steps after the evaluator marked every check, or its run ended: a failed check counts as a failed repair. */
  private async afterEvaluator(groupId: string, cardId: string): Promise<void> {
    const evaluator = this.state(groupId, cardId).secondCheck.evaluator;
    if (!evaluator || (evaluator.state !== "done" && evaluator.state !== "none")) return;
    this.keepSecond(groupId, cardId, (second) => ({ ...second, evaluator: { ...evaluator, state: evaluator.state === "done" ? "done" : "none", runId: evaluator.runId } }));
    const title = this.kanban.card(groupId, cardId).title;
    const checks = this.context.cards.checks(groupId, cardId).filter((check) => evaluator.checks.includes(check.id));
    const failed = checks.filter((check) => evaluator.marked.includes(check.id) && check.state === "failed");
    const passed = checks.filter((check) => evaluator.marked.includes(check.id) && check.state === "passed");
    const unmarked = checks.filter((check) => !evaluator.marked.includes(check.id));
    const name = (list: typeof checks) => list.map((check) => `${check.position} (${check.id})`).join(", ");
    const lines = [
      `Catervas's evaluator tested the change at commit ${evaluator.commit.slice(0, 12)} on a screen.`,
      ...(passed.length > 0 ? [`It marked check ${name(passed)} passed.`] : []),
      ...failed.map((check) => `It marked check ${check.position} (${check.id}) failed: ${check.evidence}`),
      ...(unmarked.length > 0 ? [`It did not mark check ${name(unmarked)}. Ask the person on the card to test it.`] : []),
    ];
    this.kanban.note(groupId, cardId, lines.join(" ").slice(0, 600));
    if (failed.length > 0) {
      const counted = this.addRepair(groupId, cardId, evaluator.conversation, evaluatorStoppedWords({ commit: evaluator.commit, failed: failed.map((check) => String(check.position)) }), `Evaluator found check failed: ${failed.map((check) => check.requirement).join("; ").slice(0, 400)}`);
      if (counted.stopped) return;
      lines.push("", `Fix the fault, commit, and open the pull request again with open_pull_request. This is repair ${counted.failures} of ${REPAIR_LIMIT}. After ${REPAIR_LIMIT} failed repairs Catervas stops the card's work.`);
    }
    this.notices.tellAboutCard(groupId, evaluator.agentId, lines.join("\n"), `The evaluator tested card "${title}".`, { cardId });
  }
}

/** The judge's answer as one line for the pull request, the card and Cato. */
function judgeLine(judge: JudgeState): string {
  if (judge.state === "accepted") return `Catervas's judge accepted the change: ${judge.reason}`;
  if (judge.state === "refused") return `Catervas's judge refused the change: ${judge.reason}`;
  return `Catervas's judge gave no answer${judge.reason ? ` (${judge.reason.replace(/\.$/, "")})` : ""}, so no check was marked.`;
}

function verifyLine(verified: VerifyResult): string {
  if (verified.kind === "passed") return `Verify: \`${verified.command}\` passed at commit ${verified.commit.slice(0, 12)}.`;
  if (verified.kind === "no-command") return "Verify did not run: the project description names no verify command for this repository.";
  return "";
}

export const OPEN_PULL_REQUEST_TOOL: McpTool = {
  name: "open_pull_request",
  description:
    "Open the pull request of the card that opened this conversation. The work must be committed on the branch card/<card id>, in a worktree of your project folder. " +
    "Catervas first runs the repository's verify command, from the project description, at the branch's last commit. The pull request goes into the base branch, or into the epic's branch for a task of an epic. If it fails, you get the failing lines and no pull request opens: fix, commit and call this again. " +
    "After 3 failed repairs Catervas stops the card's work. If verify passes, Catervas pushes the branch, opens the pull request against the base branch, and marks passed each acceptance check you name with its evidence. " +
    "Use this, not gh, for the card's pull request.",
  inputSchema: {
    type: "object",
    properties: {
      card: { type: "string", description: "The card's id. Leave it out: it is the card that opened this conversation." },
      title: { type: "string", description: "The pull request's title." },
      body: { type: "string", description: "What changed and why, and the evidence: tests run and their results." },
      checks: {
        type: "array",
        description: "The acceptance checks this pull request meets, each with its evidence, such as the test that shows it.",
        items: { type: "object", properties: { check: { type: "string", description: "The check's id, chk_ and 8 hex characters." }, evidence: { type: "string" } }, required: ["check", "evidence"] },
      },
    },
    required: ["title", "body"],
  },
};

/** Run open_pull_request for an agent of the workspace. */
export async function callOpenPullRequest(
  steps: FixedSteps,
  caller: { groupId: string; agentId: string; agentName: string; conversation?: string | null; conversationCards?: ConversationCards },
  args: Record<string, unknown>,
): Promise<string> {
  const cardId = cardOf(caller.conversationCards, args.card);
  const title = typeof args.title === "string" ? args.title.trim() : "";
  const body = typeof args.body === "string" ? args.body : "";
  if (title === "") throw new CatervasError(400, "The pull request needs a title.");
  const checks = Array.isArray(args.checks)
    ? args.checks.map((each) => {
        const item = each as { check?: unknown; evidence?: unknown };
        if (typeof item?.check !== "string" || typeof item.evidence !== "string" || item.evidence.trim() === "") throw new CatervasError(400, "Each check needs its id in \"check\" and its evidence in \"evidence\".");
        return { check: item.check.trim(), evidence: item.evidence };
      })
    : [];
  return steps.openForCard(caller.groupId, caller.agentId, caller.agentName, cardId, caller.conversation ?? null, { title, body, checks });
}

export const JUDGE_CHANGE_TOOL: McpTool = {
  name: "judge_change",
  description:
    "Only for Catervas's judge: a run that Catervas started to compare a card's change with the card. Any other conversation is refused. " +
    "Give your one answer: accept the change when every part of it serves the card, or refuse it when it goes beyond the card, with the reason. " +
    "Name the checks the change shows it meets, and the checks that a person must try on a screen. Then report the step with finish_step.",
  inputSchema: {
    type: "object",
    properties: {
      verdict: { type: "string", enum: ["accept", "refuse"] },
      reason: { type: "string", description: "One or two sentences. For a refusal, the part that goes beyond the card." },
      met: { type: "array", items: { type: "string" }, description: "The ids of the checks the change shows it meets, chk_ and 8 hex characters." },
      screen: { type: "array", items: { type: "string" }, description: "The ids of the checks a person must try on a screen." },
    },
    required: ["verdict", "reason"],
  },
};

export const MARK_CHECK_TOOL: McpTool = {
  name: "mark_acceptance_check",
  description:
    "Only for Catervas's evaluator: a run that Catervas started to test a card's checks on a screen. Any other conversation is refused, and Cato's own conversations never mark a check. " +
    'Mark one check you tested: state "passed" or "failed", the evidence (what you did and what you saw), and the paths of your screenshots in your project folder. Catervas attaches the screenshots to the card. Mark each check once.',
  inputSchema: {
    type: "object",
    properties: {
      check: { type: "string", description: "The check's id, chk_ and 8 hex characters." },
      state: { type: "string", enum: ["passed", "failed"] },
      evidence: { type: "string", description: "What you did and what you saw." },
      screenshots: { type: "array", items: { type: "string" }, description: "Paths of PNG screenshots in your project folder, at most 5." },
    },
    required: ["check", "state", "evidence"],
  },
};

/** The names of the second check's tools. */
export const SECOND_CHECK_TOOL_NAMES = new Set([JUDGE_CHANGE_TOOL.name, MARK_CHECK_TOOL.name]);

/**
 * Run judge_change or mark_acceptance_check for an agent of the workspace. `run` is the run of a job whose conversation
 * the call came from, as the host found it. `attach` puts one screenshot from the agent's project folder on the card and
 * gives its name.
 */
export async function callSecondCheck(
  steps: FixedSteps,
  caller: { groupId: string; run?: string | null },
  name: string,
  args: Record<string, unknown>,
  attach: (cardId: string, path: string) => Promise<string>,
): Promise<string> {
  const run = caller.run ?? null;
  if (name === JUDGE_CHANGE_TOOL.name) return steps.judgeChange(caller.groupId, run, args);
  const cardId = steps.evaluatedCard(caller.groupId, run);
  const check = typeof args.check === "string" ? args.check.trim() : "";
  const state = typeof args.state === "string" ? args.state : "";
  const evidence = typeof args.evidence === "string" ? args.evidence : "";
  const paths = Array.isArray(args.screenshots) ? args.screenshots.filter((each): each is string => typeof each === "string" && each.trim() !== "") : [];
  if (paths.length > SECOND_CHECK_LIMITS.screenshots) throw new CatervasError(400, `Give at most ${SECOND_CHECK_LIMITS.screenshots} screenshots.`);
  // The call is checked first, so that a wrong one attaches nothing.
  steps.markByEvaluator(caller.groupId, run, { check, state, evidence, screenshots: [] }, true);
  const names: string[] = [];
  for (const path of paths) names.push(await attach(cardId, path.trim()));
  return steps.markByEvaluator(caller.groupId, run, { check, state, evidence, screenshots: names });
}
