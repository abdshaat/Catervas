import { isCodeFile, isStyleFile } from "./design-system-modules.js";
import { examplesOf, modulesIn, unknownImports } from "./design-system-react.js";
import { withoutComments } from "./design-system-styles.js";
import { designCss, fontFamilyName, isCodeEntry, slugOf, type DesignEntry } from "./design-system.js";

/*
 * What Catervas looks for by itself in a design system (25 December 2026): a font that is named but has no file, a name
 * in code that the design system does not have, and a colour or a font written out in code that is not one of its own.
 * The first two show on the screen, because the preview is then not what was meant: a name that is not there gives black
 * or nothing, and a font without a file gives the computer's own. An agent hears all of them when it saves an item.
 */

export interface DesignChecks {
  /** Fonts that the text styles name first and that no font of Assets gives, so that every sample shows another font. */
  fonts: string[];
  /** For each item of code, by its id, the names it uses that the design system does not have. */
  names: Record<string, string[]>;
}

/** The words for "any font of this kind", and the fonts that nearly every computer has. */
const COMMON_FONTS = new Set(
  "serif, sans-serif, monospace, cursive, fantasy, math, emoji, system-ui, ui-serif, ui-sans-serif, ui-monospace, ui-rounded, inherit, initial, unset, revert, -apple-system, blinkmacsystemfont, segoe ui, arial, helvetica, helvetica neue, georgia, times, times new roman, courier, courier new, verdana, tahoma, trebuchet ms, menlo, monaco, consolas"
    .split(", "),
);

const words = (value: unknown): string => (typeof value === "string" ? value : "");

/** The names an item can use: every variable, text class and asset of the design system. */
function namesOf(entries: DesignEntry[]): Set<string> {
  // The files of assets are long, so their names are added without them.
  const css = designCss(entries.filter((entry) => entry.section !== "assets"));
  const names = new Set([...css.matchAll(/(--ds-[\w-]+)\s*:/g)].map((match) => match[1]!));
  for (const entry of entries) {
    if (entry.section === "typography") names.add(`ds-text-${entry.slug}`);
    if (entry.section === "assets" && entry.data.kind !== "font") {
      names.add(`--ds-asset-${entry.slug}`);
      names.add(`asset:${entry.slug}`);
    }
  }
  return names;
}

/** The markup of an item: its HTML, or its React code, and its examples. */
const markupOf = (entry: DesignEntry): string => [words(entry.data.html), words(entry.data.react), ...examplesOf(entry.data).map((each) => each.code)].join("\n");

/** Variables that a package or Tailwind sets while the preview runs, so that no style sheet here has them. */
const SET_LATER = /^--(?:ds|tw|radix)-/;
const TAILWIND_THEME = /^--(?:color|text|font|font-weight|spacing|radius|shadow|inset-shadow|drop-shadow|text-shadow|blur|perspective|aspect|breakpoint|container|tracking|leading|ease|animate|default)(?:-|$)/;

/** The variables of its own that the project gives a value: in its style sheet, and in the code of every item. */
function ownVariables(entries: DesignEntry[], styles: string): { has: (name: string) => boolean } {
  const names = new Set<string>();
  const add = (text: string) => {
    for (const match of text.matchAll(/(?<![\w-])(--[\w-]+)["'`]?\]?\s*[:,]/g)) if (!/var\(\s*$/.test(text.slice(Math.max(0, match.index - 12), match.index))) names.add(match[1]!);
    for (const match of text.matchAll(/@property\s+(--[\w-]+)/g)) names.add(match[1]!);
  };
  add(withoutComments(styles));
  for (const entry of entries) if (isCodeEntry(entry)) for (const text of [withoutComments(words(entry.data.css)), markupOf(entry), words(entry.data.js), ...(modulesIn(entry.data)?.files ?? []).filter((file) => isCodeFile(file.path) || isStyleFile(file.path)).map((file) => file.code)]) add(text);
  const tailwind = /tailwindcss|@tailwind\b|@theme\b/.test(styles);
  return { has: (name) => names.has(name) || SET_LATER.test(name) || (tailwind && TAILWIND_THEME.test(name)) };
}

function unknownIn(entry: DesignEntry, names: Set<string>, entries: DesignEntry[], own: { has: (name: string) => boolean }): string[] {
  const html = markupOf(entry);
  const files = (modulesIn(entry.data)?.files ?? []).filter((file) => isCodeFile(file.path) || isStyleFile(file.path));
  const code = [withoutComments(words(entry.data.css)), html, words(entry.data.js), ...files.map((file) => (isStyleFile(file.path) ? withoutComments(file.code) : file.code))].join("\n");
  // A name the code gives a value itself is its own.
  const made = new Set([...code.matchAll(/(?<![\w-])(--ds-[\w-]+)["'`]?\s*[:,]\s*[^)]/g)].filter((match) => !/var\(\s*$/.test(code.slice(Math.max(0, match.index - 40), match.index))).map((match) => match[1]!));
  const found = new Set<string>();
  // A name with a value to use in its place, such as var(--ds-color-line, #ddd), never leaves a hole.
  for (const match of code.matchAll(/var\(\s*(--ds-[\w-]+)\s*(,)?/g)) if (!match[2] && !names.has(match[1]!) && !made.has(match[1]!)) found.add(match[1]!);
  // A variable of the project's own that nothing sets, because its style sheet is not here: the rule then does nothing.
  for (const match of code.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) if (!own.has(match[1]!)) found.add(match[1]!);
  for (const match of code.matchAll(/(?<![\w-])(ds-text-[\w-]+)/g)) if (!names.has(match[1]!) && !code.includes(`.${match[1]!}`)) found.add(match[1]!);
  for (const match of html.matchAll(/\bsrc=(["'])\s*asset:([^"']+)\1/gi)) if (!names.has(`asset:${slugOf(match[2]!)}`)) found.add(`asset:${match[2]!.trim()}`);
  for (const each of unknownImports(entry, entries)) found.add(each);
  return [...found].slice(0, 40);
}

/** The names an item's code uses that the design system does not have, each once. */
export function unknownNames(entry: DesignEntry, entries: DesignEntry[], styles = ""): string[] {
  return unknownIn(entry, namesOf(entries), entries, ownVariables([...entries, entry], styles));
}

/** A colour in one way of writing it, "r,g,b,a", or null when it is not written as numbers. */
function colourKey(value: string): string | null {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (hex) {
    const long = hex.length < 5 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const [r, g, b, a] = [0, 2, 4, 6].map((at) => (long.slice(at, at + 2) === "" ? 255 : parseInt(long.slice(at, at + 2), 16)));
    return `${r},${g},${b},${Math.round((a! / 255) * 100) / 100}`;
  }
  const inside = /^rgba?\(([^)]*)\)$/.exec(text)?.[1];
  if (inside === undefined) return null;
  const parts = inside.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? Number(parts[3].slice(0, -1)) / 100 : Number(parts[3]);
  return `${Number(parts[0])},${Number(parts[1])},${Number(parts[2])},${Math.round(alpha * 100) / 100}`;
}

const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\((?:(?!rgba?\()[^)])*\)/gi;

/**
 * The colours and fonts written out in an item's code that the design system does not have. Black and white are left
 * out, and so are the colours of a shadow, which a design rarely names.
 */
export function namesOutside(entry: DesignEntry, entries: DesignEntry[]): { colours: { value: string; count: number }[]; fonts: string[] } {
  const known = new Set<string>();
  const fonts = new Set<string>();
  for (const each of entries) {
    if (each.section === "colours" || each.section === "strokes") for (const value of [each.data.light, each.data.colour, each.data.dark]) if (typeof value === "string") known.add(colourKey(value) ?? value);
    if (each.section === "typography") for (const family of words(each.data.family).split(",")) fonts.add((fontFamilyName(family) ?? "").toLowerCase());
    if (each.section === "assets" && each.data.kind === "font") fonts.add((fontFamilyName(each.data.family) ?? "").toLowerCase());
  }
  const html = markupOf(entry);
  const rules = [
    words(entry.data.css),
    // The styles of React code, such as style={{ color: "#f00" }}.
    words(entry.data.react),
    ...[...html.matchAll(/<style[^>]*(?:>([\s\S]*?)(?:<\/style>|$)|$)/gi)].map((match) => match[1] ?? ""),
    ...[...html.matchAll(/\bstyle\s*=\s*(["'])([\s\S]*?)\1/gi)].map((match) => match[2]!),
    // A drawing's own fields, such as fill="#f00".
    ...[...html.matchAll(/\b(fill|stroke|color|stop-color)\s*=\s*(["'])([^"']*)\2/gi)].map((match) => `${match[1]!}: ${match[3]!}`),
  ];
  const colours = new Map<string, { value: string; count: number }>();
  const other = new Map<string, string>();
  for (const [, field, given] of withoutComments(rules.join(";\n"))
    .replace(/url\((?:"[^"]*"|'[^']*'|(?:(?!url\()[^)])*)\)/gi, " ")
    .matchAll(/(?<![\w-])([\w-]+)\s*:\s*([^;{}]+)/g)) {
    const value = given!.trim();
    if (!/shadow|filter/i.test(field!)) {
      for (const [colour] of value.matchAll(COLOUR)) {
        const key = colourKey(colour);
        if (key === null || known.has(key) || /^(0,0,0|255,255,255),/.test(key)) continue;
        const kept = colours.get(key);
        if (kept) kept.count += 1;
        else colours.set(key, { value: colour.toLowerCase().length === 4 && colour.startsWith("#") ? `#${[...colour.slice(1).toLowerCase()].map((digit) => digit + digit).join("")}` : colour.toLowerCase(), count: 1 });
      }
    }
    const list = /^font-?family$/i.test(field!) ? value : /^font$/i.test(field!) ? (/(?<![\d.])[\d.]+(?:px|rem|em|%)(?:\s*\/\s*[\w.%]+)?\s+([\s\S]+)$/i.exec(value)?.[1] ?? "") : "";
    const family = list.startsWith("var(") ? null : fontFamilyName(list);
    if (family && !COMMON_FONTS.has(family.toLowerCase()) && !fonts.has(family.toLowerCase())) other.set(family.toLowerCase(), family);
  }
  return { colours: [...colours.values()].sort((a, b) => b.count - a.count), fonts: [...other.values()] };
}

/** `namesOutside` as one line for an agent, or null when there is nothing to say. */
export function outsideLine(entry: DesignEntry, entries: DesignEntry[]): string | null {
  const { colours, fonts } = namesOutside(entry, entries);
  if (colours.length === 0 && fonts.length === 0) return null;
  const shown = [...colours.slice(0, 8).map((each) => `colour ${each.value}${each.count > 1 ? ` (${each.count} times)` : ""}`), ...fonts.slice(0, 4).map((font) => `font ${font}`)];
  const left = Math.max(0, colours.length - 8) + Math.max(0, fonts.length - 4);
  return `${entry.name}: ${shown.join(", ")}${left > 0 ? ` and ${left} more` : ""}`;
}

/** What the screen shows of all this for a whole design system. */
export function checksOf(entries: DesignEntry[], styles = ""): DesignChecks {
  const given = new Set(entries.filter((entry) => entry.section === "assets" && entry.data.kind === "font").map((entry) => (fontFamilyName(entry.data.family) ?? "").toLowerCase()));
  const fonts = new Map<string, string>();
  for (const entry of entries) {
    if (entry.section !== "typography") continue;
    const family = fontFamilyName(entry.data.family);
    if (family && !COMMON_FONTS.has(family.toLowerCase()) && !given.has(family.toLowerCase())) fonts.set(family.toLowerCase(), family);
  }
  const names = namesOf(entries);
  const own = ownVariables(entries, styles);
  const broken: Record<string, string[]> = {};
  for (const entry of entries) {
    if (!isCodeEntry(entry)) continue;
    const found = unknownIn(entry, names, entries, own);
    if (found.length > 0) broken[entry.id] = found;
  }
  return { fonts: [...fonts.values()], names: broken };
}
