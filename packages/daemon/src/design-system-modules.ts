import path from "node:path";
import { CatervasError } from "./errors.js";
import type { ProjectFolder } from "./project-folder.js";
import { reactCode, ReactCodeError, readyForReact, type ReactCode } from "./react-code.js";

/*
 * The files that a component of the project imports (25 December 2026). A real component has hooks, words and small
 * helpers in files of their own. When an agent gives a component as a file, Catervas follows its imports inside the
 * project folder and keeps what it finds with the item. What the design system has itself, it does not take.
 */

export interface ModuleFile {
  /** Its place in the project folder. */
  path: string;
  /** Its code. A picture is a data address. */
  code: string;
  /** Where its imports lead, by the words of each import. */
  links: Record<string, string>;
}

export interface ItemModules {
  /** Where the imports of the item's own file lead. */
  links: Record<string, string>;
  files: ModuleFile[];
}

/** The characters of code and files that an item holds, with the files that came with it. */
export function sizeOfItem(data: Record<string, unknown>): number {
  let size = 0;
  for (const value of Object.values(data)) if (typeof value === "string") size += value.length;
  const came = (data.modules as ItemModules | null | undefined)?.files;
  if (Array.isArray(came)) for (const file of came) size += file.code.length;
  return size;
}

const FILES_MAX = 80;
const ALL_MAX = 700_000;
const FILE_MAX = 120_000;
const PICTURE_MAX = 200_000;

const CODE_ENDINGS = [".tsx", ".ts", ".jsx", ".js", ".mjs"];
const PICTURES: Record<string, string> = { ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

export const isCodeFile = (file: string): boolean => CODE_ENDINGS.includes(path.posix.extname(file));
export const isStyleFile = (file: string): boolean => path.posix.extname(file) === ".css";
export const isPictureFile = (file: string): boolean => PICTURES[path.posix.extname(file).toLowerCase()] !== undefined;

/** Whether the design system has what an import takes, so that no file is needed for it. */
export type Knows = (from: string, names: string[], tags: string[]) => boolean;

interface Aliases {
  base: string | null;
  paths: [string, string[]][];
}

/** The short names of the project's imports, from tsconfig.json, which can hold notes and commas at the end of a list. */
async function aliasesOf(folder: ProjectFolder): Promise<Aliases> {
  for (const file of ["tsconfig.json", "tsconfig.app.json", "jsconfig.json"]) {
    const text = await textIn(file, folder);
    if (text === null) continue;
    try {
      // A text without an end is read to the end of the file, whatever it holds, so that no part is read two times.
      const plain = text.replace(/("(?:[^"\\]|\\[\s\S])*(?:"|\\?$))|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (_, words?: string) => words ?? "").replace(/,(\s*[}\]])/g, "$1");
      const { compilerOptions } = JSON.parse(plain) as { compilerOptions?: { baseUrl?: unknown; paths?: unknown } };
      const base = typeof compilerOptions?.baseUrl === "string" ? compilerOptions.baseUrl : null;
      const paths = Object.entries((compilerOptions?.paths ?? {}) as Record<string, unknown>).filter((each): each is [string, string[]] => Array.isArray(each[1]) && each[1].every((to) => typeof to === "string"));
      if (base !== null || paths.length > 0) return { base, paths: paths.map(([from, to]) => [from, to.map((each) => path.posix.join(base ?? ".", each))]) };
    } catch {
      // A file that does not read gives no short names. The usual ones are still tried.
    }
  }
  return { base: null, paths: [] };
}

/** The places in the project where an import can lead, without an ending. A package leads nowhere. */
function placesOf(from: string, importer: string, aliases: Aliases): string[] {
  const words = from.split("?", 1)[0]!;
  if (/^\.\.?(?:\/|$)/.test(words)) return [path.posix.join(path.posix.dirname(importer), words)];
  const places: string[] = [];
  for (const [name, to] of aliases.paths) {
    const [before, after] = name.split("*") as [string, string | undefined];
    if (after === undefined ? words === name : words.startsWith(before) && words.endsWith(after)) places.push(...to.map((each) => each.replace("*", words.slice(before.length, words.length - (after?.length ?? 0)))));
  }
  const short = /^[@~]\/(.+)$/.exec(words)?.[1];
  if (short) places.push(...["src", ".", "app"].map((start) => path.posix.join(start, short)));
  else if (aliases.base !== null && !words.startsWith("@")) places.push(path.posix.join(aliases.base, words));
  return places;
}

async function textIn(file: string, folder: ProjectFolder): Promise<string | null> {
  const bytes = await bytesIn(file, FILE_MAX * 4, folder);
  return bytes === null ? null : Buffer.from(bytes).toString("utf8");
}

/** A file's bytes, or null when there is none that can be read there. */
async function bytesIn(file: string, most: number, folder: ProjectFolder): Promise<Uint8Array | null> {
  // A place outside the project folder is never asked for. The folder refuses a link that leads out.
  if (file === ".." || file.startsWith("../") || path.posix.isAbsolute(file)) return null;
  try {
    return (await folder.read(file, { most, tooLarge: () => new CatervasError(413, `"${file}" is too long to come with an item. Save what it holds in smaller files.`), what: "code of a design system" })).bytes;
  } catch (error) {
    if (error instanceof CatervasError && error.status !== 413) return null;
    throw error;
  }
}

const spellings = (place: string): string[] => {
  const ending = path.posix.extname(place);
  // TypeScript lets code name the .js that a .ts file becomes.
  const bare = /^\.m?jsx?$/.test(ending) ? place.slice(0, -ending.length) : place;
  return [...(isCodeFile(place) || isStyleFile(place) || isPictureFile(place) || ending === ".json" ? [place] : []), ...CODE_ENDINGS.map((each) => bare + each), ...CODE_ENDINGS.map((each) => path.posix.join(bare, `index${each}`))];
};

/** Everything that the file `start` imports inside the project, except what the design system has. Null when it imports none. */
export async function modulesOf(start: string, code: string, folder: ProjectFolder, knows: Knows, skip: string | null): Promise<ItemModules | null> {
  await readyForReact();
  const aliases = await aliasesOf(folder);
  const found = new Map<string, ModuleFile>();
  const own: Record<string, string> = {};
  let size = 0;
  const waiting: { path: string; code: string; links: Record<string, string> }[] = [{ path: start, code, links: own }];
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    let read: ReactCode;
    try {
      read = reactCode(next.code);
    } catch (error) {
      // What is wrong with the item's own file is said when it is saved.
      if (next.path === start) return null;
      throw error instanceof ReactCodeError ? new CatervasError(400, `file ${next.path}: ${error.message}`) : error;
    }
    for (const each of read.imports) {
      if (next.links[each.from] !== undefined || knows(each.from, each.names, read.tags)) continue;
      for (const place of placesOf(each.from, next.path, aliases).flatMap(spellings)) {
        const known = place === start || found.has(place);
        const file = known ? null : await moduleIn(place, folder);
        if (!known && file === null) continue;
        // The style sheet of the Overview is in every preview already.
        if (place === skip) break;
        next.links[each.from] = place;
        if (file === null) break;
        size += file.code.length;
        if (found.size >= FILES_MAX || size > ALL_MAX)
          throw new CatervasError(400, `its file imports ${found.size >= FILES_MAX ? `more than ${FILES_MAX} files` : "too much code"} of the project. Save the parts that people see as components of the design system first, so that only the rest comes with it.`);
        found.set(place, file);
        if (isCodeFile(place)) waiting.push(file);
        break;
      }
    }
  }
  return Object.keys(own).length === 0 ? null : { links: own, files: [...found.values()] };
}

async function moduleIn(place: string, folder: ProjectFolder): Promise<ModuleFile | null> {
  const type = PICTURES[path.posix.extname(place).toLowerCase()];
  if (type) {
    const bytes = await bytesIn(place, PICTURE_MAX, folder);
    return bytes && { path: place, code: `data:${type};base64,${Buffer.from(bytes).toString("base64")}`, links: {} };
  }
  const text = await textIn(place, folder);
  return text === null ? null : { path: place, code: text, links: {} };
}
