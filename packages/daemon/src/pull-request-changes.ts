import { CatervasError } from "./errors.js";
import { readPullRequestMerge, type PullRequestMerge } from "./pull-request-merge.js";
import { stateFrom, type PullRequestState } from "./remote.js";

/**
 * What a pull request of a thread changes, read from GitHub when the person opens it beside the thread. The
 * person can also merge it there (pull-request-merge.ts).
 */

/** One file that a pull request changes. */
export interface ChangedFile {
  path: string;
  /** Its earlier name, when the pull request gives it a new one. */
  from?: string;
  status: "added" | "removed" | "changed" | "renamed";
  added: number;
  removed: number;
  /** The changed lines as GitHub gives them, or null when it gives none, as for a picture or a very large change. */
  patch: string | null;
}

/** What a pull request changes, for a person who reads it beside the thread. */
export interface PullRequestChanges {
  url: string;
  repo: string;
  number: number;
  title: string;
  state: PullRequestState;
  /** The branch with the change, and the branch that it goes into. */
  branch: string;
  into: string;
  /** Its newest commit when Catervas read it. A merge names this commit, so that nobody merges what they did not see. */
  commit: string;
  /** What the person has to know before a merge. Left out when it is merged or closed. */
  merge?: PullRequestMerge;
  added: number;
  removed: number;
  /** How many files it changes. More than `files` holds when there are very many. */
  fileCount: number;
  files: ChangedFile[];
  /**
   * Set when nothing describes the change: "" for an empty description, or the name of a file that stands in its place.
   * An agent can give the name of its text file where GitHub takes the text itself (user test of 28 December 2026).
   */
  noDescription?: string;
}

const PAGE = 100;
/** The most pages of files that are read. GitHub itself gives at most 3,000 files. */
const PAGES = 3;
/** The most characters of one file's lines, and of all files together, that go to the screen. */
const FILE_CHARACTERS = 200_000;
const ALL_CHARACTERS = 1_500_000;

export type Get = (route: string) => Promise<{ status: number | null; body: any }>;

/** Ask GitHub what a pull request changes. */
export async function readPullRequestChanges(get: Get, { url, repo, number }: { url: string; repo: string; number: number }, login: string): Promise<PullRequestChanges> {
  const route = `/repos/${repo}/pulls/${number}`;
  const pull = answered(await get(route));
  const merging = readPullRequestMerge(get, { ...pull, number }, repo, login);
  const files: ChangedFile[] = [];
  let left = ALL_CHARACTERS;
  for (let page = 1; page <= PAGES; page++) {
    const listed = answered(await get(`${route}/files?per_page=${PAGE}&page=${page}`));
    if (!Array.isArray(listed)) throw unclear();
    for (const found of listed) {
      const file = changedFile(found);
      if (file.patch !== null && (file.patch.length > FILE_CHARACTERS || file.patch.length > left)) file.patch = null;
      left -= file.patch?.length ?? 0;
      files.push(file);
    }
    if (listed.length < PAGE) break;
  }
  const merge = await merging;
  const noDescription = pull.body === undefined ? undefined : missingDescription(text(pull.body).trim());
  return {
    ...(noDescription !== undefined && { noDescription }),
    url, repo, number, title: text(pull.title), state: stateFrom(pull), branch: text(pull.head?.ref), into: text(pull.base?.ref), commit: text(pull.head?.sha), ...(merge && { merge }),
    added: count(pull.additions), removed: count(pull.deletions), fileCount: Math.max(count(pull.changed_files), files.length), files,
  };
}

/** One word that is a path or the name of a text file, and not an address. */
const FILE_NAME = /^@?(?!https?:)(?:(?:~|\.{1,2}|[a-z]:)?[\\/]\S+|\S+\.(?:md|markdown|txt))$/i;
const missingDescription = (body: string): string | undefined => (body === "" || (body.length <= 300 && FILE_NAME.test(body)) ? body : undefined);

const text = (value: unknown) => (typeof value === "string" ? value : "");
const count = (value: unknown) => (typeof value === "number" ? value : 0);
const STATUS: Record<string, ChangedFile["status"]> = { added: "added", copied: "added", removed: "removed", renamed: "renamed" };

function changedFile(found: any): ChangedFile {
  const status = STATUS[text(found?.status)] ?? "changed";
  return {
    path: text(found?.filename),
    ...(status === "renamed" && typeof found.previous_filename === "string" && { from: found.previous_filename }),
    status,
    added: count(found?.additions),
    removed: count(found?.deletions),
    patch: typeof found?.patch === "string" ? found.patch : null,
  };
}

const unclear = () => new CatervasError(502, "GitHub did not answer as expected. Try again in a moment.");

export function answered({ status, body }: { status: number | null; body: any }): any {
  if (status === 200 && body !== null && typeof body === "object") return body;
  if (status === null) throw new CatervasError(502, "Catervas cannot reach GitHub now. Look at the internet connection of this computer, and try again.");
  if (status === 404) throw new CatervasError(404, "GitHub does not show this pull request. It may not exist any more, or the GitHub account has no access to it.");
  if (status === 401) throw new CatervasError(409, "GitHub does not accept the sign-in any more. Connect the GitHub account again.");
  if (status === 403 || status === 429) throw new CatervasError(502, "GitHub refuses the question now, which often means too many questions in a short time. Try again later.");
  throw unclear();
}
