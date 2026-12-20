import { requestIsOpen, type LinkedPullRequest } from "@catervas/core";
import { stateFrom } from "./remote.js";
import type { Store } from "./store.js";
import type { Threads } from "./threads.js";

/**
 * Links each code request to its pull requests and settles it when they are merged, with no step from the person or
 * the agent (owner, 19 December 2026). Catervas asks GitHub on a timer, because GitHub can reach only a public
 * address and Catervas runs on the person's own computer. Two ways link a pull request: the thread's own branch
 * (`catervas/<conversation id>`, named in the thread's first message), and the address that a command such as
 * `gh pr create` printed (manager.trackRemote). A merge into any branch counts: each person chooses the target.
 */

/** The branch a thread's code work goes on. */
export function threadBranch(sessionId: string): string {
  return `catervas/${sessionId}`;
}

export interface ThreadPullRequestsHost {
  /** The agents that are in a workspace, with it. */
  agents(): { agentId: string; groupId: string }[];
  /** The workspace's GitHub sign-in and the repositories the person chose, or null without a sign-in. */
  account(groupId: string): { accountId: string; repositories: string[] | null } | null;
  /** A GET of GitHub's API with the sign-in. The status is null when GitHub cannot be reached. */
  get(accountId: string, route: string): Promise<{ status: number | null; body: any }>;
}

type Account = NonNullable<ReturnType<ThreadPullRequestsHost["account"]>>;

export class ThreadPullRequests {
  private readonly retryAt = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private going = false;

  constructor(
    private readonly store: Store,
    private readonly threads: Threads,
    private readonly host: ThreadPullRequestsHost,
    private readonly now: () => number = Date.now,
  ) {}

  start(everyMs = 120_000): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Ask GitHub once about every open code request. */
  async tick(): Promise<void> {
    if (this.going) return;
    this.going = true;
    for (const [key, until] of this.retryAt) if (until <= this.now()) this.retryAt.delete(key);
    try {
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
            console.warn(`catervas: could not check thread ${sessionId}: ${(error as Error).message}`);
          }
        }
      }
    } finally {
      this.going = false;
    }
  }

  private async branch(account: Account, sessionId: string) {
    const items: { pull: LinkedPullRequest; createdAt: number }[] = [];
    let complete = true;
    for (const repository of account.repositories ?? []) {
      const owner = repository.split("/")[0];
      const answer = await this.host.get(account.accountId, `/repos/${repository}/pulls?state=all&per_page=100&head=${encodeURIComponent(`${owner}:${threadBranch(sessionId)}`)}`);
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
      if (!pulls.some(pull => pull.url.toLowerCase() === item.pull.url.toLowerCase())) pulls.push(item.pull);
    }
    if (!pulls.length) return;
    // Each linked pull request that is not merged or closed yet, or that GitHub was never asked about.
    pulls = await Promise.all(
      pulls.map(async (pull) => {
        if ((pull.state === "merged" || pull.state === "closed") && pull.checkedAt > 0) return pull;
        const answer = await this.host.get(account.accountId, `/repos/${pull.repo}/pulls/${pull.number}`);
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
      }),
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
    const answer = await this.host.get(accountId, `/repos/${pull.repo}/commits/${sha}/check-runs?per_page=50`);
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
