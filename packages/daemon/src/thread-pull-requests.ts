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
/** How long Catervas trusts the lists alone. After that it asks about a branch or a pull request itself, in case a list left one out. */
const TRUST_MS = 6 * 3_600_000;
/** How long Catervas tries to read the checks of a commit one last time, when GitHub does not answer. */
const LAST_READ_MS = 20 * 60_000;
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

/** What Catervas knows of the pull requests of one repository. The list of changes that each look reads keeps it as GitHub has it. */
interface Known {
  /** Whether this look read all changes, GitHub refused, or it had some other trouble. */
  read: "whole" | "refused" | "failed";
  /** By number: the pull requests on a thread's branch, and those that Catervas asked about. `at` is when GitHub last told about it. */
  pulls: Map<number, { found: any; at: number }>;
  /** When GitHub last searched each conversation's branch. */
  searched: Map<string, number>;
}

/** A commit whose checks Catervas read. */
interface CommitChecks {
  agentId: string;
  groupId: string;
  requestId: string;
  sessionId: string;
  words: string;
  url: string;
  repo: string;
  sha: string;
  /** GitHub's mark of its last answer. With it, GitHub says "not changed", which does not count against its limit. */
  etag?: string | undefined;
  /** When Catervas stops asking, once nobody waits for the commit any more. */
  until: number;
}

/** The questions about a repository's pull requests, and about one of them. */
const PULLS_ROUTE = /^\/repos\/([^/]+\/[^/?]+)\/pulls(?:\/(\d+))?(?:\?|$)/;

/** Catervas closed while a look went on. The look ends without a word. */
class Closed extends Error {}

export interface ThreadPullRequestsHost {
  /** The agents that are in a workspace, with it. */
  agents(): { agentId: string; groupId: string }[];
  /** The workspace's GitHub sign-in and the repositories the person chose, or null without a sign-in. */
  account(groupId: string): { accountId: string; repositories: string[] | null; login?: string } | null;
  /** The GitHub sign-in that an agent has of its own, or null. It reads what the workspace's one may not. */
  own?(agentId: string): { accountId: string; repositories: null } | null;
  /**
   * A GET of GitHub's API with the sign-in. The status is null when GitHub cannot be reached, and 304 when the answer
   * is still the one that came with this `etag`.
   */
  get(accountId: string, route: string, etag?: string): Promise<{ status: number | null; body: any; etag?: string }>;
  /** The pull requests of a conversation changed. */
  changed?(agentId: string, sessionId: string): void;
}

type Account = NonNullable<ReturnType<ThreadPullRequestsHost["account"]>>;

export class ThreadPullRequests {
  private readonly retryAt = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private going = false;
  private again = false;
  private closed = false;
  /** At most ten questions to GitHub about the pull requests of requests at the same time. */
  private readonly few = fewAtOnce(10);
  /** How far each workspace read each repository's pull requests, in GitHub's own time. */
  private readonly scanned = new Map<string, number>();
  /** By workspace, sign-in and repository. Empty after a start, so that the first look asks about everything. */
  private readonly known = new Map<string, Known>();
  /** By request, pull request and commit. */
  private readonly checks = new Map<string, CommitChecks>();
  /** The pull requests of requests that this look came to, as "<request> <address>". */
  private readonly looked = new Set<string>();
  private expected: Expected[] = [];
  /**
   * The repositories and the pull requests that GitHub refused to show to a sign-in, as "<sign-in> <owner/name>" and
   * "<sign-in> <owner/name>#<number>". Empty after a start, so that nothing counts as refused before GitHub says so.
   */
  private readonly hidden = new Set<string>();
  /** The repositories whose entry in `hidden` changed since the threads were last told. */
  private readonly turned = new Set<string>();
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
  private async get(accountId: string, route: string, etag?: string): Promise<{ status: number | null; body: any; etag?: string }> {
    const answer = await this.host.get(accountId, route, etag);
    if (this.closed) throw new Closed();
    this.noteSight(accountId, route, answer);
    return answer;
  }

  /** Remember whether GitHub shows a pull request. Without an answer, or with too many questions, what was known stays. */
  private noteSight(accountId: string, route: string, { status, body }: { status: number | null; body: any }): void {
    const [, repo, number] = PULLS_ROUTE.exec(route) ?? [];
    if (repo === undefined) return;
    const whole = `${accountId} ${repo}`.toLowerCase();
    const set = (key: string, hidden: boolean) => {
      if (this.hidden.has(key) === hidden) return;
      if (hidden) this.hidden.add(key);
      else this.hidden.delete(key);
      this.turned.add(repo.toLowerCase());
    };
    if (status === 200) {
      set(whole, false);
      if (number !== undefined) set(`${whole}#${number}`, false);
    } else if (status === 404 || status === 401 || (status === 403 && !/rate limit/i.test(String(body?.message ?? "")))) {
      set(number === undefined ? whole : `${whole}#${number}`, true);
    }
  }

  /**
   * Whether Catervas can read a pull request for an agent. False when its repository is not one of the workspace's
   * repositories, when no GitHub sign-in is there, or when GitHub last refused to show it. A merge of such a pull
   * request never reaches Catervas, so no thread may wait for it (29 December 2026).
   */
  canSee(agentId: string, groupId: string | null, repo: string, number: number): boolean {
    return this.readers(groupId === null ? null : this.host.account(groupId), agentId, repo).some(({ accountId }) => {
      const whole = `${accountId} ${repo}`.toLowerCase();
      return !this.hidden.has(whole) && !this.hidden.has(`${whole}#${number}`);
    });
  }

  /** The sign-ins that may read a repository for an agent: the workspace's one, then the agent's own. */
  private readers(account: Account | null, agentId: string, repo: string): Account[] {
    const own = this.host.own?.(agentId) ?? null;
    return [...(account && mayAsk(account.repositories, repo) ? [account] : []), ...(own ? [own] : [])];
  }

  /** What GitHub says about one pull request, or null when it says nothing. */
  async state(accountId: string, repo: string, number: number): Promise<PullRequestMark["state"] | null> {
    const { status, body } = await this.get(accountId, `/repos/${repo}/pulls/${number}`);
    return status === 200 && body !== null && typeof body === "object" ? stateFrom(body) : null;
  }

  /** Tell the threads that hold a pull request of a repository that GitHub began or stopped to show. */
  private tellTurned(): void {
    if (this.turned.size === 0) return;
    const turned = new Set(this.turned);
    this.turned.clear();
    for (const { agentId } of this.host.agents()) {
      const told = new Set(this.store.threadRequests(agentId).filter((request) => requestIsOpen(request) && request.pullRequests.some((pull) => turned.has(pull.repo.toLowerCase()))).map((request) => request.sessionId));
      for (const session of this.store.listSessions(agentId)) if (pullsOf(session.remote).some((pull) => turned.has(pull.repo.toLowerCase()))) told.add(session.id);
      for (const sessionId of told) this.host.changed?.(agentId, sessionId);
    }
  }

  /** Look now, or once more after the look that goes on, because a pull request just changed. */
  async lookSoon(): Promise<void> {
    this.again = this.going;
    await this.tick().catch((error: Error) => console.warn(`catervas: could not check pull requests: ${error.message}`));
  }

  /** Ask GitHub once about every open code request. */
  async tick(): Promise<void> {
    if (this.going || this.closed) return;
    this.going = true;
    for (const [key, until] of this.retryAt) if (until <= this.now()) this.retryAt.delete(key);
    try {
      this.fresh.clear();
      this.looked.clear();
      await this.readHistory();
      // First, so that a request with a second open pull request does not settle at the merge of the first.
      await this.scan();
      for (const { agentId, groupId } of this.host.agents()) {
        const account = this.host.account(groupId);
        if (!account && !this.host.own?.(agentId)) continue;
        const requests = this.store.threadRequests(agentId).filter(requestIsOpen);
        for (const request of requests) {
          // A single unmarked request can also be a code change. Never guess between several plain requests.
          if (!request.code && requests.some(other => other.sessionId === request.sessionId && other.id !== request.id)) continue;
          try {
            await this.look(agentId, groupId, request.id, request.sessionId, request.pullRequests, account, request.createdAt, request.words, request.code);
          } catch (error) {
            if (error instanceof Closed) throw error;
            // One request's trouble must not stop the others.
            console.warn(`catervas: could not check the pull requests of request ${request.id}: ${(error as Error).message}`);
          }
        }
        // Limit negative lookups for ordinary unanswered chats. A new message gets a fresh check.
        if (!account?.repositories?.length) continue;
        let remaining = 10;
        for (const { sessionId, personAt } of this.store.unrecordedThreads(agentId)) {
          const key = `${agentId}:${sessionId}:${personAt}`;
          if ((this.retryAt.get(key) ?? 0) > this.now()) continue;
          if (remaining-- === 0) break;
          try {
            const found = await this.branch(groupId, account, sessionId);
            if (!found.complete) continue;
            const dated = [...found.items.filter(item => item.createdAt > 0), ...(await this.openedElsewhere(agentId, sessionId, groupId, account, found.items))];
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
      await this.readLeftChecks();
      this.tellTurned();
    } catch (error) {
      if (!(error instanceof Closed)) throw error;
    } finally {
      this.going = false;
      if (this.again) void this.lookSoon();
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
    const known = this.knownOf(groupId, account, repository);
    known.read = "failed";
    const items: any[] = [];
    let whole = false;
    for (let page = 1; page <= PAGES; page++) {
      const answer = await this.get(account.accountId, `/repos/${repository}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=${page}`);
      // Without the whole answer, the next look begins at the same place.
      if (answer.status !== 200 || !Array.isArray(answer.body)) {
        // Every other question about this repository would get the same answer now.
        if (answer.status === null || [401, 403, 404, 429].includes(answer.status)) known.read = "refused";
        return;
      }
      items.push(...answer.body);
      const oldest = Date.parse(answer.body.at(-1)?.updated_at);
      whole = answer.body.length < 100 || !(oldest >= from);
      if (whole) break;
    }
    // More changed than one look reads, so what was known can be old.
    if (!whole) known.pulls.clear();
    if (!whole) known.searched.clear();
    for (const [number, { at }] of known.pulls) if (this.old(at)) known.pulls.delete(number);
    for (const [sessionId, at] of known.searched) if (this.old(at)) known.searched.delete(sessionId);
    // Also those from before `from`, because GitHub's list can show a change late.
    for (const found of items) if (known.pulls.has(found?.number) || sessionOfBranch(String(found?.head?.ref ?? ""))) this.learn(known, found);
    known.read = "whole";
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
      this.hidden.delete(`${account.accountId} ${repository}#${found.number}`.toLowerCase());
      const mark = markFrom(found, repository, this.now());
      const owners = opened.get(mark.url.toLowerCase()) ?? this.ownersOf(found, agentIds, account, repository, mark.openedAt ?? 0);
      for (const { agentId, sessionId } of owners) this.keep(agentId, sessionId, mark);
    }
    const newest = Math.max(...items.map((found) => Date.parse(found?.updated_at) || 0));
    // GitHub's times have no parts of a second, and two changes can share one.
    if (newest > 0) this.scanned.set(key, newest - 1000);
  }

  private knownOf(groupId: string, account: Account, repository: string): Known {
    const key = `${groupId} ${account.accountId} ${repository.toLowerCase()}`;
    let known = this.known.get(key);
    if (!known) this.known.set(key, (known = { read: "failed", pulls: new Map(), searched: new Map() }));
    return known;
  }

  private old(at: number): boolean {
    return this.now() - at >= TRUST_MS;
  }

  /** Remember a pull request as GitHub just told about it. False when its answer does not say when it changed, so that a later one cannot be compared. */
  private learn(known: Known, found: any): boolean {
    const changed = Date.parse(found?.updated_at);
    if (typeof found?.number !== "number" || !Number.isFinite(changed)) return false;
    const before = known.pulls.get(found.number);
    // An answer can be older than one that came before it.
    if (before && Date.parse(before.found.updated_at) > changed) {
      before.at = this.now();
      return true;
    }
    const { number, html_url, title, state, draft, merged, merged_at, created_at, updated_at, head, base } = found;
    const place = (side: any) => ({ ref: side?.ref, sha: side?.sha, repo: { full_name: side?.repo?.full_name } });
    known.pulls.set(number, { found: { number, html_url, title, state, draft, merged, merged_at, created_at, updated_at, head: place(head), base: place(base) }, at: this.now() });
    return true;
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

  /** The pull requests that a thread's commands opened on other branches, once GitHub confirmed them. */
  private async openedElsewhere(agentId: string, sessionId: string, groupId: string, account: Account, onBranch: readonly { pull: LinkedPullRequest }[]) {
    const items: { pull: LinkedPullRequest; createdAt: number }[] = [];
    for (const mark of pullsOf(this.store.getSession(agentId, sessionId)?.remote)) {
      // One that was closed without a merge is not work that somebody waits for.
      if (!mark.confirmed || !mark.openedAt || mark.state === "closed" || !mayAsk(account.repositories, mark.repo) || onBranch.some(({ pull }) => samePull(pull.url, mark.url))) continue;
      const { url, repo, number, state } = mark;
      const linked: LinkedPullRequest = { url, repo, number, state, title: null, checkedAt: mark.checkedAt };
      const body = await this.pull(groupId, account, linked);
      items.push({ createdAt: mark.openedAt, pull: { ...linked, title: typeof body?.title === "string" ? body.title : null } });
    }
    return items;
  }

  /**
   * The pull requests on a thread's own branch, in each repository. GitHub searches a branch one time. After that, the
   * list of changes that each look reads anyway names every new one and every change (scanRepository).
   */
  private async branch(groupId: string, account: Account | null, sessionId: string) {
    const items: { pull: LinkedPullRequest; createdAt: number }[] = [];
    let complete = true;
    for (const repository of account?.repositories ?? []) {
      const known = this.knownOf(groupId, account!, repository);
      let listed: any[];
      if (known.read === "refused") {
        complete = false;
        continue;
      }
      if (known.read === "whole" && known.searched.has(sessionId)) listed = onBranch(known, threadBranch(sessionId));
      else {
        const owner = repository.split("/")[0];
        const answer = await this.get(account!.accountId, `/repos/${repository}/pulls?state=all&per_page=100&head=${encodeURIComponent(`${owner}:${threadBranch(sessionId)}`)}`);
        if (answer.status !== 200 || !Array.isArray(answer.body)) {
          complete = false;
          continue;
        }
        listed = answer.body;
        if (listed.map((found) => this.learn(known, found)).every(Boolean)) known.searched.set(sessionId, this.now());
      }
      for (const found of listed) {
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
    groupId: string,
    requestId: string,
    sessionId: string,
    linked: readonly LinkedPullRequest[],
    account: Account | null,
    createdAt: number,
    words: string,
    code: boolean,
  ): Promise<void> {
    let pulls = [...linked];
    // A second repository can have another PR even while the first one is open.
    const found = await this.branch(groupId, account, sessionId);
    for (const item of found.items) {
      // GitHub dates have second precision. Do not reuse a previous change in this thread.
      if (!code && !item.createdAt) continue;
      if (item.createdAt && item.createdAt + 999 < createdAt) continue;
      if (pulls.some(pull => samePull(pull.url, item.pull.url)) || !this.threads.takes(agentId, sessionId, requestId, item.pull.url)) continue;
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
        const readers = this.readers(account, agentId, pull.repo);
        if ((pull.state === "merged" && pull.checkedAt > 0) || readers.length === 0) return pull;
        this.looked.add(`${requestId} ${pull.url.toLowerCase()}`);
        let reader = readers[0]!;
        let body = await this.pull(groupId, reader, pull);
        if (body === null && readers[1]) body = await this.pull(groupId, (reader = readers[1]), pull);
        if (body === null) return pull;
        const state = stateFrom(body);
        const sha = typeof body.head?.sha === "string" ? (body.head.sha as string) : null;
        const failedChecks = await this.failedChecks({ agentId, groupId, requestId, sessionId, words, url: pull.url, repo: pull.repo }, reader.accountId, pull.failedChecks ?? [], state === "open" ? sha : null);
        return {
          ...pull,
          state,
          title: typeof body.title === "string" ? body.title : pull.title,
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

  /** A linked pull request as GitHub has it now, or null when GitHub does not say. It is asked about only when the lists do not cover it. */
  private async pull(groupId: string, account: Account, { repo, number }: LinkedPullRequest): Promise<any> {
    const known = account.repositories === null ? null : this.knownOf(groupId, account, repo);
    if (known?.read === "refused") return null;
    const listed = known?.read === "whole" ? known.pulls.get(number) : undefined;
    if (listed) return listed.found;
    const answer = await this.get(account.accountId, `/repos/${repo}/pulls/${number}`);
    if (answer.status !== 200 || answer.body === null || typeof answer.body !== "object") return null;
    if (known) this.learn(known, answer.body);
    return answer.body;
  }

  /**
   * The checks of an open pull request's newest commit that failed, as GitHub's check runs say. Each new failure counts
   * once as a fault of the thread (gap 2 of "Threads: plan for the four gaps before the merge"). Gives the failures
   * counted so far. `sha` is null when the pull request is not open. The earlier commit is read one last time, because
   * a check can fail after the last look.
   */
  private async failedChecks(of: Omit<CommitChecks, "sha" | "until" | "etag">, accountId: string, before: readonly string[], sha: string | null): Promise<string[]> {
    const counted = [...before];
    for (const [key, read] of this.checks) {
      if (read.requestId === of.requestId && samePull(read.url, of.url) && read.sha !== sha) await this.readLast(key, read, accountId, counted);
    }
    if (sha !== null) {
      const key = `${of.requestId} ${of.url.toLowerCase()} ${sha}`;
      const answer = await this.readChecks({ ...of, sha, etag: this.checks.get(key)?.etag }, accountId, counted);
      if (answer) this.checks.set(key, { ...of, sha, etag: answer.etag, until: this.now() + LAST_READ_MS });
    }
    return counted.slice(-50);
  }

  /** The last look at the checks of a commit that nobody waits for any more. Without an answer, the next looks try again for a short time. */
  private async readLast(key: string, read: CommitChecks, accountId: string, counted: string[]): Promise<void> {
    if ((await this.readChecks(read, accountId, counted)) || this.now() >= read.until) this.checks.delete(key);
  }

  /** The last look at the checks of a request that ended, such as one that the person settled. */
  private async readLeftChecks(): Promise<void> {
    for (const [key, read] of this.checks) {
      if (this.looked.has(`${read.requestId} ${read.url.toLowerCase()}`)) continue;
      const account = this.host.account(read.groupId);
      const request = this.store.threadRequest(read.agentId, read.requestId);
      if (!account || !request || !mayAsk(account.repositories, read.repo)) this.checks.delete(key);
      // GitHub refused this repository in this look, so it refuses this question too.
      else if (account.repositories !== null && this.knownOf(read.groupId, account, read.repo).read === "refused") continue;
      else await this.readLast(key, read, account.accountId, [...(request.pullRequests.find((pull) => samePull(pull.url, read.url))?.failedChecks ?? [])]);
    }
  }

  /** Count the failed checks of a commit that are not in `counted` yet, and add them. Gives the mark of the answer, or null when GitHub does not answer. */
  private async readChecks(of: Omit<CommitChecks, "until">, accountId: string, counted: string[]): Promise<{ etag?: string | undefined } | null> {
    const { sha } = of;
    const answer = await this.get(accountId, `/repos/${of.repo}/commits/${sha}/check-runs?per_page=50`, of.etag);
    // Nothing changed since the last answer, whose failures are counted.
    if (answer.status === 304) return { etag: of.etag };
    if (answer.status !== 200 || !Array.isArray(answer.body?.check_runs)) return null;
    const runs = answer.body.check_runs as { name?: unknown; conclusion?: unknown }[];
    for (const run of runs) {
      if (typeof run.name !== "string" || (run.conclusion !== "failure" && run.conclusion !== "timed_out")) continue;
      const mark = `${sha.slice(0, 12)}:${run.name}`;
      if (counted.includes(mark)) continue;
      counted.push(mark);
      this.threads.checkFailed(of.agentId, of.sessionId, of.repo, run.name, of.url, of.words);
    }
    return { etag: answer.etag };
  }
}

/** The known pull requests from a branch of the repository itself, newest first, as GitHub's search gives them. */
function onBranch(known: Known, branch: string): any[] {
  const owner = (side: any) => String(side.repo.full_name ?? "").split("/")[0]!.toLowerCase();
  return [...known.pulls.values()]
    .map((each) => each.found)
    .filter(({ head, base }) => head.ref === branch && owner(head) !== "" && owner(head) === owner(base))
    .sort((a, b) => b.number - a.number);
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
