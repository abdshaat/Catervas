import { headingOf, ITEM_KINDS_OF_FILE, WORKFLOW_NAMES, type ContextFile, type ContextItemKind } from "@catervas/core";
import type { ContextCenter } from "./context-center.js";

/*
 * Where a lesson goes, whatever an agent calls the place. In the test runs of 30 December 2026 Catervas refused 64 %
 * of the lessons that agents proposed, most of them for a form: a folder in place of a note's name, a trap for the
 * project description, a fact without a heading. Few agents tried again, so the lessons were lost.
 *
 * So the name only has to point at the place. Catervas finds the note whose area holds the folder or file that the name
 * or the text gives, moves a lesson to the file that takes its kind, and tells the agent where it went. What a lesson
 * must have stays as it was: a kind that exists, its evidence and its size (ContextCenter.propose).
 */

/** The code map notes of a workspace, each with the folder of its area. */
interface Note {
  id: string;
  repository: string;
  area: string;
  folder: string;
}

function notesOf(center: ContextCenter, groupId: string): Note[] {
  const files = center.list(groupId).files;
  const folders = new Map<string, string>();
  for (const index of files.filter((file) => file.kind === "codemap-index")) {
    for (const [, area, folder] of center.read(groupId, index.id).text.matchAll(/^- ([^\s:]+): folder `([^`]*)`/gm)) {
      folders.set(`${index.repository ?? ""}\n${area}`, folder!.replace(/\/$/, ""));
    }
  }
  return files
    .filter((file) => file.kind === "codemap-note")
    .map((file) => ({ id: file.id, repository: file.repository ?? "", area: file.name, folder: folders.get(`${file.repository ?? ""}\n${file.name}`) ?? "" }));
}

/** The note of the deepest area that holds this path, or null when none does or two repositories do. */
function noteOfPath(notes: readonly Note[], path: string): Note | null {
  const inside = notes.filter((note) => note.folder !== "" && (path === note.folder || path.startsWith(`${note.folder}/`)));
  const deepest = Math.max(...inside.map((note) => note.folder.length));
  const found = inside.filter((note) => note.folder.length === deepest);
  return found.length === 1 ? found[0]! : null;
}

/** A name as an agent writes it, without the marks around it, such as "<span>project</span>" or "`litestar/di/`". */
function plainName(named: string): string {
  return named
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/[`"'\\]/g, "")
    .trim()
    .replace(/^.*?codemap\//, "")
    .replace(/^(?:\.?\/)+|\/+$/g, "")
    .replace(/\.md$/, "");
}

/** The note that a name means: its own name, or the area of the folder or file that the name gives. */
function noteOfName(notes: readonly Note[], name: string): Note | null {
  const exact = notes.filter((note) => `${note.repository}/${note.area}` === name);
  if (exact.length === 1) return exact[0]!;
  const areas = notes.filter((note) => note.area === name);
  if (areas.length === 1) return areas[0]!;
  // "owner/repository/path", "repository/path" and "repository/<area's name>", with that repository's notes only.
  for (const repository of new Set(notes.map((note) => note.repository))) {
    const own = notes.filter((note) => note.repository === repository);
    for (const start of [repository, repository.slice(repository.lastIndexOf("/") + 1)]) {
      const at = name.indexOf(`${start}/`);
      if (at !== 0 && name[at - 1] !== "/") continue;
      const rest = name.slice(at + start.length + 1);
      const found = own.find((note) => note.area === rest) ?? noteOfPath(own, rest);
      if (found) return found;
    }
  }
  // A folder of the code, or one behind a name that is not the repository's.
  const parts = name.split("/");
  for (let from = 0; from < parts.length; from++) {
    const found = noteOfPath(notes, parts.slice(from).join("/"));
    if (found) return found;
  }
  return null;
}

/** The note of the area that most of the paths in a text belong to. */
function noteOfText(notes: readonly Note[], text: string): Note | null {
  const counts = new Map<Note, number>();
  for (const [path] of text.matchAll(/[\w@.-]+(?:\/[\w@.-]+)+/g)) {
    const note = noteOfPath(notes, path.replace(/\.$/, ""));
    if (note) counts.set(note, (counts.get(note) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** An item is one paragraph with no heading, so the lines of a longer text become one. */
function asItem(text: string): string {
  return text
    .trim()
    .replace(/^#{1,6}\s+(.+?)[ \t]*$/gm, (_, heading: string) => (/[.:!?]$/.test(heading) ? heading : `${heading}:`))
    .replace(/\n\s*\n/g, "\n")
    .replace(/^[-*]\s+(?=\S)/, "")
    .trim();
}

/** A section of the project description starts with its heading: the first words of a text that has none. */
function asSection(text: string): string {
  const first = text.trim().split("\n")[0]!;
  if (headingOf(first) !== null) return text.trim();
  const sentence = first.replace(/[`*]/g, "").split(/(?<=[a-z0-9)])[.:;!?](?:\s|$)/)[0]!.trim();
  const words = sentence.split(/\s+/);
  return `## ${words.slice(0, 9).join(" ")}${words.length > 9 ? "…" : ""}\n\n${text.trim()}`;
}

/** Where a proposal goes, what it says there, and a sentence for the agent when that is not what the agent named. */
export interface LessonPlace {
  file: ContextFile;
  kind: string;
  text: string;
  moved: string | null;
}

/** Find the place of a proposal, or null when the name is of a file that takes none, such as a workflow. */
export function lessonPlace(center: ContextCenter, groupId: string, given: { file: string; action: string; item: string | null; kind: string; text: string }): LessonPlace | null {
  const name = plainName(given.file);
  const word = name.toLowerCase();
  if (name.startsWith("ctxf_") || /^workflows?(?:\/|$)/.test(word) || (WORKFLOW_NAMES as readonly string[]).includes(word)) return null;
  const project = () => center.byName(groupId, "project", "project")!;
  const memory = () => center.byName(groupId, "memory", "memory")!;
  const notes = notesOf(center, groupId);
  const read = (note: Note) => center.read(groupId, note.id);

  // An item to change or remove is found by its id, whatever file the agent named, and it keeps a kind of its file.
  if (given.action !== "add") {
    const item = given.item?.trim() ?? "";
    const holder = item.startsWith("ctx_") ? center.list(groupId).files.find((file) => center.itemKind(groupId, file.id, item) !== null) : undefined;
    if (holder) {
      const allowed = ITEM_KINDS_OF_FILE[holder.kind] ?? [];
      const kind = allowed.includes(given.kind as ContextItemKind) ? given.kind : center.itemKind(groupId, holder.id, item)!;
      return { file: center.read(groupId, holder.id), kind, text: asItem(given.text), moved: null };
    }
  }

  const isProject = /^(?:the )?project(?:[ _-]?(?:description|facts?|context))?$/.test(word);
  const isMemory = /^(?:the )?(?:memory|memories|lessons?|traps?)$/.test(word);
  const named = isProject || isMemory ? null : noteOfName(notes, name);
  let file = isProject ? project() : isMemory ? memory() : named ? read(named) : null;
  const found = file !== null;
  let kind = given.kind;
  if (file === null) {
    const note = noteOfText(notes, given.text);
    file = kind === "person-rule" || !note ? memory() : read(note);
  }

  // Only a new item moves for its kind: a section to change is in the project description or nowhere.
  if (given.action === "add") {
    const near = () => named ?? noteOfText(notes, given.text);
    if (file.kind === "project" && (kind === "trap" || kind === "codemap")) {
      const note = near();
      file = note ? read(note) : memory();
      if (!note) kind = "trap";
    } else if (file.kind === "project" && kind === "project-fact" && !given.text.split("\n").some((line) => headingOf(line) !== null)) {
      const note = near();
      if (note) [file, kind] = [read(note), "codemap"];
    } else if (file.kind === "codemap-note" && kind === "project-fact") kind = "codemap";
    else if (file.kind === "codemap-note" && kind === "person-rule") file = memory();
    else if (file.kind === "memory" && (kind === "project-fact" || kind === "codemap")) {
      const note = noteOfText(notes, given.text);
      if (note) [file, kind] = [read(note), "codemap"];
      else kind = "trap";
    }
  }

  const place = file.kind === "project" ? "the project description" : file.kind === "memory" ? "the memory" : `the code map note ${file.repository}/${file.name}`;
  const wanted = isProject ? "project" : isMemory ? "memory" : "codemap-note";
  const text = given.action === "remove" ? given.text : file.kind === "project" ? (given.action === "add" ? asSection(given.text) : given.text) : asItem(given.text);
  const moved = !found || file.kind !== wanted ? `Catervas put it in ${place}, the file that takes such a lesson.` : null;
  return { file, kind, text, moved };
}
