import fs from "node:fs";
import path from "node:path";
import { DEFAULT_WORKFLOWS, WORKFLOW_NAMES, itemsText, namedBaseBranch, repositoryBranches, type ContextItem, type WorkflowName } from "@catervas/core";
import { fitScores } from "../relevance.js";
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
 * What a workflow says about the base branch, from the project description: the branch of each repository it names, or
 * the one branch it names, or, when it names none, where to find it. Catervas never states a branch it does not know:
 * an agent that believes it opens its pull request against the wrong one.
 */
export function baseBranchWords(project: string): string {
  const own = repositoryBranches(project);
  if (own.length > 0) {
    const each = own.map(({ repository, branch }) => `\`${branch}\` for \`${repository}\``).join(", ");
    return `The base branch is ${each}. In the steps below, "the base branch" means the one of the repository you change.`;
  }
  const branch = namedBaseBranch(project);
  if (branch !== null) return `The base branch of this project is \`${branch}\`. In the steps below, "the base branch" means this branch.`;
  return 'The project description names no base branch. Use the one that the repository\'s own rules name, such as its CONTRIBUTING.md or AGENTS.md, or else its default branch. In the steps below, "the base branch" means that branch.';
}

/**
 * A workflow as plain Markdown: its title, when to use it, the base branch and the
 * person's steps, unchanged. It has no skill header, because the program reads it as a file the note names.
 */
export function workflowFileText(workflow: WorkflowName, text: string, project: string): string {
  const { title, description } = DEFAULT_WORKFLOWS[workflow];
  return [`# ${title}`, "", description.replace(/\s*\n\s*/g, " "), "", baseBranchWords(project), "", text.trim(), ""].join("\n");
}

/** The most characters of the lessons under the code maps, of those in the note of a run, and of one lesson there. */
export const LESSON_LIMITS = { characters: 2000, run: 900, each: 120 } as const;

/** A lesson that sits in a code map note: its area, and the item. */
export interface NoteLesson {
  repository: string;
  area: string;
  item: Pick<ContextItem, "text" | "date">;
}

/** A lesson's start on one line, cut at a word. */
function lessonStart(text: string): string {
  const line = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/</g, "‹").replace(/>/g, "›").replace(/\s+/g, " ").trim();
  if (line.length <= LESSON_LIMITS.each) return line;
  const cut = line.slice(0, LESSON_LIMITS.each - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LESSON_LIMITS.each - 30)).trimEnd()}…`;
}

/**
 * The lessons that sit in the code map notes, one line for each, those that fit the request first and then the
 * newest. A lesson in a note helps only an agent that opens the note, and nothing else says that it is there: on 21
 * December 2026 four conversations repeated a fault whose lesson was in a note that none of them opened.
 */
export function lessonLines(lessons: readonly NoteLesson[], request = "", limit: number = LESSON_LIMITS.characters): string[] {
  if (lessons.length === 0) return [];
  const scores = fitScores(request, lessons.map((lesson) => `${lesson.area} ${lesson.item.text}`));
  const ordered = lessons.map((lesson, at) => ({ lesson, at, score: scores[at]! })).sort((a, b) => b.score - a.score || b.lesson.item.date.localeCompare(a.lesson.item.date) || a.at - b.at);
  const repositories = [...new Set(lessons.map((lesson) => lesson.repository))];
  const short = (repository: string) => repository.slice(repository.lastIndexOf("/") + 1);
  // One repository needs no name, and the name without its owner is enough when no other has the same.
  const named = (repository: string) =>
    repositories.length === 1 ? "" : `${repositories.some((other) => other !== repository && short(other) === short(repository)) ? repository : short(repository)}/`;
  const lines = ["Lessons in the notes, each by its start (open the note of its area for the whole text):"];
  let used = lines[0]!.length;
  let left = 0;
  for (const { lesson } of ordered) {
    const line = `- ${named(lesson.repository)}${lesson.area}: ${lessonStart(lesson.item.text)}`;
    if (used + line.length + 1 > limit) left += 1;
    else {
      lines.push(line);
      used += line.length + 1;
    }
  }
  if (left > 0) lines.push(`- and ${left} more in the notes`);
  return lines;
}

/** The code map as the note gives it: the index of each repository under its name, then the lessons of its notes, or "" when no index has text. */
export function codemapText(indexes: { repository: string | null; text: string }[], lessons: readonly NoteLesson[] = [], request = ""): string {
  const maps = indexes
    .filter((index) => index.text.trim() !== "")
    .sort((a, b) => (a.repository ?? "").localeCompare(b.repository ?? ""))
    .map((index) => `## ${index.repository ?? "Code map"}\n\n${index.text.trim()}`);
  if (maps.length === 0) return "";
  return [...maps, lessonLines(lessons, request).join("\n")].filter(Boolean).join("\n\n");
}

/** The files of one kind in a workspace's Context center, each as its newest version holds it. */
const filesOf = (context: ContextCenter, groupId: string, kind: string) =>
  context
    .list(groupId)
    .files.filter((file) => file.kind === kind)
    .map((file) => context.read(groupId, file.id));

/** Every lesson that sits in a code map note of a workspace. */
export function noteLessons(context: ContextCenter, groupId: string): NoteLesson[] {
  return filesOf(context, groupId, "codemap-note").flatMap((note) => (note.items ?? []).map((item) => ({ repository: note.repository ?? "", area: note.name, item })));
}

/** The code map of a workspace as the note gives it, with the lessons of its notes. */
export function codemapForNote(context: ContextCenter, groupId: string, request = ""): string {
  return codemapText(filesOf(context, groupId, "codemap-index"), noteLessons(context, groupId), request);
}

/**
 * The code map notes as files, from the newest version of each; a note with no text is left out. A note marked old that
 * the index of its repository does not name is of an area that is gone: it is delivered only for its lessons.
 */
function noteFiles(context: ContextCenter, groupId: string, files: ReturnType<ContextCenter["list"]>["files"]): ContextHomeFile[] {
  const indexes = new Map(files.filter((file) => file.kind === "codemap-index").map((file) => [file.repository, context.read(groupId, file.id).text]));
  const gone = (note: { repository: string | null; name: string; old: boolean }) =>
    note.old && indexes.has(note.repository) && !indexes.get(note.repository)!.includes(`/${codemapNotePath(note.repository ?? "", note.name)}`);
  return files
    .filter((file) => file.kind === "codemap-note")
    .map((summary) => context.read(groupId, summary.id))
    .filter((note) => note.text.trim() !== "")
    .map((note) => (gone(note) ? { ...note, text: itemsText(note.items ?? []) } : note))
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
  const project = context.byName(groupId, "project", "project")?.text ?? "";
  for (const workflow of WORKFLOW_NAMES) {
    const text = context.byName(groupId, "workflow", workflow)?.text ?? "";
    if (text.trim() === "") remove.push(workflowFilePath(workflow));
    else write.push({ path: workflowFilePath(workflow), content: workflowFileText(workflow, text, project) });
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
