import { fewAtOnce } from "./asker.js";
import { requestIsOpen, type LinkedPullRequest } from "@catervas/core";
import { pullRequestsIn, pullsOf, RemoteCommands, samePull, stateFrom, withOpened, withPull, type NamedPull, type PullRequestMark } from "./remote.js";
import type { Store } from "./store.js";
import type { Threads } from "./threads.js";

/**
 * Links each code request to its pull requests and settles it when they are merged, with no step from the person or
 * the agent (owner, 19 December 2026). Catervas asks GitHub on a timer, because GitHub can reach only a public
 * address and Catervas runs on the person's own computer. Two ways link a pull request: the thread's own branches
 * (`catervas/<conversation id>`, named in the thread's first message, and that name with an ending, such as
 * `catervas/<conversation id>-docs`), and the address that a command such as `gh pr create` printed
 * (manager.trackRemote). A merge into any branch counts: each person chooses the target.
 *
 * A thread keeps every pull request it opened in its conversation's marks, also when no request can take it, such as
 * one opened after the merge of an earlier one settled the request (owner, 25 December 2026).
 */

/** The branch a thread's code work goes on. */
export function threadBranch(sessionId: string): string {
  return `catervas/${sessionId}`;
}

/**
 * Whether Catervas may ask GitHub about a repository for a workspace. An agent can print any address, and the person's
 * sign-in can also read repositories that the person did not connect to this workspace. null means that all are.
 */
export const mayAsk = (repositories: readonly string[] | null, repo: string): boolean =>
  repositories === null || repositories.some((each) => each.toLowerCase() === repo.toLowerCase());

/** The conversation that a branch belongs to, or null: the thread's own branch, or that name with an ending. */
export function sessionOfBranch(branch: string): string | null {
  return /^catervas\/(ses_[a-z0-9]+)(?:[^a-z0-9].*)?$/i.exec(branch)?.[1] ?? null;
}

/** How far back the first look at a repository goes, and the history of conversations. */
const HISTORY_MS = 30 * 24 * 3_600_000;
/** The most pages of a hundred pull requests that one look at a repository reads. */
const PAGES = 10;
/** The clocks of this computer and of GitHub can differ. */
const CLOCK_MS = 2 * 60_000;
/** How long Catervas looks for the pull request of a command that did not print its address. */
const EXPECT_MS = 30 * 60_000;
/** Set once the conversations from before every pull request was kept were read. */
const HISTORY_READ = "threads/pull-requests-read";

/** A command that opened a pull request without its address in what it printed, such as one left in the background. */
interface Expected {
  agentId: string;
  sessionId: string;
  text: string;
  since: number;
  /** The latest moment it can have opened one. */
  latest: number;
  /** When Catervas stops looking. */
  until: number;
}

/** Catervas closed while a look went on. The look ends without a word. */
class Closed extends Error {}

export interface ThreadPullRequestsHost {
  /** The agents that are in a workspace, with it. */
  agents(): { agentId: string; groupId: string }[];
  /** The workspace's GitHub sign-in and the repositories the person chose, or null without a sign-in. */
  account(groupId: string): { accountId: string; repositories: string[] | null; login?: string } | null;
  /** A GET of GitHub's API with the sign-in. The status is null when GitHub cannot be reached. */
  get(accountId: string, route: string): Promise<{ status: number | null; body: any }>;
  /** The pull requests of a conversation changed. */
  changed?(agentId: string, sessionId: string): void;
}

type Account = NonNullable<ReturnType<ThreadPullRequestsHost["account"]>>;

export class ThreadPullRequests {
  private readonly retryAt = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private going = false;
  private closed = false;
  /** At most ten questions to GitHub about the pull requests of requests at the same time. */
  private readonly few = fewAtOnce(10);
  /** How far each workspace read each repository's pull requests, in GitHub's own time. */
  private readonly scanned = new Map<string, number>();
  private expected: Expected[] = [];
  /** The pull requests that this look found first, as "<conversation> <address>". */
  private readonly fresh = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly threads: Threads,
    private readonly host: ThreadPullRequestsHost,
    private readonly now: () => number = Date.now,
  ) {}

  start(everyMs = 120_000): void {
    if (this.timer) return;
    const look = () => void this.tick().catch((error: Error) => console.warn(`catervas: could not check pull requests: ${error.message}`));
    look();
    this.timer = setInterval(look, everyMs);
    this.timer.unref?.();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.closed = true;
  }

  /** A GET of GitHub's API. Catervas can close while GitHub answers, and its data is then closed too. */
  private async get(accountId: string, route: string): Promise<{ status: number | null; body: any }> {
    const answer = await this.host.get(accountId, route);
    if (this.closed) throw new Closed();
    return answer;
  }

  /** Ask GitHub once about every open code request. */
  async tick(): Promise<void> {
    if (this.going || this.closed) return;
    this.going = true;
    for (const [key, until] of this.retryAt) if (until <= this.now()) this.retryAt.delete(key);
    try {
      this.fresh.clear();
      await this.readHistory();
      // First, so that a request with a second open pull request does not settle at the merge of the first.
      await this.scan();
      for (const { agentId, groupId } of this.host.agents()) {
        const account = this.host.account(groupId);
        if (!account) continue;
        const requests = this.store.threadRequests(agentId).filter(requestIsOpen);
        for (const request of requests) {
          // A single unmarked request can also be a code change. Never guess between several plain requests.
          if (!request.code && requests.some(other => other.sessionId === request.sessionId && other.id !== request.id)) continue;
          try {
            await this.look(agentId, request.id, request.sessionId, request.pullRequests, account, request.createdAt, request.words, request.code);
          } catch (error) {
            if (error instanceof Closed) throw error;
            // One request's trouble must not stop the others.
            console.warn(`catervas: could not check the pull requests of request ${request.id}: ${(error as Error).message}`);
          }
        }
        // Limit negative lookups for ordinary unanswered chats. A new message gets a fresh check.
        if (!account.repositories?.length) continue;
        let remaining = 10;
        for (const { sessionId, personAt } of this.store.unrecordedThreads(agentId)) {
          const key = `${agentId}:${sessionId}:${personAt}`;
          if ((this.retryAt.get(key) ?? 0) > this.now()) continue;
          if (remaining-- === 0) break;
          try {
            const found = await this.branch(account, sessionId);
            if (!found.complete) continue;
            const dated = found.items.filter(item => item.createdAt > 0);
            if (dated.length) {
              this.threads.recoverBranch(agentId, sessionId, dated.map(item => item.pull), Math.min(...dated.map(item => item.createdAt)));
            } else {
              this.retryAt.set(key, this.now() + 3_600_000);
            }
          } catch (error) {
            if (error instanceof Closed) throw error;
            console.warn(`catervas: could not check thread ${sessionId}: ${(error as Error).message}`);
          }
        }
      }
    } catch (error) {
      if (!(error instanceof Closed)) throw error;
    } finally {
      this.going = false;
    }
  }

  /**
   * Read the pull requests of each workspace's repositories that changed since the last look, newest change first. One
   * question for each repository covers every thread, settled ones too: a new pull request on a thread's branch, and
   * each change of state of one that a thread opened, such as a merge or a reopening.
   */
  private async scan(): Promise<void> {
    this.expected = this.expected.filter((each) => each.until > this.now());
    const groups = new Map<string, string[]>();
    for (const { agentId, groupId } of this.host.agents()) groups.set(groupId, [...(groups.get(groupId) ?? []), agentId]);
    for (const [groupId, agentIds] of groups) {
      const account = this.host.account(groupId);
      for (const repository of account?.repositories ?? []) {
        try {
          await this.scanRepository(groupId, agentIds, account!, repository);
        } catch (error) {
          if (error instanceof Closed) throw error;
          console.warn(`catervas: could not read the pull requests of ${repository}: ${(error as Error).message}`);
        }
      }
    }
  }

  private async scanRepository(groupId: string, agentIds: readonly string[], account: Account, repository: string): Promise<void> {
    const key = `${groupId} ${repository.toLowerCase()}`;
    const from = this.scanned.get(key) ?? this.now() - HISTORY_MS;
    const items: any[] = [];
    for (let page = 1; page <= PAGES; page++) {
      const answer = await this.get(account.accountId, `/repos/${repository}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=${page}`);
      // Without the whole answer, the next look begins at the same place.
      if (answer.status !== 200 || !Array.isArray(answer.body)) return;
      items.push(...answer.body);
      const oldest = Date.parse(answer.body.at(-1)?.updated_at);
      if (answer.body.length < 100 || !(oldest >= from)) break;
    }
    if (items.length === 0) return;
    const opened = new Map<string, { agentId: string; sessionId: string }[]>();
    for (const agentId of agentIds) {
      for (const session of this.store.listSessions(agentId)) {
        for (const pull of pullsOf(session.remote)) {
          const at = pull.url.toLowerCase();
          opened.set(at, [...(opened.get(at) ?? []), { agentId, sessionId: session.id }]);
        }
      }
    }
    // Oldest first, so that the newest comes last in each thread. Two that one command opened can share a second.
    const opening = (found: any): number => Date.parse(found?.created_at) || 0;
    items.sort((a, b) => opening(a) - opening(b) || (a?.number ?? 0) - (b?.number ?? 0));
    for (const found of items) {
      if (typeof found?.html_url !== "string" || typeof found.number !== "number") continue;
      if (Date.parse(found.updated_at) < from) continue;
      const mark = markFrom(found, repository, this.now());
      const owners = opened.get(mark.url.toLowerCase()) ?? this.ownersOf(found, agentIds, account, repository, mark.openedAt ?? 0);
      for (const { agentId, sessionId } of owners) this.keep(agentId, sessionId, mark);
    }
    const newest = Math.max(...items.map((found) => Date.parse(found?.updated_at) || 0));
    // GitHub's times have no parts of a second, and two changes can share one.
    if (newest > 0) this.scanned.set(key, newest - 1000);
  }

  /** The threads that a pull request which no thread knows belongs to. */
  private ownersOf(found: any, agentIds: readonly string[], account: Account, repository: string, openedAt: number): { agentId: string; sessionId: string }[] {
    // Anybody can open a pull request from a copy of a public repository, with any branch name.
    const from = String(found.head?.repo?.full_name ?? "").toLowerCase();
    const into = String(found.base?.repo?.full_name ?? repository).toLowerCase();
    const own = account.login !== undefined && String(found.user?.login ?? "").toLowerCase() === account.login.toLowerCase();
    if (from !== into && !own) return [];
    const branch = typeof found.head?.ref === "string" ? (found.head.ref as string) : "";
    const sessionId = sessionOfBranch(branch);
    const agentId = sessionId && agentIds.find((id) => this.store.getSession(id, sessionId));
    if (sessionId && agentId) return [{ agentId, sessionId }];
    const title = typeof found.title === "string" ? found.title.trim() : "";
    const waiting = this.expected.filter(
      (each) =>
        agentIds.includes(each.agentId) && openedAt >= each.since - CLOCK_MS && openedAt <= each.latest &&
        // A short or common name says nothing about which command opened it.
        ((title.length >= 12 && each.text.includes(title)) || (branch.length >= 8 && holdsName(each.text, branch))),
    );
    // Two threads whose commands both fit: a guess can only be wrong.
    return new Set(waiting.map((each) => `${each.agentId} ${each.sessionId}`)).size === 1 ? [waiting[0]!] : [];
  }

  /** Keep a pull request, or its news, with the conversation that opened it, and give it to the request it belongs to. */
  private keep(agentId: string, sessionId: string, mark: PullRequestMark): void {
    const session = this.store.getSession(agentId, sessionId);
    if (!session) return;
    const before = session.remote ?? null;
    const next = withPull(before, mark);
    // The thread keeps so many newer ones that this one has no place.
    if (!pullsOf(next).some((pull) => samePull(pull.url, mark.url))) return;
    if (next !== before) this.store.setSessionRemote(agentId, sessionId, next);
    // A request that the person opened again let go of its merged pull requests: only a new one, or one that still waits, counts.
    const isNew = !pullsOf(before).some((pull) => samePull(pull.url, mark.url));
    if (isNew) this.fresh.add(`${sessionId} ${mark.url.toLowerCase()}`);
    if (isNew || mark.state === "open" || mark.state === "draft") this.threads.linkFound(agentId, sessionId, mark.url, mark.state, mark.openedAt ?? 0);
    if (next !== before) this.host.changed?.(agentId, sessionId);
  }

  /** A command opened a pull request, but what it printed does not hold the address. The next looks search for it. */
  expect(agentId: string, sessionId: string, text: string, since: number, ended: number): void {
    this.expected.push({ agentId, sessionId, text, since, latest: ended + EXPECT_MS, until: this.now() + EXPECT_MS });
    if (this.expected.length > 200) this.expected.shift();
    // The last look can have passed it already, when the command took long.
    for (const [key, at] of this.scanned) this.scanned.set(key, Math.min(at, since - CLOCK_MS));
  }

  /**
   * A command printed more pull requests than its text opens: a loop opened several, or it also printed others, such as
   * a list. GitHub says which ones are new. Those that GitHub does not answer about are kept.
   */
  async sortOut(agentId: string, sessionId: string, groupId: string | null, found: readonly NamedPull[], since: number): Promise<void> {
    if (this.closed) return;
    const account = groupId === null ? null : this.host.account(groupId);
    for (const { url, repo, number, existing } of found) {
      // Its age cannot be learned, and an agent of this workspace cannot open one there with this sign-in.
      if (account && !mayAsk(account.repositories, repo)) continue;
      const answer = account ? await this.get(account.accountId, `/repos/${repo}/pulls/${number}`) : null;
      const pull = answer?.status === 200 && answer.body !== null && typeof answer.body === "object" ? answer.body : null;
      const openedAt = Date.parse(pull?.created_at);
      if (!existing && openedAt < since - CLOCK_MS) continue;
      this.keep(agentId, sessionId, {
        url, repo, number, state: pull ? stateFrom(pull) : "open", checkedAt: pull ? this.now() : 0,
        openedAt: Number.isFinite(openedAt) ? openedAt : since, ...(pull && { confirmed: true as const }),
      });
    }
  }

  /**
   * Once: find the pull requests that conversations of the last thirty days opened while Catervas kept only the newest,
   * and missed those of Claude Code. A small part of a conversation is read at a time.
   */
  private async readHistory(): Promise<void> {
    if (this.store.hostSetting(HISTORY_READ) !== null) return;
    for (const { agentId, groupId } of this.host.agents()) {
      for (const session of this.store.listSessions(agentId)) {
        if ((session.lastActiveAt ?? session.createdAt) < this.now() - HISTORY_MS) continue;
        try {
          await this.readConversation(agentId, session.id, groupId);
        } catch (error) {
          if (error instanceof Closed) throw error;
          console.warn(`catervas: could not read the pull requests of thread ${session.id}: ${(error as Error).message}`);
        }
      }
    }
    this.store.setHostSetting(HISTORY_READ, String(this.now()));
  }

  private async readConversation(agentId: string, sessionId: string, groupId: string): Promise<void> {
    for (let after: number | null = -1; after !== null; ) {
      const part = this.store.openingCalls(agentId, sessionId, after);
      const commands = new RemoteCommands();
      for (const { event, ts } of part.events) {
        const ended = commands.read(event, ts);
        if (!ended?.command.opens) continue;
        const found = pullRequestsIn(ended.output);
        if (found.length > ended.command.creates) await this.sortOut(agentId, sessionId, groupId, found, ended.since);
        else if (found.length === 0) this.expect(agentId, sessionId, ended.command.text, ended.since, ts);
        else {
          const before = this.store.getSession(agentId, sessionId)?.remote ?? null;
          const next = withOpened(before, found, ended.command.draft && ended.ok, ts);
          if (next && next !== before) {
            this.store.setSessionRemote(agentId, sessionId, next);
            this.host.changed?.(agentId, sessionId);
          }
        }
      }
      after = part.next;
      await new Promise((resolve) => setImmediate(resolve));
      if (this.closed) throw new Closed();
    }
  }

  private async branch(account: Account, sessionId: string) {
    const items: { pull: LinkedPullRequest; createdAt: number }[] = [];
    let complete = true;
    for (const repository of account.repositories ?? []) {
      const owner = repository.split("/")[0];
      const answer = await this.get(account.accountId, `/repos/${repository}/pulls?state=all&per_page=100&head=${encodeURIComponent(`${owner}:${threadBranch(sessionId)}`)}`);
      if (answer.status !== 200 || !Array.isArray(answer.body)) {
        complete = false;
        continue;
      }
      for (const found of answer.body) {
        if (typeof found?.html_url !== "string" || typeof found.number !== "number") continue;
        items.push({
          createdAt: Date.parse(found.created_at) || 0,
          pull: {
            url: found.html_url, repo: repository, number: found.number, state: stateFrom(found),
            title: typeof found.title === "string" ? found.title : null, checkedAt: this.now(),
          },
        });
      }
    }
    return { items, complete };
  }

  private async look(
    agentId: string,
    requestId: string,
    sessionId: string,
    linked: readonly LinkedPullRequest[],
    account: Account,
    createdAt: number,
    words: string,
    code: boolean,
  ): Promise<void> {
    let pulls = [...linked];
    // A second repository can have another PR even while the first one is open.
    const found = await this.branch(account, sessionId);
    for (const item of found.items) {
      // GitHub dates have second precision. Do not reuse a previous change in this thread.
      if (!code && !item.createdAt) continue;
      if (item.createdAt && item.createdAt + 999 < createdAt) continue;
      if (pulls.some(pull => samePull(pull.url, item.pull.url))) continue;
      // A request that the person opened again let go of its finished pull requests, and they must not settle it again.
      const finished = item.pull.state === "merged" || item.pull.state === "closed";
      const known = pullsOf(this.store.getSession(agentId, sessionId)?.remote).some(pull => samePull(pull.url, item.pull.url));
      if (finished && known && !this.fresh.has(`${sessionId} ${item.pull.url.toLowerCase()}`)) continue;
      pulls.push(item.pull);
    }
    if (!pulls.length) return;
    // Each linked pull request that is not merged or closed yet, or that GitHub was never asked about.
    pulls = await Promise.all(
      pulls.map((pull) => this.few(async () => {
        // A closed one is asked about again, because somebody can reopen it.
        if ((pull.state === "merged" && pull.checkedAt > 0) || !mayAsk(account.repositories, pull.repo)) return pull;
        const answer = await this.get(account.accountId, `/repos/${pull.repo}/pulls/${pull.number}`);
        if (answer.status !== 200 || answer.body === null || typeof answer.body !== "object") return pull;
        const state = stateFrom(answer.body);
        const sha = typeof answer.body.head?.sha === "string" ? (answer.body.head.sha as string) : null;
        const failedChecks = state === "open" && sha ? await this.failedChecks(agentId, sessionId, account.accountId, pull, sha, words) : (pull.failedChecks ?? []);
        return {
          ...pull,
          state,
          title: typeof answer.body.title === "string" ? answer.body.title : pull.title,
          checkedAt: this.now(),
          ...(failedChecks.length > 0 && { failedChecks }),
        };
      })),
    );
    // Do not lose a new link or resurrect old links if the request changed during the check.
    const current = this.store.threadRequest(agentId, requestId);
    if (!current || JSON.stringify(current.pullRequests) !== JSON.stringify(linked)) return;
    // A failed repository lookup may conceal another open PR. Retry before declaring a merge.
    if (!found.complete && pulls.some(pull => pull.state === "merged") && pulls.every(pull => pull.state === "merged" || pull.state === "closed")) return;
    this.threads.applyPullRequests(agentId, requestId, pulls);
  }

  /**
   * The checks of an open pull request's newest commit that failed, as GitHub's check runs say. Each new failure counts
   * once as a fault of the thread (gap 2 of "Threads: plan for the four gaps before the merge"). Gives the failures
   * counted so far.
   */
  private async failedChecks(agentId: string, sessionId: string, accountId: string, pull: LinkedPullRequest, sha: string, words: string): Promise<string[]> {
    const counted = [...(pull.failedChecks ?? [])];
    const answer = await this.get(accountId, `/repos/${pull.repo}/commits/${sha}/check-runs?per_page=50`);
    const runs = answer.status === 200 && Array.isArray(answer.body?.check_runs) ? (answer.body.check_runs as { name?: unknown; conclusion?: unknown }[]) : [];
    for (const run of runs) {
      if (typeof run.name !== "string" || (run.conclusion !== "failure" && run.conclusion !== "timed_out")) continue;
      const mark = `${sha.slice(0, 12)}:${run.name}`;
      if (counted.includes(mark)) continue;
      counted.push(mark);
      this.threads.checkFailed(agentId, sessionId, pull.repo, run.name, pull.url, words);
    }
    return counted.slice(-50);
  }
}

/** A pull request as GitHub lists it, as a conversation keeps it. */
function markFrom(found: any, repository: string, now: number): PullRequestMark {
  const openedAt = Date.parse(found.created_at);
  return {
    url: found.html_url, repo: repository, number: found.number, state: stateFrom(found), checkedAt: now, confirmed: true,
    ...(Number.isFinite(openedAt) && { openedAt }),
  };
}

/** Whether a command's text holds a branch's whole name, and not only the start of a longer one. */
function holdsName(text: string, name: string): boolean {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    if (!/[\w./-]/.test(text[at - 1] ?? " ") && !/[\w/-]/.test(text[at + name.length] ?? " ")) return true;
  }
  return false;
}
