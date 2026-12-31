import path from "node:path";
import { writablePath, type RepoFile } from "./tar.js";

/*
 * The code map of one repository at one commit, made by a program with no model (spec "Context center", section
 * "The code map"). It divides the repository into areas, and writes the index (one line for each area) and the
 * "Structure" part of each area's note: its main files, their main names and which areas it uses. Everything here is
 * decided from the files alone, so the same commit always gives the same map.
 *
 * Paths of the repository are always written between backticks, and a command always follows the words "test with",
 * so that `codemapPaths` finds every path again, for the check that each one exists.
 */

/** What the parser read in one file: its main names and what it imports, as written. */
export interface ParsedFile {
  names: string[];
  imports: string[];
}

/** The parser the map is made with. The installed version gives tree-sitter (tree-sitter.ts); a test can give its own. */
export interface CodeParser {
  /** Changes whenever the same text can give another result. Without it, no result is kept for the next build. */
  version?: string | undefined;
  /** The grammar that reads this file, or null when the parser knows none. */
  grammarOf(path: string): string | null;
  /** The names and imports of one file, or null when it cannot be read. */
  parse(path: string, text: string): Promise<ParsedFile | null>;
  close?(): void;
}

/** The language of each file ending that counts as code. Files of other endings are not part of any area. */
export const SOURCE_LANGUAGES: Record<string, string> = {
  ".ts": "TypeScript",
  ".mts": "TypeScript",
  ".cts": "TypeScript",
  ".tsx": "TypeScript",
  ".js": "JavaScript",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".jsx": "JavaScript",
  ".py": "Python",
  ".go": "Go",
  ".rs": "Rust",
  ".java": "Java",
  ".kt": "Kotlin",
  ".swift": "Swift",
  ".cs": "C#",
  ".c": "C",
  ".h": "C",
  ".cc": "C++",
  ".cpp": "C++",
  ".hpp": "C++",
  ".rb": "Ruby",
  ".php": "PHP",
  ".sh": "Shell",
  ".bash": "Shell",
  ".scala": "Scala",
  ".dart": "Dart",
  ".ex": "Elixir",
  ".exs": "Elixir",
  ".lua": "Lua",
  ".vue": "Vue",
  ".svelte": "Svelte",
};

/** Folders that never hold the project's own code: installed packages and build output. */
const IGNORED_FOLDERS = new Set(["node_modules", "dist", "build", "out", "target", "vendor", "coverage", "__pycache__", "venv", "site-packages"]);

/** Folders whose sub-folders are each an area, such as the packages of a monorepo. */
const CONTAINERS = new Set(["packages", "apps", "services", "libs", "crates", "modules", "plugins", "cmd", "internal", "src", "workers", "functions"]);

/** A folder with more source files than this is divided into its sub-folders, when it has two or more. */
const SPLIT_ABOVE = 150;
/** Folders are divided at most this deep. */
const DEEPEST_SPLIT = 3;
/** The most names listed for one file in a note. */
const NAMES_PER_FILE = 8;

/** The files the code map needs the text of: code within this size, and the files that name packages and tests. */
export const MAX_SOURCE_BYTES = 1_000_000;
/** The files whose text the map reads: the package lists and the test settings. */
const MAP_TEXTS = new Set(["package.json", "go.mod", "Cargo.toml", "pyproject.toml", "setup.cfg", "pytest.ini", "tox.ini"]);
/** Also read on the installed version, though the map only tests that the lock files are there. */
const MANIFESTS = new Set([...MAP_TEXTS, "pnpm-lock.yaml", "yarn.lock", "package-lock.json"]);

/** Whether buildCodemap reads the text of this file. It never reads a code file's text, which only the parser needs. */
export function mapReadsText(file: string): boolean {
  return MAP_TEXTS.has(baseName(file)) && mappedPath(file);
}

function ending(file: string): string {
  const slash = file.lastIndexOf("/");
  const dot = file.lastIndexOf(".");
  return dot > slash ? file.slice(dot).toLowerCase() : "";
}

function baseName(file: string): string {
  return file.slice(file.lastIndexOf("/") + 1);
}

function folderOf(file: string): string {
  const slash = file.lastIndexOf("/");
  return slash === -1 ? "" : file.slice(0, slash);
}

/** Whether a path belongs to the project's own files: not in a hidden, installed or built folder. */
export function mappedPath(file: string): boolean {
  if (!writablePath(file)) return false;
  const parts = file.split("/");
  return !parts.slice(0, -1).some((part) => part.startsWith(".") || IGNORED_FOLDERS.has(part));
}

/** Whether a file is code that the map counts. */
export function isSource(file: string): boolean {
  return mappedPath(file) && SOURCE_LANGUAGES[ending(file)] !== undefined && !file.endsWith(".min.js");
}

/** Whether the build reads the text of this file. */
export function needsText(file: string, size: number): boolean {
  if (size > MAX_SOURCE_BYTES * 4) return false;
  if (MANIFESTS.has(baseName(file)) && mappedPath(file)) return size <= MAX_SOURCE_BYTES * 4;
  return isSource(file) && size <= MAX_SOURCE_BYTES;
}

/** The paths of the repository that a code map text names: each text between backticks, except a command after "test with". */
export function codemapPaths(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    if (/test with $/i.test(text.slice(Math.max(0, match.index! - 10), match.index!))) continue;
    found.push(match[1]!.replace(/\/$/, ""));
  }
  return found;
}

/** An area's name: its folder with "/" made "-", in letters, digits, ".", "_" and "-" only, so that it is also a safe file name. */
function areaName(folder: string): string {
  if (folder === "") return "root";
  const name = folder.replace(/\//g, "-").replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "");
  return name === "" ? "area" : name;
}

// ---- areas ------------------------------------------------------------------

interface Folder {
  path: string;
  depth: number;
  /** Source files directly in the folder. */
  direct: string[];
  children: Map<string, Folder>;
  /** Source files in the folder and all its sub-folders. */
  count: number;
}

function folderTree(sources: readonly string[]): Folder {
  const root: Folder = { path: "", depth: 0, direct: [], children: new Map(), count: 0 };
  for (const file of sources) {
    let at = root;
    at.count += 1;
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) {
      let next = at.children.get(part);
      if (!next) {
        next = { path: at.path === "" ? part : `${at.path}/${part}`, depth: at.depth + 1, direct: [], children: new Map(), count: 0 };
        at.children.set(part, next);
      }
      next.count += 1;
      at = next;
    }
    at.direct.push(file);
  }
  return root;
}

function allFolders(folder: Folder): Folder[] {
  return [folder, ...[...folder.children.values()].flatMap(allFolders)];
}

/** One area: a folder and the source files that belong to it. */
export interface Area {
  name: string;
  folder: string;
  files: string[];
}

function filesUnder(folder: Folder): string[] {
  return [...folder.direct, ...[...folder.children.values()].flatMap(filesUnder)];
}

/** The areas when the folders in `split` are divided: a divided folder's own files are an area, and so is each sub-folder. */
function areasOf(root: Folder, split: ReadonlySet<string>): { folder: string; files: string[] }[] {
  const areas: { folder: string; files: string[] }[] = [];
  const walk = (folder: Folder) => {
    if (folder.path !== "" && !split.has(folder.path)) {
      areas.push({ folder: folder.path, files: filesUnder(folder).sort() });
      return;
    }
    if (folder.direct.length > 0) areas.push({ folder: folder.path, files: [...folder.direct].sort() });
    for (const child of [...folder.children.values()].sort((a, b) => a.path.localeCompare(b.path))) walk(child);
  };
  walk(root);
  return areas;
}

function named(areas: readonly { folder: string; files: string[] }[]): Area[] {
  const taken = new Set<string>();
  return areas.map((area) => {
    const base = areaName(area.folder);
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}-${n}`;
    taken.add(name.toLowerCase());
    return { name, folder: area.folder, files: area.files };
  });
}

// ---- what each file uses ----------------------------------------------------

interface Project {
  files: ReadonlySet<string>;
  sources: readonly string[];
  text(file: string): string | null;
  packages: Map<string, string>;
  goModule: string | null;
  manager: "pnpm" | "yarn" | "npm";
  /** Whether the repository says that it tests with pytest. */
  pytest: boolean;
}

function json(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function project(files: readonly RepoFile[]): Project {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const text = (file: string) => byPath.get(file)?.text ?? null;
  const packages = new Map<string, string>();
  for (const file of files) {
    if (baseName(file.path) !== "package.json" || !mappedPath(file.path)) continue;
    const name = json(file.text)?.name;
    if (typeof name === "string" && /^[@\w./-]+$/.test(name)) packages.set(name, folderOf(file.path));
  }
  const pytest = ["pyproject.toml", "setup.cfg", "pytest.ini", "tox.ini"].some((file) => byPath.has(file) && (file === "pytest.ini" || /pytest/.test(text(file) ?? "")));
  const goModule = /^module\s+(\S+)/m.exec(text("go.mod") ?? "")?.[1] ?? null;
  return {
    files: new Set(byPath.keys()),
    sources: files.map((file) => file.path).filter(isSource).sort(),
    text,
    packages,
    goModule,
    manager: byPath.has("pnpm-lock.yaml") ? "pnpm" : byPath.has("yarn.lock") ? "yarn" : "npm",
    pytest,
  };
}

const SCRIPT_ENDINGS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts"];

/** What one import points at in the repository: a file, a folder (a package of the repository), or nothing. */
type Target = { file: string } | { folder: string } | null;

function resolveImport(from: string, spec: string, grammar: string, repo: Project): Target {
  const exists = (file: string) => repo.files.has(file);
  if (grammar === "typescript" || grammar === "tsx" || grammar === "javascript") {
    if (spec.startsWith(".")) {
      const base = path.posix.normalize(path.posix.join(folderOf(from), spec));
      if (base.startsWith("..")) return null;
      const stem = base.replace(/\.(m?js|cjs|jsx)$/, "");
      const tries = [base, ...SCRIPT_ENDINGS.map((each) => `${stem}${each}`), ...SCRIPT_ENDINGS.map((each) => `${base}/index${each}`)];
      const file = tries.find(exists);
      return file ? { file } : null;
    }
    let best: string | null = null;
    for (const name of repo.packages.keys()) {
      if ((spec === name || spec.startsWith(`${name}/`)) && (best === null || name.length > best.length)) best = name;
    }
    return best === null ? null : { folder: repo.packages.get(best)! };
  }
  if (grammar === "python") {
    let base: string[];
    let roots: string[];
    const dots = /^\.+/.exec(spec)?.[0].length ?? 0;
    if (dots > 0) {
      const up = folderOf(from).split("/").filter(Boolean);
      base = up.slice(0, Math.max(0, up.length - (dots - 1)));
      roots = [base.join("/")];
    } else roots = ["", "src"];
    const parts = spec.slice(dots).split(".").filter(Boolean);
    for (const root of roots) {
      for (let take = parts.length; take >= 1; take--) {
        const stem = [root, ...parts.slice(0, take)].filter(Boolean).join("/");
        if (exists(`${stem}.py`)) return { file: `${stem}.py` };
        if (exists(`${stem}/__init__.py`)) return { file: `${stem}/__init__.py` };
      }
    }
    return null;
  }
  if (grammar === "go" && repo.goModule) {
    if (spec === repo.goModule) return { folder: "" };
    if (spec.startsWith(`${repo.goModule}/`)) return { folder: spec.slice(repo.goModule.length + 1) };
  }
  return null;
}

/** Each import of a code file that points at a file or a package of the repository, in the order of the files. */
function importEdges(repo: Project, parsedFiles: ReadonlyMap<string, ParsedFile>): { from: string; to: NonNullable<Target> }[] {
  const edges: { from: string; to: NonNullable<Target> }[] = [];
  for (const file of repo.sources) {
    const parsed = parsedFiles.get(file);
    if (!parsed) continue;
    const grammar = /\.tsx$/.test(file) ? "tsx" : /\.(m|c)?ts$/.test(file) ? "typescript" : /\.(m|c)?jsx?$/.test(file) ? "javascript" : /\.py$/.test(file) ? "python" : /\.go$/.test(file) ? "go" : "";
    for (const spec of parsed.imports) {
      const target = resolveImport(file, spec, grammar, repo);
      if (target) edges.push({ from: file, to: target });
    }
  }
  return edges;
}

/** The files that each file imports, each one time and never itself. */
function usesOf(edges: readonly { from: string; to: NonNullable<Target> }[]): Map<string, Set<string>> {
  const uses = new Map<string, Set<string>>();
  for (const { from, to } of edges) {
    if (!("file" in to) || to.file === from) continue;
    const targets = uses.get(from) ?? new Set();
    uses.set(from, targets.add(to.file));
  }
  return uses;
}

/** The most code files and the most names of one file that the graph keeps. */
const GRAPH_LIMITS = { files: 20_000, names: 60 } as const;

/** One code file: its path, its main names, and the places in the list of the files that it imports. */
export type GraphFile = [path: string, names: string[], uses: number[]];

/**
 * Which code file uses which, with the main names of each, from the same read as the map. The first message of a
 * conversation finds the files that fit its request with it (places.ts). Empty for a repository with too many files.
 */
export function codeGraph(files: readonly RepoFile[], parsed: ReadonlyMap<string, ParsedFile>): GraphFile[] {
  const repo = project(files);
  if (repo.sources.length > GRAPH_LIMITS.files) return [];
  const uses = usesOf(importEdges(repo, parsed));
  const at = new Map(repo.sources.map((file, index) => [file, index]));
  return repo.sources.map((file) => [file, (parsed.get(file)?.names ?? []).slice(0, GRAPH_LIMITS.names), [...(uses.get(file) ?? [])].map((each) => at.get(each)).filter((each) => each !== undefined)]);
}

// ---- entry files and test commands -------------------------------------------

const ENTRY_NAMES = [
  "src/index.ts",
  "src/index.tsx",
  "src/index.js",
  "src/index.mjs",
  "index.ts",
  "index.tsx",
  "index.js",
  "index.mjs",
  "src/main.ts",
  "main.ts",
  "src/main.rs",
  "src/lib.rs",
  "main.go",
  "__init__.py",
  "main.py",
  "app.py",
  "src/main.py",
  "manage.py",
  "mod.rs",
  "lib.rs",
  "src/App.tsx",
  "Program.cs",
];

function inFolder(folder: string, file: string): string {
  return folder === "" ? file : `${folder}/${file}`;
}

function entryOf(area: Area, repo: Project): string | null {
  const own = new Set(area.files);
  const manifest = json(repo.text(inFolder(area.folder, "package.json")));
  for (const key of ["main", "module", "types"]) {
    const value = manifest?.[key];
    if (typeof value !== "string") continue;
    const named = path.posix.normalize(inFolder(area.folder, value.replace(/^\.\//, "")));
    const fromBuilt = named.replace(/(^|\/)(dist|lib|build|out)\//, "$1src/").replace(/(\.d)?\.(m?js|cjs|ts)$/, "");
    const file = [named, ...SCRIPT_ENDINGS.map((each) => `${fromBuilt}${each}`)].find((each) => own.has(each));
    if (file) return file;
  }
  return ENTRY_NAMES.map((name) => inFolder(area.folder, name)).find((file) => own.has(file)) ?? null;
}

const SAFE_NAME = /^[@\w./-]+$/;

function testCommand(area: Area, repo: Project): string | null {
  const folder = area.folder;
  const manifest = json(repo.text(inFolder(folder, "package.json")));
  const scripts = manifest?.scripts as Record<string, unknown> | undefined;
  const test = scripts?.test;
  if (typeof test === "string" && test.trim() !== "" && !test.includes("no test specified")) {
    const name = typeof manifest?.name === "string" && SAFE_NAME.test(manifest.name) ? manifest.name : null;
    if (folder === "") return `${repo.manager} test`;
    if (!SAFE_NAME.test(folder)) return null;
    if (repo.manager === "pnpm") return name ? `pnpm --filter ${name} test` : `pnpm --dir ${folder} test`;
    if (repo.manager === "yarn") return name ? `yarn workspace ${name} test` : `cd ${folder} && yarn test`;
    return `npm test --prefix ${folder}`;
  }
  const cargo = repo.text(inFolder(folder, "Cargo.toml"));
  if (cargo && /^\[package\]/m.test(cargo)) {
    const name = /^name\s*=\s*"([\w-]+)"/m.exec(cargo.slice(cargo.search(/^\[package\]/m)))?.[1];
    if (folder === "") return "cargo test";
    if (name) return `cargo test -p ${name}`;
  }
  if (repo.goModule && area.files.some((file) => file.endsWith("_test.go"))) {
    if (folder === "") return "go test .";
    if (SAFE_NAME.test(folder)) return `go test ./${folder}/...`;
  }
  if (repo.pytest && area.files.some((file) => /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(file))) {
    if (folder === "") return "pytest";
    if (SAFE_NAME.test(folder)) return `pytest ${folder}`;
  }
  return null;
}

// ---- the texts ----------------------------------------------------------------

export interface CodemapInput {
  repository: string;
  branch: string;
  commit: string;
  /** Every file of the repository at the commit, with the text of the ones the map needs. */
  files: readonly RepoFile[];
  /** What the parser read, by path. A source file missing here is listed without names. */
  parsed: ReadonlyMap<string, ParsedFile>;
  /** The most characters the index may have. */
  indexBudget: number;
  /** The most characters the "Structure" part of an area's note may have. */
  structureBudget(area: string): number;
  /** The path of an area's note as an agent reads it, from its home folder, with "~/" before it. */
  notePath(area: string): string;
}

export interface CodemapNote {
  area: string;
  folder: string;
  structure: string;
}

export interface CodemapResult {
  index: string;
  notes: CodemapNote[];
  /** Folders with code that the index had no room for, so that they have no area. */
  left: string[];
  /** How many files the repository holds, how many are code, and how many the parser read. */
  counts: { files: number; sources: number; parsed: number };
}

interface AreaFacts {
  area: Area;
  entry: string | null;
  test: string | null;
  uses: string[];
  usedBy: string[];
}

function sentence(parts: string[]): string {
  const text = parts.join(", ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

function indexLine(facts: AreaFacts, notePath: string): string {
  const parts = [facts.area.folder === "" ? "files at the top of the repository" : `folder \`${facts.area.folder}/\``];
  if (facts.entry) parts.push(`entry \`${facts.entry}\``);
  if (facts.test) parts.push(`test with \`${facts.test}\``);
  parts.push(`note ${notePath}`);
  return `- ${facts.area.name}: ${parts.join(", ")}`;
}

function indexText(input: CodemapInput, facts: readonly AreaFacts[], left: number): string {
  const lines = [`Built from ${input.branch} at ${input.commit.slice(0, 7)}. Read an area's note before you change its code.`];
  for (const each of facts) lines.push(indexLine(each, input.notePath(each.area.name)));
  if (left > 0) lines.push(`${left} more ${left === 1 ? "folder" : "folders"} not mapped, for lack of room.`);
  return lines.join("\n");
}

function languages(files: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const file of files) {
    const language = SOURCE_LANGUAGES[ending(file)];
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([language, n]) => `${language} ${n}`).join(", ");
}

function structureText(facts: AreaFacts, parsed: ReadonlyMap<string, ParsedFile>, incoming: ReadonlyMap<string, number>, budget: number): string {
  const { area } = facts;
  const files = area.files;
  const count = `${files.length} source ${files.length === 1 ? "file" : "files"} (${languages(files)})`;
  const head = [area.folder === "" ? `Files at the top of the repository: ${count}.` : `Folder \`${area.folder}/\`: ${count}.`];
  const second: string[] = [];
  if (facts.entry) second.push(`entry \`${facts.entry}\``);
  if (facts.test) second.push(`test with \`${facts.test}\``);
  if (second.length > 0) head.push(sentence(second));
  const optional = [facts.uses.length > 0 ? `Uses the areas: ${facts.uses.join(", ")}.` : "", facts.usedBy.length > 0 ? `Used by the areas: ${facts.usedBy.join(", ")}.` : ""].filter(Boolean);
  let text = head.join("\n");
  if (text.length > budget) return head[0]!.length <= budget ? head[0]! : "";
  for (const line of optional) if (text.length + 1 + line.length <= budget) text += `\n${line}`;
  const ranked = [...files].sort(
    (a, b) =>
      Number(b === facts.entry) - Number(a === facts.entry) ||
      (incoming.get(b) ?? 0) - (incoming.get(a) ?? 0) ||
      (parsed.get(b)?.names.length ?? 0) - (parsed.get(a)?.names.length ?? 0) ||
      a.localeCompare(b),
  );
  const title = "\n\nMain files, most used first:";
  const lineOf = (file: string) => {
    const names = parsed.get(file)?.names ?? [];
    const shown = names.slice(0, NAMES_PER_FILE).join(", ");
    return `\n- \`${file}\`${shown ? `: ${shown}` : ""}${names.length > NAMES_PER_FILE ? ` (+${names.length - NAMES_PER_FILE} more)` : ""}`;
  };
  // As many main files as leave room for the names of all the others; never fewer than MAIN_FILES, whose names of code
  // are the most useful part of the note.
  const room = budget - text.length;
  // A repository can hold many thousands of files in one folder, and this runs on the thread that answers everybody. So
  // the lengths are added up one time, and the names of the other files are laid out only where they can fit.
  const lines = ranked.map(lineOf);
  const upTo = [0];
  for (const line of lines) upTo.push(upTo.at(-1)! + line.length);
  const least = new Array<number>(ranked.length + 1).fill(0);
  for (let at = ranked.length - 1; at >= 0; at--) least[at] = least[at + 1]! + baseName(ranked[at]!).length - ending(ranked[at]!).length;
  let kept = ranked.length;
  while (
    kept > MAIN_FILES &&
    (title.length + upTo[kept]! + least[kept]! > room || title.length + upTo[kept]! + otherFiles(ranked.slice(kept), area.folder, Number.POSITIVE_INFINITY).length > room)
  )
    kept -= 1;
  while (kept > 0 && title.length + upTo[kept]! + (kept < ranked.length ? moreFiles(ranked.length - kept).length : 0) > room) kept -= 1;
  if (kept === 0) return text;
  const main = `${text}${title}${lines.slice(0, kept).join("")}`;
  return `${main}${otherFiles(ranked.slice(kept), area.folder, budget - main.length)}`;
}

/** The fewest main files a note lists with their names of code, when they fit. */
const MAIN_FILES = 8;

const moreFiles = (n: number) => `\nAnd ${n} more ${n === 1 ? "file" : "files"}.`;

/**
 * The other files of an area by their names only, so that an agent can find a file that is not a main one: without the
 * folder of the area, grouped by sub-folder, and without the ending when all share one. They stand outside backticks,
 * because they are not whole paths. What does not fit in `room` is counted. "" when there are none.
 */
function otherFiles(files: readonly string[], folder: string, room: number): string {
  if (files.length === 0) return "";
  const endings = new Set(files.map(ending));
  const shared = endings.size === 1 ? [...endings][0]! : "";
  const groups = new Map<string, string[]>();
  for (const file of [...files].sort()) {
    const inside = folder === "" ? file : file.slice(folder.length + 1);
    const under = folderOf(inside);
    const name = baseName(inside);
    const names = groups.get(under);
    const short = shared === "" ? name : name.slice(0, -shared.length);
    if (names) names.push(short);
    else groups.set(under, [short]);
  }
  const head = `\n\nOther files${shared ? ` (all ${shared})` : ""}:`;
  let out = head;
  let left = files.length;
  for (const [under, names] of groups) {
    let line = `\n- ${under === "" ? "" : `${under}/: `}`;
    let taken = 0;
    for (const name of names) {
      const next = `${taken > 0 ? ", " : ""}${name}`;
      const rest = left - taken - 1;
      if (out.length + line.length + next.length + (rest > 0 ? moreFiles(rest).length : 0) > room) break;
      line += next;
      taken += 1;
    }
    if (taken > 0) out += line;
    left -= taken;
    if (taken < names.length) break;
  }
  if (left === files.length) return moreFiles(left).length <= room ? moreFiles(left) : "";
  return `${out}${left > 0 ? moreFiles(left) : ""}`;
}

/**
 * Make the code map of one repository at one commit. Folders are divided into areas as deep as the index has room
 * for: when the index is too long, the deepest division is undone first, and only when no division is left are the
 * smallest areas left out. A line is never cut.
 */
export function buildCodemap(input: CodemapInput): CodemapResult {
  const repo = project(input.files);
  const root = folderTree(repo.sources);
  const split = new Set<string>();
  for (const folder of allFolders(root)) {
    if (folder.path === "" || folder.depth > DEEPEST_SPLIT || folder.children.size < 2) continue;
    const name = baseName(folder.path);
    if (CONTAINERS.has(name) || folder.count > SPLIT_ABOVE) split.add(folder.path);
  }
  // A divided folder counts only when every folder above it is divided too.
  for (const folder of [...split]) {
    const parts = folder.split("/");
    if (parts.slice(1).some((_, at) => !split.has(parts.slice(0, at + 1).join("/")))) split.delete(folder);
  }

  // Which file imports which, once for every arrangement of areas.
  const fileEdges = importEdges(repo, input.parsed);
  const incoming = new Map<string, number>();
  for (const [, targets] of usesOf(fileEdges)) for (const target of targets) incoming.set(target, (incoming.get(target) ?? 0) + 1);

  // The first source file inside each folder, by which an import of a whole folder finds its area.
  const firstIn = new Map<string, string>([["", repo.sources[0] ?? ""]]);
  for (const file of repo.sources) {
    for (let folder = folderOf(file); folder !== "" && !firstIn.has(folder); folder = folderOf(folder)) firstIn.set(folder, file);
  }

  const factsFor = (areas: Area[]): AreaFacts[] => {
    const areaOfFile = new Map<string, string>();
    for (const area of areas) for (const file of area.files) areaOfFile.set(file, area.name);
    const areaOfFolder = (folder: string) => areaOfFile.get(firstIn.get(folder) ?? "") ?? null;
    const uses = new Map<string, Set<string>>();
    const usedBy = new Map<string, Set<string>>();
    for (const edge of fileEdges) {
      const from = areaOfFile.get(edge.from);
      const to = "file" in edge.to ? (areaOfFile.get(edge.to.file) ?? null) : areaOfFolder(edge.to.folder);
      if (!from || !to || from === to) continue;
      if (!uses.has(from)) uses.set(from, new Set());
      uses.get(from)!.add(to);
      if (!usedBy.has(to)) usedBy.set(to, new Set());
      usedBy.get(to)!.add(from);
    }
    const order = new Map(areas.map((area, at) => [area.name, at]));
    return areas.map((area) => ({
      area,
      entry: entryOf(area, repo),
      test: testCommand(area, repo),
      uses: [...(uses.get(area.name) ?? [])].sort(),
      usedBy: [...(usedBy.get(area.name) ?? [])].sort((a, b) => order.get(a)! - order.get(b)!),
    }));
  };

  // Its line in the index does not depend on the other areas, only on its name.
  const lineLength = (area: Area) => 1 + indexLine({ area, entry: entryOf(area, repo), test: testCommand(area, repo), uses: [], usedBy: [] }, input.notePath(area.name)).length;
  const headLength = indexText(input, [], 0).length;
  const fits = (areas: readonly Area[]): boolean => {
    let length = headLength;
    for (const area of areas) if ((length += lineLength(area)) > input.indexBudget) return false;
    return length <= input.indexBudget;
  };

  // The deepest division is undone first. A repository can hold many thousands of folders, and this runs on the thread
  // that answers everybody, so the fewest divisions to undo are found by halves and not one by one.
  const undone = [...split].map((folder) => ({ folder, depth: folder.split("/").length })).sort((a, b) => b.depth - a.depth || b.folder.localeCompare(a.folder));
  const without = (count: number) => named(areasOf(root, new Set(undone.slice(count).map((each) => each.folder))));
  let areas = without(0);
  if (!fits(areas)) {
    let low = 1;
    let high = undone.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (fits(without(middle))) high = middle;
      else low = middle + 1;
    }
    areas = without(high);
  }
  let left: Area[] = [];
  if (!fits(areas)) {
    // Leave out the smallest areas until the index fits, with a line that says how many were left out.
    const bySize = [...areas].sort((a, b) => b.files.length - a.files.length || a.folder.localeCompare(b.folder));
    const kept = new Set<Area>();
    let length = headLength;
    for (const area of bySize) {
      length += lineLength(area);
      if (length > input.indexBudget) break;
      kept.add(area);
    }
    left = areas.filter((area) => !kept.has(area));
    areas = areas.filter((area) => kept.has(area));
  }
  const facts = factsFor(areas);

  const notes = facts.map((each) => ({
    area: each.area.name,
    folder: each.area.folder,
    structure: structureText(each, input.parsed, incoming, input.structureBudget(each.area.name)),
  }));
  const withLeft = indexText(input, facts, left.length);
  return {
    index: withLeft.length <= input.indexBudget ? withLeft : indexText(input, facts, 0),
    notes,
    left: left.map((area) => area.folder),
    counts: { files: input.files.length, sources: repo.sources.length, parsed: repo.sources.filter((file) => input.parsed.has(file)).length },
  };
}

/** The paths a code map names that are not in the repository at its commit. A folder exists when a file is inside it. */
export function missingPaths(texts: readonly string[], files: readonly RepoFile[]): string[] {
  const paths = new Set(files.map((file) => file.path));
  const folders = new Set<string>();
  for (const file of paths) {
    const parts = file.split("/");
    for (let at = 1; at < parts.length; at++) folders.add(parts.slice(0, at).join("/"));
  }
  return [...new Set(texts.flatMap(codemapPaths))].filter((each) => !paths.has(each) && !folders.has(each));
}
