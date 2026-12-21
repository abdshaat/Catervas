import { request } from "./requestProgress";
import type { DesignComment, DesignEntry, DesignLibraryView, DesignSection, DesignSystemSummary, DesignSystemView } from "@catervas/daemon";

export type { DesignComment, DesignEntry, DesignLibraryView, DesignSection, DesignSystemSummary, DesignSystemView };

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
  { id: "animations", title: "Animations", about: "How things move, with their timing. Press Play to see one.", one: "animation", many: "animations", empty: "No animations yet." },
  { id: "mockups", title: "Mockups", about: "Whole screens, written by the agent or laid out by dragging components.", one: "mockup", many: "mockups", empty: "No mockups yet." },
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

let probe: CanvasRenderingContext2D | null = null;

/** A CSS colour as red, green and blue from 0 to 255, or null when the browser cannot read it. */
export function rgbOf(colour: string): [number, number, number] | null {
  try {
    probe ??= document.createElement("canvas").getContext("2d");
    if (!probe) return null;
    probe.fillStyle = "#010203";
    probe.fillStyle = colour;
    const read = String(probe.fillStyle);
    if (read === "#010203" && colour.trim().toLowerCase() !== "#010203") return null;
    if (read.startsWith("#")) return [parseInt(read.slice(1, 3), 16), parseInt(read.slice(3, 5), 16), parseInt(read.slice(5, 7), 16)];
    const parts = read.match(/[\d.]+/g)?.map(Number);
    return parts && parts.length >= 3 ? [parts[0]!, parts[1]!, parts[2]!] : null;
  } catch {
    return null;
  }
}

function luminance([r, g, b]: [number, number, number]): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** The contrast of two colours, from 1 to 21, or null when either cannot be read. */
export function contrast(a: string, b: string): number | null {
  const one = rgbOf(a);
  const two = rgbOf(b);
  if (!one || !two) return null;
  const [light, dark] = [luminance(one), luminance(two)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** What a contrast is good for, in WCAG's words: AAA, AA, AA for large text only, or too low. */
export function contrastGrade(ratio: number): { label: string; good: boolean } {
  if (ratio >= 7) return { label: "AAA", good: true };
  if (ratio >= 4.5) return { label: "AA", good: true };
  if (ratio >= 3) return { label: "Large text only", good: false };
  return { label: "Too low", good: false };
}

/** Whether text on a colour reads better in black or in white. */
export function inkOn(colour: string): "#14161a" | "#ffffff" {
  const dark = contrast(colour, "#14161a") ?? 0;
  const light = contrast(colour, "#ffffff") ?? 0;
  return dark >= light ? "#14161a" : "#ffffff";
}

/** The @font-face rules of the design's fonts, which the dashboard may load because they are inside the page. */
export function fontFaces(css: string): string {
  return (css.match(/@font-face \{[^}]*\}/g) ?? []).join("\n");
}

export const DEVICE_WIDTHS = [
  { id: "fit", label: "Fit", width: null },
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
