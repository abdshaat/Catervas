import {
  ACCEPTANCE_SETTERS,
  VERIFY_FAILED_END,
  FIXED_STEP_LIMITS,
  REPAIR_LIMIT,
  baseBranchOf,
  cardBranch,
  failingLines,
  finishRefusal,
  stoppedWords,
  verifyCommandOf,
  verifyFailedWords,
} from "@catervas/core";
import { CatervasError } from "../errors.js";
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
 *   open or failed, on a card whose code work verify has checked (its row holds a verify command). Only verify marks a
 *   check, and no screen marks one yet, so a card with no code, or a project whose description names no verify command,
 *   is not refused: it would never be finished. A person's move is never refused.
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
 * The judge of the next task adds its refusals with addRepair.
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
if [ "$3" = 1 ]; then printf 'uncommitted=%s\\n' "$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')"; else echo uncommitted=0; fi`;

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

/** Words at the start of Catervas's message about a failed verify (core verifyFailedWords), by which its reply is known. */
const VERIFY_FAILED_MARK = "Catervas ran the verify command";

export class FixedSteps {
  private readonly running = new Map<string, Promise<unknown>>();
  private readonly now: () => number;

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
      }
    );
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
        this.keep(groupId, { ...before, verifiedCommit: copy.head, verifyPassed: true, verifyCommand: command, verifyFailing: "", verifiedAt: this.now(), failures: 0, toldCommit: null });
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
    // Only the card's own agent, while the card is not finished, and not after Catervas stopped its work.
    if (card.assignee?.kind !== "agent" || card.assignee.id !== agentId || this.kanban.isFinishedColumn(groupId, card.columnId)) return;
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
    const handover = this.context.cards.handover(groupId, cardId);
    const body = [
      `Catervas opened this pull request for the card "${card.title}" (${cardId}), because the card's conversation ended with ${copy.ahead === 1 ? "1 commit" : `${copy.ahead} commits`} on \`${copy.branch}\` and no pull request.`,
      "",
      verifyLine(verified),
      ...(copy.uncommitted > 0 ? ["", `${copy.uncommitted === 1 ? "1 changed file was" : `${copy.uncommitted} changed files were`} left uncommitted in the working copy and are not in this pull request.`] : []),
      ...(handover ? ["", "The card's handover:", "", handover.note] : []),
    ].join("\n");
    const url = await this.openPullRequest(agentId, copy, card.title, body);
    this.keep(groupId, { ...this.state(groupId, cardId), pullRequest: url, pullRequestBy: "Catervas" });
    this.kanban.note(groupId, cardId, `Catervas opened the pull request ${url}, because the conversation ended with commits on ${copy.branch} and no pull request. ${verifyLine(verified)}`);
  }

  /** open_pull_request: verify first, then the pull request, with the checks it covers marked by verify. */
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
      const url = this.state(groupId, cardId).pullRequest ?? (await this.pullRequestOf(agentId, copy)) ?? (await this.openPullRequest(agentId, copy, args.title, [args.body.trim(), "", verifyLine(verified)].join("\n")));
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
      ].join("\n");
    });
  }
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
