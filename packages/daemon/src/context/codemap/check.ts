import { baseBranchOf } from "@catervas/core";
import { CatervasError } from "../../errors.js";
import type { ContextCenter } from "../context-center.js";
import type { CodemapBuild, CodemapBuilder } from "./builder.js";
import type { CodemapSource, GitHubGet } from "./github-source.js";
import { codemapPaths } from "./map.js";

/*
 * The job context-codemap-check (task kcard_5fc0024c93; spec "Context center: each project's context for Cato", "The
 * code map", steps 3 and 4), with no model. After each merge to the base branch of a repository whose code map was
 * built, it builds the map again at the new tip and marks as old each note that may no longer hold:
 *
 * - a note whose folder changed between the commit it described (`describesCommit`) and the new tip;
 * - a note whose "Structure" (as it was before the build) or whose items name a path that existed at that commit and
 *   is gone at the new tip;
 * - every note, when the two commits cannot be compared (the old commit is gone from GitHub, or GitHub cut its list);
 * - a note that was old already. Nothing but a build by the person clears the mark, and `saveCodemap` makes each
 *   note current, so the check marks those notes again after its own build.
 *
 * When. A timer inside the daemon, never the model and never a Run code step: such a step is `sh -c` in an agent's
 * project folder and cannot reach the store, and the cloud refuses code steps. Every CHECK_EVERY_MS it reads the tip
 * of each mapped repository's base branch (one small call) and does the rest only when the tip moved. A merge is a new
 * tip, so this also takes a push straight to the base branch.
 *
 * What changed. Two of GitHub's file lists (the git tree at each commit, each path with the hash of its content), not
 * the compare route, which names at most 300 files. A changed path belongs to one area: the deepest area folder that
 * holds it, where a divided folder's own area (and `root`) holds only the files directly in it, and a folder the index
 * had no room for (`left`) has no note.
 */

/** The job's name, as the Context center and the logs name it. */
export const CODEMAP_CHECK_JOB = "context-codemap-check";

/** How often the check reads the tip of each mapped repository. */
export const CHECK_EVERY_MS = 10 * 60_000;

/** Each path of a repository at one commit, with the hash of its content, or null when GitHub cannot tell. */
export type RepoTree = Map<string, string>;

/** What the check reads from GitHub: the tip of a branch, and the file list at a commit. */
export interface CodemapTreeSource extends Pick<CodemapSource, "commitOf"> {
  /** Every file at `commit`, or null when the commit is gone or the list is not whole. */
  tree(repository: string, commit: string): Promise<RepoTree | null>;
}

/** What the check needs from its host. */
export interface CodemapCheckHost {
  context: ContextCenter;
  builder: Pick<CodemapBuilder, "build" | "connected">;
  /** Every workspace, by id. */
  workspaces(): string[];
  /** Where the check reads the code of a workspace's repositories, with its GitHub account. */
  source(accountId: string): CodemapTreeSource;
  log?(line: string): void;
}

/** Why the check marked a note as old. */
export type OldReason = "folder changed" | "names a deleted path" | "cannot compare" | "old already";

/** What one check of one repository did. */
export type CodemapCheckResult =
  | { repository: string; skipped: string }
  | {
      repository: string;
      /** The commit the code map described before, and the commit it describes now. */
      from: string | null;
      to: string;
      /** Each note marked old, with its reason. */
      old: { area: string; why: OldReason; path?: string }[];
      /** Notes of areas the new build no longer has, which the build marked old. */
      gone: string[];
    };

/** The folders that hold a path, from the nearest up, without the path itself. */
function foldersOf(path: string): string[] {
  const parts = path.split("/");
  const out: string[] = [];
  for (let at = parts.length - 1; at >= 1; at--) out.push(parts.slice(0, at).join("/"));
  return out;
}

/** Whether a path, as a file or a folder, is in a file list. */
export function treeHas(tree: RepoTree, folders: ReadonlySet<string>, path: string): boolean {
  return tree.has(path) || folders.has(path);
}

/** Every folder that holds a file of the list. */
export function treeFolders(tree: RepoTree): Set<string> {
  const folders = new Set<string>();
  for (const path of tree.keys()) for (const folder of foldersOf(path)) folders.add(folder);
  return folders;
}

/** The paths that were added, removed or changed from one list to the other. */
export function changedPaths(before: RepoTree, after: RepoTree): string[] {
  const changed = new Set<string>();
  for (const [path, hash] of before) if (after.get(path) !== hash) changed.add(path);
  for (const path of after.keys()) if (!before.has(path)) changed.add(path);
  return [...changed].sort();
}

/**
 * The folder whose note a path belongs to, or null when no note holds it. `folders` are the area folders of the build
 * and the folders it left out for lack of room (which have no note, so they give null). A folder that holds another of
 * these folders is divided: its own area holds only the files directly in it. `root` ("") holds only the files at the top.
 */
export function ownerOf(path: string, areaFolders: readonly string[], leftFolders: readonly string[] = []): string | null {
  const all = new Set([...areaFolders, ...leftFolders]);
  const divided = (folder: string) => folder === "" || [...all].some((other) => other !== folder && other.startsWith(`${folder}/`));
  const direct = foldersOf(path)[0] ?? "";
  for (const folder of [...foldersOf(path), ""]) {
    if (!all.has(folder)) continue;
    if (divided(folder) && folder !== direct) continue;
    return areaFolders.includes(folder) ? folder : null;
  }
  return null;
}

/** One note as it was before the check's build. */
export interface NoteBefore {
  area: string;
  describesCommit: string | null;
  old: boolean;
  /** The "Structure" part, as the earlier build wrote it. */
  structure: string;
  /** The texts of Cato's items. */
  items: string[];
}

/**
 * Why a note is old after a merge, or null when it still holds. `before` is the file list at the note's commit (null
 * when GitHub could not give it), `after` the list at the new tip, and `changed` the paths that differ between them.
 */
export function whyOld(
  note: NoteBefore,
  folder: string,
  lists: { before: RepoTree | null; after: RepoTree; changed: readonly string[]; areaFolders: readonly string[]; leftFolders: readonly string[] },
): { why: OldReason; path?: string } | null {
  if (note.old) return { why: "old already" };
  if (lists.before === null) return { why: "cannot compare" };
  const moved = lists.changed.find((path) => ownerOf(path, lists.areaFolders, lists.leftFolders) === folder);
  if (moved !== undefined) return { why: "folder changed", path: moved };
  // A path counts only when it was a path of the repository at the note's commit, so that a command between
  // backticks in one of Cato's items, such as `pnpm test`, never counts as a deleted file.
  const beforeFolders = treeFolders(lists.before);
  const afterFolders = treeFolders(lists.after);
  for (const path of codemapPaths([note.structure, ...note.items].join("\n"))) {
    if (treeHas(lists.before, beforeFolders, path) && !treeHas(lists.after, afterFolders, path)) return { why: "names a deleted path", path };
  }
  return null;
}

const COMMIT = /^[0-9a-f]{40}$/;

function repoRoute(repository: string): string {
  return repository.split("/").map(encodeURIComponent).join("/");
}

/** The file list at a commit from GitHub's git tree, read whole in one call (GitHub cuts a list of 100,000 entries). */
export async function githubTree(get: GitHubGet, repository: string, commit: string): Promise<RepoTree | null> {
  if (!COMMIT.test(commit)) return null;
  const response = await get(`/repos/${repoRoute(repository)}/git/trees/${commit}?recursive=1`, "application/vnd.github+json");
  // The commit is gone, for example after a branch was pushed over: the check cannot compare.
  if (response.status === 404 || response.status === 409 || response.status === 422) return null;
  if (!response.ok) throw new CatervasError(502, `GitHub did not send the file list of ${repository} at ${commit.slice(0, 7)}.`);
  const body = (await response.json()) as { truncated?: boolean; tree?: { path?: unknown; type?: unknown; sha?: unknown }[] };
  if (body.truncated === true || !Array.isArray(body.tree)) return null;
  const tree: RepoTree = new Map();
  for (const entry of body.tree) {
    if (entry.type !== "blob" && entry.type !== "commit") continue;
    if (typeof entry.path === "string" && typeof entry.sha === "string") tree.set(entry.path, entry.sha);
  }
  return tree;
}

export class CodemapCheck {
  private timer: ReturnType<typeof setInterval> | null = null;
  private sweeping: Promise<void> | null = null;
  private readonly every: number;

  constructor(
    private readonly host: CodemapCheckHost,
    options: { every?: number } = {},
  ) {
    this.every = options.every ?? CHECK_EVERY_MS;
  }

  /** Check every mapped repository now, then every `every`. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.sweep(), this.every);
    this.timer.unref?.();
    void this.sweep();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One check of every workspace, one at a time. A sweep that is still going is not started again. */
  sweep(): Promise<void> {
    this.sweeping ??= (async () => {
      try {
        for (const groupId of this.host.workspaces()) await this.checkWorkspace(groupId);
      } finally {
        this.sweeping = null;
      }
    })();
    return this.sweeping;
  }

  /** Check each repository of a workspace that has a code map. A refusal or a fault of one never stops the others. */
  async checkWorkspace(groupId: string): Promise<CodemapCheckResult[]> {
    let repositories: string[];
    try {
      repositories = [
        ...new Set(this.host.context.list(groupId).files.filter((file) => file.kind === "codemap-index" && file.repository).map((file) => file.repository!)),
      ];
    } catch {
      return [];
    }
    const results: CodemapCheckResult[] = [];
    for (const repository of repositories) {
      try {
        results.push(await this.checkRepository(groupId, repository));
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.host.log?.(`${CODEMAP_CHECK_JOB}: ${repository} in ${groupId}: ${reason}`);
        results.push({ repository, skipped: reason });
      }
    }
    return results;
  }

  /** Check one repository: when its base branch moved, build its map again and mark the notes that fell behind. */
  async checkRepository(groupId: string, repository: string): Promise<CodemapCheckResult> {
    const context = this.host.context;
    const index = context.byName(groupId, "codemap-index", "index", repository);
    if (!index) return { repository, skipped: "This repository has no code map yet." };
    // A repository the workspace no longer connects keeps its map, and the check leaves it alone.
    let connected: { accountId: string; repository: string };
    try {
      connected = this.host.builder.connected(groupId, repository);
    } catch (error) {
      if (error instanceof CatervasError) return { repository, skipped: error.message };
      throw error;
    }
    const { accountId, repository: name } = connected;
    const source = this.host.source(accountId);
    const branch = baseBranchOf(context.byName(groupId, "project", "project")?.text ?? "");
    const tip = await source.commitOf(name, branch);
    if (tip === index.describesCommit) return { repository: name, skipped: "No new commit on the base branch." };

    // What each note held before the build, which makes every note current at the new commit.
    const before = new Map<string, NoteBefore>();
    for (const summary of context.list(groupId).files) {
      if (summary.kind !== "codemap-note" || summary.repository !== name) continue;
      const note = context.read(groupId, summary.id);
      before.set(note.name, {
        area: note.name,
        describesCommit: note.describesCommit,
        old: note.old,
        structure: note.structure ?? "",
        items: (note.items ?? []).map((item) => item.text),
      });
    }

    const build: CodemapBuild = await this.host.builder.build(groupId, name);
    const after = await source.tree(name, build.commit);
    const lists = new Map<string, RepoTree | null>();
    const listAt = async (commit: string | null) => {
      if (commit === null) return null;
      if (!lists.has(commit)) lists.set(commit, await source.tree(name, commit));
      return lists.get(commit)!;
    };

    const areaFolders = build.areas.map((area) => area.folder);
    const old: { area: string; why: OldReason; path?: string }[] = [];
    for (const area of build.areas) {
      const note = before.get(area.area);
      // A new area has only the structure the build just wrote, which describes the new tip.
      if (!note) continue;
      const earlier = after === null ? null : await listAt(note.describesCommit);
      const reason = whyOld(note, area.folder, {
        before: earlier,
        after: after ?? new Map(),
        changed: earlier && after ? changedPaths(earlier, after) : [],
        areaFolders,
        leftFolders: build.left,
      });
      if (!reason) continue;
      context.markOld(groupId, area.noteId, true);
      old.push({ area: area.area, ...reason });
    }
    if (old.length > 0 || build.old.length > 0) {
      const words = old.map((each) => `${each.area} (${each.why}${each.path ? `: ${each.path}` : ""})`);
      this.host.log?.(`${CODEMAP_CHECK_JOB}: ${name} ${index.describesCommit?.slice(0, 7) ?? "?"}..${build.commit.slice(0, 7)} marked ${[...words, ...build.old.map((area) => `${area} (gone)`)].join(", ")}`);
    }
    return { repository: name, from: index.describesCommit, to: build.commit, old, gone: build.old };
  }
}
