import { Chooser } from "./Chooser";
import { request } from "./requestProgress";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowLeft, BookOpen, Check, ChevronDown, FileCode, FileText, GitBranch, History, Inbox, ListChecks, Lock, Pencil, Plus, RefreshCw, ScrollText, Search, Trash2, X } from "lucide-react";
import {
  headingOf,
  ALWAYS_LOADED_KINDS,
  DEFAULT_WORKFLOWS,
  ITEM_KINDS_OF_FILE,
  ITEM_LIST_KINDS,
  listFileText,
  projectSections,
  type ContextFile,
  type ContextItem,
  type ContextItemKind,
  type ContextKind,
  type ContextLimits,
  type ContextProposal,
  type ContextSizes,
  type ContextVersion,
  type WorkflowName,
} from "@catervas/core";
import type { GroupView } from "@catervas/daemon";
import { ContextCenterSees } from "./ContextCenterSees";
import { ago } from "./overview";
import { Markdown } from "./Markdown";
import { pageMarkdown } from "./markdownLogic";
import { useSlidingPill } from "./motion";
import { store, useCatervas } from "./store";
import { guidesOf, type WorkspaceItemSummary } from "./workspaceItems";
import { Button, EmptyNote, FIELD, ROW, rowTone, Switch } from "./ui";

/*
 * The Context center, the workspace tab "Context" at
 * /workspaces/:id/context. It shows the files the agents read in each conversation of the workspace: the project
 * description, the memory, the three workflows and the code map of each connected repository. The person edits a
 * file and saves it as a new version, reads its earlier versions, and approves or refuses the changes that agents and
 * the context jobs propose. The daemon serves its routes (context/context-routes.ts and context/codemap/routes.ts).
 *
 * A file opens as formatted text (owner, 22 December 2026), and Edit shows its Markdown as it is written.
 *
 * The rules of a save are the server's: the screen counts the size as the person types, but a save over a limit is
 * still sent, and the server's refusal shows under the editor. The editor keeps its text after any refusal, and a
 * refresh never replaces a text the person changed and did not save.
 */

// The shapes of the routes' answers that the daemon does not export to the web.

/** One file of the list, as `ContextFileSummary` in daemon context-center.ts. */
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

/** GET /api/workspaces/:id/context, as `ContextList` in daemon context-center.ts. */
export interface ContextListView {
  files: ContextFileSummary[];
  sizes: ContextSizes;
  limits: ContextLimits;
  waitingProposals: number;
  repeatedFaults: number;
}

/** One connected repository, as `CodemapRepository` in daemon context/codemap/builder.ts. */
export interface CodemapRepositoryView {
  repository: string;
  index: { id: string; characters: number; describesCommit: string | null; updatedAt: number } | null;
  notes: number;
  oldNotes: number;
}

export interface ContextSettingsView {
  acceptLessons: boolean;
  changedAt: number | null;
  changedBy: string | null;
}

/** What the person changes in the editor: the text of a plain file, or the items of the memory or a note. */
export interface DraftItem {
  /** The item's id, or null for an item the person added and did not save yet. */
  id: string | null;
  text: string;
  kind: ContextItemKind;
  /** The day it was written, kept so that the size counts as the server will; empty for a new item. */
  date: string;
  source: string;
  evidence: string;
}
export type Draft = { text: string } | { items: DraftItem[] };

export const CONTEXT_WORDS = {
  title: "Context",
  about: "What the agents of this workspace read before they work. Read it, change it, and answer the changes that agents propose.",
  read: "Read",
  edit: "Edit",
  readOrEdit: "Read or edit",
  notSaved: "Not saved yet.",
  allFiles: "All files",
  openEditor: "Open in the page editor",
  openingGuide: "Opening the guide…",
  guideGone: "This guide is not in the Context center any more.",
  emptyGuide: "This guide is empty.",
  emptyFile: "This file is empty. Press Edit to write it.",
  gone: "This part is not in the file any more, so there is nothing to change. Refuse the proposal.",
  guides: "Guides",
  guidesAbout: "Pages for agents, such as rules, code maps, runbooks, decision logs and plans. Move a page here from its ⋯ menu.",
  noGuides: "No guides yet.",
  appendOnly: "Append-only: agents can only add text at its end",
  loadsAlways: "Loads on every call",
  loadsAlwaysAbout: "The project description, the code map indexes and the memory load on every call to the model, so together they have one limit.",
  indexes: "Code map indexes",
  waiting: "Waiting proposals",
  repeats: "Repeated faults",
  repeatsAbout: "Faults that came back in a later conversation of this workspace. The count goes down when the context helps agents avoid them.",
  files: "Files",
  workflows: "Workflows",
  codemap: "Code map",
  sees: "What agents see",
  noRepositories: "This workspace connects no GitHub repository yet, so it has no code map.",
  build: "Build the code map",
  rebuild: "Build again",
  building: "Building…",
  notBuilt: "Not built yet",
  old: "Old",
  oldAbout: "The code changed after Catervas wrote this note. An agent proposes new items for it the next time its work touches this area.",
  save: "Save",
  saving: "Saving…",
  undo: "Undo changes",
  saved: "Saved as a new version.",
  addItem: "Add an item",
  removeItem: "Remove this item",
  structure: "Structure",
  structureAbout: "Catervas writes this part from the code, with no model. It changes only when the code map is built again.",
  notes: "Notes",
  noItems: "No items yet.",
  indexAbout: "Catervas writes the code map index from the code, with no model. Build the code map again to change it.",
  history: "History",
  noHistory: "No versions yet.",
  version: "Version",
  emptyVersion: "This version is empty.",
  fromProposal: "from a proposal",
  noWaiting: "No proposal waits for you. Agents propose changes after their work, and the context jobs propose some too.",
  acceptLessons: "Accept lessons by themselves",
  acceptLessonsAbout:
    "Catervas approves a proposal that has evidence. Rules from a person, changes to the project description and large removals still wait for you.",
  approve: "Approve",
  changeAndApprove: "Change, then approve",
  refuse: "Refuse",
  reason: "Why",
  evidence: "Evidence",
  now: "Now",
  after: "After",
  removes: "This proposal removes it.",
  refresh: "Refresh",
  failed: "Catervas could not read the context of this workspace.",
  changedElsewhere: "This file changed while you edited it. Your text stays here, but a save is refused until you open the new version.",
  openNew: "Open the new version",
  find: "Find a file by its name",
  noMatch: "No file has this name.",
  showMore: (count: number, left: number) => (left <= count ? `Show ${number(left)} more` : `Show ${count} more (${number(left)} not shown)`),
  showFewer: "Show fewer",
  projectEmpty:
    "The project description is empty. Write here only what the code does not show: what the product does, who uses it, its repositories, its main rules, its base branch and the command that checks each repository. Every agent of this workspace reads it in each conversation. The section \"Before you finish\" comes last in what agents read: list there each check to run and each file to update, such as the changelog.",
  outline: "Start from an outline",
};

/** How many rows a long list of the left column shows first, and how many more each press of its button shows. */
export const LIST_FIRST = 8;
export const LIST_MORE = 20;
/** The left column offers the field "Find a file" when its guides and code map notes are more than this. */
const FIND_ABOVE = 12;

/** The rows of a long list to show, and how many stay hidden. */
export function listPage<T>(rows: readonly T[], shown: number): { rows: T[]; left: number } {
  return { rows: rows.slice(0, shown), left: Math.max(0, rows.length - shown) };
}

/** Whether a file's name holds the words the person typed in "Find a file", in any case. */
export function matchesName(name: string, query: string): boolean {
  const wanted = query.trim().toLowerCase();
  return wanted === "" || name.toLowerCase().includes(wanted);
}

/** The outline an empty project description starts from: one section for each subject of the spec. */
export const PROJECT_OUTLINE = [
  "## What the product does",
  "",
  "## Who uses it",
  "",
  "## Repositories",
  "",
  "## Main rules",
  "",
  "## Base branch",
  "",
  "main",
  "",
  "## Verify command",
  "",
  "## Before you finish",
  "",
].join("\n");

/** The text the person typed in a file and did not save, kept while they open other files. */
export type KeptDrafts = Record<string, { version: number; draft: Draft }>;

/**
 * The kept text of each workspace, outside the page, so that it also stays while the person opens a guide, which
 * leaves the Context center, and comes back. It lasts until the dashboard is reloaded.
 */
const KEPT_BY_WORKSPACE = new Map<string, KeptDrafts>();
export function keptDraftsOf(groupId: string): KeptDrafts {
  let kept = KEPT_BY_WORKSPACE.get(groupId);
  if (!kept) KEPT_BY_WORKSPACE.set(groupId, (kept = {}));
  return kept;
}

/** The editor's state for a file opened again: the kept text while the file has the same version, else the saved text. */
export function draftToOpen(file: ContextFile, kept: KeptDrafts): Draft {
  const mine = kept[file.id];
  return mine && mine.version === file.version ? mine.draft : draftOf(file);
}

const KIND_WORDS: Record<ContextItemKind, string> = {
  "project-fact": "Project fact",
  "person-rule": "Rule from a person",
  trap: "Trap",
  codemap: "Code map note",
};

const number = (value: number) => value.toLocaleString("en-US");

/** A stand-in id and date of the same length as the real ones, so that an unsaved item counts as it will be saved. */
const UNSAVED_ID = "ctx_00000000";
const TODAY = "0000-00-00";

/** The name the screen gives a file. */
export function fileTitle(file: Pick<ContextFileSummary, "kind" | "name" | "repository">): string {
  switch (file.kind) {
    case "project":
      return "Project description";
    case "memory":
      return "Memory";
    case "workflow":
      return DEFAULT_WORKFLOWS[file.name as WorkflowName]?.title ?? file.name;
    case "codemap-index":
      return file.repository ? `Index of ${file.repository}` : "Code map index";
    case "codemap-note":
      return file.name;
  }
}

/** The editor's first state for a file. */
export function draftOf(file: ContextFile): Draft {
  if (!ITEM_LIST_KINDS.includes(file.kind)) return { text: file.text };
  return { items: (file.items ?? []).map((item) => ({ id: item.id, text: item.text, kind: item.kind, date: item.date, source: item.source, evidence: item.evidence })) };
}

/** Whether the person changed the editor since it opened the file. */
export function draftChanged(file: ContextFile, draft: Draft): boolean {
  return JSON.stringify(draftOf(file)) !== JSON.stringify(draft);
}

/** The text the file will hold once the draft is saved, as the server makes it. */
export function draftText(file: ContextFile, draft: Draft): string {
  if ("text" in draft) return draft.text;
  const items: ContextItem[] = draft.items.map((item) => ({
    id: item.id ?? UNSAVED_ID,
    text: item.text.trim(),
    kind: item.kind,
    date: item.date || TODAY,
    source: item.source,
    evidence: item.evidence,
  }));
  return listFileText(file.kind, file.structure, items);
}

/** The size of the draft against the file's limit, and the shared total with the draft in place of the saved text. */
export function draftSizes(file: ContextFile, draft: Draft, list: ContextListView | null) {
  const characters = draftText(file, draft).length;
  const limit = list?.limits.files[file.kind] ?? list?.files.find((each) => each.id === file.id)?.limit ?? 0;
  const always = ALWAYS_LOADED_KINDS.includes(file.kind) && list !== null;
  const total = always ? list.sizes.alwaysLoaded.characters - file.text.length + characters : null;
  return { characters, limit, total, totalLimit: list?.limits.alwaysLoadedTotal ?? 0 };
}

/** The body of a save: the text, or the items with their ids, always with the version the editor started from. */
export function saveBody(file: ContextFile, draft: Draft): Record<string, unknown> {
  if ("text" in draft) return { version: file.version, text: draft.text };
  return {
    version: file.version,
    items: draft.items.map((item) => ({ ...(item.id ? { id: item.id } : {}), text: item.text, kind: item.kind })),
  };
}

/**
 * The editor after an answer to a save. `sent` is what was saved, and `now` is what the editor shows when the answer
 * comes: a person goes on to type, or opens another file, while a save is on its way. A saved file replaces the draft
 * only when nothing was typed since. A refusal keeps every word the person wrote and shows the server's sentence. For
 * another file on the screen this answers null, because nothing of it may change.
 */
export function afterSave(
  sent: { file: Pick<ContextFile, "id">; draft: Draft },
  now: { file: Pick<ContextFile, "id"> | null; draft: Draft | null },
  answer: { file: ContextFile } | { error: string },
): { file?: ContextFile; draft: Draft; error: string | null; saved: boolean } | null {
  if (now.file?.id !== sent.file.id || now.draft === null) return null;
  if ("error" in answer) return { draft: now.draft, error: answer.error, saved: false };
  const more = now.draft !== sent.draft;
  return { file: answer.file, draft: more ? now.draft : draftOf(answer.file), error: null, saved: !more };
}

/** The heading of a proposal: what it does to which file. */
export function proposalHeading(proposal: Pick<ContextProposal, "action" | "item">, file: Pick<ContextFileSummary, "kind" | "name" | "repository"> | undefined): string {
  const name = file ? fileTitle(file) : "a file";
  const part = file?.kind === "project" ? "a section of" : "an item of";
  if (proposal.action === "add") return file?.kind === "project" ? `Add a section to ${name}` : `Add an item to ${name}`;
  if (proposal.action === "change") return `Change ${part} ${name}`;
  return `Remove ${part} ${name}`;
}

/** The text that a change or a removal touches, as the file holds it now; null for an addition or a part that is gone. */
export function proposalBefore(proposal: Pick<ContextProposal, "action" | "item">, file: ContextFile | null): string | null {
  if (proposal.action === "add" || !file) return null;
  if (file.kind === "project") {
    // The text before the first heading is the section with no name.
    const wanted = (proposal.item ?? "").replace(/^#+\s*/, "").trim().toLowerCase();
    return projectSections(file.text).find((section) => section.heading.toLowerCase() === wanted)?.text.trim() ?? null;
  }
  return file.items?.find((item) => item.id === proposal.item)?.text ?? null;
}

/**
 * A file's text as the reading view shows it: without a first heading that only repeats the title above it, as each
 * workflow and most guides have.
 */
export function readingText(text: string, title: string): string {
  const lines = text.split("\n");
  for (const [at, line] of lines.entries()) {
    if (/^\s*(```|~~~)/.test(line)) break;
    const heading = headingOf(line);
    if (heading === null) continue;
    if (heading.toLowerCase() !== title.trim().toLowerCase()) break;
    const before = lines.slice(0, at).join("\n").trimEnd();
    const after = lines.slice(at + 1).join("\n").trimStart();
    return before && after ? `${before}\n\n${after}` : before || after;
  }
  return text;
}

/** What the right column of each workspace showed last, so that a person who opens a guide's editor comes back to it. */
const SHOWN_BY_WORKSPACE = new Map<string, ContextChoice>();

class RouteError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  const response = await request(route, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => undefined);
  if (!response.ok) throw new RouteError(data?.error ?? "Something went wrong.", response.status);
  return data as T;
}

// The views. Each draws only what it is given, so that a test can draw it.

function Meter({ label, characters, limit, about, stacked = false }: { label: string; characters: number; limit: number; about?: string; stacked?: boolean }) {
  const over = characters > limit;
  const share = limit > 0 ? Math.min(100, Math.round((characters / limit) * 100)) : 0;
  return (
    <div className="min-w-0" title={about}>
      <div className={`flex gap-x-2 text-[12.5px] ${stacked ? "flex-col" : "items-baseline justify-between"}`}>
        <span className="text-ink-3">{label}</span>
        <span className={`tabular-nums ${over ? "font-medium text-fail-ink" : "text-ink-2"}`}>
          {number(characters)} of {number(limit)} characters
        </span>
      </div>
      <span className="mt-1 block h-1.5 rounded-full bg-active" aria-hidden="true">
        <span className={`block h-1.5 rounded-full ${over ? "bg-fail" : share >= 90 ? "bg-wait" : "bg-ink-3"}`} style={{ width: `${share}%` }} />
      </span>
    </div>
  );
}

/** The four numbers across the top: the shared total, the indexes, the waiting proposals and the repeated faults. */
export function ContextSummary({ list }: { list: ContextListView }) {
  return (
    <div className="panel grid grid-cols-2 gap-4 px-4 py-3 lg:grid-cols-4">
      <Meter stacked label={CONTEXT_WORDS.loadsAlways} characters={list.sizes.alwaysLoaded.characters} limit={list.sizes.alwaysLoaded.limit} about={CONTEXT_WORDS.loadsAlwaysAbout} />
      <Meter stacked label={CONTEXT_WORDS.indexes} characters={list.sizes.codemapIndexes.characters} limit={list.sizes.codemapIndexes.limit} />
      <div className="flex flex-col gap-x-2 text-[12.5px]">
        <span className="text-ink-3">{CONTEXT_WORDS.waiting}</span>
        <span className={`tabular-nums ${list.waitingProposals > 0 ? "font-semibold text-ink" : "text-ink-2"}`}>{number(list.waitingProposals)}</span>
      </div>
      <div className="flex flex-col gap-x-2 text-[12.5px]" title={CONTEXT_WORDS.repeatsAbout}>
        <span className="text-ink-3">{CONTEXT_WORDS.repeats}</span>
        <span className="text-ink-2 tabular-nums">{number(list.repeatedFaults)}</span>
      </div>
    </div>
  );
}

export function OldMark() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-wait-soft px-1.5 py-px text-[11px] font-medium text-wait-ink" title={CONTEXT_WORDS.oldAbout}>
      <AlertTriangle size={11} aria-hidden="true" />
      {CONTEXT_WORDS.old}
    </span>
  );
}

/** What the left list can open. */
export type ContextChoice = { kind: "proposals" } | { kind: "sees" } | { kind: "file"; id: string } | { kind: "guide"; id: string };

/** The list of files on the left, with the code map of each connected repository and its build button. */
export function ContextFileList({
  list,
  repositories,
  chosen,
  building,
  buildMessages,
  onChoose,
  onBuild,
  guides = [],
}: {
  /** The guides of the Context center, pages for agents (owner, 20 December 2026), in the order of their paths. */
  guides?: WorkspaceItemSummary[];
  list: ContextListView;
  repositories: CodemapRepositoryView[] | null;
  chosen: ContextChoice;
  building: string | null;
  buildMessages: Record<string, { error: boolean; text: string }>;
  onChoose: (choice: ContextChoice) => void;
  onBuild: (repository: string) => void;
}) {
  const [query, setQuery] = useState("");
  // How many rows each long list shows: "guides", and each repository by its name.
  const [shown, setShown] = useState<Record<string, number>>({});
  const one = (kind: ContextKind) => list.files.find((file) => file.kind === kind);
  const finding = query.trim() !== "";
  const workflows = list.files.filter((file) => file.kind === "workflow" && matchesName(fileTitle(file), query));
  const allNotes = list.files.filter((file) => file.kind === "codemap-note");
  const offerFind = guides.length + allNotes.length > FIND_ABOVE;
  const foundGuides = guides.filter((guide) => matchesName(guide.name, query));
  // While the person looks for a name, every match shows; else a long list shows one page of rows at a time.
  const pageOf = <T,>(key: string, rows: T[]) => (finding ? { rows, left: 0 } : listPage(rows, shown[key] ?? LIST_FIRST));
  const more = (key: string, left: number, total: number) =>
    left > 0 ? (
      <li>
        <button
          type="button"
          className={`${ROW} ${rowTone(false)} text-ink-3`}
          onClick={() =>
            setShown((all) => ({
              ...all,
              [key]: (all[key] ?? LIST_FIRST) + LIST_MORE,
            }))
          }
        >
          <ChevronDown size={14} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">{CONTEXT_WORDS.showMore(LIST_MORE, left)}</span>
        </button>
      </li>
    ) : !finding && (shown[key] ?? LIST_FIRST) > LIST_FIRST && total > LIST_FIRST ? (
      <li>
        <button type="button" className={`${ROW} ${rowTone(false)} text-ink-3`} onClick={() => setShown((all) => ({ ...all, [key]: LIST_FIRST }))}>
          <span className="min-w-0 flex-1 truncate">{CONTEXT_WORDS.showFewer}</span>
        </button>
      </li>
    ) : null;
  const guidePage = pageOf("guides", foundGuides);
  // The connected repositories, and any repository whose map the store still holds after it was disconnected.
  const names = [...new Set([...(repositories ?? []).map((each) => each.repository), ...list.files.filter((file) => file.repository).map((file) => file.repository!)])];
  const isChosen = (choice: ContextChoice) => JSON.stringify(choice) === JSON.stringify(chosen);
  const row = (choice: ContextChoice, label: ReactNode, extra?: ReactNode, icon?: ReactNode) => (
    <li key={JSON.stringify(choice)}>
      <button type="button" className={`${ROW} ${rowTone(isChosen(choice))}`} aria-current={isChosen(choice) ? "page" : undefined} onClick={() => onChoose(choice)}>
        {icon && <span className="shrink-0 text-ink-3">{icon}</span>}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {extra}
      </button>
    </li>
  );
  const fileRow = (file: ContextFileSummary | undefined, icon?: ReactNode) =>
    file ? row({ kind: "file", id: file.id }, fileTitle(file), file.old ? <OldMark /> : null, icon) : null;
  return (
    <nav aria-label={CONTEXT_WORDS.files} className="space-y-4">
      {offerFind && (
        <label className="relative block">
          <span className="sr-only">{CONTEXT_WORDS.find}</span>
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
          <input
            type="search"
            className={`${FIELD} h-8 w-full pl-8 text-[13px]`}
            placeholder={CONTEXT_WORDS.find}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      )}
      <ul>
        {row(
          { kind: "proposals" },
          CONTEXT_WORDS.waiting,
          list.waitingProposals > 0 ? <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-ink tabular-nums">{list.waitingProposals}</span> : null,
          <Inbox size={14} aria-hidden="true" />,
        )}
        {row({ kind: "sees" }, CONTEXT_WORDS.sees, null, <BookOpen size={14} aria-hidden="true" />)}
      </ul>
      <div>
        <h3 className="px-2 pb-1 text-[11.5px] font-medium text-ink-3">{CONTEXT_WORDS.files}</h3>
        <ul>
          {fileRow(one("project"), <ScrollText size={14} aria-hidden="true" />)}
          {fileRow(one("memory"), <ListChecks size={14} aria-hidden="true" />)}
        </ul>
      </div>
      <div>
        <h3 className="px-2 pb-1 text-[11.5px] font-medium text-ink-3" title={CONTEXT_WORDS.guidesAbout}>
          {CONTEXT_WORDS.guides}
        </h3>
        {guides.length === 0 && <p className="px-2 text-[12.5px] text-ink-3">{CONTEXT_WORDS.noGuides}</p>}
        {guides.length > 0 && foundGuides.length === 0 && <p className="px-2 text-[12.5px] text-ink-3">{CONTEXT_WORDS.noMatch}</p>}
        <ul aria-label={CONTEXT_WORDS.guides}>
          {guidePage.rows.map((guide) => {
            const depth = Math.max(0, (guide.path ?? guide.name).split("/").length - 1);
            const open = isChosen({ kind: "guide", id: guide.id });
            return (
              <li key={guide.id}>
                <button
                  type="button"
                  className={`${ROW} ${rowTone(open)}`}
                  style={{ paddingLeft: `${0.5 + depth * 0.85}rem` }}
                  title={guide.name}
                  aria-current={open ? "page" : undefined}
                  onClick={() => onChoose({ kind: "guide", id: guide.id })}
                >
                  <span className="shrink-0 text-ink-3">{guide.emoji ? <span aria-hidden="true">{guide.emoji}</span> : <FileText size={14} aria-hidden="true" />}</span>
                  <span className="min-w-0 flex-1 truncate">{guide.name}</span>
                  {guide.appendOnly && <Lock size={12} aria-label={CONTEXT_WORDS.appendOnly} className="shrink-0 text-ink-3" />}
                </button>
              </li>
            );
          })}
          {more("guides", guidePage.left, foundGuides.length)}
        </ul>
      </div>
      <div>
        <h3 className="px-2 pb-1 text-[11.5px] font-medium text-ink-3">{CONTEXT_WORDS.workflows}</h3>
        <ul>{workflows.map((file) => fileRow(file, <ListChecks size={14} aria-hidden="true" />))}</ul>
      </div>
      <div>
        <h3 className="px-2 pb-1 text-[11.5px] font-medium text-ink-3">{CONTEXT_WORDS.codemap}</h3>
        {names.length === 0 && <p className="px-2 text-[12.5px] text-ink-3">{CONTEXT_WORDS.noRepositories}</p>}
        {names.map((repository) => {
          const connected = repositories?.find((each) => each.repository === repository);
          const index = list.files.find((file) => file.kind === "codemap-index" && file.repository === repository);
          const notes = allNotes.filter((file) => file.repository === repository && matchesName(file.name, query)).sort((a, b) => a.name.localeCompare(b.name));
          const notePage = pageOf(repository, notes);
          const message = buildMessages[repository];
          return (
            <section key={repository} aria-label={repository} className="mb-3">
              <p className="flex items-center gap-1.5 px-2 py-1 text-[12.5px] font-medium text-ink">
                <GitBranch size={13} aria-hidden="true" className="text-ink-3" />
                <span className="min-w-0 truncate">{repository}</span>
              </p>
              {connected && (
                <div className="px-2 pb-1">
                  <Button dense variant="plain" disabled={building !== null} aria-busy={building === repository} onClick={() => onBuild(repository)}>
                    <RefreshCw size={13} aria-hidden="true" />
                    {building === repository ? CONTEXT_WORDS.building : index ? CONTEXT_WORDS.rebuild : CONTEXT_WORDS.build}
                  </Button>
                </div>
              )}
              {message && (
                <p role={message.error ? "alert" : "status"} className={`px-2 pb-1 text-[12px] ${message.error ? "text-fail-ink" : "text-ink-2"}`}>
                  {message.text}
                </p>
              )}
              <ul>
                {index ? (
                  fileRow(index, <FileCode size={14} aria-hidden="true" />)
                ) : (
                  <li className="px-2 text-[12.5px] text-ink-3">{CONTEXT_WORDS.notBuilt}</li>
                )}
                {notePage.rows.map((note) => fileRow(note, <FileCode size={14} aria-hidden="true" />))}
                {more(repository, notePage.left, notes.length)}
              </ul>
            </section>
          );
        })}
      </div>
    </nav>
  );
}

/** A text box as tall as its text, so that a long item reads in full with no scroll bar of its own. */
const growToText = (box: HTMLTextAreaElement | null) => {
  if (!box) return;
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + 2}px`;
};

/** One item of the memory or of a note's "Notes", in the editor. */
function ItemRow({
  item,
  number: position,
  kinds,
  onChange,
  onRemove,
}: {
  item: DraftItem;
  number: number;
  kinds: readonly ContextItemKind[];
  onChange: (item: DraftItem) => void;
  onRemove: () => void;
}) {
  const box = useRef<HTMLTextAreaElement | null>(null);
  // The box takes the height of its text again after any change, Undo changes included, and when the window resizes.
  useEffect(() => growToText(box.current), [item.text]);
  useEffect(() => {
    const again = () => growToText(box.current);
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, []);
  return (
    <li className="rounded-md border border-line px-3 py-2">
      <div className="flex items-start gap-2">
        <textarea
          ref={box}
          rows={2}
          aria-label={`Item ${position}`}
          className={`${FIELD} min-h-[3.25rem] flex-1 resize-none overflow-hidden text-[13px] leading-relaxed`}
          value={item.text}
          onChange={(event) => onChange({ ...item, text: event.target.value })}
        />
        <Button iconOnly variant="quiet" aria-label={CONTEXT_WORDS.removeItem} title={CONTEXT_WORDS.removeItem} onClick={onRemove}>
          <Trash2 size={14} aria-hidden="true" />
        </Button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-ink-3">
        <Chooser
          look="field"
          label={`Kind of item ${position}`}
          size={16}
          className="h-7 w-auto text-[12px]"
          value={item.kind}
          onChange={(next) => onChange({ ...item, kind: next as ContextItemKind })}
          choices={kinds.map((value) => ({ value, name: KIND_WORDS[value] }))}
        />
        {item.date && <span className="tabular-nums">{item.date}</span>}
        {item.source && <span>From {item.source === "person" ? "the person" : item.source}</span>}
      </div>
      {item.evidence && <p className="mt-1 text-[12px] leading-relaxed break-words text-ink-2">Evidence: {item.evidence}</p>}
    </li>
  );
}

/** One item of the memory or of a note, formatted, with where it came from under it. */
function ReadItem({ item }: { item: Pick<DraftItem, "text" | "kind" | "date" | "source" | "evidence"> }) {
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <Markdown small text={item.text} />
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-ink-3">
        <span className="rounded-full border border-line px-2 py-px font-medium text-ink-2">{KIND_WORDS[item.kind]}</span>
        {item.date && <span className="tabular-nums">{item.date}</span>}
        {item.source && <span>From {item.source === "person" ? "the person" : item.source}</span>}
      </div>
      {item.evidence && (
        <div className="mt-1.5 text-ink-2 [&>div]:text-[12.5px]">
          <Markdown small text={`Evidence: ${item.evidence}`} />
        </div>
      )}
    </li>
  );
}

/**
 * What a file holds, formatted. The items of a code map note come before its Structure, because the lessons are what a
 * person reads and the Structure is a long list that Catervas writes.
 */
function ReadingView({ title, text, structure, items }: { title: string; text: string; structure: string | null; items: Pick<DraftItem, "text" | "kind" | "date" | "source" | "evidence">[] | null }) {
  if (items === null || (items.length === 0 && structure === null && text.trim() !== "")) return <Markdown small text={readingText(text, title)} />;
  return (
    <>
      {structure !== null && <h3 className="mb-2 text-[13px] font-semibold text-ink">{CONTEXT_WORDS.notes}</h3>}
      {items.length === 0 ? (
        <p className="text-[13px] text-ink-3">{CONTEXT_WORDS.noItems}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((item, at) => (
            <ReadItem key={at} item={item} />
          ))}
        </ul>
      )}
      {structure !== null && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="text-[13px] font-semibold text-ink">{CONTEXT_WORDS.structure}</h3>
          <p className="mt-0.5 mb-2 text-[12.5px] text-ink-3">{CONTEXT_WORDS.structureAbout}</p>
          <Markdown small text={structure} />
        </div>
      )}
    </>
  );
}

/** Whether the file shows formatted, or as its Markdown is written. */
export type FileMode = "read" | "edit";

/** Read and Edit, side by side at the top of a file, as Write and Preview in Settings. */
function ModeSwitch({ mode, onMode }: { mode: FileMode; onMode?: (mode: FileMode) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const pill = useSlidingPill(row, mode);
  return (
    <div ref={row} role="group" aria-label={CONTEXT_WORDS.readOrEdit} className="relative inline-flex shrink-0 gap-0.5 rounded-lg border border-line p-0.5">
      <span ref={pill} aria-hidden="true" className="slide-pill" />
      {(["read", "edit"] as const).map((each) => (
        <button
          key={each}
          type="button"
          aria-pressed={mode === each}
          data-chosen={mode === each ? "" : undefined}
          onClick={() => onMode?.(each)}
          className={`relative inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium transition-colors pointer-coarse:h-10 ${mode === each ? "text-ink" : "text-ink-2 hover:bg-hover hover:text-ink"}`}
        >
          {each === "read" ? <BookOpen size={13} aria-hidden="true" /> : <Pencil size={13} aria-hidden="true" />}
          {CONTEXT_WORDS[each]}
        </button>
      ))}
    </div>
  );
}

/** A guide, formatted, in the Context center. Its page editor opens from here. */
export function GuideView({ guide, text, error = null, onOpen }: { guide: WorkspaceItemSummary; text: string | null; error?: string | null; onOpen: () => void }) {
  return (
    <section aria-label={guide.name} className="panel px-4 py-4 md:px-6">
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-[17px] font-semibold tracking-tight text-ink">
            {guide.emoji && <span aria-hidden="true">{guide.emoji} </span>}
            {guide.name}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-ink-3">
            {guide.version !== undefined && `${CONTEXT_WORDS.version} ${guide.version} · `}
            {guide.updatedByPerson?.name ?? guide.updatedBy ?? "You"} · {ago(guide.updatedAt)}
          </p>
        </div>
        <Button icon={<Pencil size={13} aria-hidden="true" />} onClick={onOpen}>
          {CONTEXT_WORDS.openEditor}
        </Button>
      </header>
      {guide.appendOnly && (
        <p className="mt-2 flex items-center gap-1.5 text-[12.5px] text-ink-2">
          <Lock size={12} aria-hidden="true" className="shrink-0 text-ink-3" />
          {CONTEXT_WORDS.appendOnly}
        </p>
      )}
      <div className="mt-4 max-w-[46rem] border-t border-line pt-4">
        {error ? (
          <p role="alert" className="rounded-md bg-fail-soft px-3 py-2 text-[13px] text-fail-ink">
            {error}
          </p>
        ) : text === null ? (
          <p role="status" className="text-[13px] text-ink-3">
            {CONTEXT_WORDS.openingGuide}
          </p>
        ) : text.trim() === "" ? (
          <p className="text-[13px] text-ink-3">{CONTEXT_WORDS.emptyGuide}</p>
        ) : (
          <Markdown small text={readingText(pageMarkdown(text), guide.name)} />
        )}
      </div>
    </section>
  );
}

/**
 * One file: formatted to read, or as it is written to edit, with its size against its limit, Save, and the server's
 * refusal. With no `mode`, a file with text that is not saved opens in the editor and every other file opens to read, so
 * that text the person typed and left is never out of sight.
 */
export function FileEditorView({
  file,
  draft,
  list,
  saving = false,
  error = null,
  saved = false,
  changedElsewhere = false,
  mode,
  onMode,
  onDraft,
  onSave,
  onUndo,
  onOpenNew,
}: {
  file: ContextFile;
  draft: Draft;
  list: ContextListView | null;
  saving?: boolean;
  error?: string | null;
  saved?: boolean;
  changedElsewhere?: boolean;
  /** What the person pressed, Read or Edit; left out until they press one. */
  mode?: FileMode;
  onMode?: (mode: FileMode) => void;
  onDraft: (draft: Draft) => void;
  onSave: () => void;
  onUndo: () => void;
  onOpenNew?: () => void;
}) {
  const sizes = draftSizes(file, draft, list);
  const changed = draftChanged(file, draft);
  const readOnly = file.kind === "codemap-index";
  const kinds = ITEM_KINDS_OF_FILE[file.kind] ?? [];
  const box = useRef<HTMLTextAreaElement | null>(null);
  const editing = !readOnly && (mode ?? (changed || error !== null || changedElsewhere ? "edit" : "read")) === "edit";
  const text = "text" in draft ? draft.text : null;
  useEffect(() => growToText(box.current), [text, editing]);
  const empty = text !== null && text.trim() === "";
  return (
    <section aria-label={fileTitle(file)} className="panel px-4 py-4 md:px-6">
      <header className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] font-semibold tracking-tight text-ink">{fileTitle(file)}</h2>
            {file.old && <OldMark />}
          </div>
          <p className="mt-0.5 text-[12.5px] text-ink-3">
            {file.repository && file.kind !== "codemap-index" && `${file.repository} · `}
            {CONTEXT_WORDS.version} {file.version} · {file.updatedBy} · {ago(file.updatedAt)}
            {!editing && (
              <span className={`tabular-nums ${sizes.characters > sizes.limit ? "font-medium text-fail-ink" : ""}`}>
                {" "}
                · {number(sizes.characters)} of {number(sizes.limit)} characters
              </span>
            )}
          </p>
        </div>
        {!readOnly && <ModeSwitch mode={editing ? "edit" : "read"} onMode={onMode} />}
      </header>
      {file.old && <p className="mt-2 text-[12.5px] text-ink-2">{CONTEXT_WORDS.oldAbout}</p>}
      {readOnly && <p className="mt-2 text-[12.5px] text-ink-2">{CONTEXT_WORDS.indexAbout}</p>}
      {editing && (
        <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <Meter label="This file" characters={sizes.characters} limit={sizes.limit} />
          {sizes.total !== null && <Meter label={CONTEXT_WORDS.loadsAlways} characters={sizes.total} limit={sizes.totalLimit} about={CONTEXT_WORDS.loadsAlwaysAbout} />}
        </div>
      )}
      {!editing && !(empty && file.kind === "project") && (
        <div className="mt-4 max-w-[46rem] border-t border-line pt-4">
          {empty ? (
            <p className="text-[13px] text-ink-3">{CONTEXT_WORDS.emptyFile}</p>
          ) : (
            <ReadingView title={fileTitle(file)} text={"text" in draft ? draft.text : ""} structure={file.structure} items={"items" in draft ? draft.items : null} />
          )}
        </div>
      )}
      {file.kind === "project" && "text" in draft && draft.text.trim() === "" && (
        <div className="mt-3 rounded-md bg-sunken px-3 py-2.5 text-[13px] text-ink-2">
          <p>{CONTEXT_WORDS.projectEmpty}</p>
          <Button className="mt-2" dense variant="plain" icon={<ScrollText size={14} aria-hidden="true" />} onClick={() => onDraft({ text: PROJECT_OUTLINE })}>
            {CONTEXT_WORDS.outline}
          </Button>
        </div>
      )}
      {editing && "text" in draft && (
        <textarea
          ref={box}
          aria-label={fileTitle(file)}
          className={`${FIELD} mt-3 min-h-[18rem] w-full resize-none overflow-hidden font-mono text-[12.5px] leading-relaxed`}
          value={draft.text}
          onChange={(event) => onDraft({ text: event.target.value })}
        />
      )}
      {editing && "items" in draft && (
        <>
          {file.kind === "codemap-note" && (
            <div className="mt-3">
              <h3 className="text-[13px] font-semibold text-ink">{CONTEXT_WORDS.notes}</h3>
            </div>
          )}
          {draft.items.length === 0 && <p className="mt-3 text-[13px] text-ink-3">{CONTEXT_WORDS.noItems}</p>}
          <ol className="mt-3 space-y-2">
            {draft.items.map((item, index) => (
              <ItemRow
                key={item.id ?? `new-${index}`}
                item={item}
                number={index + 1}
                kinds={kinds}
                onChange={(next) => onDraft({ items: draft.items.map((each, at) => (at === index ? next : each)) })}
                onRemove={() => onDraft({ items: draft.items.filter((_, at) => at !== index) })}
              />
            ))}
          </ol>
          <Button
            className="mt-2"
            dense
            variant="quiet"
            icon={<Plus size={14} aria-hidden="true" />}
            onClick={() => onDraft({ items: [...draft.items, { id: null, text: "", kind: kinds[0] ?? "person-rule", date: "", source: "", evidence: "" }] })}
          >
            {CONTEXT_WORDS.addItem}
          </Button>
        </>
      )}
      {changedElsewhere && (
        <p role="status" className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-wait-ink">
          {CONTEXT_WORDS.changedElsewhere}
          {onOpenNew && (
            <Button dense variant="quiet" onClick={onOpenNew}>
              {CONTEXT_WORDS.openNew}
            </Button>
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-md bg-fail-soft px-3 py-2 text-[13px] text-fail-ink">
          {error}
        </p>
      )}
      {saved && !changed && !error && (
        <p role="status" className="mt-3 text-[12.5px] text-ink-2">
          {CONTEXT_WORDS.saved}
        </p>
      )}
      {!readOnly && (editing || changed) && (
        // The bar stays at the bottom of the screen, so that Save is in reach in a long file.
        <div className="sticky bottom-0 -mx-4 mt-3 -mb-4 flex items-center gap-2 rounded-b-[12px] border-t border-line bg-surface px-4 py-3 md:-mx-6 md:px-6">
          <Button variant="primary" disabled={!changed || saving} aria-busy={saving} onClick={onSave}>
            {saving ? CONTEXT_WORDS.saving : CONTEXT_WORDS.save}
          </Button>
          <Button variant="quiet" disabled={!changed || saving} onClick={onUndo}>
            {CONTEXT_WORDS.undo}
          </Button>
          {changed && !saving && <span className="ml-auto text-[12.5px] text-ink-3">{CONTEXT_WORDS.notSaved}</span>}
        </div>
      )}
    </section>
  );
}

/** The versions of a file, newest first. A click shows that version's text. */
export function VersionList({ versions, open, onOpen }: { versions: ContextVersion[] | null; open: number | null; onOpen: (version: number | null) => void }) {
  const [rows, setRows] = useState(LIST_FIRST);
  const shown = versions?.find((each) => each.version === open) ?? null;
  const page = listPage([...(versions ?? [])].sort((a, b) => b.version - a.version), rows);
  return (
    <section aria-label={CONTEXT_WORDS.history} className="panel px-4 py-3 md:px-6">
      <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
        <History size={14} aria-hidden="true" className="text-ink-3" />
        {CONTEXT_WORDS.history}
      </h2>
      {versions !== null && versions.length === 0 && <p className="mt-2 text-[12.5px] text-ink-3">{CONTEXT_WORDS.noHistory}</p>}
      <ul className="mt-2">
        {page.rows.map((each) => (
          <li key={each.version} className="-mx-2">
            <button type="button" className={`${ROW} ${rowTone(open === each.version)}`} aria-expanded={open === each.version} onClick={() => onOpen(open === each.version ? null : each.version)}>
              <ChevronDown size={14} aria-hidden="true" className={`shrink-0 text-ink-3 transition-transform ${open === each.version ? "" : "-rotate-90"}`} />
              <span className="font-medium tabular-nums">
                {CONTEXT_WORDS.version} {each.version}
              </span>
              <span className="min-w-0 flex-1 truncate text-ink-3">
                {each.savedBy} · {ago(each.savedAt)}
                {each.proposalId ? ` · ${CONTEXT_WORDS.fromProposal}` : ""}
              </span>
            </button>
            {/* The text opens under its own row, so that a long history never puts it out of sight. */}
            {shown?.version === each.version && (
              <div aria-label={`${CONTEXT_WORDS.version} ${shown.version}`} role="region" className="mx-2 my-1.5 max-h-[28rem] overflow-auto rounded-md border border-line px-4 py-3">
                {shown.text.trim() === "" ? <p className="text-[13px] text-ink-3">{CONTEXT_WORDS.emptyVersion}</p> : <ReadingView title="" text={shown.text} structure={shown.structure} items={shown.items} />}
              </div>
            )}
          </li>
        ))}
      </ul>
      {page.left > 0 && (
        <Button className="mt-1" dense variant="quiet" icon={<ChevronDown size={14} aria-hidden="true" />} onClick={() => setRows(rows + LIST_MORE)}>
          {CONTEXT_WORDS.showMore(LIST_MORE, page.left)}
        </Button>
      )}
    </section>
  );
}

/** One waiting proposal: what it changes, why, its evidence, and Approve, Change then approve, and Refuse. */
export function ProposalCard({
  proposal,
  file,
  before,
  busy = false,
  error = null,
  onApprove,
  onRefuse,
}: {
  proposal: ContextProposal;
  file: ContextFileSummary | undefined;
  /** The text the change or removal touches now, from the file: null when it is gone, undefined while the file is not read. */
  before: string | null | undefined;
  busy?: boolean;
  error?: string | null;
  onApprove: (text?: string) => void;
  onRefuse: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  // The server refuses to approve a change to a part that the file does not hold any more.
  const gone = proposal.action !== "add" && before === null;
  return (
    <li className="panel px-4 py-3">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h3 className="text-[14px] font-semibold text-ink">{proposalHeading(proposal, file)}</h3>
        <span className="text-[12px] text-ink-3">
          {KIND_WORDS[proposal.kind]} · {proposal.source} · {ago(proposal.createdAt)}
        </span>
      </header>
      <dl className="mt-2 space-y-1.5 text-[13px]">
        <div>
          <dt className="text-[12px] font-medium text-ink-3">{CONTEXT_WORDS.reason}</dt>
          <dd className="text-ink">
            <Markdown small text={proposal.reason} />
          </dd>
        </div>
        <div>
          <dt className="text-[12px] font-medium text-ink-3">{CONTEXT_WORDS.evidence}</dt>
          <dd className="text-ink">
            <Markdown small text={proposal.evidence || "None"} />
          </dd>
        </div>
      </dl>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {proposal.action !== "add" && (
          <div>
            <p className="text-[12px] font-medium text-ink-3">{CONTEXT_WORDS.now}</p>
            {before ? (
              <div className="mt-0.5 rounded-md border border-line px-3 py-2 text-ink">
                <Markdown small text={before} />
              </div>
            ) : (
              <p className="mt-0.5 text-[12.5px] text-ink-2">{before === null ? CONTEXT_WORDS.gone : proposal.item}</p>
            )}
          </div>
        )}
        <div className={proposal.action === "add" ? "sm:col-span-2" : ""}>
          <p className="text-[12px] font-medium text-ink-3">{CONTEXT_WORDS.after}</p>
          {proposal.action === "remove" ? (
            <p className="mt-0.5 text-[12.5px] text-ink-2">{CONTEXT_WORDS.removes}</p>
          ) : editing !== null ? (
            <textarea aria-label="The proposed text" className={`${FIELD} mt-0.5 min-h-[5rem] w-full resize-y font-mono text-[12px]`} value={editing} onChange={(event) => setEditing(event.target.value)} />
          ) : (
            <div className="mt-0.5 rounded-md border border-line px-3 py-2 text-ink">
              <Markdown small text={proposal.text} />
            </div>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2 rounded-md bg-fail-soft px-3 py-2 text-[13px] text-fail-ink">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={busy || gone || editing?.trim() === ""} aria-busy={busy} icon={<Check size={14} aria-hidden="true" />} onClick={() => onApprove(editing ?? undefined)}>
          {CONTEXT_WORDS.approve}
        </Button>
        {proposal.action !== "remove" && editing === null && (
          <Button variant="plain" disabled={busy || gone} onClick={() => setEditing(proposal.text)}>
            {CONTEXT_WORDS.changeAndApprove}
          </Button>
        )}
        <Button variant="quiet" disabled={busy} icon={<X size={14} aria-hidden="true" />} onClick={onRefuse}>
          {CONTEXT_WORDS.refuse}
        </Button>
      </div>
    </li>
  );
}

/** The waiting proposals, with the setting "Accept lessons by themselves" above them. */
export function ProposalsView({
  proposals,
  files,
  details,
  settings,
  settingsError,
  settingPending,
  busy,
  errors,
  onSetting,
  onApprove,
  onRefuse,
}: {
  proposals: ContextProposal[] | null;
  files: ContextFileSummary[];
  /** The files the proposals touch, read in full, to show the text before a change. */
  details: Record<string, ContextFile>;
  settings: ContextSettingsView | null;
  settingsError: string | null;
  settingPending?: boolean;
  busy: string | null;
  errors: Record<string, string>;
  onSetting: (on: boolean) => void;
  onApprove: (proposal: ContextProposal, text?: string) => void;
  onRefuse: (proposal: ContextProposal) => void;
}) {
  return (
    <section aria-label={CONTEXT_WORDS.waiting} className="space-y-3">
      <div className="panel flex items-start gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-ink">{CONTEXT_WORDS.acceptLessons}</p>
          <p className="text-[12.5px] text-ink-2">{CONTEXT_WORDS.acceptLessonsAbout}</p>
          {settingsError && (
            <p role="alert" className="mt-1 text-[12.5px] text-fail-ink">
              {settingsError}
            </p>
          )}
        </div>
        <Switch on={settings?.acceptLessons ?? false} disabled={settings === null || settingPending} label={CONTEXT_WORDS.acceptLessons} onChange={onSetting} />
      </div>
      {proposals !== null && proposals.length === 0 && <EmptyNote>{CONTEXT_WORDS.noWaiting}</EmptyNote>}
      <ul className="space-y-3">
        {(proposals ?? []).map((proposal) => (
          <ProposalCard
            key={proposal.id}
            proposal={proposal}
            file={files.find((file) => file.id === proposal.fileId)}
            before={details[proposal.fileId] ? proposalBefore(proposal, details[proposal.fileId]!) : undefined}
            busy={busy === proposal.id}
            error={errors[proposal.id] ?? null}
            onApprove={(text) => onApprove(proposal, text)}
            onRefuse={() => onRefuse(proposal)}
          />
        ))}
      </ul>
    </section>
  );
}

// The page, which asks the routes and keeps the editor.

/** How often the list and the proposals are asked again while the page is open and seen. */
export const CONTEXT_EVERY_MS = 15_000;

export function ContextCenter({ group }: { group: Pick<GroupView, "id"> }) {
  const base = `/api/workspaces/${encodeURIComponent(group.id)}/context`;
  const [list, setList] = useState<ContextListView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [repositories, setRepositories] = useState<CodemapRepositoryView[] | null>(null);
  const [proposals, setProposals] = useState<ContextProposal[] | null>(null);
  const [details, setDetails] = useState<Record<string, ContextFile>>({});
  const [settings, setSettings] = useState<ContextSettingsView | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ContextChoice>({ kind: "file", id: "" });
  // On a phone the list and the open file take turns; on a wide screen both show, and this changes nothing.
  const [opened, setOpened] = useState(false);
  // What the person pressed for the open file, Read or Edit; none until they press one.
  const [mode, setMode] = useState<FileMode | undefined>(undefined);
  const [guide, setGuide] = useState<{ id: string; text: string | null; error: string | null } | null>(null);
  const [file, setFile] = useState<ContextFile | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [versions, setVersions] = useState<ContextVersion[] | null>(null);
  const [openVersion, setOpenVersion] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [building, setBuilding] = useState<string | null>(null);
  const [buildMessages, setBuildMessages] = useState<Record<string, { error: boolean; text: string }>>({});
  // The editor's state, read by the refresh without restarting it at each key press.
  const editing = useRef<{ file: ContextFile | null; draft: Draft | null }>({ file: null, draft: null });
  // The text the person typed and did not save, for each file, kept while they open other files.
  const kept = useRef<KeptDrafts>(keptDraftsOf(group.id));
  // Only the newest open of a file shows, when two clicks come fast and their answers come in another order.
  const opening = useRef(0);
  // The right column, brought into view after a click, so that the chosen file never opens out of sight.
  const shownPart = useRef<HTMLDivElement | null>(null);
  // The guides come with the workspace's items, which the daemon keeps up to date on the dashboard.
  const state = useCatervas();
  const fullGroup = state.groups.find((each) => each.id === group.id);
  const agents = state.agents.filter((agent) => agent.group?.id === group.id && agent.retired === undefined).map((agent) => ({ name: agent.name }));
  const guides = fullGroup ? [...guidesOf(fullGroup)].sort((a, b) => (a.path ?? a.name).localeCompare(b.path ?? b.name)) : [];
  editing.current = { file, draft };

  const openFile = useCallback(
    async (fileId: string) => {
      const number = ++opening.current;
      const [read, history] = await Promise.all([
        call<ContextFile>("GET", `${base}/files/${encodeURIComponent(fileId)}`),
        call<{ versions: ContextVersion[] }>("GET", `${base}/files/${encodeURIComponent(fileId)}/versions`),
      ]);
      if (number !== opening.current) return;
      // The same file read again, after an agent changed it, stays in the view the person chose.
      if (editing.current.file?.id !== read.id) setMode(undefined);
      setFile(read);
      setDraft(draftToOpen(read, kept.current));
      setVersions(history.versions);
      setOpenVersion(null);
      setSaveError(null);
      setSaved(false);
    },
    [base],
  );

  const refresh = useCallback(async () => {
    try {
      const [next, waiting] = await Promise.all([call<ContextListView>("GET", base), call<{ proposals: ContextProposal[] }>("GET", `${base}/proposals?state=waiting`)]);
      setList(next);
      setProposals(waiting.proposals);
      setFailed(null);
      // The files the proposals touch, to show each change beside the text it replaces.
      const touched = [...new Set(waiting.proposals.map((proposal) => proposal.fileId))];
      const read = await Promise.all(touched.map((id) => call<ContextFile>("GET", `${base}/files/${encodeURIComponent(id)}`).catch(() => null)));
      setDetails(Object.fromEntries(read.filter((each): each is ContextFile => each !== null).map((each) => [each.id, each])));
      return next;
    } catch (error) {
      setFailed(error instanceof Error ? error.message : CONTEXT_WORDS.failed);
      return null;
    }
  }, [base]);

  const refreshRepositories = useCallback(async () => {
    // A host that serves no code map yet answers 404; the list then shows the repositories the store holds.
    const answer = await call<{ repositories: CodemapRepositoryView[] }>("GET", `${base}/codemap`).catch(() => null);
    setRepositories(answer?.repositories ?? null);
  }, [base]);

  useEffect(() => {
    let first = true;
    const look = async () => {
      const next = await refresh();
      if (!next) return;
      if (first) {
        first = false;
        const last = SHOWN_BY_WORKSPACE.get(group.id);
        if (last && last.kind !== "file") {
          setChosen(last);
          setOpened(true);
          return;
        }
        const back = last ? next.files.find((each) => each.id === last.id) : undefined;
        if (back) setOpened(true);
        const start = back ?? next.files.find((each) => each.kind === "project") ?? next.files[0];
        if (start) {
          setChosen({ kind: "file", id: start.id });
          await openFile(start.id).catch((error) => setSaveError(error instanceof Error ? error.message : String(error)));
        }
      }
    };
    void look();
    void refreshRepositories();
    void call<ContextSettingsView>("GET", `${base}/settings`).then(setSettings, () => setSettings(null));
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, CONTEXT_EVERY_MS);
    return () => clearInterval(timer);
  }, [base, group.id, refresh, refreshRepositories, openFile]);

  // The open file changed on the server, by a proposal or another person: an unchanged editor opens the new version,
  // and a changed one keeps the person's text and says so.
  const summary = list?.files.find((each) => each.id === file?.id);
  const changedElsewhere = file !== null && draft !== null && summary !== undefined && summary.version !== file.version && draftChanged(file, draft);
  useEffect(() => {
    const now = editing.current;
    if (!summary || !now.file || !now.draft || summary.version === now.file.version) return;
    if (!draftChanged(now.file, now.draft)) void openFile(summary.id).catch(() => undefined);
  }, [summary?.id, summary?.version, openFile]);

  const keepDraft = () => {
    const now = editing.current;
    if (!now.file || !now.draft) return;
    if (draftChanged(now.file, now.draft)) kept.current[now.file.id] = { version: now.file.version, draft: now.draft };
    else delete kept.current[now.file.id];
  };
  // Leaving for another place of Catervas keeps the text too, as opening another file does.
  const keepOnLeave = useRef(keepDraft);
  keepOnLeave.current = keepDraft;
  useEffect(() => () => keepOnLeave.current(), []);

  const bringIntoView = () => {
    const part = shownPart.current;
    if (!part) return;
    const top = part.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.5) part.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  // The text of the open guide, read again when an agent or a person saves a new version of it.
  const openGuide = chosen.kind === "guide" ? guides.find((each) => each.id === chosen.id) : undefined;
  useEffect(() => {
    if (!openGuide) return;
    let current = true;
    const id = openGuide.id;
    setGuide((before) => (before?.id === id ? before : null));
    call<{ content: unknown }>("GET", `/api/items/${encodeURIComponent(id)}`).then(
      (item) => {
        const markdown = (item.content as { markdown?: unknown } | null)?.markdown;
        if (current) setGuide({ id, text: typeof markdown === "string" ? markdown : "", error: null });
      },
      (error) => {
        if (current) setGuide({ id, text: null, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [openGuide?.id, openGuide?.version, openGuide?.updatedAt]);

  const choose = (choice: ContextChoice) => {
    keepDraft();
    SHOWN_BY_WORKSPACE.set(group.id, choice);
    setChosen(choice);
    setOpened(true);
    requestAnimationFrame(bringIntoView);
    if (choice.kind !== "file") return;
    void openFile(choice.id).catch((error) => {
      // The person can choose another file before this answer comes. Otherwise the file before it goes off the screen,
      // because its text under the name of this one would be wrong.
      if (SHOWN_BY_WORKSPACE.get(group.id) !== choice) return;
      setFile(null);
      setDraft(null);
      setSaveError(error instanceof Error ? error.message : String(error));
    });
  };

  const save = async () => {
    if (!file || !draft) return;
    setSaving(true);
    setSaved(false);
    let answer: { file: ContextFile } | { error: string };
    try {
      answer = { file: await call<ContextFile>("PUT", `${base}/files/${encodeURIComponent(file.id)}`, saveBody(file, draft)) };
    } catch (error) {
      answer = { error: error instanceof Error ? error.message : String(error) };
    }
    setSaving(false);
    const next = afterSave({ file, draft }, editing.current, answer);
    if (!next) {
      // The person reads another file now. What they typed in this one stays kept only when it was not saved.
      if ("file" in answer) {
        if (kept.current[file.id]?.draft === draft) delete kept.current[file.id];
        else if (kept.current[file.id]) kept.current[file.id] = { ...kept.current[file.id]!, version: answer.file.version };
      } else setSaveError(`${fileTitle(file)} was not saved, and your words are kept there. ${answer.error}`);
      void refresh();
      return;
    }
    if (next.saved) delete kept.current[file.id];
    setDraft(next.draft);
    setSaveError(next.error);
    setSaved(next.saved);
    if (next.file) {
      setFile(next.file);
      if (next.saved) setMode(undefined);
      const history = await call<{ versions: ContextVersion[] }>("GET", `${base}/files/${encodeURIComponent(next.file.id)}/versions`).catch(() => null);
      if (history && editing.current.file?.id === next.file.id) setVersions(history.versions);
      void refresh();
    }
  };

  const decide = async (proposal: ContextProposal, how: "approve" | "refuse", text?: string) => {
    setBusy(proposal.id);
    setErrors(({ [proposal.id]: _, ...rest }) => rest);
    try {
      await call("POST", `${base}/proposals/${encodeURIComponent(proposal.id)}/${how}`, how === "approve" && text !== undefined ? { text } : {});
      await refresh();
    } catch (error) {
      setErrors((all) => ({ ...all, [proposal.id]: error instanceof Error ? error.message : String(error) }));
    }
    setBusy(null);
  };

  const build = async (repository: string) => {
    setBuilding(repository);
    setBuildMessages(({ [repository]: _, ...rest }) => rest);
    try {
      const done = await call<{ commit: string; areas: unknown[] }>("POST", `${base}/codemap/build`, { repository });
      setBuildMessages((all) => ({ ...all, [repository]: { error: false, text: `Built ${done.areas.length} ${done.areas.length === 1 ? "area" : "areas"} at commit ${done.commit.slice(0, 7)}.` } }));
      await Promise.all([refresh(), refreshRepositories()]);
    } catch (error) {
      setBuildMessages((all) => ({ ...all, [repository]: { error: true, text: error instanceof Error ? error.message : String(error) } }));
    }
    setBuilding(null);
  };

  const [settingPending, setSettingPending] = useState(false);
  const setting = async (on: boolean) => {
    if (!settings || settingPending) return;
    setSettingPending(true);
    setSettings({ ...settings, acceptLessons: on });
    setSettingsError(null);
    try {
      setSettings(await call<ContextSettingsView>("PUT", `${base}/settings`, { acceptLessons: on }));
    } catch (error) {
      setSettings(settings);
      setSettingsError(error instanceof Error ? error.message : String(error));
    } finally {
      setSettingPending(false);
    }
  };

  return (
    <div className="space-y-4">
      <header className={`flex items-start justify-between gap-3 ${opened ? "max-md:hidden" : ""}`}>
        <div>
          <h1 className="text-[17px] font-semibold text-ink">{CONTEXT_WORDS.title}</h1>
          <p className="mt-0.5 max-w-prose text-[13px] text-ink-2">{CONTEXT_WORDS.about}</p>
        </div>
        <Button variant="quiet" dense icon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => void refresh()}>
          {CONTEXT_WORDS.refresh}
        </Button>
      </header>
      {failed && !list && <EmptyNote>{`${CONTEXT_WORDS.failed} ${failed}`}</EmptyNote>}
      {list && (
        <div className={opened ? "max-md:hidden" : ""}>
          <ContextSummary list={list} />
        </div>
      )}
      {list && (
        <div className="grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)] lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-6">
          {/* The left column scrolls by itself, so that a long list never pushes the open file out of sight. */}
          <div className={`${opened ? "max-md:hidden" : ""} md:sticky md:top-14 md:max-h-[calc(100dvh-6rem)] md:self-start md:overflow-y-auto md:pr-1`}>
            <ContextFileList
              list={list}
              repositories={repositories}
              chosen={chosen}
              building={building}
              buildMessages={buildMessages}
              onChoose={choose}
              onBuild={(repository) => void build(repository)}
              guides={guides}
            />
          </div>
          <div ref={shownPart} className={`min-w-0 scroll-mt-16 space-y-4 ${opened ? "" : "max-md:hidden"}`}>
            <Button className="md:hidden" dense variant="quiet" icon={<ArrowLeft size={14} aria-hidden="true" />} onClick={() => setOpened(false)}>
              {CONTEXT_WORDS.allFiles}
            </Button>
            {chosen.kind === "guide" &&
              (openGuide ? (
                <GuideView
                  guide={openGuide}
                  text={guide?.id === openGuide.id ? guide.text : null}
                  error={guide?.id === openGuide.id ? guide.error : null}
                  onOpen={() => store.showItem(group.id, openGuide.id)}
                />
              ) : (
                <EmptyNote>{CONTEXT_WORDS.guideGone}</EmptyNote>
              ))}
            {chosen.kind === "proposals" && (
              <ProposalsView
                proposals={proposals}
                files={list.files}
                details={details}
                settings={settings}
                settingsError={settingsError}
                settingPending={settingPending}
                busy={busy}
                errors={errors}
                onSetting={(on) => void setting(on)}
                onApprove={(proposal, text) => void decide(proposal, "approve", text)}
                onRefuse={(proposal) => void decide(proposal, "refuse")}
              />
            )}
            {chosen.kind === "sees" && (
              <ContextCenterSees
                agents={agents}
                files={{
                  project: list.files.find((each) => each.kind === "project")?.characters ?? 0,
                  memory: list.files.find((each) => each.kind === "memory")?.characters ?? 0,
                }}
              />
            )}
            {chosen.kind === "file" && file && draft && (
              <>
                <FileEditorView
                  file={file}
                  draft={draft}
                  list={list}
                  saving={saving}
                  error={saveError}
                  saved={saved}
                  changedElsewhere={changedElsewhere}
                  mode={mode}
                  onMode={setMode}
                  onDraft={(next) => {
                    setDraft(next);
                    setSaved(false);
                  }}
                  onSave={() => void save()}
                  onUndo={() => {
                    delete kept.current[file.id];
                    setDraft(draftOf(file));
                    setSaveError(null);
                  }}
                  onOpenNew={() => void openFile(file.id)}
                />
                <VersionList key={file.id} versions={versions} open={openVersion} onOpen={setOpenVersion} />
              </>
            )}
            {chosen.kind === "file" && !file && saveError && <EmptyNote>{saveError}</EmptyNote>}
          </div>
        </div>
      )}
    </div>
  );
}
