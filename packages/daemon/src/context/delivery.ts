import fs from "node:fs";
import path from "node:path";
import { DEFAULT_WORKFLOWS, WORKFLOW_NAMES, baseBranchOf, workflowSkill, workflowSkillName, type WorkflowName } from "@catervas/core";
import type { ContextCenter } from "./context-center.js";

/*
 * Delivery of a workspace's context files to Cato (epic kcard_00f632befa, spec "Delivery to Cato"). Before each
 * conversation of a Cato agent, Catervas writes the newest version of each file into the agent's home folder:
 *
 * - `~/.goose/config/PROJECT.md`, `MEMORY.md` and `CODEMAP.md` (the code map indexes of every repository). Goose reads
 *   each file that CONTEXT_FILE_NAMES names from its settings folder before every call to the model, so a change
 *   reaches a running conversation at its next step.
 * - `~/.catervas/context/codemap/<repository>/<area>.md` for each code map note, which Cato opens with its own file
 *   tools. Catervas owns this folder: a note that left the store leaves the folder.
 * - `~/.goose/config/prompts/compaction_summary.md`, the layout of Goose's summary of a shortened conversation, which
 *   tells Cato to read its context again.
 * - `~/.agents/skills/catervas-<workflow>/SKILL.md` for each workflow (fix-bug, new-feature, new-app), which Goose
 *   lists by name and description and Cato opens when its task fits. The folder also holds other skills, so only
 *   these three files are written or removed there.
 *
 * A file whose text is empty is not written, and a copy of it from an earlier start is removed, so that Cato never
 * reads a context the person emptied. `writeContextHome` writes what `contextHomeFiles` answers.
 *
 * Every other program, such as Claude Code or Codex (owner, 20 December 2026), gets the project description, the
 * memory, the code map index and the list of workflows in the note on the first message of each conversation
 * (workspace-context.ts), and only the files that the note names: the code map notes and the workflows, all under
 * `~/.catervas/context/` (`contextFolderFiles`, written by `writeContextFolder`). The owner's two conditions: no file
 * named after Goose, and context only, so Catervas writes nothing in the program's own folders, settings or skills.
 */

/** Where each file goes, from the agent's home folder. */
export const CONTEXT_HOME = {
  project: ".goose/config/PROJECT.md",
  memory: ".goose/config/MEMORY.md",
  codemap: ".goose/config/CODEMAP.md",
  notes: ".catervas/context/codemap",
  compaction: ".goose/config/prompts/compaction_summary.md",
  /** Goose's folder of skills in the home folder (`~/.agents/skills`); each workflow is one skill in it. */
  skills: ".agents/skills",
  /** Goose's own settings file, in which Catervas turns the memory extension off. */
  gooseSettings: ".goose/config/config.yaml",
} as const;

/**
 * The title at the top of each file that loads on every call. Goose joins the instruction files with no name between
 * them (real goose-acp 1.62.0, 14 December 2026), so the title tells Cato which text is which.
 */
export const CONTEXT_TITLES = {
  project: "Project description (PROJECT.md)",
  memory: "Memory (MEMORY.md): lasting rules and lessons of this project",
  codemap: "Code map (CODEMAP.md): open an area's note at the path its line gives",
} as const;

/** The folder that Catervas owns in the home folder of an agent that is not on Cato, and its folder of workflows. */
export const CONTEXT_FOLDER = {
  root: ".catervas/context",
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
  return [CONTEXT_HOME.notes, ...(folders.length > 0 ? folders : ["-"]), `${safePart(area)}.md`].join("/");
}

/** The path of a workflow's skill from the agent's home folder: `.agents/skills/catervas-<workflow>/SKILL.md`. */
export function workflowSkillPath(workflow: WorkflowName): string {
  return `${CONTEXT_HOME.skills}/${workflowSkillName(workflow)}/SKILL.md`;
}

/** The path of a workflow for a program that is not Cato: `.catervas/context/workflows/<workflow>.md`. */
export function workflowFilePath(workflow: WorkflowName): string {
  return `${CONTEXT_FOLDER.workflows}/${workflow}.md`;
}

/**
 * A workflow as plain Markdown for a program that is not Cato: its title, when to use it, the base branch and the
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

/**
 * The layout of Goose's summary when a long conversation is shortened (Goose 1.62.0 reads it from
 * `prompts/compaction_summary.md` in its settings folder). The names between braces are the parts of Goose's own
 * summary. Catervas's words come first: the instruction files stay in Cato's context after the shortening, but Cato
 * reads them again, and the card's handover, before it goes on.
 */
export const COMPACTION_SUMMARY = `# Summary of the conversation so far

The earlier part of this conversation was shortened. Before you go on:

1. Read your project description (PROJECT.md), your memory (MEMORY.md) and the code map (CODEMAP.md) in your instructions again.
2. Open again the code map notes of the areas that your work touches.
3. If a board card opened this conversation, read its handover and its acceptance checks again.

{% if user_intent %}
## What the person asked for
{% for item in user_intent %}
- {{ item }}
{% endfor %}

{% endif %}
{% if technical_concepts %}
## Ideas and terms
{% for item in technical_concepts %}
- {{ item }}
{% endfor %}

{% endif %}
{% if files %}
## Files
{% for file in files %}
{% if file.path %}
### {{ file.path }}
{% endif %}
{{ file.summary }}
{% if file.key_code %}
{{ file.key_code | code_fence }}
{% endif %}

{% endfor %}
{% endif %}
{% if errors_and_fixes %}
## Faults and their repairs
{% for item in errors_and_fixes %}
- {{ item }}
{% endfor %}

{% endif %}
{% if problem_solving %}
## How problems were solved
{% for item in problem_solving %}
- {{ item }}
{% endfor %}

{% endif %}
{% if user_messages %}
## The person's messages
{% for item in user_messages %}
- {{ item }}
{% endfor %}

{% endif %}
{% if pending_tasks %}
## Open tasks
{% for item in pending_tasks %}
- {{ item }}
{% endfor %}

{% endif %}
{% if current_work %}
## The work in progress
{{ current_work }}

{% endif %}
{% if next_step %}
## The next step
{{ next_step }}
{% endif %}
`;

/** The text of CODEMAP.md: the index of each repository under its name, or "" when no index has text. */
export function codemapText(indexes: { repository: string | null; text: string }[]): string {
  return indexes
    .filter((index) => index.text.trim() !== "")
    .sort((a, b) => (a.repository ?? "").localeCompare(b.repository ?? ""))
    .map((index) => `## ${index.repository ?? "Code map"}\n\n${index.text.trim()}`)
    .join("\n\n");
}

/** What a Cato agent of the workspace must find in its home folder, from the newest version of each context file. */
export function contextHomeFiles(context: ContextCenter, groupId: string): ContextHome {
  const write: ContextHomeFile[] = [];
  const remove: string[] = [];
  // Goose puts the files one after the other under "Global Hints", so each starts with its title.
  const put = (where: string, title: string, text: string) => {
    if (text.trim() === "") remove.push(where);
    else write.push({ path: where, content: `# ${title}\n\n${text.trim()}\n` });
  };
  const project = context.byName(groupId, "project", "project")?.text ?? "";
  put(CONTEXT_HOME.project, CONTEXT_TITLES.project, project);
  put(CONTEXT_HOME.memory, CONTEXT_TITLES.memory, context.byName(groupId, "memory", "memory")?.text ?? "");
  const files = context.list(groupId).files;
  const indexes = files.filter((file) => file.kind === "codemap-index").map((file) => context.read(groupId, file.id));
  put(CONTEXT_HOME.codemap, CONTEXT_TITLES.codemap, codemapText(indexes));
  write.push(...noteFiles(context, groupId, files));
  write.push({ path: CONTEXT_HOME.compaction, content: COMPACTION_SUMMARY });
  // Each workflow is a skill, with the base branch that the project description names. An emptied workflow leaves.
  const baseBranch = baseBranchOf(project);
  for (const workflow of WORKFLOW_NAMES) {
    const text = context.byName(groupId, "workflow", workflow)?.text ?? "";
    if (text.trim() === "") remove.push(workflowSkillPath(workflow));
    else write.push({ path: workflowSkillPath(workflow), content: workflowSkill(workflow, text, baseBranch) });
  }
  return { write, remove, owned: CONTEXT_HOME.notes };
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
 * What the home folder of an agent that is not on Cato must hold: the code map notes and the three workflows, all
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
export function workflowsForNote(context: ContextCenter, groupId: string, cato = false): { title: string; description: string; file: string }[] {
  return WORKFLOW_NAMES.filter((workflow) => (context.byName(groupId, "workflow", workflow)?.text ?? "").trim() !== "").map((workflow) => ({
    title: DEFAULT_WORKFLOWS[workflow].title,
    description: DEFAULT_WORKFLOWS[workflow].description.replace(/\s*\n\s*/g, " "),
    file: cato ? workflowSkillPath(workflow) : workflowFilePath(workflow),
  }));
}

/**
 * Goose's settings file with its memory extension turned off, so that Cato keeps no second memory beside the
 * workspace's (spec "Delivery to Cato"). Goose 1.62.0 starts the memory extension in a conversation only when the
 * file's `extensions:` holds an entry for it with `enabled: true` (acp/server.rs, config/extensions.rs). The edit is
 * made on the text, because Catervas carries no YAML reader (settings-text.ts):
 *
 * - With no `extensions:` key, the block is added at the end.
 * - A block entry `memory:` gets `enabled: false`, in place of any other value.
 * - With no such entry, one is added at the top of `extensions:`.
 * - An `extensions:` or `memory:` written on one line, such as `{}`, is replaced by the block form only when empty;
 *   any other shape gives null, and the file is left as it is.
 *
 * Gives the new text, or null when the file needs no change or has a shape this edit does not read.
 */
export function withGooseMemoryOff(text: string): string | null {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const indentOf = (line: string) => line.length - line.trimStart().length;
  const meaningful = (line: string) => line.trim() !== "" && !line.trimStart().startsWith("#");
  const entry = (indent: string) => [`${indent}memory:`, `${indent}  enabled: false`, `${indent}  type: builtin`, `${indent}  name: memory`];
  const top = lines.findIndex((line) => /^extensions\s*:/.test(line));
  if (top === -1) {
    while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
    return [...lines, "extensions:", ...entry("  "), ""].join(newline);
  }
  const after = lines[top]!.replace(/^extensions\s*:/, "").replace(/#.*$/, "").trim();
  if (after === "{}" || after === "null" || after === "~") {
    lines.splice(top, 1, "extensions:", ...entry("  "));
    return lines.join(newline);
  }
  if (after !== "") return null;
  let end = top + 1;
  while (end < lines.length && (!meaningful(lines[end]!) || indentOf(lines[end]!) > 0)) end++;
  const first = lines.slice(top + 1, end).find(meaningful);
  const child = first === undefined ? 2 : indentOf(first);
  const key = lines.findIndex((line, at) => at > top && at < end && meaningful(line) && indentOf(line) === child && /^["']?memory["']?\s*:/i.test(line.trimStart()));
  if (key === -1) {
    lines.splice(top + 1, 0, ...entry(" ".repeat(child)));
    return lines.join(newline);
  }
  const value = lines[key]!.replace(/^\s*["']?memory["']?\s*:/i, "").replace(/#.*$/, "").trim();
  if (value !== "") {
    if (value !== "{}" && value !== "null" && value !== "~") return null;
    lines.splice(key, 1, ...entry(" ".repeat(child)));
    return lines.join(newline);
  }
  let stop = key + 1;
  while (stop < end && (!meaningful(lines[stop]!) || indentOf(lines[stop]!) > child)) stop++;
  const inner = lines.slice(key + 1, stop).find(meaningful);
  const deeper = inner === undefined ? child + 2 : indentOf(inner);
  const enabled = lines.findIndex((line, at) => at > key && at < stop && indentOf(line) === deeper && /^enabled\s*:/.test(line.trimStart()));
  if (enabled === -1) {
    lines.splice(key + 1, 0, `${" ".repeat(deeper)}enabled: false`);
    return lines.join(newline);
  }
  if (/^enabled\s*:\s*false\s*(#.*)?$/.test(lines[enabled]!.trimStart())) return null;
  lines[enabled] = `${" ".repeat(deeper)}enabled: false`;
  return lines.join(newline);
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
 * Bring an agent's home folder on this computer to `wanted`, and turn Goose's memory extension off in its settings
 * file when that file is there. A file is written only when its text changed. Gives the paths written or removed.
 */
export function writeContextHome(home: string, wanted: ContextHome): string[] {
  const changed = writeContextFolder(home, wanted);
  const settings = path.join(home, CONTEXT_HOME.gooseSettings);
  const before = readOrNull(settings);
  const after = before === null ? null : withGooseMemoryOff(before);
  if (after !== null) {
    fs.writeFileSync(settings, after);
    changed.push(CONTEXT_HOME.gooseSettings);
  }
  return changed;
}

/**
 * Write the files that `wanted` names and remove the stale ones, and nothing else: no settings file of any program.
 * Answers the paths that changed. `writeContextHome` (Cato) calls it and then turns Goose's memory extension off.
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
