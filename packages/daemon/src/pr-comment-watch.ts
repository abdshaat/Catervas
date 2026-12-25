import type { GitHubComment } from "./github.js";
import type { JobRunPullRequestComment } from "./store.js";

/**
 * The watch for pull request comments. A job of a workspace can wake each time someone
 * comments on a pull request of the workspace's repositories. Catervas on a person's own computer has no address that
 * GitHub can call, so the watch asks GitHub once a minute for the comments made since it last asked, only for the
 * repositories that a switched-on job watches.
 *
 * Three rules keep the watch safe:
 *
 * - Only the repositories the person chose for the workspace are watched. A job that names another repository, or a
 *   workspace whose person has not chosen its repositories, watches nothing.
 * - Only a comment from a person GitHub ties to the repository counts: its owner (OWNER), a member of the organisation
 *   that owns it (MEMBER) or a person invited to work on it (COLLABORATOR). On a public repository anyone can comment,
 *   and a stranger's comment must not start an agent. GitHub's tie does not prove that the person can change the code.
 * - A comment from the workspace's own GitHub account never counts. The workspace's agents comment as that account,
 *   so this rule stops a run's own comment from starting the next run. A person who comments as the same account
 *   starts no run either.
 *
 * The new comments on one pull request that one look finds, such as the comments of one review, start one run
 * together. The first look at a repository only notes the moment, so comments made before the job was switched on
 * start nothing. Comments made while Catervas was off are not caught up on. The moment of the last look is this
 * computer's, and GitHub compares it with its own clock: a computer whose clock is more than a few seconds ahead
 * can miss a comment.
 */
export interface PullRequestCommentWatchHost {
  /** The workspaces with a switched-on job that wakes for comments, and the repositories each job names (null: every connected one). */
  watches(): { groupId: string; repositories: (string | null)[] }[];
  /** The GitHub account a workspace acts as, and the repositories the person chose for it (null: not chosen). */
  account(groupId: string): { accountId: string; login: string; repositories: string[] | null } | null;
  /** The comments on a repository's pull requests made since a moment, or null when GitHub cannot be asked now. */
  commentsSince(accountId: string, repository: string, since: Date): Promise<GitHubComment[] | null>;
  /** Start the runs a comment wakes. */
  deliver(groupId: string, comment: JobRunPullRequestComment): void;
}

/** The ties to a repository, in GitHub's words, whose comments count: its owner, its organisation's members and invited people. */
const TIED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** How much of a comment's words a run is given. */
export const COMMENT_LIMIT = 4_000;

/** How many comments one run is given; it reads the rest on GitHub. */
export const COMMENTS_PER_RUN = 10;

export class PullRequestCommentWatch {
  private timer: ReturnType<typeof setInterval> | null = null;
  private going = false;
  /** By account and repository: the moment up to which comments were read. */
  private readonly since = new Map<string, number>();
  /** By account and repository: the comments already handed over, as GitHub's "since" also gives comments changed later. */
  private readonly seen = new Map<string, Set<string>>();

  constructor(
    private readonly host: PullRequestCommentWatchHost,
    private readonly now: () => number = Date.now,
  ) {}

  start(everyMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Look once at every watched repository. */
  async tick(): Promise<void> {
    if (this.going) return;
    this.going = true;
    try {
      const wanted = new Set<string>();
      for (const { groupId, repositories } of this.host.watches()) {
        const account = this.host.account(groupId);
        if (!account || !account.repositories) continue;
        // Only the repositories the person chose: a job's named repository counts only when it is one of them.
        const chosen = new Map(account.repositories.map((name) => [name.toLowerCase(), name]));
        const names = new Set<string>();
        for (const repository of repositories) {
          if (repository === null) for (const name of chosen.values()) names.add(name);
          else if (chosen.has(repository.toLowerCase())) names.add(chosen.get(repository.toLowerCase())!);
        }
        for (const repository of names) {
          const key = `${groupId}\n${account.accountId}\n${repository.toLowerCase()}`;
          wanted.add(key);
          await this.look(key, groupId, account, repository);
        }
      }
      // A repository no job watches any more is forgotten, so that switching a job on again starts from that moment.
      for (const key of [...this.since.keys()]) {
        if (!wanted.has(key)) {
          this.since.delete(key);
          this.seen.delete(key);
        }
      }
    } finally {
      this.going = false;
    }
  }

  private async look(key: string, groupId: string, account: { accountId: string; login: string }, repository: string): Promise<void> {
    const started = this.now();
    const since = this.since.get(key);
    if (since === undefined) {
      this.since.set(key, started);
      return;
    }
    const comments = await this.host.commentsSince(account.accountId, repository, new Date(since)).catch(() => null);
    if (comments === null) return;
    const seen = this.seen.get(key) ?? new Set<string>();
    const byPull = new Map<number, GitHubComment[]>();
    for (const comment of comments) {
      if (comment.createdAt < since || seen.has(comment.id)) continue;
      seen.add(comment.id);
      if (!TIED.has(comment.association.toUpperCase())) continue;
      if (comment.author.toLowerCase() === account.login.toLowerCase()) continue;
      byPull.set(comment.number, [...(byPull.get(comment.number) ?? []), comment]);
    }
    // The new comments on one pull request, such as the comments of one review, start one run together.
    for (const [number, found] of byPull) {
      this.host.deliver(groupId, {
        repository,
        number,
        comments: found.slice(0, COMMENTS_PER_RUN).map((comment) => ({
          url: comment.url,
          author: comment.author,
          kind: comment.kind,
          path: comment.path,
          body: comment.body.length > COMMENT_LIMIT ? `${comment.body.slice(0, COMMENT_LIMIT)}\n[The rest of the comment is on GitHub.]` : comment.body,
        })),
        more: Math.max(0, found.length - COMMENTS_PER_RUN),
      });
    }
    // Only the newest comments need remembering: older ones are before the next "since".
    if (seen.size > 500) this.seen.set(key, new Set([...seen].slice(-200)));
    else this.seen.set(key, seen);
    // The next look starts a little before this one began, so that a comment GitHub had not shown yet is not lost.
    this.since.set(key, started - 5_000);
  }
}
