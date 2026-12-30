import { ALWAYS_LOADED_KINDS, CONTEXT_LIMITS, baseBranchOf, noteText, type ContextLimits } from "@catervas/core";
import { CatervasError } from "../../errors.js";
import type { ContextCenter } from "../context-center.js";
import { codemapNotePath } from "../delivery.js";
import { findNames, guideCodeNames } from "./guide-names.js";
import { buildCodemap, codeGraph, missingPaths, type CodeParser } from "./map.js";
import type { CodemapSource } from "./github-source.js";
import { KeptParses } from "./kept.js";
import { parseFiles, readFromWire, slimRead, type RepositoryRead } from "./read.js";

/*
 * "Build the code map" of one repository that the workspace connects. Catervas reads the
 * repository at the tip of the base branch that the project description names, parses it with no model, and saves the
 * index and the "Structure" part of each area's note, each with the commit it describes. The agents' items in "Notes" stay
 * as they are. The job context-codemap-check (a later task) calls `build` after each merge.
 */

/** What the builder needs from its host. */
export interface CodemapHost {
  context: ContextCenter;
  /** The workspace's GitHub account and the repositories the person chose, or null when it has no account. */
  connection(groupId: string): { accountId: string; repositories: string[] | null } | null;
  /** Where the code of the workspace's repositories is read, with its account. */
  source(accountId: string): CodemapSource;
  /** The parser, made when a build needs it. */
  parser?(): Promise<CodeParser>;
  limits?: ContextLimits;
  /** The folder where what the parser read is kept for the next build. Left out, each build parses every file. */
  kept?: string;
  /** The guides of a workspace, whose names of code each build looks for. Left out, no guide is checked. */
  guides?(groupId: string): { id: string; text: string }[];
}

/** One area of a finished build. */
export interface CodemapBuiltArea {
  area: string;
  folder: string;
  noteId: string;
  characters: number;
}

/** What one build made. */
export interface CodemapBuild {
  repository: string;
  branch: string;
  commit: string;
  index: { id: string; characters: number };
  areas: CodemapBuiltArea[];
  /** Folders with code that the index had no room for. */
  left: string[];
  /** Notes of earlier builds whose area is gone, now marked old. */
  old: string[];
  counts: { files: number; sources: number; parsed: number };
}

/** One connected repository, with its code map as it stands. */
export interface CodemapRepository {
  repository: string;
  index: { id: string; characters: number; describesCommit: string | null; updatedAt: number } | null;
  notes: number;
  oldNotes: number;
}

/**
 * A whole file must stay under this share of its limit, because `context-cleanup` (a job with a model) starts for a
 * note, or for the total that loads on every call, at `1 - cleanupWithin` of the limit. A build makes no model call.
 */
function belowCleanup(limit: number, limits: ContextLimits): number {
  return Math.ceil(limit * (1 - limits.cleanupWithin)) - 1;
}

/**
 * The most characters of a note's "Structure" part, so that the rest of the note, below the clean-up size, stays free
 * for the agents' items in "Notes". With items in the note, the part is smaller still.
 */
export const STRUCTURE_MAX = 3500;

export class CodemapBuilder {
  private readonly running = new Set<string>();
  /** The end of the last build that somebody asked for. */
  private last: Promise<void> = Promise.resolve();
  private readonly limits: ContextLimits;
  private readonly kept: KeptParses | null;

  constructor(private readonly host: CodemapHost) {
    this.limits = host.limits ?? CONTEXT_LIMITS;
    this.kept = host.kept === undefined ? null : new KeptParses(host.kept);
  }

  /** Delete what was kept for a repository that none of these workspaces, which are all there are, connects any more. */
  forgetLeft(groupIds: readonly string[]): void {
    this.kept?.keepOnly(groupIds.flatMap((groupId) => (this.host.connection(groupId)?.repositories ?? []).map((repository) => ({ groupId, repository }))));
  }

  /**
   * The exact name of a repository the workspace connects, or a refusal. Only a repository that the person chose for
   * the workspace can be mapped. Before the person chooses, the workspace's agents may use every repository its account
   * reaches, but the code map needs a known list, so it waits for the choice.
   */
  connected(groupId: string, repository: string): { accountId: string; repository: string; all: string[] } {
    const connection = this.host.connection(groupId);
    if (!connection) throw new CatervasError(409, "Connect a GitHub account to this workspace first, then choose its repositories.");
    if (connection.repositories === null) {
      throw new CatervasError(409, "Choose this workspace's repositories first, on the GitHub button. Catervas maps only a repository that the workspace connects.");
    }
    const name = repository.trim().toLowerCase();
    const exact = connection.repositories.find((each) => each.toLowerCase() === name);
    if (!exact) throw new CatervasError(403, `${repository.trim() || "This repository"} is not connected to this workspace, so Catervas cannot map it.`);
    return { accountId: connection.accountId, repository: exact, all: connection.repositories };
  }

  /** The repositories the workspace connects, each with its code map as it stands. */
  repositories(groupId: string): CodemapRepository[] {
    const connection = this.host.connection(groupId);
    const names = connection?.repositories ?? [];
    const files = this.host.context.list(groupId).files;
    return names.map((repository) => {
      const index = files.find((file) => file.kind === "codemap-index" && file.repository === repository) ?? null;
      const notes = files.filter((file) => file.kind === "codemap-note" && file.repository === repository);
      return {
        repository,
        index: index ? { id: index.id, characters: index.characters, describesCommit: index.describesCommit, updatedAt: index.updatedAt } : null,
        notes: notes.length,
        oldNotes: notes.filter((note) => note.old).length,
      };
    });
  }

  /**
   * Follow a repository that moved to a new owner: a mapped repository that the workspace no longer connects gives its
   * code map, with the lessons in its notes, to the one connected repository of the same name that has no code map. Two
   * of either leave it as it is, because nothing then says which one it became. Without this, the lessons stay under a
   * name that no build and no check ever touches again. Gives back each move.
   */
  followMoved(groupId: string): { from: string; to: string }[] {
    const connected = this.host.connection(groupId)?.repositories ?? null;
    if (connected === null) return [];
    const nameOf = (repository: string) => repository.slice(repository.lastIndexOf("/") + 1).toLowerCase();
    const mapped = [...new Set(this.host.context.list(groupId).files.filter((file) => (file.kind === "codemap-index" || file.kind === "codemap-note") && file.repository).map((file) => file.repository!))];
    const known = (list: readonly string[], repository: string) => list.some((each) => each.toLowerCase() === repository.toLowerCase());
    const moves: { from: string; to: string }[] = [];
    const left = mapped.filter((repository) => !known(connected, repository));
    for (const from of left) {
      const to = connected.filter((repository) => nameOf(repository) === nameOf(from) && !known(mapped, repository));
      if (to.length !== 1 || left.filter((repository) => nameOf(repository) === nameOf(from)).length !== 1) continue;
      const folder = (repository: string) => codemapNotePath(repository, "x").slice(0, -"x.md".length);
      this.host.context.moveCodemap(groupId, from, to[0]!, (index) => index.replaceAll(`~/${folder(from)}`, `~/${folder(to[0]!)}`));
      moves.push({ from, to: to[0]! });
    }
    return moves;
  }

  /** Build the code map of one connected repository at the tip of the base branch. */
  async build(groupId: string, repository: string): Promise<CodemapBuild> {
    const { accountId, repository: name, all } = this.connected(groupId, repository);
    // A first build under a repository's new name takes over the map and the lessons of the old name.
    this.followMoved(groupId);
    const key = `${groupId}\n${name.toLowerCase()}`;
    if (this.running.has(key)) throw new CatervasError(409, `The code map of ${name} is being built already. Wait for it to finish.`);
    this.running.add(key);
    // One build at a time in all of Catervas, because the files of a large repository take much memory.
    const before = this.last;
    let done = () => {};
    this.last = new Promise<void>((resolve) => (done = resolve));
    try {
      await before;
      return await this.buildNow(groupId, accountId, name, all.length);
    } finally {
      done();
      this.running.delete(key);
    }
  }

  private async buildNow(groupId: string, accountId: string, repository: string, connectedCount: number): Promise<CodemapBuild> {
    const context = this.host.context;
    const branch = baseBranchOf(context.byName(groupId, "project", "project")?.text ?? "", repository);
    const source = this.host.source(accountId);
    const commit = await source.commitOf(repository, branch);
    // buildCodemap gets the slim read: the file list, the manifests' text and the parsed names, checked by readFromWire.
    const { files, parsed } = readFromWire(slimRead(await this.read(groupId, repository, commit, source)));

    const indexBudget = this.indexBudget(groupId, repository, connectedCount);
    const noteLimit = belowCleanup(this.limits.files["codemap-note"], this.limits);
    const itemsOf = (area: string) => context.byName(groupId, "codemap-note", area, repository)?.items ?? [];
    const structureBudget = (area: string) => {
      const items = itemsOf(area);
      // The whole note is "## Structure\n\n" + structure, then "\n\n" and the items' part, as noteText makes it.
      const itemsPart = items.length > 0 ? noteText("", items).length + 2 : 0;
      return Math.max(0, Math.min(STRUCTURE_MAX, noteLimit - itemsPart - "## Structure\n\n".length));
    };
    const map = buildCodemap({
      repository,
      branch,
      commit,
      files,
      parsed,
      indexBudget,
      structureBudget,
      notePath: (area) => `~/${codemapNotePath(repository, area)}`,
    });
    if (map.notes.length === 0 && map.counts.sources > 0) {
      throw new CatervasError(
        413,
        "The code map index has no room: the project description, the memory and the other repositories' indexes leave too little of the shared limit. Make one of them shorter, then build again.",
      );
    }
    // Each path the map names must exist at the commit it describes. This holds by how the map is made; the check
    // keeps a mistake from reaching an agent.
    const missing = missingPaths([map.index, ...map.notes.map((note) => note.structure)], files);
    if (missing.length > 0) throw new CatervasError(500, `The code map named paths that are not in ${repository}: ${missing.slice(0, 5).join(", ")}.`);

    // The notes first and the index last, so that the index never names a note that is not there.
    const areas: CodemapBuiltArea[] = [];
    for (const note of map.notes) {
      const saved = context.saveCodemap(groupId, { kind: "codemap-note", repository, name: note.area, text: note.structure, describesCommit: commit });
      areas.push({ area: note.area, folder: note.folder, noteId: saved.id, characters: saved.text.length });
    }
    context.saveCode(groupId, repository, commit, codeGraph(files, parsed));
    const index = context.saveCodemap(groupId, { kind: "codemap-index", repository, name: "index", text: map.index, describesCommit: commit });
    // A note of an earlier build whose area is gone stays, with the agents' items, but is marked old.
    const built = new Set(map.notes.map((note) => note.area));
    const old: string[] = [];
    for (const file of context.list(groupId).files) {
      if (file.kind !== "codemap-note" || file.repository !== repository || built.has(file.name)) continue;
      if (!file.old) context.markOld(groupId, file.id, true);
      old.push(file.name);
    }
    return { repository, branch, commit, index: { id: index.id, characters: index.text.length }, areas, left: map.left, old, counts: map.counts };
  }

  /** The files of `commit` and what the parser read in them. */
  private async read(groupId: string, repository: string, commit: string, source: CodemapSource): Promise<RepositoryRead> {
    if (!this.host.parser) throw new CatervasError(500, "This Catervas has no parser for the code map.");
    const files = await source.files(repository, commit);
    const inner = await this.host.parser();
    const { parser, save } = this.kept?.parser(inner, groupId, repository) ?? { parser: inner, save: () => {} };
    // Parsing runs on the daemon's one thread, so other work gets a turn between every few files.
    const parsed = await parseFiles(files, parser, () => new Promise((resolve) => setImmediate(resolve)));
    save();
    await this.checkGuides(groupId, repository, files);
    return { files, parsed };
  }

  /** Look for the names of code that each guide gives. A fault here never stops a build: the marks stay as they were. */
  private async checkGuides(groupId: string, repository: string, files: RepositoryRead["files"]): Promise<void> {
    try {
      const guides = (this.host.guides?.(groupId) ?? []).map(({ id, text }) => ({ id, names: guideCodeNames(text) })).filter((guide) => guide.names.length > 0);
      const read = await findNames(files, new Set(guides.flatMap((guide) => guide.names)), () => new Promise((resolve) => setImmediate(resolve)));
      this.host.context.saveGuideNames(groupId, repository, guides.map((guide) => ({ ...guide, ...read })));
    } catch (error) {
      console.warn(`catervas: the guides could not be compared with ${repository}: ${(error as Error).message}`);
    }
  }

  /**
   * The most characters this repository's index may have. The indexes of all connected repositories share one limit,
   * so each gets an equal part of it, and none takes what another holds now. The text that loads on every call must
   * also stay below the share at which `context-cleanup` starts.
   */
  private indexBudget(groupId: string, repository: string, connectedCount: number): number {
    const files = this.host.context.list(groupId).files;
    const others = files.filter((file) => !(file.kind === "codemap-index" && file.repository === repository));
    const otherIndexes = others.filter((file) => file.kind === "codemap-index").reduce((sum, file) => sum + file.characters, 0);
    const otherAlways = others.filter((file) => ALWAYS_LOADED_KINDS.includes(file.kind)).reduce((sum, file) => sum + file.characters, 0);
    return Math.max(
      0,
      Math.min(
        this.limits.codemapIndexes - otherIndexes,
        Math.floor(this.limits.codemapIndexes / Math.max(1, connectedCount)),
        belowCleanup(this.limits.alwaysLoadedTotal, this.limits) - otherAlways,
      ),
    );
  }
}
