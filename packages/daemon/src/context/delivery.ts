import path from "node:path";
import { DEFAULT_WORKFLOWS, WORKFLOW_NAMES, itemsText, namedBaseBranch, repositoryBranches, type ContextItem, type WorkflowName } from "@catervas/core";
import { listAgentFolder, readAgentTextIfSafe, removeAgentPlace, writeAgentFile } from "@catervas/core/agent-files";
import { fitScores } from "../relevance.js";
import { placeLines } from "./codemap/places.js";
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

/**
 * The most characters of the lessons under the code maps, of those in the note of a run, of the start of one lesson
 * there, and how many lessons that fit the request come with their whole text, from which score (relevance.ts).
 */
export const LESSON_LIMITS = { characters: 3000, run: 900, each: 120, whole: 5, wholeFrom: 3 } as const;

/** A lesson that sits in a code map note: its area, and the item. */
export interface NoteLesson {
  repository: string;
  area: string;
  item: Pick<ContextItem, "text" | "date">;
}

/** A lesson on one line, with no mark that could close the note. */
const lessonLine = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/</g, "‹").replace(/>/g, "›").replace(/\s+/g, " ").trim();

/** A lesson's start on one line, cut at a word. */
function lessonStart(text: string): string {
  const line = lessonLine(text);
  if (line.length <= LESSON_LIMITS.each) return line;
  const cut = line.slice(0, LESSON_LIMITS.each - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LESSON_LIMITS.each - 30)).trimEnd()}…`;
}

/**
 * The lessons that sit in the code map notes: those that fit the request first, with their whole text, then the start
 * of the newest. A lesson in a note helps only an agent that opens the note, and nothing else says that it is there: on
 * 21 December 2026 four conversations repeated a fault whose lesson was in a note that none of them opened, and in 108
 * test runs of 30 December 2026 no agent opened a note, although the first message asked for it.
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
  const lines = ["Lessons of earlier work, those that fit this request first. One that ends with … is a start only: the note of its area has the whole text."];
  let used = lines[0]!.length;
  let whole = 0;
  let left = 0;
  for (const { lesson, score } of ordered) {
    const start = `- ${named(lesson.repository)}${lesson.area}: `;
    let line = `${start}${lessonStart(lesson.item.text)}`;
    if (score >= LESSON_LIMITS.wholeFrom && whole < LESSON_LIMITS.whole) {
      const full = `${start}${lessonLine(lesson.item.text)}`;
      // The others keep a third of the room, so that one long lesson does not hide them.
      if (used + full.length + 1 <= limit * 0.7) {
        line = full;
        whole += 1;
      }
    }
    if (used + line.length + 1 > limit) left += 1;
    else {
      lines.push(line);
      used += line.length + 1;
    }
  }
  if (left > 0) lines.push(`- and ${left} more in the notes`);
  return lines;
}

/** One repository's code map, as the note tells it: its index, and the lines of the files that fit the request. */
export interface NoteMap {
  repository: string | null;
  text: string;
  places?: readonly string[];
}

/** The commit and the areas of an index, in two short lines: agents do not open the notes, so their paths do not each need a line. */
function mapHead(map: NoteMap): string {
  const first = map.text.trim().split("\n")[0]!;
  const built = first.startsWith("Built from") ? `${first.replace(/ Read an area's note before you change its code\.$/, "")}\n` : "";
  const areas = [...map.text.matchAll(/^- ([^\s:]+): .*note ~\//gm)].map((match) => match[1]!);
  if (areas.length === 0) return map.text.trim();
  const folder = codemapNotePath(map.repository ?? "", "x").slice(0, -"x.md".length);
  return `${built}Notes on its areas, each AREA.md in ~/${folder}: ${areas.join(", ")}.`;
}

/** The code map as the note gives it: each repository with the files that fit the request, then the lessons of its notes, or "" when no index has text. */
export function codemapText(indexes: readonly NoteMap[], lessons: readonly NoteLesson[] = [], request = ""): string {
  const maps = indexes
    .filter((index) => index.text.trim() !== "")
    .sort((a, b) => (a.repository ?? "").localeCompare(b.repository ?? ""))
    .map((index) =>
      [
        `## ${index.repository ?? "Code map"}`,
        mapHead(index),
        ...(index.places && index.places.length > 0
          ? [["Files whose names fit this request, each with a test and files that use it. Start here, then search the code: the list is not complete.", ...index.places].join("\n")]
          : []),
      ].join("\n\n"),
    );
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
  const places = placeLines(context.codeGraphs(groupId), request);
  const indexes = filesOf(context, groupId, "codemap-index").map((index) => ({ repository: index.repository, text: index.text, places: places.get(index.repository ?? "") ?? [] }));
  return codemapText(indexes, noteLessons(context, groupId), request);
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

/**
 * The workflows that a person wrote or changed, for the note: each with its title, when to use it, and its file. One
 * that is still Catervas's own text is only a file in the folder: in 108 test runs of 30 December 2026 no agent opened
 * one, and the note already says what such a text asks for.
 */
export function workflowsForNote(context: ContextCenter, groupId: string): { title: string; description: string; file: string }[] {
  const own = (workflow: WorkflowName) => {
    const text = (context.byName(groupId, "workflow", workflow)?.text ?? "").trim();
    return text !== "" && text !== DEFAULT_WORKFLOWS[workflow].text.trim();
  };
  return WORKFLOW_NAMES.filter(own).map((workflow) => ({
    title: DEFAULT_WORKFLOWS[workflow].title,
    description: DEFAULT_WORKFLOWS[workflow].description.replace(/\s*\n\s*/g, " "),
    file: workflowFilePath(workflow),
  }));
}

/** Every file under a folder of the home folder, as paths from the home folder. A link counts as a file. */
function filesUnder(home: string, folder: string): string[] {
  return listAgentFolder(home, folder).flatMap((entry) => {
    const inside = path.posix.join(folder, entry.name);
    return entry.isDirectory() ? filesUnder(home, inside) : [inside];
  });
}

/**
 * Write the files that `wanted` names and remove the stale ones, and nothing else: no settings file of any program.
 * Answers the paths that changed. The agent can change its home folder, so nothing here goes through a link that
 * leads out of it.
 */
export function writeContextFolder(home: string, wanted: ContextHome): string[] {
  const changed: string[] = [];
  for (const file of wanted.write) {
    if (readAgentTextIfSafe(home, file.path) === file.content) continue;
    writeAgentFile(home, file.path, file.content);
    changed.push(file.path);
  }
  const kept = new Set(wanted.write.map((file) => file.path));
  const stale = [...wanted.remove, ...filesUnder(home, wanted.owned).filter((each) => !kept.has(each))];
  for (const each of stale) if (removeAgentPlace(home, each)) changed.push(each);
  return changed;
}
