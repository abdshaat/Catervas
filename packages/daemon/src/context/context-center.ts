import { createHash, randomBytes } from "node:crypto";
import {
  CONTEXT_ITEM_ID,
  CONTEXT_ITEM_KINDS,
  CONTEXT_LIMITS,
  CONTEXT_PROPOSAL_ACTIONS,
  DEFAULT_WORKFLOWS,
  ITEM_KINDS_OF_FILE,
  ITEM_LIST_KINDS,
  WORKFLOW_NAMES,
  contextSizeRefusal,
  contextSizes,
  headingOf,
  listFileText,
  projectSections,
  sectionsText,
  type ContextFile,
  type ContextItem,
  type ContextItemKind,
  type ContextKind,
  type ContextLimits,
  type ContextProposal,
  type ContextProposalAction,
  type ContextProposalState,
  type ContextSizes,
  type ContextVersion,
} from "@catervas/core";
import { z } from "zod";
import { CatervasError } from "../errors.js";
import { newId } from "../names.js";
import { subjectWords } from "../relevance.js";
import type { GraphFile } from "./codemap/map.js";
import type { ContextData, ContextFaultRecord, ContextFaultRow, ContextFileRow, ContextJobRow, ContextSave } from "./context-data.js";

/*
 * The Context center of each workspace (packages/core/src/context.ts): its files, their versions and the changes
 * agents propose. Every save and every approved proposal makes a new version, and nothing that breaks a size limit is
 * saved. The same service runs on both hosts over the host's own database.
 */

/** Who writes what Catervas writes itself, such as the default workflows. */
export const CATERVAS_AUTHOR = "Catervas";

/** One file in the list, without its text. */
export interface ContextFileSummary {
  id: string;
  kind: ContextKind;
  name: string;
  repository: string | null;
  version: number;
  characters: number;
  limit: number;
  describesCommit: string | null;
  old: boolean;
  updatedAt: number;
  updatedBy: string;
}

/** The workspace's setting of the Context center. "Accept lessons by themselves" is off until a person switches it on. */
export interface ContextSettings {
  acceptLessons: boolean;
  changedAt: number | null;
  changedBy: string | null;
}

const SettingsBody = z.object({ acceptLessons: z.boolean() });

/** The most lessons that wait for room in a workspace at once; the next one is refused, as every one was before. */
export const MOST_WAITING_FOR_ROOM = 20;

/**
 * When two lessons say nearly the same: the least share of the shorter one's words that the other holds, the least share
 * of the words of both that both hold, and the fewest words. The second share keeps apart a short lesson and a long
 * one on the same subject.
 */
export const NEAR_COPY = { share: 0.6, both: 0.25, words: 5 } as const;

/**
 * How near two lessons are, from 0 to 1, or 0 when they do not say nearly the same (NEAR_COPY). Tried on every pair of
 * the 25 lessons that a workspace's agents proposed in one week: it found each pair that said the same, and no other.
 */
export function nearness(one: string, other: string): number {
  const [a, b] = [new Set(subjectWords(one)), new Set(subjectWords(other))];
  const words = [...a].filter((word) => b.has(word)).length;
  if (words < NEAR_COPY.words) return 0;
  const share = words / Math.min(a.size, b.size);
  return share >= NEAR_COPY.share && words / (a.size + b.size - words) >= NEAR_COPY.both ? share : 0;
}

export interface ContextList {
  files: ContextFileSummary[];
  sizes: ContextSizes;
  limits: ContextLimits;
  waitingProposals: number;
  /** The faults that repeat across the workspace's conversations (ContextCenter.faults). */
  repeatedFaults: number;
}

/** The faults of a workspace. `repeats` counts, for each fault, each conversation after the first that hit it. */
export interface ContextFaults {
  repeats: number;
  faults: ContextFaultRow[];
}

const ItemInput = z.object({
  id: z.string().optional(),
  text: z.string(),
  kind: z.string().optional(),
  source: z.string().optional(),
  evidence: z.string().optional(),
});

const SaveBody = z.object({
  /** The version the editor started from. A save over a newer version is refused. */
  version: z.number().int().positive().optional(),
  text: z.string().optional(),
  structure: z.string().optional(),
  items: z.array(ItemInput).optional(),
});

/** A proposal as the tool or a job gives it. */
export interface ContextProposalInput {
  file: string;
  action: string;
  item?: string | null;
  text?: string;
  reason: string;
  evidence: string;
  kind: string;
  conversation?: string | null;
  /** Who proposes it, such as "card kcard_…" or "job context-learn". */
  source: string;
  /** True when the one who proposes it saw the item that says nearly the same, and says that this one is different. */
  different?: boolean;
}

/** A new item's id: `ctx_` and 8 characters. */
export function newItemId(): string {
  return `ctx_${randomBytes(4).toString("hex")}`;
}

/**
 * The SHA-256 of each default workflow text of an earlier Catervas. A workflow that still holds one of them was never
 * changed by a person, so it moves to the text of today (ensureDefaults).
 */
const EARLIER_WORKFLOWS: ReadonlySet<string> = new Set([
  // 14 December 2026: work on board cards, in the words of that day.
  "88ddcc6c2dde8f1f3e0bb0a8a64b08912c7a43a291b4303c055334f3054ce70f",
  "2027944476f3aeb7b8981c0ec620f866104b423a185809d9c7c24af734bf5608",
  "afd2ccb95f8804a40e58c747c4c97c553d564fabd52b39d574ab9cd58206517d",
  // 15 December 2026: work on board cards, which left on 19 December 2026.
  "edac1061846da7d7701a4cdb60b7fb4160a22bc3673e7f2beb051e2827aca001",
  "510b8db96c15bca70a290b71a64609cc00d20dbd3fd8b0870d215e1a69488187",
  "692cda98331b9f5688feb9635e5661b08cb85fc48b7922cd381ec897599c1b70",
]);

const bad = (message: string) => new CatervasError(400, message);
const tooBig = (message: string) => new CatervasError(413, message);

export class ContextCenter {
  private readonly now: () => number;
  readonly limits: ContextLimits;
  private readonly listeners: ((groupId: string) => void)[] = [];
  private readonly faultListeners: ((groupId: string) => void)[] = [];
  private readonly noRoomListeners: ((groupId: string) => void)[] = [];

  constructor(
    private readonly data: ContextData,
    options: { now?: () => number; limits?: ContextLimits } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.limits = options.limits ?? CONTEXT_LIMITS;
  }

  /**
   * Be told each time a file of a workspace gets a new version: a save, an approved proposal or the code map. The
   * clean-up job listens, to start when a file nears its limit. A listener that fails never undoes the change.
   */
  onChanged(listener: (groupId: string) => void): void {
    this.listeners.push(listener);
  }

  /** Be told each time a conversation of a workspace hits a fault it had not hit before. context-learn listens. */
  onFault(listener: (groupId: string) => void): void {
    this.faultListeners.push(listener);
  }

  private changed(groupId: string): void {
    for (const listener of this.listeners) {
      try {
        listener(groupId);
      } catch (error) {
        console.error(`A listener of the Context center failed: ${(error as Error).message}`);
      }
    }
  }

  private today(): string {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  /**
   * Make the files every workspace has, once: the project description and the memory, empty, and the three default
   * workflows. Each starts at version 1, written by Catervas. A workflow that still holds a default text of an earlier
   * Catervas gets the text of today as its next version; one that a person changed, or emptied, stays as it is.
   */
  ensureDefaults(groupId: string): void {
    const fixed: { kind: ContextKind; name: string; text: string; items: ContextItem[] | null }[] = [
      { kind: "project", name: "project", text: "", items: null },
      { kind: "memory", name: "memory", text: "", items: [] },
      ...WORKFLOW_NAMES.map((name) => ({ kind: "workflow" as const, name, text: DEFAULT_WORKFLOWS[name].text, items: null })),
    ];
    this.data.inTransaction(() => {
      for (const file of fixed) {
        const kept = this.data.fileByName(groupId, file.kind, "", file.name);
        if (kept) {
          if (kept.kind === "workflow" && kept.text !== file.text && EARLIER_WORKFLOWS.has(createHash("sha256").update(kept.text).digest("hex"))) {
            this.data.saveFile(groupId, kept.id, kept.version, this.firstSave(file.text, null, null));
          }
          continue;
        }
        this.data.createFile(groupId, { id: newId("ctxf"), kind: file.kind, name: file.name, repository: "" }, this.firstSave(file.text, null, file.items));
      }
    });
  }

  private firstSave(text: string, structure: string | null, items: ContextItem[] | null, describesCommit: string | null = null): ContextSave {
    return { text, structure, items, describesCommit, old: false, at: this.now(), by: CATERVAS_AUTHOR, proposalId: null };
  }

  private fileOf(row: ContextFileRow): ContextFile {
    const listed = ITEM_LIST_KINDS.includes(row.kind);
    return {
      id: row.id,
      workspace: row.group_id,
      kind: row.kind,
      name: row.name,
      repository: row.repository === "" ? null : row.repository,
      text: row.text,
      structure: row.kind === "codemap-note" ? (row.structure ?? "") : null,
      items: listed ? this.data.items(row.group_id, row.id) : null,
      version: row.version,
      describesCommit: row.describes_commit,
      old: row.old === 1,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
    };
  }

  private row(groupId: string, fileId: string): ContextFileRow {
    const row = this.data.file(groupId, fileId);
    if (!row) throw new CatervasError(404, "That context file is not in this workspace.");
    return row;
  }

  /** The workspace's files, with their sizes against the limits. */
  list(groupId: string): ContextList {
    this.ensureDefaults(groupId);
    const rows = this.data.files(groupId);
    return {
      files: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        repository: row.repository === "" ? null : row.repository,
        version: row.version,
        characters: row.text.length,
        limit: this.limits.files[row.kind],
        describesCommit: row.describes_commit,
        old: row.old === 1,
        updatedAt: row.updated_at,
        updatedBy: row.updated_by,
      })),
      sizes: contextSizes(rows, this.limits),
      limits: this.limits,
      waitingProposals: this.data.proposals(groupId, "waiting").length,
      repeatedFaults: this.faults(groupId).repeats,
    };
  }

  /** One file, as its newest version holds it. */
  read(groupId: string, fileId: string): ContextFile {
    return this.fileOf(this.row(groupId, fileId));
  }

  /** A file by its kind and name, such as the project description or a workflow, made first when it is one every workspace has. */
  byName(groupId: string, kind: ContextKind, name: string, repository: string | null = null): ContextFile | null {
    if (kind === "project" || kind === "memory" || kind === "workflow") this.ensureDefaults(groupId);
    const row = this.data.fileByName(groupId, kind, repository ?? "", name);
    return row ? this.fileOf(row) : null;
  }

  versions(groupId: string, fileId: string): ContextVersion[] {
    this.row(groupId, fileId);
    return this.data.versions(groupId, fileId);
  }

  /** Refuse, with a sentence, unless the file's new text fits its limit and the shared limits. */
  private checkSize(groupId: string, row: Pick<ContextFileRow, "id" | "kind">, text: string): void {
    const refusal = contextSizeRefusal(this.data.files(groupId), { id: row.id, kind: row.kind, text }, this.limits);
    if (refusal) throw tooBig(refusal);
  }

  /** Check one item's text and kind for a file of this kind. */
  private checkItem(fileKind: ContextKind, text: string, kind: string): ContextItemKind {
    const allowed = ITEM_KINDS_OF_FILE[fileKind] ?? [];
    if (!allowed.includes(kind as ContextItemKind)) {
      throw bad(`An item of ${fileKind === "memory" ? "the memory" : "a code map note"} is one of these kinds: ${allowed.join(", ")}. "${kind}" is not one of them.`);
    }
    if (!text.trim()) throw bad("An item needs its text.");
    if (/\n\s*\n/.test(text.trim())) throw bad("An item is one paragraph. Write each thing to remember as an item of its own.");
    if (text.trim().length > this.limits.item) throw tooBig(`An item can hold at most ${this.limits.item.toLocaleString("en-US")} characters.`);
    return kind as ContextItemKind;
  }

  /**
   * The items a person saved, each checked, with what an item already had kept where the save leaves it out. An item
   * keeps its id only when this file holds it: item ids are unique across every file and workspace.
   */
  private itemsOf(groupId: string, row: ContextFileRow, given: z.infer<typeof ItemInput>[]): ContextItem[] {
    const current = new Map(this.data.items(groupId, row.id).map((item) => [item.id, item]));
    const seen = new Set<string>();
    const fallbackKind: ContextItemKind = row.kind === "memory" ? "person-rule" : "codemap";
    return given.map((input) => {
      const before = input.id ? current.get(input.id) : undefined;
      if (input.id !== undefined && !CONTEXT_ITEM_ID.test(input.id)) throw bad(`"${input.id}" is not an item's id. An id is ctx_ and 8 letters or digits.`);
      // An id this file does not hold, such as one copied from another file, names a new item, which gets an id of its own.
      const id = before ? before.id : newItemId();
      if (seen.has(id)) throw bad(`The item ${id} is in the list twice.`);
      seen.add(id);
      const kind = this.checkItem(row.kind, input.text, input.kind ?? before?.kind ?? fallbackKind);
      const text = input.text.trim();
      const same = before && before.text === text && before.kind === kind;
      return {
        id,
        text,
        kind,
        date: same ? before.date : this.today(),
        source: input.source ?? before?.source ?? "person",
        evidence: input.evidence ?? before?.evidence ?? "",
      } satisfies ContextItem;
    });
  }

  /**
   * Save a file the person changed, as its next version. A save over the file's limit or over a shared limit is
   * refused and keeps the file as it was, as is one over a version newer than the one the editor started from.
   */
  save(groupId: string, fileId: string, body: unknown, by: string): ContextFile {
    const given = SaveBody.parse(body ?? {});
    const row = this.row(groupId, fileId);
    if (given.version !== undefined && given.version !== row.version) {
      throw new CatervasError(409, `This file changed since you opened it: it is at version ${row.version} now. Open it again and make your change there.`);
    }
    let text: string;
    let structure: string | null = null;
    let items: ContextItem[] | null = null;
    if (ITEM_LIST_KINDS.includes(row.kind)) {
      if (!given.items) throw bad(`${row.kind === "memory" ? "The memory" : "A code map note"} is saved as its list of items.`);
      items = this.itemsOf(groupId, row, given.items);
      structure = row.kind === "codemap-note" ? (given.structure ?? row.structure ?? "") : null;
      text = listFileText(row.kind, structure, items);
    } else {
      if (given.text === undefined) throw bad("A save needs the file's text.");
      text = given.text;
    }
    this.checkSize(groupId, row, text);
    const saved = this.data.saveFile(groupId, fileId, row.version, {
      text,
      structure,
      items,
      describesCommit: row.describes_commit,
      old: row.old === 1,
      at: this.now(),
      by,
      proposalId: null,
    });
    if (saved === null) throw new CatervasError(409, "Someone saved this file at the same moment. Open it again and make your change there.");
    this.changed(groupId);
    return this.read(groupId, fileId);
  }

  /**
   * Save a code map index or the "Structure" part of a code map note, as the program that builds the code map writes
   * them, with the commit they describe. The file is made when it is new, and it is current again afterwards.
   */
  saveCodemap(groupId: string, file: { kind: "codemap-index" | "codemap-note"; repository: string; name: string; text: string; describesCommit: string }): ContextFile {
    if (!file.repository.trim()) throw bad("A code map file belongs to a repository.");
    const row = this.data.fileByName(groupId, file.kind, file.repository, file.name);
    const items = file.kind === "codemap-note" ? (row ? this.data.items(groupId, row.id) : []) : null;
    const structure = file.kind === "codemap-note" ? file.text : null;
    const text = file.kind === "codemap-note" ? listFileText(file.kind, structure, items ?? []) : file.text;
    const id = row?.id ?? newId("ctxf");
    this.checkSize(groupId, { id, kind: file.kind }, text);
    if (!row) {
      this.data.createFile(groupId, { id, kind: file.kind, name: file.name, repository: file.repository }, this.firstSave(text, structure, items, file.describesCommit));
    } else {
      const saved = this.data.saveFile(groupId, id, row.version, { ...this.firstSave(text, structure, items, file.describesCommit) });
      if (saved === null) throw new CatervasError(409, "The code map note changed at the same moment. Build it again.");
    }
    this.changed(groupId);
    return this.read(groupId, id);
  }

  /**
   * Give the code map of one repository, with its notes and their lessons, to another name of it: a repository that
   * moved to a new owner. Refused when the new name has a code map already, so that two repositories never mix.
   * `rename` writes the index again, because its lines hold the path of each note. Gives back how many files moved.
   */
  moveCodemap(groupId: string, from: string, to: string, rename: (index: string) => string): number {
    const rows = this.data.files(groupId).filter((row) => row.kind === "codemap-index" || row.kind === "codemap-note");
    if (rows.some((row) => row.repository === to)) throw new CatervasError(409, `${to} has a code map already.`);
    const moving = rows.filter((row) => row.repository === from);
    if (moving.length === 0) return 0;
    this.data.inTransaction(() => {
      this.data.moveCode(groupId, from, to);
      for (const row of moving) {
        this.data.moveFile(groupId, row.id, to);
        if (row.kind === "codemap-index") this.data.saveFile(groupId, row.id, row.version, this.firstSave(rename(row.text), null, null, row.describes_commit));
      }
    });
    this.changed(groupId);
    return moving.length;
  }

  // What a build of the code map keeps beside its files.

  /** The graphs read last, by workspace and repository, so that a first message does not read a large one again. */
  private readonly graphs = new Map<string, { commit: string; graph: GraphFile[] }>();

  /** Keep which code file of a repository uses which, from a build at this commit. */
  saveCode(groupId: string, repository: string, commit: string, graph: readonly GraphFile[]): void {
    this.data.setCode(groupId, repository, commit, JSON.stringify(graph));
    this.graphs.delete(`${groupId}\n${repository}`);
  }

  /** Whether a build kept the graph of this repository. One from before version 0.1.20 did not. */
  hasCode(groupId: string, repository: string): boolean {
    return this.data.codeCommits(groupId).some((each) => each.repository === repository);
  }

  /** Which code file uses which, for each repository of a workspace that has a code map. */
  codeGraphs(groupId: string): { repository: string; graph: readonly GraphFile[] }[] {
    return this.data.codeCommits(groupId).map(({ repository, commit }) => {
      const key = `${groupId}\n${repository}`;
      const known = this.graphs.get(key);
      if (known?.commit === commit) return { repository, graph: known.graph };
      const graph = JSON.parse(this.data.code(groupId, repository) ?? "[]") as GraphFile[];
      // A few are enough: they are only read when a conversation opens.
      if (this.graphs.size >= 20) this.graphs.delete(this.graphs.keys().next().value!);
      this.graphs.set(key, { commit, graph });
      return { repository, graph };
    });
  }

  /**
   * After a build read a repository: which of the names between backticks in each guide it found. A name that an
   * earlier build found and this one did not is gone, until a build finds it again. A name that no build ever found is
   * of something else, such as a command, and is never counted. A path into a folder of the repository is gone when
   * nothing is there, also the first time.
   */
  saveGuideNames(groupId: string, repository: string, guides: readonly { id: string; names: readonly string[]; found: ReadonlySet<string>; missing: ReadonlySet<string> }[]): void {
    const before = new Map(this.data.guideNames(groupId).filter((each) => each.repository === repository).map((each) => [each.pageId, each]));
    this.data.inTransaction(() => {
      for (const guide of guides) {
        const known = new Set([...(before.get(guide.id)?.found ?? []), ...(before.get(guide.id)?.gone ?? [])]);
        const found = guide.names.filter((name) => guide.found.has(name));
        const gone = guide.names.filter((name) => !guide.found.has(name) && (known.has(name) || guide.missing.has(name)));
        this.data.setGuideNames(groupId, guide.id, repository, { found, gone });
      }
    });
  }

  /**
   * How much each guide says about these files, the best first: two for each of the first three that it names, and one
   * for each other. By the guide's id; a guide that names none is left out.
   */
  guidesNaming(groupId: string, files: readonly { repository: string; path: string }[]): Map<string, number> {
    const points = new Map<string, number>();
    for (const row of files.length === 0 ? [] : this.data.guideNames(groupId)) {
      const names = row.found.filter((name) => /[./]/.test(name)).map((name) => name.replace(/\/$/, ""));
      const own = files.reduce((sum, file, at) => sum + (file.repository === row.repository && names.some((name) => file.path === name || file.path.endsWith(`/${name}`)) ? (at < 3 ? 2 : 1) : 0), 0);
      if (own > 0) points.set(row.pageId, (points.get(row.pageId) ?? 0) + own);
    }
    return points;
  }

  /** The names that each guide gives and that left the code, by the guide's id. A name that another repository holds is not gone. */
  goneNames(groupId: string): Map<string, string[]> {
    const rows = this.data.guideNames(groupId);
    const gone = new Map<string, string[]>();
    for (const row of rows) {
      const left = row.gone.filter((name) => !rows.some((other) => other.pageId === row.pageId && other.found.includes(name)));
      if (left.length > 0) gone.set(row.pageId, [...new Set([...(gone.get(row.pageId) ?? []), ...left])]);
    }
    return gone;
  }

  /** Mark a code map file as old, when its folder changed after the commit it describes, or as current again. */
  markOld(groupId: string, fileId: string, old: boolean): void {
    const row = this.row(groupId, fileId);
    if (row.kind !== "codemap-note" && row.kind !== "codemap-index") throw bad("Only a code map file can be marked old.");
    this.data.markOld(groupId, fileId, old);
  }

  // The setting.

  settings(groupId: string): ContextSettings {
    const kept = this.data.settings(groupId);
    return kept ?? { acceptLessons: false, changedAt: null, changedBy: null };
  }

  /** Switch "Accept lessons by themselves" on or off. The body is `{ acceptLessons: boolean }`. */
  changeSettings(groupId: string, body: unknown, by: string): ContextSettings {
    const parsed = SettingsBody.safeParse(body ?? {});
    if (!parsed.success) throw bad('Say whether "Accept lessons by themselves" is on: { "acceptLessons": true } or false.');
    this.data.setSettings(groupId, { acceptLessons: parsed.data.acceptLessons, at: this.now(), by });
    return this.settings(groupId);
  }

  // Proposals.

  proposals(groupId: string, state?: ContextProposalState): ContextProposal[] {
    return this.data.proposals(groupId, state);
  }

  /**
   * The file's text, structure and items once a proposal is applied, or a refusal when it cannot be: an item or a
   * section that is not there, a new section without its heading, or more than one section or item at once.
   */
  private applied(row: ContextFileRow, proposal: Pick<ContextProposal, "action" | "item" | "text" | "kind" | "evidence" | "source">): Pick<ContextSave, "text" | "structure" | "items"> {
    const text = proposal.text.trim();
    if (row.kind === "project") {
      const sections = projectSections(row.text);
      const headings = text.split("\n").filter((line) => headingOf(line) !== null);
      if (proposal.action !== "remove" && headings.length > 1) {
        throw bad("A proposal changes one section of the project description. This text holds more than one heading, so it rewrites more than one section.");
      }
      const at = (heading: string) => {
        const found = sections.filter((section) => section.heading === heading);
        if (found.length === 0) throw new CatervasError(409, `The project description has no section "${heading}".`);
        if (found.length > 1) throw new CatervasError(409, `The project description has ${found.length} sections named "${heading}", so the proposal cannot tell which one it means.`);
        return sections.indexOf(found[0]!);
      };
      if (proposal.action === "add") {
        const heading = headingOf(text.split("\n")[0] ?? "");
        if (heading === null) throw bad('A new section of the project description starts with its heading, such as "## Users".');
        if (sections.some((section) => section.heading === heading)) throw new CatervasError(409, `The project description already has a section "${heading}". Propose a change to it instead.`);
        return { text: sectionsText([...sections, { heading, text }]), structure: null, items: null };
      }
      const index = at(proposal.item ?? "");
      if (proposal.action === "remove") return { text: sectionsText(sections.filter((_, each) => each !== index)), structure: null, items: null };
      const old = sections[index]!;
      const firstLine = headingOf(text.split("\n")[0] ?? "");
      const changed = firstLine !== null || old.heading === "" ? text : `${old.text.split("\n")[0]}\n\n${text}`;
      return { text: sectionsText(sections.map((section, each) => (each === index ? { heading: firstLine ?? section.heading, text: changed } : section))), structure: null, items: null };
    }
    // The memory, or a code map note's "Notes".
    const items = this.data.items(row.group_id, row.id);
    let next: ContextItem[];
    if (proposal.action === "add") {
      this.checkItem(row.kind, text, proposal.kind);
      next = [...items, { id: newItemId(), text, kind: proposal.kind, date: this.today(), source: proposal.source, evidence: proposal.evidence }];
    } else {
      const index = items.findIndex((item) => item.id === proposal.item);
      if (index < 0) throw new CatervasError(409, `There is no item ${proposal.item ?? ""} in this file. It may have been removed.`);
      if (proposal.action === "remove") next = items.filter((_, each) => each !== index);
      else {
        this.checkItem(row.kind, text, proposal.kind);
        next = items.map((item, each) => (each === index ? { ...item, text, kind: proposal.kind, date: this.today(), evidence: proposal.evidence } : item));
      }
    }
    const structure = row.kind === "codemap-note" ? (row.structure ?? "") : null;
    return { text: listFileText(row.kind, structure, next), structure, items: next };
  }

  /**
   * Record a proposal, which waits for the person. Refused: a kind that is not one of the four or does not fit the
   * file, no evidence, an action that is not add, change or remove, a change to more than one item or section, and
   * one that takes the file over its limit or the total over a shared limit.
   *
   * A new lesson for a full file is not refused: it waits for room (waitingForRoom), because an agent whose lesson
   * was refused often dropped it. A new lesson that says nearly the same as an item is refused with that item's id,
   * unless the proposal says that it is different.
   */
  propose(groupId: string, input: ContextProposalInput): ContextProposal {
    const row = this.row(groupId, input.file);
    if (!CONTEXT_ITEM_KINDS.includes(input.kind as ContextItemKind)) throw bad(`A proposal is one of these kinds: ${CONTEXT_ITEM_KINDS.join(", ")}.`);
    const allowed = ITEM_KINDS_OF_FILE[row.kind];
    if (!allowed) throw bad(row.kind === "workflow" ? "Only the person changes a workflow." : "The program that builds the code map writes its indexes. Propose a change to a note instead.");
    if (!allowed.includes(input.kind as ContextItemKind)) throw bad(`This file takes proposals of these kinds: ${allowed.join(", ")}.`);
    if (!CONTEXT_PROPOSAL_ACTIONS.includes(input.action as ContextProposalAction)) throw bad("A proposal adds, changes or removes one item: its action is add, change or remove.");
    const action = input.action as ContextProposalAction;
    if (!input.evidence?.trim()) throw bad("A proposal needs its evidence: a test, a pull request or a run that shows it holds.");
    if (!input.reason?.trim()) throw bad("A proposal needs its reason.");
    const item = action === "add" ? null : (input.item ?? "").trim();
    if (action !== "add" && !item && row.kind !== "project") throw bad("Name the item to change or remove by its id.");
    if (action !== "remove" && !input.text?.trim()) throw bad("A proposal to add or change an item needs its text.");
    const proposal: ContextProposal = {
      id: newId("ctxp"),
      workspace: groupId,
      fileId: row.id,
      action,
      item,
      text: action === "remove" ? "" : (input.text ?? "").trim(),
      reason: input.reason.trim(),
      evidence: input.evidence.trim(),
      kind: input.kind as ContextItemKind,
      conversation: input.conversation ?? null,
      source: input.source,
      state: "waiting",
      createdAt: this.now(),
      decidedAt: null,
      decidedBy: null,
      appliedVersion: null,
    };
    // A lesson that waits for room and that this one takes over, in a file that has room for it.
    let takesOver: ContextProposal | null = null;
    if (action === "add" && ITEM_LIST_KINDS.includes(row.kind) && !input.different) {
      const waits = this.waitingForRoom(groupId).find((each) => nearness(proposal.text, each.text) > 0);
      if (waits && waits.fileId !== row.id && !this.hasNoRoom(groupId, row, this.applied(row, proposal).text)) {
        takesOver = waits;
      } else if (waits) {
        throw new CatervasError(409, `A lesson that waits for room (${waits.id}) says nearly the same: "${waits.text}" There is nothing to do. If yours is a different lesson, propose it again with different: true.`);
      }
      // The same lesson from a second conversation while the first one waits. Two approvals put it in the file twice.
      const same = this.data.proposals(groupId, "waiting").find((each) => each.fileId === row.id && each.action === "add" && each.text === proposal.text);
      if (same) return same;
      const near = this.nearItem(groupId, proposal.text);
      if (near) {
        throw new CatervasError(
          409,
          `The item ${near.item.id} in ${near.file} says nearly the same: "${near.item.text}" If your lesson adds something, change that item (action change, item ${near.item.id}, file "${near.file}") to one text that holds both. If it is a different lesson, propose it again with different: true.`,
        );
      }
    }
    const text = this.applied(row, proposal).text;
    if (action === "add" && ITEM_LIST_KINDS.includes(row.kind) && this.hasNoRoom(groupId, row, text)) {
      if (this.waitingForRoom(groupId).length >= MOST_WAITING_FOR_ROOM) this.checkSize(groupId, row, text);
      this.data.addProposal(proposal);
      for (const listener of this.noRoomListeners) {
        try {
          listener(groupId);
        } catch (error) {
          console.error(`A listener of the Context center failed: ${(error as Error).message}`);
        }
      }
      return proposal;
    }
    this.checkSize(groupId, row, text);
    this.data.inTransaction(() => {
      this.data.addProposal(proposal);
      if (takesOver) this.data.decideProposal(groupId, takesOver.id, { state: "refused", at: this.now(), by: CATERVAS_AUTHOR, appliedVersion: null });
    });
    return proposal;
  }

  private hasNoRoom(groupId: string, row: Pick<ContextFileRow, "id" | "kind">, text: string): boolean {
    return contextSizeRefusal(this.data.files(groupId), { id: row.id, kind: row.kind, text }, this.limits) !== null;
  }

  /** The item of the memory or of a code map note that says nearly the same as a text, the nearest one, or null. */
  private nearItem(groupId: string, text: string): { file: string; item: ContextItem } | null {
    let best: { file: string; item: ContextItem; share: number } | null = null;
    for (const row of this.data.files(groupId)) {
      if (!ITEM_LIST_KINDS.includes(row.kind)) continue;
      for (const item of this.data.items(groupId, row.id)) {
        const share = nearness(text, item.text);
        if (share > (best?.share ?? 0)) best = { file: row.kind === "memory" ? "memory" : `${row.repository}/${row.name}`, item, share };
      }
    }
    return best;
  }

  /** The waiting proposals that add a lesson to a file with no room for it now, oldest first. */
  waitingForRoom(groupId: string): ContextProposal[] {
    return this.data.proposals(groupId, "waiting").filter((proposal) => {
      if (proposal.action !== "add") return false;
      const row = this.data.file(groupId, proposal.fileId);
      if (!row || !ITEM_LIST_KINDS.includes(row.kind)) return false;
      try {
        return this.hasNoRoom(groupId, row, this.applied(row, proposal).text);
      } catch {
        return false;
      }
    });
  }

  /** Be told each time a lesson starts to wait because its file is full. The clean-up listens, to make room. */
  onNoRoom(listener: (groupId: string) => void): void {
    this.noRoomListeners.push(listener);
  }

  /** Share of the file's characters a proposal removes, for the rule that a large removal always waits for the person. */
  removedShare(groupId: string, proposalId: string): number {
    const proposal = this.proposal(groupId, proposalId);
    const row = this.row(groupId, proposal.fileId);
    if (row.text.length === 0) return 0;
    const after = this.applied(row, proposal).text;
    return Math.max(0, row.text.length - after.length) / row.text.length;
  }

  /** The kind of an item a file holds now, or null when it holds no such item. */
  itemKind(groupId: string, fileId: string, itemId: string | null): ContextItemKind | null {
    if (itemId === null) return null;
    return this.data.items(groupId, fileId).find((item) => item.id === itemId)?.kind ?? null;
  }

  /** The characters a file holds now, and would hold once this proposal is applied, or null when it cannot be applied now. */
  sizeWith(groupId: string, proposalId: string): { now: number; after: number } | null {
    const proposal = this.proposal(groupId, proposalId);
    const row = this.row(groupId, proposal.fileId);
    try {
      return { now: row.text.length, after: this.applied(row, proposal).text.length };
    } catch {
      return null;
    }
  }

  proposal(groupId: string, proposalId: string): ContextProposal {
    const proposal = this.data.proposal(groupId, proposalId);
    if (!proposal) throw new CatervasError(404, "That proposal is not in this workspace.");
    return proposal;
  }

  /**
   * Approve a waiting proposal, which saves the file's next version with it. The person may change its text first.
   * When the file changed since, the proposal is applied to the file as it is now, and a proposal that no longer fits
   * stays waiting with the reason.
   */
  approve(groupId: string, proposalId: string, by: string, change: { text?: unknown } = {}): { proposal: ContextProposal; file: ContextFile } {
    const proposal = this.proposal(groupId, proposalId);
    if (proposal.state !== "waiting") throw new CatervasError(409, `This proposal is already ${proposal.state}.`);
    const text = typeof change.text === "string" && change.text.trim() ? change.text.trim() : undefined;
    const row = this.row(groupId, proposal.fileId);
    const after = this.applied(row, { ...proposal, text: text ?? proposal.text });
    this.checkSize(groupId, row, after.text);
    this.data.inTransaction(() => {
      const version = this.data.saveFile(groupId, row.id, row.version, {
        ...after,
        describesCommit: row.describes_commit,
        old: row.old === 1,
        at: this.now(),
        by,
        proposalId,
      });
      if (version === null) throw new CatervasError(409, "The file changed at the same moment. Approve the proposal again.");
      if (!this.data.decideProposal(groupId, proposalId, { state: "approved", at: this.now(), by, text, appliedVersion: version })) {
        throw new CatervasError(409, "This proposal was decided at the same moment.");
      }
    });
    this.changed(groupId);
    return { proposal: this.proposal(groupId, proposalId), file: this.read(groupId, row.id) };
  }

  // The jobs Catervas makes itself, such as context-cleanup.

  /** The job Catervas made under this name for the workspace, with its last run, or null. */
  contextJob(groupId: string, name: string): ContextJobRow | null {
    return this.data.contextJob(groupId, name);
  }

  /** The name of Catervas's own job whose last run is this run, or null for any other run: the proof of a run's origin. */
  contextJobOfRun(groupId: string, runId: string | null | undefined): string | null {
    return runId ? this.data.contextJobOfRun(groupId, runId) : null;
  }

  keepContextJob(groupId: string, name: string, jobId: string): void {
    this.data.setContextJob(groupId, name, jobId);
  }

  contextJobStarted(groupId: string, name: string, runId: string, files: Record<string, number>): void {
    this.data.contextJobStarted(groupId, name, { runId, at: this.now(), files });
  }

  // Faults that repeat (spec, "How the context improves itself", 7).

  /**
   * Record that a conversation hit a fault. The caller gives the fault a fixed key, the same each time the same fault
   * comes back, such as the failing test's name; text is never matched loosely. A conversation counts once for each
   * fault. Gives back whether this was new for that conversation.
   */
  recordFault(groupId: string, fault: { fault: string; conversation: string; text?: string; source?: string }): boolean {
    const key = fault.fault.trim();
    if (!key || !fault.conversation.trim()) throw bad("A fault needs its key and the conversation that hit it.");
    const recorded = this.data.recordFault(groupId, { fault: key, conversation: fault.conversation, text: (fault.text ?? "").slice(0, 1000), source: fault.source ?? "", at: this.now() });
    if (recorded) {
      for (const listener of this.faultListeners) {
        try {
          listener(groupId);
        } catch (error) {
          console.error(`A listener of the Context center's faults failed: ${(error as Error).message}`);
        }
      }
    }
    return recorded;
  }

  /** Each record of a fault made at or after `since`, oldest first, for context-learn. */
  faultRecords(groupId: string, since: number): ContextFaultRecord[] {
    return this.data.faultRecords(groupId, since);
  }

  /** Keep the conversations a run of context-learn was started with. */
  learnRunStarted(groupId: string, runId: string, conversations: readonly string[]): void {
    this.data.setLearnRun(groupId, runId, conversations);
  }

  /** The conversations a run of context-learn was started with. */
  learnRun(groupId: string, runId: string): string[] {
    return this.data.learnRun(groupId, runId);
  }

  /** The workspace's faults. Each conversation after the first that hits the same fault adds one to `repeats`. */
  faults(groupId: string): ContextFaults {
    const faults = this.data.faults(groupId);
    return { repeats: faults.reduce((total, fault) => total + fault.conversations - 1, 0), faults };
  }

  /** Refuse a waiting proposal. The file stays as it is. */
  refuse(groupId: string, proposalId: string, by: string): ContextProposal {
    const proposal = this.proposal(groupId, proposalId);
    if (proposal.state !== "waiting") throw new CatervasError(409, `This proposal is already ${proposal.state}.`);
    if (!this.data.decideProposal(groupId, proposalId, { state: "refused", at: this.now(), by, appliedVersion: null })) {
      throw new CatervasError(409, "This proposal was decided at the same moment.");
    }
    return this.proposal(groupId, proposalId);
  }
}
