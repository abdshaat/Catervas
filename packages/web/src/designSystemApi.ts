import { request } from "./requestProgress";
import type { DesignComment, DesignDeleted, DesignEntry as KeptEntry, DesignLibraryView, DesignSection, DesignSystemSummary, DesignSystemView, DesignVersion } from "@catervas/daemon";

export type { DesignComment, DesignDeleted, DesignLibraryView, DesignSection, DesignSystemSummary, DesignSystemView, DesignVersion };
/** An item as the screen holds it, with when what it shows last changed (withShownAt). */
export type DesignEntry = KeptEntry & { shownAt?: number };

/** One call to the daemon for the Design System's screens: the answer, or an error with the daemon's plain words. */
export async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  const response = await request(route, { method, headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(data?.error ?? "Something went wrong.");
  return data as T;
}

export interface SectionInfo {
  id: DesignSection;
  title: string;
  /** One sentence on what the section holds, shown under its title. */
  about: string;
  /** What one item is called, for "Add a colour". */
  one?: string;
  /** What several are called, such as "corner sizes". */
  many?: string;
  /** What the section is empty of, said to the person with the way to fill it. */
  empty: string;
}

/** The sections in the order the app lists them, as the daemon keeps them (design-system.ts). */
export const SECTIONS: SectionInfo[] = [
  { id: "overview", title: "Overview", about: "What the project is, who it is for and how it feels.", empty: "No overview yet." },
  { id: "colours", title: "Colours", about: "Every colour, in the light and dark looks, with when to use it.", one: "colour", many: "colours", empty: "No colours yet." },
  { id: "typography", title: "Typography", about: "The text styles: font, size, weight and spacing.", one: "text style", many: "text styles", empty: "No text styles yet." },
  { id: "spacing", title: "Spacing", about: "The steps of space between and inside things.", one: "space", many: "spaces", empty: "No spacing steps yet." },
  { id: "radius", title: "Corner radius", about: "How round the corners of each kind of thing are.", one: "radius", many: "corner sizes", empty: "No corner sizes yet." },
  { id: "shadows", title: "Shadows", about: "The shadows that lift things off the page.", one: "shadow", many: "shadows", empty: "No shadows yet." },
  { id: "strokes", title: "Strokes", about: "The lines around and between things.", one: "stroke", many: "strokes", empty: "No strokes yet." },
  { id: "components", title: "Components", about: "The building blocks, such as buttons and cards, running live.", one: "component", many: "components", empty: "No components yet." },
  { id: "animations", title: "Animations", about: "How things move, with their timing. Press Play to see one move.", one: "animation", many: "animations", empty: "No animations yet." },
  { id: "mockups", title: "Mockups", about: "Whole screens. Approve the ones that agents are to build.", one: "mockup", many: "mockups", empty: "No mockups yet." },
  { id: "voice", title: "Communication style", about: "How the product talks to its users.", empty: "No communication style yet." },
  { id: "assets", title: "Assets", about: "Logos, icons, pictures and fonts. Drop files here to add them.", one: "asset", many: "assets", empty: "No assets yet." },
];

export const sectionInfo = (id: DesignSection) => SECTIONS.find((section) => section.id === id)!;

export const CODE_SECTIONS: DesignSection[] = ["components", "animations", "mockups"];

/** An Animations item that is a speed or an easing for small movements, kept as a CSS variable, not code (design-system.ts). */
export type MotionKind = "speed" | "easing";

export function motionKindOf(entry: Pick<DesignEntry, "section" | "data">): MotionKind | null {
  if (entry.section !== "animations") return null;
  return entry.data.kind === "speed" || entry.data.kind === "easing" ? entry.data.kind : null;
}

/** Whether an item is code that runs in a closed frame: a component, a mockup, or an animation that is not a speed or an easing. */
export function isCodeEntry(entry: Pick<DesignEntry, "section" | "data">): boolean {
  return CODE_SECTIONS.includes(entry.section) && motionKindOf(entry) === null;
}

/** A speed's or an easing's CSS variable, as the daemon writes it: "fast" is --ds-motion-fast and "ease out" is --ds-ease-out. */
export function motionVariable(kind: MotionKind, slug: string): string {
  const word = kind === "speed" ? "motion" : "ease";
  const rest = slug.startsWith(`${word}-`) ? slug.slice(word.length + 1) : kind === "speed" && slug.startsWith("speed-") ? slug.slice(6) : slug;
  return `--ds-${word}-${rest}`;
}

/** An easing as the four numbers of a cubic Bézier curve, for drawing it, or null for steps and other shapes. */
export function easingCurve(value: string): [number, number, number, number] | null {
  const named: Record<string, [number, number, number, number]> = {
    linear: [0, 0, 1, 1],
    ease: [0.25, 0.1, 0.25, 1],
    "ease-in": [0.42, 0, 1, 1],
    "ease-out": [0, 0, 0.58, 1],
    "ease-in-out": [0.42, 0, 0.58, 1],
  };
  const words = value.trim().toLowerCase();
  if (named[words]) return named[words];
  const match = /^cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)$/.exec(words);
  if (!match) return null;
  const numbers = match.slice(1).map(Number) as [number, number, number, number];
  return numbers.every((each) => Number.isFinite(each)) ? numbers : null;
}

/** Whether a section holds nothing yet. */
export function isEmpty(view: DesignSystemView, section: DesignSection): boolean {
  if (section === "overview" || section === "voice") return Object.keys(view.sections[section].data).length === 0 && view.sections[section].notes === "";
  return !view.entries.some((entry) => entry.section === section);
}

/** The open comments on a thing, a reply never counted. */
export function openCommentsOn(view: DesignSystemView, target: string): DesignComment[] {
  return view.comments.filter((comment) => comment.target === target && comment.parentId === null && comment.state === "open");
}

// Contrast, as WCAG 2 measures it, between two colours the browser can read.

type Rgba = [number, number, number, number];

/** A colour written as numbers, read without the browser: #rgb, #rrggbb, with or without see-through, and rgb(). */
function written(colour: string): Rgba | null {
  const text = colour.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (hex) {
    const long = hex.length < 5 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const at = (from: number) => parseInt(long.slice(from, from + 2), 16);
    return [at(0), at(2), at(4), long.length === 8 ? at(6) / 255 : 1];
  }
  const parts = /^rgba?\(([^)]*)\)$/.exec(text)?.[1]?.split(/[\s,/]+/).filter(Boolean);
  if (!parts || parts.length < 3 || parts.slice(0, 3).some((part) => !/^-?[\d.]+$/.test(part))) return null;
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? Number(parts[3].slice(0, -1)) / 100 : Number(parts[3]);
  return Number.isFinite(alpha) ? [Number(parts[0]), Number(parts[1]), Number(parts[2]), alpha] : null;
}

let probe: CanvasRenderingContext2D | null = null;

/** A CSS colour as red, green and blue from 0 to 255 and how solid it is from 0 to 1, or null when the browser cannot read it. */
export function rgbaOf(colour: string): Rgba | null {
  const read = written(colour);
  if (read) return read;
  try {
    probe ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
    if (!probe) return null;
    // A colour the browser cannot read leaves the one before it.
    probe.fillStyle = "#010203";
    probe.fillStyle = colour;
    if (probe.fillStyle === "#010203") return null;
    // Painted and read back, because the browser gives a colour such as oklch(0.6 0.1 150) back in its own words.
    probe.clearRect(0, 0, 1, 1);
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!, a! / 255];
  } catch {
    return null;
  }
}

/** A colour as it looks on another. */
function onTop([r, g, b, a]: Rgba, under: Rgba): Rgba {
  const mix = (top: number, bottom: number) => top * a + bottom * (1 - a);
  return [mix(r, under[0]), mix(g, under[1]), mix(b, under[2]), 1];
}

function luminance([r, g, b]: Rgba): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * The contrast of a colour on another, from 1 to 21, or null when either cannot be read. `page` is what shows through
 * where the colour under it is see-through.
 */
export function contrast(colour: string, on: string, page = "#ffffff"): number | null {
  const top = rgbaOf(colour);
  const under = rgbaOf(on);
  const paper = rgbaOf(page);
  if (!top || !under || !paper) return null;
  const ground = onTop(under, paper);
  const [light, dark] = [luminance(onTop(top, ground)), luminance(ground)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** What a contrast is good for: any text, large text only, or no text. WCAG asks 4.5 for text and 3 for large text. */
export function contrastGrade(ratio: number): { label: string; good: boolean } {
  if (ratio >= 4.5) return { label: "Easy to read", good: true };
  if (ratio >= 3) return { label: "Large text only", good: false };
  return { label: "Hard to read", good: false };
}

/** Whether text on a colour reads better in black or in white. */
export function inkOn(colour: string, page = "#ffffff"): "#14161a" | "#ffffff" {
  const dark = contrast("#14161a", colour, page) ?? 0;
  const light = contrast("#ffffff", colour, page) ?? 0;
  return dark >= light ? "#14161a" : "#ffffff";
}

// What the screen works out from the items (25 December 2026).

const words = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The colours in their groups, in the order the groups first come. Colours without one are last, as "Other". */
export function colourGroups(entries: DesignEntry[]): { name: string | null; entries: DesignEntry[] }[] {
  const groups = new Map<string, { name: string | null; entries: DesignEntry[] }>();
  const other: DesignEntry[] = [];
  for (const entry of entries) {
    const name = words(entry.data.group);
    if (name === "") other.push(entry);
    else if (groups.has(name.toLowerCase())) groups.get(name.toLowerCase())!.entries.push(entry);
    else groups.set(name.toLowerCase(), { name, entries: [entry] });
  }
  if (groups.size === 0) return entries.length > 0 ? [{ name: null, entries }] : [];
  return [...groups.values(), ...(other.length > 0 ? [{ name: "Other", entries: other }] : [])];
}

/** The page's own colour in both looks, which a see-through colour is drawn on. */
export function pageColours(entries: DesignEntry[]): { light: string; dark: string } {
  const colours = entries.filter((entry) => entry.section === "colours");
  const sitOn = (entry: DesignEntry) => colours.filter((each) => words(each.data.on).toLowerCase() === entry.name.toLowerCase()).length;
  const most = colours.reduce<DesignEntry | null>((best, entry) => (sitOn(entry) > (best ? sitOn(best) : 0) ? entry : best), null);
  const page = most ?? colours.find((entry) => /^(page|canvas|background|paper|surface)\b/i.test(entry.name) && words(entry.data.light) !== "");
  if (!page) return { light: "#ffffff", dark: "#14161a" };
  return { light: words(page.data.light), dark: words(page.data.dark) || words(page.data.light) };
}

/** What a colour looks like on the page, as a CSS background: the page's colour with the colour painted over it. */
export const paintedOn = (colour: string, page: string): string => `linear-gradient(${colour}, ${colour}), ${page}`;

/** The name that code uses for an item, for a button that copies it, or null for an item that has none. */
export function copyName(entry: DesignEntry): string | null {
  const kinds: Partial<Record<DesignSection, string>> = { colours: "color", spacing: "space", radius: "radius", shadows: "shadow", strokes: "stroke" };
  if (kinds[entry.section]) return `var(--ds-${kinds[entry.section]}-${entry.slug})`;
  if (entry.section === "typography") return `ds-text-${entry.slug}`;
  if (entry.section === "assets") return entry.data.kind === "font" ? null : `asset:${entry.slug}`;
  const motion = motionKindOf(entry);
  return motion ? `var(${motionVariable(motion, entry.slug)})` : null;
}

/**
 * The items that hold every word: those with the words in their names first, then those that say them about themselves,
 * each in the order of the sections. A value and the name that code uses count too.
 */
export function findEntries(view: DesignSystemView, typed: string): DesignEntry[] {
  const wanted = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return [];
  const order = new Map(SECTIONS.map((section, index) => [section.id, index]));
  const holds = (text: string) => wanted.every((word) => text.includes(word));
  const about = (entry: DesignEntry) =>
    [entry.name, copyName(entry), ...["description", "usage", "group", "light", "dark", "value", "colour", "family", "size", "state", "kind"].map((field) => words(entry.data[field]))].join(" ").toLowerCase();
  return view.entries
    .filter((entry) => holds(about(entry)))
    .map((entry) => ({ entry, rank: (holds(entry.name.toLowerCase()) ? 0 : 100) + (order.get(entry.section) ?? 0) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ entry }) => entry);
}

/** The longest a space is drawn, so that every bar starts and ends inside its row. */
const BAR_MAX = 240;

/** A space as the width of a bar. A length in pixels that is longer than the row is cut, and the row says so. */
export function barOf(value: string): { width: string; cut: boolean } {
  const pixels = /^((?:\d+(?:\.\d+)?|\.\d+))px$/.exec(value.trim());
  return pixels && Number(pixels[1]) > BAR_MAX ? { width: `${BAR_MAX}px`, cut: true } : { width: value, cut: false };
}

/** How much a preview is shrunk: to the room it has, and to a height where one is given, but never made larger. */
export function previewScale({ width, height, room, maxHeight, full = false }: { width: number; height: number; room: number | null; maxHeight?: number; full?: boolean }): number {
  if (full || !room) return 1;
  return Math.min(1, room / width, maxHeight ? maxHeight / height : 1);
}

/** What a mockup is to the project, as the daemon keeps it (design-system.ts). */
export const MOCKUP_STATES = [
  { id: "proposal", label: "Proposal", many: "Proposals", about: "An idea. Nobody agreed to it yet." },
  { id: "approved", label: "Approved", many: "Approved", about: "The agreed screen. Agents build this one." },
  { id: "built", label: "Built", many: "Built", about: "A screen that the product has." },
  { id: "old", label: "Old", many: "Old", about: "Kept to look back at. It no longer counts." },
] as const;
export type MockupState = (typeof MOCKUP_STATES)[number]["id"];

/** A component's states and kinds, each with the code that shows it. */
export interface DesignExample {
  name: string;
  code: string;
}
export const examplesOf = (entry: DesignEntry): DesignExample[] => (Array.isArray(entry.data.examples) ? (entry.data.examples as DesignExample[]) : []);

/** What Catervas read in an item's React code when it was saved (design-system-react.ts). */
export interface ReactParts {
  exports: string[];
  uses?: string[];
  props?: { name: string; type?: string; required?: boolean; default?: string; about?: string }[];
}
export const partsOf = (entry: DesignEntry): ReactParts | null => (typeof entry.data.react === "string" && entry.data.react !== "" ? ((entry.data.parts as ReactParts | undefined) ?? { exports: [] }) : null);

const VALUE_SECTIONS = new Set(["colours", "typography", "spacing", "radius", "shadows", "strokes", "assets"]);

/**
 * When what each item shows last changed: the item itself, a component it is made of, or a value such as a colour. A
 * preview is loaded again when this moves, so that a mockup never shows an older button than Components does.
 */
export function withShownAt(entries: DesignEntry[]): DesignEntry[] {
  const values = Math.max(0, ...entries.filter((each) => VALUE_SECTIONS.has(each.section) || motionKindOf(each) !== null).map((each) => each.changedAt));
  const byId = new Map(entries.map((each) => [each.id, each]));
  const latest = (entry: DesignEntry, seen: Set<string>): number => {
    seen.add(entry.id);
    return Math.max(entry.changedAt, ...(partsOf(entry)?.uses ?? []).filter((id) => !seen.has(id) && byId.has(id)).map((id) => latest(byId.get(id)!, seen)));
  };
  return entries.map((each) => ({ ...each, shownAt: Math.max(values, latest(each, new Set())) }));
}

/** The items that use this one, in their React code or on their canvas. */
export function usersOf(entry: DesignEntry, entries: DesignEntry[]): DesignEntry[] {
  return entries.filter((each) => each.id !== entry.id && (partsOf(each)?.uses?.includes(entry.id) || (each.data.canvas as { placed?: { entry: string }[] } | undefined)?.placed?.some((placed) => placed.entry === entry.id)));
}

/** What the fields of an item are called where the history names them. The others go by their own names. */
const FIELD_WORDS: Record<string, string> = {
  html: "HTML",
  react: "React code",
  css: "CSS",
  styles: "style sheet",
  js: "script",
  light: "light value",
  dark: "dark value",
  on: "colour it sits on",
  lineHeight: "line height",
  letterSpacing: "letter spacing",
  transform: "capital letters",
  family: "font",
  sample: "sample text",
  usage: "use",
  canvas: "layout",
  svg: "drawing",
  dataUrl: "file",
  trigger: "start",
  files: "files of the project",
  modules: "files that came with it",
  readingLevel: "reading level",
  density: "amount of explanation",
  use: "words to use",
  avoid: "words to avoid",
};

/** What a version changed, as one line: "Changed the HTML and the CSS". */
export function changeWords(changed: string[], number = 0): string {
  if (changed.length === 0) return number === 1 ? "First version" : "Oldest version kept";
  const words = changed.map((field) => `the ${FIELD_WORDS[field] ?? field}`);
  return `Changed ${words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`}`;
}

/** A value of an earlier version in short, or null for what is no value, such as code. */
export function valueWords(data: Record<string, unknown> | undefined): string | null {
  if (!data) return null;
  if (words(data.light) !== "") return [words(data.light), words(data.dark) && `dark ${words(data.dark)}`].filter(Boolean).join(", ");
  if (words(data.family) !== "") return [words(data.family).split(",")[0]!.replace(/["']/g, "").trim(), words(data.size), words(data.weight)].filter(Boolean).join(", ");
  if (words(data.value) !== "") return words(data.value);
  if (words(data.notes) !== "") return words(data.notes).replace(/\s+/g, " ").slice(0, 160);
  if (words(data.width) !== "") return [words(data.width), words(data.style) || "solid", words(data.colour)].filter(Boolean).join(" ");
  return null;
}

/** The room that a preview keeps at the left and the right of a component, inside its frame (#ds-stage). */
const STAGE_ROOM = 48;

/**
 * How wide the frame of an item is, or null when nothing says it. A component has its own width inside the frame's room,
 * because a badge "120 wide" broke onto two lines in the 72 pixels that were left of it.
 */
export function seenWidth(entry: Pick<DesignEntry, "section" | "data">): number | null {
  const own = typeof entry.data.width === "number" ? entry.data.width : null;
  if (entry.section === "mockups") return own ?? 1280;
  return own === null ? null : own + STAGE_ROOM;
}

export function mockupState(entry: DesignEntry): MockupState | null {
  if (entry.section !== "mockups") return null;
  return MOCKUP_STATES.find((state) => state.id === entry.data.state)?.id ?? null;
}

/** The colour of a frame's page as the frame tells it, or null when it has none or tells something else. */
export function groundOf(value: unknown): string | null {
  return typeof value === "string" && value.length < 100 && /^[a-z]+\([\w\s.,%/+-]+\)$/i.test(value) && !/^rgba\(.*,\s*0\)$/.test(value) && !/^(?:url|var|image)/i.test(value) ? value : null;
}

/** The @font-face rules of the design's fonts, which the dashboard may load because they are inside the page. */
export function fontFaces(css: string): string {
  return (css.match(/@font-face \{[^}]*\}/g) ?? []).join("\n");
}

export const DEVICE_WIDTHS = [
  { id: "fit", label: "Own size", width: null },
  { id: "phone", label: "Phone", width: 390 },
  { id: "tablet", label: "Tablet", width: 768 },
  { id: "desktop", label: "Desktop", width: 1280 },
] as const;
export type DeviceWidth = (typeof DEVICE_WIDTHS)[number]["id"];

/** Apply a drag to the current list so a refresh can still add or remove entries. */
export function placeEntry<T extends { id: string }>(rows: T[], id: string, before: string | null): T[] {
  const picked = rows.find(row => row.id === id);
  if (!picked || id === before) return rows;
  const rest = rows.filter(row => row.id !== id);
  const at = before === null ? rest.length : rest.findIndex(row => row.id === before);
  if (at < 0) return rows;
  rest.splice(at, 0, picked);
  return rest;
}
