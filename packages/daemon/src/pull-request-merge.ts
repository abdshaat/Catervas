import { CatervasError } from "./errors.js";
import { answered, type Get } from "./pull-request-changes.js";
import { stateFrom } from "./remote.js";

/**
 * The merge of a pull request from the view of its changes. The person presses the button and answers one question
 * (owner, 29 December 2026). Catervas merges only the commit that the person saw, and it follows the rules of the
 * repository even where GitHub lets an administrator go past them.
 */

export type MergeMethod = "merge" | "squash" | "rebase";

/** What a person has to know before they merge an open pull request. */
export interface PullRequestMerge {
  /** The GitHub account that merges. */
  as: string;
  method: MergeMethod;
  /** Why it cannot be merged now, in words for the person. */
  blocked?: string;
  /** What the checks of its newest commit came to, or null when GitHub does not show all of them. */
  checks: { failed: string[]; running: number; passed: number } | null;
}

export type Put = (route: string, body: object) => Promise<{ status: number | null; body: any }>;

const CHECKS = 100;
/** The most pages of checks that are read. */
const PAGES = 3;
const PASSED = new Set(["success", "neutral", "skipped"]);

/** The way to merge, and why GitHub or the rules of the repository do not allow it now. */
function possible(pull: any, repository: any, repo: string, login: string): Pick<PullRequestMerge, "method" | "blocked"> {
  const method = repository?.allow_merge_commit !== false ? "merge" : repository.allow_squash_merge !== false ? "squash" : "rebase";
  const into = String(pull.base?.ref ?? "");
  const blocked =
    repository?.permissions && repository.permissions.push !== true
      ? `The GitHub account ${login} can read ${repo} but cannot merge there.`
      : pull.draft === true
        ? "It is a draft. Ask the agent to mark it as ready."
        : pull.mergeable === false || pull.mergeable_state === "dirty"
          ? `It has conflicts with ${into}. Ask the agent to resolve them.`
          : pull.mergeable_state === "blocked"
            ? "The rules of the repository do not allow the merge yet. A check or a review is possibly missing."
            : pull.mergeable_state === "behind"
              ? `Its branch does not have the newest changes of ${into}, and the repository needs them. Ask the agent to update the branch.`
              : undefined;
  return { method, ...(blocked !== undefined && { blocked }) };
}

/** The checks of a commit: GitHub's check runs, and the older statuses that some services still give. */
async function readChecks(get: Get, repo: string, pull: any): Promise<PullRequestMerge["checks"]> {
  const commit = `/repos/${repo}/commits/${pull.head?.sha}`;
  const checks = { failed: [] as string[], running: 0, passed: 0 };
  const statuses = get(`${commit}/status?per_page=${CHECKS}`);
  for (let page = 1; page <= PAGES; page++) {
    const { status, body } = await get(`${commit}/check-runs?per_page=${CHECKS}&page=${page}`);
    if (status !== 200 || !Array.isArray(body?.check_runs)) return null;
    for (const run of body.check_runs) {
      if (run.status !== "completed") checks.running++;
      else if (PASSED.has(run.conclusion)) checks.passed++;
      else checks.failed.push(String(run.name));
    }
    if (body.check_runs.length < CHECKS) break;
  }
  const { body } = await statuses;
  for (const each of Array.isArray(body?.statuses) ? body.statuses : []) {
    if (each.state === "pending") checks.running++;
    else if (each.state === "success") checks.passed++;
    else checks.failed.push(String(each.context));
  }
  // GitHub says that a check did not pass, and it is none of those that it shows to this account.
  return pull.mergeable_state === "unstable" && checks.failed.length + checks.running === 0 ? null : checks;
}

/** What the person has to know before the merge, or nothing for a pull request that is merged or closed. */
export async function readPullRequestMerge(get: Get, pull: any, repo: string, login: string): Promise<PullRequestMerge | undefined> {
  const state = stateFrom(pull);
  if (state !== "open" && state !== "draft") return undefined;
  const route = `/repos/${repo}/pulls/${pull.number}`;
  const [repository, checks] = await Promise.all([get(`/repos/${repo}`), readChecks(get, repo, pull)]);
  // GitHub works out only after the first question whether a pull request has conflicts. By now it often knows.
  const again = pull.mergeable === null ? await get(route) : null;
  const newest = again?.status === 200 && again.body?.head?.sha === pull.head?.sha ? again.body : pull;
  return { as: login, ...possible(newest, repository.status === 200 ? repository.body : null, repo, login), checks };
}

const CHANGED = "The pull request changed after you opened it. Read the new changes, and then merge.";

/** Merge what the person saw: this commit, into this branch. Ends well only when GitHub says that it is merged. */
export async function mergePullRequest(get: Get, put: Put, { repo, number, commit, into, login }: { repo: string; number: number; commit: string; into: string; login: string }): Promise<void> {
  const route = `/repos/${repo}/pulls/${number}`;
  const [pull, repository] = [answered(await get(route)), await get(`/repos/${repo}`)];
  const state = stateFrom(pull);
  // Somebody merged it in the meantime, or the answer to an earlier press was lost.
  if (state === "merged") return;
  if (state === "closed") throw new CatervasError(409, "The pull request is closed. Reopen it on GitHub to merge it.");
  if (pull.head?.sha !== commit || pull.base?.ref !== into) throw new CatervasError(409, CHANGED);
  const { method, blocked } = possible(pull, repository.status === 200 ? repository.body : null, repo, login);
  if (blocked !== undefined) throw new CatervasError(409, blocked);

  const { status, body } = await put(`${route}/merge`, { sha: commit, merge_method: method });
  if (status === 200 && body?.merged === true) return;
  if (status === 409) throw new CatervasError(409, CHANGED);
  if (status === 401) throw new CatervasError(409, "GitHub does not accept the sign-in any more. Connect the GitHub account again.");
  const said = typeof body?.message === "string" ? body.message.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  if (status === 404 || (status === 403 && /not accessible/i.test(said))) throw new CatervasError(409, `The GitHub account ${login} has no permission to merge there. Merge it on GitHub.`);
  if (status !== null && status >= 400 && status < 500) throw new CatervasError(409, said ? `GitHub did not merge it: ${said}` : "GitHub did not merge it and gave no reason. Look at it on GitHub.");
  // No clear answer: GitHub possibly merged it all the same.
  const now = await get(route);
  if (now.status !== 200) throw new CatervasError(502, "GitHub did not answer, so Catervas does not know whether the pull request is merged. Look at it on GitHub.");
  if (stateFrom(now.body) !== "merged") throw new CatervasError(502, "GitHub had a fault, and the pull request is not merged. Try again in a moment.");
}
