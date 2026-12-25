import path from "node:path";
import { CatervasError } from "./errors.js";
import { modulesOf, type Knows } from "./design-system-modules.js";
import type { ProjectFolder } from "./project-folder.js";

/*
 * The code of a design system's items from files of the agent's project (25 December 2026). An agent writes a component
 * as a file of the project and names that file, so that it never types the same code two times. The files are read
 * when the item is saved. A later change of a file reaches the design system when the agent names it again. An agent
 * that reads the design system learns which files changed since then.
 */

/** The most characters of one part of an item, as design-system.ts keeps them, and the most bytes of a picture or a font. */
const CODE_MAX = 120_000;
const SVG_MAX = 300_000;
const ASSET_MAX = 2_200_000;
/** The most changed files that one line names. */
const NAMED_MAX = 5;
/** The most components that an answer names as left out. */
const LEFT_MAX = 20;

const CODE_FIELDS = ["react", "html", "css", "js"];
const CODE_SECTIONS = ["components", "animations", "mockups"];
const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

const size = (value: number) => value.toLocaleString("en-US");

/** A place of a file, where the words of the file itself belong: one line without spaces around, that ends as such a file does. */
const PLACES: Record<string, RegExp> = {
  react: /^[^\s<>{}();"'`][^\n<>{};"'`]*\.(?:tsx|jsx|ts|js|mjs)$/,
  html: /^[^\s<>{}();"'`][^\n<>{};"'`]*\.html?$/,
  css: /^[^\s<>{}();"'`][^\n<>{};"'`]*\.css$/,
  js: /^[^\s<>{}();"'`][^\n<>{};"'`]*\.m?js$/,
  svg: /^[^\s<>{}();"'`][^\n<>{};"'`]*\.svg$/i,
  data_url: /^(?!data:|https?:)[^\s<>{}();"'`][^\n<>{};"'`]*\.(?:svg|png|jpe?g|gif|webp|woff2?|ttf|otf)$/i,
};

/**
 * Agents often write {"react": "src/Button.tsx"}, with the place of the file where its code goes. No code reads like
 * that, so it means the file (25 December 2026: a real agent typed its components again after such a call was refused).
 */
function withPlaces(section: unknown, item: unknown): unknown {
  if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
  const asset = String(section ?? "").trim().toLowerCase() === "assets";
  const out: Record<string, unknown> = { ...(item as Record<string, unknown>) };
  const found: Record<string, string> = {};
  for (const field of asset ? ["svg", "data_url"] : CODE_FIELDS) {
    const value = out[field];
    if (typeof value !== "string" || !PLACES[field]!.test(value.trim())) continue;
    found[asset ? "file" : field] = value.trim();
    delete out[field];
  }
  if (Object.keys(found).length === 0) return item;
  const given = out.files !== null && typeof out.files === "object" && !Array.isArray(out.files) ? (out.files as Record<string, unknown>) : {};
  return { ...out, files: { ...found, ...given } };
}

/** The most characters of files that one call can bring. */
const CALL_MAX = 30_000_000;

/** The items of a call with what their `files` hold, read from the agent's project folder. Other items stay as they are. */
export async function itemsFromFiles(section: unknown, items: unknown, folder: ProjectFolder, imports: (item: unknown) => ImportsOf): Promise<unknown> {
  if (!Array.isArray(items)) return items;
  items = items.map((item: unknown) => withPlaces(section, item));
  if (!(items as unknown[]).some((item: unknown) => hasFiles(item) || hasModules(item))) return items;
  const out: unknown[] = [];
  let size = 0;
  for (const item of items as unknown[]) {
    if (!hasFiles(item)) {
      // Only Catervas says which files came with an item. An answer that an agent read has their places alone.
      const { modules: _read, ...rest } = hasModules(item) ? item : { modules: null };
      out.push(hasModules(item) ? rest : item);
      continue;
    }
    try {
      const made = await itemFromFiles(String(section ?? "").trim().toLowerCase(), item, folder, imports(item.name));
      for (const value of Object.values(made)) if (typeof value === "string") size += value.length;
      if (size > CALL_MAX) throw new CatervasError(413, "the files of this call are too large together. Save them in several calls.");
      out.push(made);
    } catch (error) {
      if (!(error instanceof CatervasError)) throw error;
      throw new CatervasError(error.status, `"${String(item.name ?? "An item")}": ${error.message} Nothing of this call was saved.`);
    }
  }
  return out;
}

/** The Overview's fields with the project's style sheet, read from its file. */
export async function fieldsFromFiles(section: unknown, fields: unknown, folder: ProjectFolder): Promise<unknown> {
  // The place of the style sheet where its rules go means the file, as in withPlaces.
  if (fields !== null && typeof fields === "object" && !hasFiles(fields)) {
    const { styles, ...others } = fields as Record<string, unknown>;
    if (typeof styles === "string" && PLACES.css!.test(styles.trim())) fields = { ...others, files: { styles: styles.trim() } };
  }
  if (!hasFiles(fields)) return fields;
  const { files, ...rest } = fields;
  const file = typeof files === "object" && !Array.isArray(files) ? (files as Record<string, unknown>).styles : undefined;
  if (String(section ?? "").trim().toLowerCase() !== "overview" || Object.keys(files as object).length !== 1 || typeof file !== "string" || file.trim() === "")
    throw new CatervasError(400, 'In fields, "files" names the style sheet of the project, for overview only: {"styles": "src/index.css"}.');
  return { ...rest, styles: await textOf(file.trim(), CODE_MAX, folder), files: path.isAbsolute(file.trim()) ? null : { styles: placeOf(file.trim()) } };
}

/** A place in the project as it is kept: with one way of writing it. */
const placeOf = (file: string): string => path.posix.normalize(file.replaceAll("\\", "/"));

const hasFiles = (item: unknown): item is Record<string, unknown> => item !== null && typeof item === "object" && "files" in item && item.files !== undefined && item.files !== null;

/** What the design system has for the imports of an item, and the file of its style sheet. */
export interface ImportsOf {
  knows: Knows;
  styles: string | null;
}

const hasModules = (item: unknown): item is Record<string, unknown> => item !== null && typeof item === "object" && "modules" in item;

async function itemFromFiles(section: string, item: Record<string, unknown>, folder: ProjectFolder, imports: ImportsOf): Promise<Record<string, unknown>> {
  const code = CODE_SECTIONS.includes(section);
  if (!code && section !== "assets") throw new CatervasError(400, `Only Components, Animations, Mockups and Assets take files, not ${section === "" ? "this section" : section.charAt(0).toUpperCase() + section.slice(1)}.`);
  const wrong = code ? `"files" names a file for react, html, css, js, such as {"react": "src/Button.tsx", "css": "src/button.css"}.` : `"files" names one file, such as {"file": "public/logo.svg"}.`;
  if (typeof item.files !== "object" || Array.isArray(item.files)) throw new CatervasError(400, wrong);
  const named = Object.entries(item.files as Record<string, unknown>);
  const known = code ? CODE_FIELDS : ["file"];
  if (named.length === 0 || named.some(([field, file]) => !known.includes(field) || typeof file !== "string" || file.trim() === "")) throw new CatervasError(400, wrong);
  const out: Record<string, unknown> = { ...item };
  const files: Record<string, string> = {};
  for (const [field, value] of named) {
    const file = (value as string).trim();
    // The style sheet of the Overview is in every preview already, so an item does not hold all of it again.
    if (field === "css" && imports.styles !== null && placeOf(file) === imports.styles) continue;
    if (code) out[field] = await textOf(file, CODE_MAX, folder);
    else Object.assign(out, await assetOf(file, item.kind, folder));
    // A place that starts from the project folder is worth keeping. An absolute one names a folder of this computer.
    if (!path.isAbsolute(file)) files[field] = placeOf(file);
  }
  delete out.modules;
  if (typeof out.react === "string" && files.react) out.modules = await modulesOf(files.react, out.react, folder, imports.knows, imports.styles);
  if (Object.keys(files).length > 0) out.files = files;
  else delete out.files;
  return out;
}

async function textOf(file: string, most: number, folder: ProjectFolder): Promise<string> {
  const tooLarge = () => new CatervasError(400, `"${file}" is longer than ${size(most)} characters.`);
  // A character takes up to four bytes, so the exact length is checked after the reading.
  const { bytes } = await folder.read(file, { most: most * 4, tooLarge, what: "code of a design system" });
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CatervasError(400, `"${file}" is not a text file.`);
  }
  if (text.length > most) throw tooLarge();
  return text;
}

async function assetOf(file: string, kind: unknown, folder: ProjectFolder): Promise<Record<string, unknown>> {
  const ending = path.extname(file).toLowerCase();
  if (ending === ".svg") return { svg: await textOf(file, SVG_MAX, folder) };
  const type = TYPES[ending];
  if (!type) throw new CatervasError(400, `"${file}" is not a picture or a font. Give an SVG, PNG, JPEG, GIF, WebP, WOFF2, WOFF, TTF or OTF file.`);
  const { bytes } = await folder.read(file, { most: ASSET_MAX, tooLarge: () => new CatervasError(400, `"${file}" is larger than 2 MB. Give a smaller file, such as a WOFF2 font or a WebP picture.`), what: "an asset of a design system" });
  return { data_url: `data:${type};base64,${Buffer.from(bytes).toString("base64")}`, ...(kind === undefined && type.startsWith("font/") && { kind: "font" }) };
}

/**
 * The components of the project that stand beside those of the design system and are not in it, for an agent that saves
 * some of them. A real agent forgot two of four, and then drew one of them again in its mockup (25 December 2026).
 */
export async function componentsLeft(have: string[], folder: ProjectFolder): Promise<string[]> {
  const left: string[] = [];
  for (const place of new Set(have.map((file) => path.posix.dirname(file)))) {
    for (const name of await folder.names(place)) {
      const file = path.posix.join(place, name);
      if (/\.[tj]sx$/.test(name) && !/\.(?:test|spec|stories|story)\.|^index\./.test(name) && !have.includes(file)) left.push(file);
    }
  }
  return left.length > LEFT_MAX ? [...left.slice(0, LEFT_MAX), `and ${left.length - LEFT_MAX} more`] : left;
}

/** An item, or the Overview, with the files of the project that it came from and what each held when it was saved. */
export interface FromFiles {
  name: string;
  files: { path: string; code: string }[];
}

/**
 * The files that are not in the project as the design system has them, one line for each item. An agent of another
 * project has none of the files, and then there is nothing to say.
 */
export async function changedFiles(kept: FromFiles[], folder: ProjectFolder): Promise<string[]> {
  const now = new Map<string, Uint8Array | "long" | null>();
  for (const { path: file } of kept.flatMap((each) => each.files)) if (!now.has(file)) now.set(file, await bytesNow(file, folder));
  if ([...now.values()].every((bytes) => bytes === null)) return [];
  return kept.flatMap(({ name, files }) => {
    const lines = files.flatMap(({ path: file, code }) => {
      const bytes = now.get(file)!;
      return bytes === null ? [`${file} (no longer there)`] : bytes === "long" || !holds(bytes, code) ? [file] : [];
    });
    // One helper can come with many items, so a long list of files does not repeat on every line.
    return lines.length > 0 ? [`${name}: ${lines.slice(0, NAMED_MAX).join(", ")}${lines.length > NAMED_MAX ? ` and ${lines.length - NAMED_MAX} more` : ""}`] : [];
  });
}

async function bytesNow(file: string, folder: ProjectFolder): Promise<Uint8Array | "long" | null> {
  const long = new CatervasError(413, `"${file}" is too long.`);
  try {
    return (await folder.read(file, { most: ASSET_MAX, tooLarge: () => long, what: "code of a design system" })).bytes;
  } catch (error) {
    if (error === long) return "long";
    if (error instanceof CatervasError) return null;
    throw error;
  }
}

/** Whether a file holds what was kept of it: a picture or a font as a data address, everything else as its text. */
function holds(bytes: Uint8Array, code: string): boolean {
  const data = /^data:[^,]*;base64,/.exec(code)?.[0];
  if (data) return Buffer.from(bytes).toString("base64") === code.slice(data.length);
  return new TextDecoder().decode(bytes) === code.replace(/^\uFEFF/, "");
}
