import fs from "node:fs";
import path from "node:path";
import { DEFAULT_WORKFLOWS, WORKFLOW_NAMES, baseBranchOf, type WorkflowName } from "@catervas/core";
import type { ContextCenter } from "./context-center.js";

/*
 * Delivery of a workspace's context to its agents. Every agent gets the project description, the memory, the code map
 * index and the list of workflows in the note on the first message of each conversation (workspace-context.ts), and
 * the files that the note names: the code map notes and the workflows, all under `~/.catervas/context/`
 * (`contextFolderFiles`, written by `writeContextFolder`). It is context only, so Catervas writes nothing in the
 * program's own folders, settings or skills (owner, 20 December 2026).
 *
 * Catervas owns that folder: a note or a workflow that left the store, or that the person emptied, leaves the folder.
 */

/** The folder that Catervas owns in the home folder of an agent, and its folders of code map notes and workflows. */
export const CONTEXT_FOLDER = {
  root: ".catervas/context",
  notes: ".catervas/context/codemap",
  workflows: ".catervas/context/workflows",
} as const;

/** One file to write, from the agent's home folder. */
export interface ContextHomeFile {
  path: string;
  content: string;
}

/** What the agent's home folder must hold: files to write, files to remove, and the notes folder to keep to `write`. */
export interface ContextHome {
  write: ContextHomeFile[];
  /** Files to remove when present, because the store holds no text for them. */
  remove: string[];
  /** The folder Catervas owns: every file under it that `write` does not name is removed. */
  owned: string;
}

/** One part of a path made safe: letters, digits, dot, dash and underscore, never "." or "..". */
function safePart(part: string): string {
  const safe = part.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^\.+/, "");
  return safe === "" ? "-" : safe;
}

/**
 * The path of a code map note from the agent's home folder: `.catervas/context/codemap/<repository>/<area>.md`. A
 * repository such as "owner/name" makes two folders. Each part is made safe, so that no name leads out of the folder.
 * The code map index names each note by this path, with `~/` before it.
 */
export function codemapNotePath(repository: string, area: string): string {
  const folders = repository.split("/").filter((part) => part !== "").map(safePart);
  return [CONTEXT_FOLDER.notes, ...(folders.length > 0 ? folders : ["-"]), `${safePart(area)}.md`].join("/");
}

/** The path of a workflow from the agent's home folder: `.catervas/context/workflows/<workflow>.md`. */
export function workflowFilePath(workflow: WorkflowName): string {
  return `${CONTEXT_FOLDER.workflows}/${workflow}.md`;
}

/**
 * A workflow as plain Markdown: its title, when to use it, the base branch and the
 * person's steps, unchanged. It has no skill header, because the program reads it as a file the note names.
 */
export function workflowFileText(workflow: WorkflowName, text: string, baseBranch: string): string {
  const { title, description } = DEFAULT_WORKFLOWS[workflow];
  return [
    `# ${title}`,
    "",
    description.replace(/\s*\n\s*/g, " "),
    "",
    `The base branch of this project is \`${baseBranch}\`. In the steps below, "the base branch" means this branch.`,
    "",
    text.trim(),
    "",
  ].join("\n");
}

/** The code map as the note gives it: the index of each repository under its name, or "" when no index has text. */
export function codemapText(indexes: { repository: string | null; text: string }[]): string {
  return indexes
    .filter((index) => index.text.trim() !== "")
    .sort((a, b) => (a.repository ?? "").localeCompare(b.repository ?? ""))
    .map((index) => `## ${index.repository ?? "Code map"}\n\n${index.text.trim()}`)
    .join("\n\n");
}

/** The code map notes as files, from the newest version of each; a note with no text is left out. */
function noteFiles(context: ContextCenter, groupId: string, files: ReturnType<ContextCenter["list"]>["files"]): ContextHomeFile[] {
  return files
    .filter((file) => file.kind === "codemap-note")
    .map((summary) => context.read(groupId, summary.id))
    .filter((note) => note.text.trim() !== "")
    .map((note) => ({ path: codemapNotePath(note.repository ?? "", note.name), content: `${note.text.trimEnd()}\n` }));
}

/**
 * What the home folder of an agent must hold: the code map notes and the three workflows, all
 * under `.catervas/context/`, which Catervas owns, so that a note or a workflow that left the store leaves the folder.
 */
export function contextFolderFiles(context: ContextCenter, groupId: string): ContextHome {
  const write = noteFiles(context, groupId, context.list(groupId).files);
  const remove: string[] = [];
  const baseBranch = baseBranchOf(context.byName(groupId, "project", "project")?.text ?? "");
  for (const workflow of WORKFLOW_NAMES) {
    const text = context.byName(groupId, "workflow", workflow)?.text ?? "";
    if (text.trim() === "") remove.push(workflowFilePath(workflow));
    else write.push({ path: workflowFilePath(workflow), content: workflowFileText(workflow, text, baseBranch) });
  }
  return { write, remove, owned: CONTEXT_FOLDER.root };
}

/** The workflows that have text, for the note: each with its title, when to use it, and its file. */
export function workflowsForNote(context: ContextCenter, groupId: string): { title: string; description: string; file: string }[] {
  return WORKFLOW_NAMES.filter((workflow) => (context.byName(groupId, "workflow", workflow)?.text ?? "").trim() !== "").map((workflow) => ({
    title: DEFAULT_WORKFLOWS[workflow].title,
    description: DEFAULT_WORKFLOWS[workflow].description.replace(/\s*\n\s*/g, " "),
    file: workflowFilePath(workflow),
  }));
}

/** Read a file of the home folder, or null when it is not there. */
function readOrNull(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** Every file under a folder, as paths from `base`. */
function filesUnder(folder: string, base: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return filesUnder(full, base);
    return [path.relative(base, full).split(path.sep).join("/")];
  });
}

/**
 * Write the files that `wanted` names and remove the stale ones, and nothing else: no settings file of any program.
 * Answers the paths that changed.
 */
export function writeContextFolder(home: string, wanted: ContextHome): string[] {
  const changed: string[] = [];
  for (const file of wanted.write) {
    const where = path.join(home, file.path);
    if (readOrNull(where) === file.content) continue;
    fs.mkdirSync(path.dirname(where), { recursive: true });
    fs.writeFileSync(where, file.content);
    changed.push(file.path);
  }
  const kept = new Set(wanted.write.map((file) => file.path));
  const stale = [...wanted.remove, ...filesUnder(path.join(home, wanted.owned), home).filter((each) => !kept.has(each))];
  for (const each of stale) {
    const where = path.join(home, each);
    if (!fs.existsSync(where)) continue;
    fs.rmSync(where, { force: true });
    changed.push(each);
  }
  return changed;
}
