/**
 * The Context center (spec "Context center: each project's context"): each
 * workspace's own context for its agents, in four kinds of files that Catervas keeps, with every version. The project
 * description, the code map indexes and the memory load on every call to the model, so together they stay within
 * one shared limit; the code map notes and the workflows load only when an agent opens them.
 *
 * Both hosts keep the files the same way: the installed version in the daemon's database
 * (packages/daemon/src/context/), the cloud in each workspace's own storage. The rules that decide what a save may
 * hold are here, so that both refuse the same saves.
 */

/** The kinds of context file. */
export const CONTEXT_KINDS = ["project", "codemap-index", "codemap-note", "workflow", "memory"] as const;
export type ContextKind = (typeof CONTEXT_KINDS)[number];

/** The kinds whose text loads on every call to the model, and so counts towards `CONTEXT_LIMITS.alwaysLoadedTotal`. */
export const ALWAYS_LOADED_KINDS: readonly ContextKind[] = ["project", "codemap-index", "memory"];

/** The kinds kept as a list of items: the memory, and the "Notes" part of each code map note. */
export const ITEM_LIST_KINDS: readonly ContextKind[] = ["memory", "codemap-note"];

/** The three default workflows, each a file of the kind `workflow` with this name. */
export const WORKFLOW_NAMES = ["fix-bug", "new-feature", "new-app"] as const;
export type WorkflowName = (typeof WORKFLOW_NAMES)[number];

/** The kinds of item, and of proposal. A proposal of any other kind is refused. */
export const CONTEXT_ITEM_KINDS = ["project-fact", "person-rule", "trap", "codemap"] as const;
export type ContextItemKind = (typeof CONTEXT_ITEM_KINDS)[number];

/** Which kinds of item each file takes. Files missing here take no proposals: the program writes the indexes, and the person the workflows. */
export const ITEM_KINDS_OF_FILE: Partial<Record<ContextKind, readonly ContextItemKind[]>> = {
  project: ["project-fact", "person-rule"],
  memory: ["person-rule", "trap"],
  "codemap-note": ["codemap", "trap"],
};

/** What a proposal does to one item, or to one section of the project description. */
export const CONTEXT_PROPOSAL_ACTIONS = ["add", "change", "remove"] as const;
export type ContextProposalAction = (typeof CONTEXT_PROPOSAL_ACTIONS)[number];

export const CONTEXT_PROPOSAL_STATES = ["waiting", "approved", "refused"] as const;
export type ContextProposalState = (typeof CONTEXT_PROPOSAL_STATES)[number];

/** The size limits, in characters (UTF-16 code units, as JavaScript counts a string's length). */
export const CONTEXT_LIMITS = {
  /** The limit of one file of each kind. */
  files: {
    project: 4000,
    "codemap-index": 4000,
    "codemap-note": 6000,
    workflow: 6000,
    // 6,000 since 22 December 2026: at 4,000 the memory was full after a week, and the shared limit still holds.
    memory: 6000,
  } satisfies Record<ContextKind, number>,
  /** The code map indexes of all the workspace's repositories together. */
  codemapIndexes: 4000,
  /** The text that loads on every call: the project description, the code map indexes and the memory, together. */
  alwaysLoadedTotal: 12000,
  /** One item of the memory or of a note's "Notes". */
  item: 1000,
  /** `context-cleanup` starts when a file, or the total, is within this share of its limit. */
  cleanupWithin: 0.1,
  /** A proposal that removes more than this share of a file's characters always waits for the person. */
  removalWaitsAbove: 0.2,
  /** Verify's failing lines given to the agent are cut at this many characters. */
  verifyFailure: 4000,
};
export type ContextLimits = typeof CONTEXT_LIMITS;

/** An item's id: `ctx_` and 8 characters. */
export const CONTEXT_ITEM_ID = /^ctx_[a-z0-9]{8}$/;

/** One item of the memory or of a code map note's "Notes". */
export interface ContextItem {
  id: string;
  text: string;
  kind: ContextItemKind;
  /** The day it was written, as year-month-day. */
  date: string;
  /** Who it came from: "person", "card kcard_…" or "job context-learn", for example. */
  source: string;
  /** What shows it holds: a test, a pull request or a run. Empty when the person wrote it. */
  evidence: string;
}

/** One context file of a workspace, as its newest version holds it. */
export interface ContextFile {
  id: string;
  workspace: string;
  kind: ContextKind;
  /** "project", "memory", the workflow's name, "index" for a code map index, or the area for a code map note. */
  name: string;
  /** The repository of a code map file, such as "ashaat-catervas/Catervas"; null for every other kind. */
  repository: string | null;
  /** The text the agent reads. For the memory and a code map note it is made from `items` (and `structure`). */
  text: string;
  /** The "Structure" part of a code map note, which the program writes; null for every other kind. */
  structure: string | null;
  /** The items of the memory or of a code map note; null for every other kind. */
  items: ContextItem[] | null;
  /** The number of the newest version, from 1. */
  version: number;
  /** The commit of the base branch that a code map file describes; null when none. */
  describesCommit: string | null;
  /** True for a code map note whose folder changed after `describesCommit`. */
  old: boolean;
  updatedAt: number;
  updatedBy: string;
}

/** One saved version of a context file. */
export interface ContextVersion {
  fileId: string;
  version: number;
  text: string;
  structure: string | null;
  items: ContextItem[] | null;
  savedAt: number;
  /** The person's name, or "Catervas" for what Catervas wrote itself. */
  savedBy: string;
  /** The proposal this version applied, when it came from one. */
  proposalId: string | null;
}

/** A change an agent or a job proposes to one item or one section, which waits for the person. */
export interface ContextProposal {
  id: string;
  workspace: string;
  fileId: string;
  action: ContextProposalAction;
  /** The item's id, or the section's heading, for `change` and `remove`; null for `add`. */
  item: string | null;
  /** The new text, for `add` and `change`; empty for `remove`. */
  text: string;
  reason: string;
  evidence: string;
  kind: ContextItemKind;
  /** The conversation that proposed it, or null for a job. */
  conversation: string | null;
  /** Who proposed it, in the item's `source` form. */
  source: string;
  state: ContextProposalState;
  createdAt: number;
  decidedAt: number | null;
  decidedBy: string | null;
  /** The version of the file the approval made. */
  appliedVersion: number | null;
}

/** The size of a workspace's context against its limits, which the list of files carries. */
export interface ContextSizes {
  alwaysLoaded: { characters: number; limit: number };
  codemapIndexes: { characters: number; limit: number };
}

// Text made from items.

/** One item as a line of the text the agent reads, with its id so that a proposal can name it. */
export function itemLine(item: ContextItem): string {
  const [first, ...rest] = item.text.trim().split("\n");
  return [`- [${item.id} · ${item.kind} · ${item.date}] ${first}`, ...rest.map((line) => `  ${line}`)].join("\n");
}

/** The text of the memory, or of a note's "Notes": one line for each item. */
export function itemsText(items: readonly ContextItem[]): string {
  return items.map(itemLine).join("\n");
}

/** The whole text of a code map note: the program's "Structure", then the items of "Notes". */
export function noteText(structure: string, items: readonly ContextItem[]): string {
  const parts: string[] = [];
  if (structure.trim()) parts.push(`## Structure\n\n${structure.trim()}`);
  if (items.length > 0) parts.push(`## Notes\n\n${itemsText(items)}`);
  return parts.join("\n\n");
}

/** The text of a file of a list kind, from its parts. */
export function listFileText(kind: ContextKind, structure: string | null, items: readonly ContextItem[]): string {
  return kind === "codemap-note" ? noteText(structure ?? "", items) : itemsText(items);
}

// Sections of the project description.

/** One part of the project description under one heading. The text before the first heading has the heading "". */
export interface ContextSection {
  heading: string;
  /** The section's text, from its heading line to the next heading. */
  text: string;
}


/**
 * The level and the words of a line that is a Markdown heading, or null. It takes the marks at the end away in steps
 * and not with one pattern: that pattern tried each space of a long line again for each other one, and took hours.
 */
export function markdownHeading(line: string): { level: number; text: string } | null {
  const marks = /^(#{1,6})\s+(?=\S)/.exec(line);
  if (!marks) return null;
  const words = line.slice(marks[0].length).trimEnd();
  const text = words.replace(/(?<!#)#+$/, "").trimEnd();
  // "# #" is a heading whose only word is the mark itself.
  return { level: marks[1]!.length, text: text === "" ? words : text };
}

/** The heading's words of a line that is a Markdown heading, or null. */
export function headingOf(line: string): string | null {
  return markdownHeading(line)?.text ?? null;
}

/** The project description divided into its sections by their headings, in order. Headings inside code blocks are not headings. */
export function projectSections(text: string): ContextSection[] {
  const sections: ContextSection[] = [];
  let current: { heading: string; lines: string[] } = { heading: "", lines: [] };
  let inCode = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    const heading = inCode ? null : headingOf(line);
    if (heading !== null) {
      if (current.heading !== "" || current.lines.some((each) => each.trim())) sections.push({ heading: current.heading, text: current.lines.join("\n").trim() });
      current = { heading, lines: [line] };
    } else current.lines.push(line);
  }
  if (current.heading !== "" || current.lines.some((each) => each.trim())) sections.push({ heading: current.heading, text: current.lines.join("\n").trim() });
  return sections;
}

/** The project description made again from its sections. */
export function sectionsText(sections: readonly ContextSection[]): string {
  return sections.map((section) => section.text).join("\n\n");
}

// Sizes.

/** A file as the size check needs it. */
export interface SizedFile {
  id: string;
  kind: ContextKind;
  text: string;
}

/** The characters of the text that loads on every call, and of the code map indexes, in these files. */
export function contextSizes(files: readonly SizedFile[], limits: ContextLimits = CONTEXT_LIMITS): ContextSizes {
  const sum = (kinds: readonly ContextKind[]) => files.filter((file) => kinds.includes(file.kind)).reduce((total, file) => total + file.text.length, 0);
  return {
    alwaysLoaded: { characters: sum(ALWAYS_LOADED_KINDS), limit: limits.alwaysLoadedTotal },
    codemapIndexes: { characters: sum(["codemap-index"]), limit: limits.codemapIndexes },
  };
}

const KIND_NAMES: Record<ContextKind, string> = {
  project: "The project description",
  "codemap-index": "A code map index",
  "codemap-note": "A code map note",
  workflow: "A workflow",
  memory: "The memory",
};

const number = (value: number) => value.toLocaleString("en-US");

/**
 * Why saving `text` into the file `saving` would break a limit, in a sentence for the person, or null when it fits.
 * `files` are all the workspace's files as they are now; the one being saved is replaced by the new text, or added
 * when it is new.
 */
export function contextSizeRefusal(files: readonly SizedFile[], saving: SizedFile, limits: ContextLimits = CONTEXT_LIMITS): string | null {
  const limit = limits.files[saving.kind];
  if (saving.text.length > limit) {
    return `${KIND_NAMES[saving.kind]} can hold at most ${number(limit)} characters, and this text has ${number(saving.text.length)}. Make it shorter and save again.`;
  }
  const after = [...files.filter((file) => file.id !== saving.id), saving];
  const sizes = contextSizes(after, limits);
  if (saving.kind === "codemap-index" && sizes.codemapIndexes.characters > limits.codemapIndexes) {
    return `The code map indexes of all repositories can hold at most ${number(limits.codemapIndexes)} characters together, and this change makes them ${number(sizes.codemapIndexes.characters)}.`;
  }
  if (ALWAYS_LOADED_KINDS.includes(saving.kind) && sizes.alwaysLoaded.characters > limits.alwaysLoadedTotal) {
    return (
      `The project description, the code map indexes and the memory load on every call to the model, and together they can hold at most ` +
      `${number(limits.alwaysLoadedTotal)} characters. This change makes them ${number(sizes.alwaysLoaded.characters)}. Make one of them shorter first.`
    );
  }
  return null;
}

// The default workflows.

export interface ContextWorkflow {
  /** The workflow's name as the Context center shows it. */
  title: string;
  /** One sentence on when an agent uses it. */
  description: string;
  /** The steps, in Markdown. */
  text: string;
}

const FIRST_STEPS = [
  "1. Record the request with `add_request`, with `code` true. Read the project description and the lessons in the first message of the conversation, then the code map note of each area that the work touches.",
  "2. Make a new worktree with a new branch from the base branch. Never work in a copy that another conversation uses.",
];
const LAST_STEPS = (from: number) => [
  `${from}. Commit with a message that describes the work.`,
  `${from + 1}. Open a pull request against the base branch. Say in it what you ran, what that showed and what you did not check.`,
  `${from + 2}. Wait for the project's checks and correct what fails. After three failed tries for the same fault, stop and ask the person.`,
  `${from + 3}. Propose what the next conversation must know with \`propose_context_change\`: one item at a time, each with its evidence. Start each item with the fault or the rule itself, because its first words are what later conversations see first.`,
  `${from + 4}. Settle the request with \`settle_request\`, with the link of the pull request.`,
];

/**
 * The workflows a new workspace starts with, for work in threads. The person can change each one in the Context
 * center. When one of these texts changes, add the hash of the text before to EARLIER_WORKFLOWS (context-center.ts),
 * so that a workspace whose person never changed it gets the new one.
 */
export const DEFAULT_WORKFLOWS: Record<WorkflowName, ContextWorkflow> = {
  "fix-bug": {
    title: "Fix a bug",
    description: "Use when you fix a bug: reproduce it with a failing test first, then fix it.",
    text: [
      "# Fix a bug",
      "",
      ...FIRST_STEPS,
      "3. Reproduce the bug, and write a test that fails because of it.",
      "4. Find the cause, and say it in one sentence, before you change code.",
      "5. Fix the cause. Run the new test and the tests of the areas you changed, in the way that the project description allows.",
      "6. If the bug shows on a screen, open it in a browser, try it as a person does and save screenshots as evidence.",
      ...LAST_STEPS(7),
    ].join("\n"),
  },
  "new-feature": {
    title: "Build a feature",
    description: "Use when you build a feature or change how the product works.",
    text: [
      "# Build a feature",
      "",
      ...FIRST_STEPS,
      "3. Write down how the finished feature is checked, one line for each check, before you build.",
      "4. Build the feature, one check at a time, each with a test.",
      "5. Run the tests of the areas you changed, in the way that the project description allows.",
      "6. If the feature has a screen, open it in a browser, try it as a person does and save screenshots as evidence.",
      ...LAST_STEPS(7),
    ].join("\n"),
  },
  "new-app": {
    title: "Build a new application",
    description: "Use when you build a new application from an approved spec.",
    text: [
      "# Build a new application",
      "",
      "1. Start only from an approved spec. If there is none, ask the person for one first.",
      "2. Write the plan as a guide with `create_guide`: each part, how it hands work to the next, and how each part is checked.",
      "3. Make the repository, or a new worktree from the base branch. Propose a project description that names the repository, its base branch and the command that checks it.",
      "4. Record one request for each part with `add_request`, and build the parts one at a time with the workflow \"Build a feature\".",
      "5. For each part with a screen, open it in a browser, try it as a person does and save screenshots as evidence.",
      ...LAST_STEPS(6),
    ].join("\n"),
  },
};

// Clean-up.

/** A file that `context-cleanup` cleans, and why: the file is near its own limit, or the total near the shared one. */
export interface CleanupNeed {
  id: string;
  kind: ContextKind;
  characters: number;
  limit: number;
  why: "file" | "total";
}

/**
 * The files `context-cleanup` must clean now, or none. A file is cleaned when it is within `cleanupWithin` of its own
 * limit. When the text that loads on every call is within `cleanupWithin` of the shared limit, each such file that
 * takes proposals and holds text is cleaned too. Only files that take proposals count: the program writes the code
 * map indexes, and the person the workflows.
 */
export function cleanupNeeds(files: readonly SizedFile[], limits: ContextLimits = CONTEXT_LIMITS): CleanupNeed[] {
  const near = (characters: number, limit: number) => characters >= limit * (1 - limits.cleanupWithin);
  const total = contextSizes(files, limits).alwaysLoaded;
  const totalNear = near(total.characters, total.limit);
  const needs: CleanupNeed[] = [];
  for (const file of files) {
    if (!ITEM_KINDS_OF_FILE[file.kind] || file.text.length === 0) continue;
    const limit = limits.files[file.kind];
    if (near(file.text.length, limit)) needs.push({ id: file.id, kind: file.kind, characters: file.text.length, limit, why: "file" });
    else if (totalNear && ALWAYS_LOADED_KINDS.includes(file.kind)) needs.push({ id: file.id, kind: file.kind, characters: file.text.length, limit, why: "total" });
  }
  return needs;
}

/** The base branch when the project description names none. */
export const DEFAULT_BASE_BRANCH = "main";

/** A branch name that is safe to write into a skill: letters, digits, dot, dash, underscore and slash, never "..". */
function safeBranch(name: string | undefined): string | null {
  if (!name) return null;
  const branch = name.replace(/^`+|(?<!`)`+$/g, "").replace(/(?<![.,;:])[.,;:]+$/, "");
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(branch)) return null;
  if (branch.includes("..") || branch.includes("//") || branch.endsWith("/") || branch.endsWith(".lock")) return null;
  return branch;
}

/** "owner/name" between backticks or on its own, as a line of the project description names a repository. */
const REPOSITORY = /(?:^|[\s`(])([A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*)(?=[`\s),.:;]|$)/;

/**
 * The base branch of each repository that the project description names with its own, such as
 * "- `catervas/shop`, base branch `development`: the shop." The repository comes first on the line.
 */
export function repositoryBranches(project: string): { repository: string; branch: string }[] {
  const found: { repository: string; branch: string }[] = [];
  for (const line of project.split("\n")) {
    const at = line.search(/\bbase branch\b/i);
    if (at < 0) continue;
    const repository = REPOSITORY.exec(line.slice(0, at))?.[1];
    const branch = safeBranch(/\bbase branch\b\s*(?:is\b|:)?\s*(`[^`\n]+`)/i.exec(line)?.[1] ?? /\bbase branch\b\s*(?:is\b|:)\s*([^\s`]+)/i.exec(line)?.[1]);
    if (repository && branch && !found.some((each) => each.repository.toLowerCase() === repository.toLowerCase())) found.push({ repository, branch });
  }
  return found;
}

/**
 * The base branch that the project description names, or null when it names none. The description is free text, so
 * three forms are read, the first that gives a safe name winning:
 *
 * - For one `repository`: a line that names it with its own base branch (repositoryBranches).
 * - A section whose heading says "base branch": the first name in backticks in it, or else the first word of its
 *   first line.
 * - A line such as "Base branch: `develop`" or "The base branch is develop.", anywhere in the description. With a
 *   `repository`, a line that names another repository does not count.
 */
export function namedBaseBranch(project: string, repository?: string): string | null {
  if (repository !== undefined) {
    const named = repositoryBranches(project).find((each) => each.repository.toLowerCase() === repository.toLowerCase());
    if (named) return named.branch;
  }
  for (const section of projectSections(project)) {
    if (!/\bbase branch\b/i.test(section.heading)) continue;
    const body = section.text.split("\n").slice(1).join("\n");
    // A section that gives each repository its own branch says nothing about one that it leaves out.
    if (repository !== undefined && repositoryBranches(body).length > 0) continue;
    const quoted = safeBranch(/`([^`\n]+)`/.exec(body)?.[1]);
    if (quoted) return quoted;
    const firstLine = body.split("\n").find((line) => line.trim() !== "");
    const word = safeBranch(firstLine?.trim().replace(/^[-*+]\s+/, "").split(/\s+/)[0]);
    if (word) return word;
  }
  for (const line of project.split("\n")) {
    if (repository !== undefined && repositoryBranches(line).length > 0) continue;
    const found = /\bbase branch\b[^\n`]*?(?:\bis\b|:)\s*(`[^`\n]+`|[^\s`]+)/i.exec(line);
    const branch = safeBranch(found?.[1]);
    if (branch) return branch;
  }
  return null;
}

/** The base branch that the project description names (for `repository`, when given), or `DEFAULT_BASE_BRANCH`. */
export function baseBranchOf(project: string, repository?: string): string {
  return namedBaseBranch(project, repository) ?? DEFAULT_BASE_BRANCH;
}
