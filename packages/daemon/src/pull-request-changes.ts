import type { PullRequestState } from "./remote.js";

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
  added: number;
  removed: number;
  /** How many files it changes. More than `files` holds when there are very many. */
  fileCount: number;
  files: ChangedFile[];
}
