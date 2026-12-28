import { z } from "zod";
import { CatervasError } from "./errors.js";
import { newId } from "./names.js";
import { checksOf, outsideLine, unknownNames, type DesignChecks } from "./design-system-check.js";
import type { WorkspaceItems } from "./items.js";
import type { Store } from "./store.js";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { changedFields, DesignVersions, type DesignContent, type DesignDeleted, type DesignVersion } from "./design-system-versions.js";
import { examplesOf, isReact, knowsImport, missingPackages, modulesIn, planReact, readReact } from "./design-system-react.js";
import { sizeOfItem, type Knows } from "./design-system-modules.js";
import type { FromFiles } from "./design-system-files.js";
import { checkStyles, classesWithoutRules, sheetOf, stylesFor, withoutComments } from "./design-system-styles.js";
import { withoutUnusedFiles } from "./design-system-used.js";
import { readyForReact } from "./react-code.js";

/*
 * The Design System app under Apps (owner, 7 December 2026; design on the page
 * "Design System app (design)"). Each workspace holds a library of design systems (owner, 7 December 2026), each the
 * look and the voice of a project or a part of it, in twelve sections. People change it on its screen, and agents
 * with the tools read_design_system, write_design_system and comment_on_design_system. An agent can write a
 * component, an animation or a whole screen as HTML, CSS and a script; the screen shows it running inside a closed
 * frame (`frameHtml`, served with a policy of its own by the route in design-system-routes.ts), which reaches nothing
 * outside itself.
 */

/** The sections, in the order the app lists them. */
export const DESIGN_SECTIONS = [
  "overview",
  "colours",
  "typography",
  "spacing",
  "radius",
  "shadows",
  "strokes",
  "components",
  "animations",
  "mockups",
  "voice",
  "assets",
] as const;
export type DesignSection = (typeof DESIGN_SECTIONS)[number];

/**
 * The first family of a CSS font-family list, without its quotes: "'Inter', sans-serif" gives "Inter". A generic
 * family alone, such as "serif", is given as it is. Null for anything that is not a word list.
 */
export function fontFamilyName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const first = value.split(",")[0]!.trim().replace(/^["']|["']$/g, "").trim();
  return first === "" || first.length > 80 ? null : first;
}

/** The sections that hold fields of their own rather than a list of entries. */
export const FORM_SECTIONS: readonly DesignSection[] = ["overview", "voice"];
/** The sections whose entries are code that runs in the closed frame. */
export const CODE_SECTIONS: readonly DesignSection[] = ["components", "animations", "mockups"];

/** What each section is called, for the tools' answers. */
export const SECTION_TITLES: Record<DesignSection, string> = {
  overview: "Overview",
  colours: "Colours",
  typography: "Typography",
  spacing: "Spacing",
  radius: "Corner radius",
  shadows: "Shadows",
  strokes: "Strokes",
  components: "Components",
  animations: "Animations",
  mockups: "Mockups",
  voice: "Communication style",
  assets: "Assets",
};

// Rows as the store keeps them.
export interface DesignSystemRow {
  id: string;
  name: string;
  position: number;
  created_at: number;
  created_by: string | null;
}
export interface DesignSectionRow {
  section: string;
  notes: string;
  data: string;
  changed_at: number;
  changed_by: string | null;
}
export interface DesignEntryRow {
  id: string;
  section: string;
  name: string;
  position: number;
  data: string;
  changed_at: number;
  changed_by: string | null;
}
export interface DesignCommentRow {
  id: string;
  target: string;
  parent_id: string | null;
  kind: string;
  text: string;
  x: number | null;
  y: number | null;
  author: string;
  by_agent: number;
  state: string;
  created_at: number;
  closed_at: number | null;
  closed_by: string | null;
  card_id: string | null;
}

// Limits, so that one design system stays small enough to send to the screen at once.
const NAME_MAX = 80;
const TEXT_MAX = 2_000;
const NOTES_MAX = 20_000;
const CODE_MAX = 120_000;
const SVG_MAX = 300_000;
const PICTURE_FILE_MAX = 300_000;
const DATA_URL_MAX = 3_000_000;
const ENTRIES_MAX = 300;
/** The most characters of code and files in one design system. All of it is read together for each view. */
const SYSTEM_SIZE_MAX = 60_000_000;

/** The items in the order in which the store gives them. */
const inOrder = (entries: DesignEntry[]): DesignEntry[] => entries.sort((a, b) => (a.section === b.section ? a.position - b.position || a.changedAt - b.changedAt : a.section < b.section ? -1 : 1));
/** The most design systems a workspace holds, not counting those in the Deleted list. */
export const DESIGN_SYSTEMS_MAX = 50;
const SYSTEMS_MAX = DESIGN_SYSTEMS_MAX;
const COMMENTS_MAX = 2_000;
const COMMENT_MAX = 4_000;

/**
 * A value that goes into the frame's style sheet, such as a colour or a shadow. It may not hold the marks that end a
 * rule or the style sheet itself, so that a value can never change more than its own variable.
 */
const cssValue = (max = 200) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[<>{};\\]|\/\*/.test(value), "A value may not hold < > { } ; \\ or /*.");
const optionalCss = (max = 200) => cssValue(max).optional().nullable();
const text = (max = TEXT_MAX) => z.string().trim().max(max).optional().nullable();
/**
 * A width or a height that a frame is seen at, in pixels. Agents write "320px" too, and "100%" when they mean no size.
 * A size outside the frame's own limits becomes the nearest one, because a badge of 32 pixels is no mistake.
 */
const pixels = (min: number, max: number) =>
  z.preprocess((value) => {
    const size = typeof value === "string" ? Number(/^(\d+(?:\.\d+)?)\s*(?:px)?$/i.exec(value.trim())?.[1] ?? NaN) : value;
    return typeof size !== "number" ? size : Number.isFinite(size) && size > 0 ? Math.min(max, Math.max(min, size)) : undefined;
  }, z.number().optional().nullable());

const CANVAS = z.object({
  width: z.coerce.number().min(200).max(4000).default(1200),
  height: z.coerce.number().min(200).max(6000).default(800),
  placed: z
    .array(
      z.object({
        entry: z.string().min(1).max(60),
        x: z.coerce.number().min(-4000).max(8000),
        y: z.coerce.number().min(-4000).max(12000),
        w: z.coerce.number().min(40).max(4000),
        h: z.coerce.number().min(30).max(6000),
        /** The one example of the component to show. Left out, the frame shows all of them. */
        example: z.string().trim().max(NAME_MAX).optional(),
      }),
    )
    .max(80),
});

/** The kinds of an Animations item that are values, not code: speeds and easings for small movements. */
export const MOTION_KINDS = ["speed", "easing"] as const;
export type MotionKind = (typeof MOTION_KINDS)[number];
const SPEED_SHAPE = /^\d{1,5}(\.\d{1,3})?m?s$/;
const EASING_SHAPE = /^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|(cubic-bezier|steps|linear)\([^()]*\))$/;

/** The kind of an Animations item that is a speed or an easing, or null for an animation of code. */
export function motionKindOf(entry: { section: string; data: Record<string, unknown> }): MotionKind | null {
  if (entry.section !== "animations") return null;
  return entry.data.kind === "speed" || entry.data.kind === "easing" ? entry.data.kind : null;
}

/** Whether an entry is code that runs in the closed frame: a component, a mockup or an animation that is not a speed or an easing. */
export function isCodeEntry(entry: { section: DesignSection; data: Record<string, unknown> }): boolean {
  return CODE_SECTIONS.includes(entry.section) && motionKindOf(entry) === null;
}

/**
 * The CSS variable of a speed or an easing: "fast" is --ds-motion-fast and "ease out" is --ds-ease-out, so a name that
 * already starts with the word of its kind does not say it twice.
 */
export function motionVariable(kind: MotionKind, slug: string): string {
  const word = kind === "speed" ? "motion" : "ease";
  const rest = slug.startsWith(`${word}-`) ? slug.slice(word.length + 1) : kind === "speed" && slug.startsWith("speed-") ? slug.slice(6) : slug;
  return `--ds-${word}-${rest}`;
}

/** What a mockup is to the project: an idea, the agreed screen, a screen that the product has, or one that no longer counts. */
export const MOCKUP_STATES = ["proposal", "approved", "built", "old"] as const;

/** What a mockup shows. An agent's change to any of these ends a person's approval, which was for what they saw. */
const SHOWN_FIELDS = ["html", "react", "modules", "css", "js", "canvas", "width", "height"];

/** The files of the project that the code imports, which Catervas took with it (design-system-modules.ts). */
const modules = () => {
  const links = z.record(z.string().max(400), z.string().max(400));
  return z.object({ links, files: z.array(z.object({ path: z.string().min(1).max(400), code: z.string().max(PICTURE_FILE_MAX), links })).max(80) }).optional().nullable();
};
/** Code written in React (design-system-react.ts), in place of the HTML and the script. */
const react = () => z.string().max(CODE_MAX).optional().nullable();
/** A component's states and kinds, each with the code that shows it: JSX for a component in React, else HTML. */
const EXAMPLES = z
  .array(z.object({ name: z.string().trim().min(1).max(NAME_MAX), code: z.string().trim().min(1).max(20_000) }))
  .max(24)
  .refine((examples) => new Set(examples.map((each) => each.name)).size === examples.length, "Two examples have the same name.");

/** The files of the agent's project that an item's code came from, by the part they hold (design-system-files.ts). */
const files = () => z.record(z.string().max(20), z.string().max(400)).optional().nullable();

/** What an entry of each section holds besides its name. */
const ENTRY_DATA: Record<Exclude<DesignSection, "overview" | "voice">, z.ZodType<Record<string, unknown>>> = {
  colours: z.object({
    light: cssValue(),
    dark: optionalCss(),
    usage: text(),
    on: text(NAME_MAX),
    group: text(NAME_MAX),
  }),
  typography: z.object({
    family: cssValue(300),
    size: cssValue(40),
    weight: optionalCss(20),
    lineHeight: optionalCss(40),
    letterSpacing: optionalCss(40),
    transform: z.enum(["none", "uppercase", "lowercase", "capitalize"]).optional().nullable(),
    usage: text(),
    sample: text(300),
  }),
  spacing: z.object({ value: cssValue(60), usage: text() }),
  radius: z.object({ value: cssValue(60), usage: text() }),
  shadows: z.object({ value: cssValue(400), dark: optionalCss(400), usage: text() }),
  strokes: z.object({
    width: cssValue(40),
    style: z.enum(["solid", "dashed", "dotted", "double"]).optional().nullable(),
    colour: optionalCss(),
    /** The colour in the dark look (25 December 2026). Without it, a light line crossed every dark screen. */
    dark: optionalCss(),
    usage: text(),
  }),
  components: z.object({
    description: text(),
    usage: text(),
    html: z.string().max(CODE_MAX).default(""),
    react: react(),
    files: files(),
    modules: modules(),
    examples: EXAMPLES.optional().nullable(),
    css: z.string().max(CODE_MAX).optional().nullable(),
    js: z.string().max(CODE_MAX).optional().nullable(),
    /** The width it is seen at, in pixels. Left out, the frame gives it the room its content asks for. */
    width: pixels(120, 4000),
    height: pixels(40, 4000),
  }),
  animations: z.object({
    /**
     * What the item is (8 December 2026): an animation to show (the default, code that runs in
     * the frame), or a speed or an easing for small movements, such as hover and press, kept as a CSS variable.
     */
    kind: z.enum(["animation", "speed", "easing"]).optional().nullable(),
    /** A speed's time, such as 120ms, or an easing's timing function, such as cubic-bezier(0.2, 0, 0, 1). */
    value: optionalCss(120),
    description: text(),
    usage: text(),
    html: z.string().max(CODE_MAX).default(""),
    react: react(),
    files: files(),
    modules: modules(),
    css: z.string().max(CODE_MAX).optional().nullable(),
    js: z.string().max(CODE_MAX).optional().nullable(),
    duration: text(40),
    easing: text(120),
    trigger: text(300),
    width: pixels(120, 4000),
    height: pixels(40, 4000),
  }),
  mockups: z.object({
    description: text(),
    usage: text(),
    html: z.string().max(CODE_MAX).optional().nullable(),
    react: react(),
    files: files(),
    modules: modules(),
    css: z.string().max(CODE_MAX).optional().nullable(),
    js: z.string().max(CODE_MAX).optional().nullable(),
    width: pixels(240, 4000),
    height: pixels(200, 6000),
    canvas: CANVAS.optional().nullable(),
    /** Whether this screen is the one to build (25 December 2026). Only a person approves one (saveEntry). */
    state: z.enum(MOCKUP_STATES).optional().nullable(),
  }),
  assets: z.object({
    kind: z.enum(["logo", "icon", "picture", "font", "other"]).default("other"),
    svg: z.string().max(SVG_MAX).optional().nullable(),
    dataUrl: z
      .string()
      .max(DATA_URL_MAX)
      .regex(/^data:(image\/(png|jpeg|gif|webp|svg\+xml)|font\/(woff2?|ttf|otf)|application\/(font-woff2?|x-font-ttf|octet-stream));base64,[A-Za-z0-9+/=]+$/, "A file must be a picture or a font, given as a data address in base64.")
      .optional()
      .nullable(),
    family: optionalCss(120),
    usage: text(),
    background: optionalCss(),
    files: files(),
  }),
};

const OVERVIEW = z.object({
  name: text(NAME_MAX),
  summary: text(),
  audience: text(),
  personality: z.array(z.string().trim().min(1).max(60)).max(12).optional().nullable(),
  principles: z.array(z.string().trim().min(1).max(300)).max(20).optional().nullable(),
  /** The project's own style sheet, which goes into every preview (design-system-styles.ts). */
  styles: z.string().max(CODE_MAX).optional().nullable(),
  files: files(),
});

const VOICE = z.object({
  /** 1 is "few words, more symbols", 5 is "explain everything fully". */
  density: z.coerce.number().int().min(1).max(5).optional().nullable(),
  tone: text(),
  readingLevel: text(200),
  symbols: text(),
  use: z.array(z.string().trim().min(1).max(120)).max(60).optional().nullable(),
  avoid: z.array(z.string().trim().min(1).max(120)).max(60).optional().nullable(),
  examples: z
    .array(z.object({ poor: z.string().trim().max(600).default(""), good: z.string().trim().min(1).max(600), why: text(400) }))
    .max(20)
    .optional()
    .nullable(),
});

export interface DesignEntry {
  id: string;
  section: DesignSection;
  name: string;
  /** The name as it is written in a CSS variable, such as "brand-blue". */
  slug: string;
  position: number;
  data: Record<string, unknown>;
  changedAt: number;
  changedBy: string | null;
}

export interface DesignComment {
  id: string;
  /** The entry it is about, or "section:<name>" for a whole section. */
  target: string;
  parentId: string | null;
  kind: "comment" | "suggestion";
  text: string;
  /** Where on a preview it was put, from 0 to 1 across and down; null when it is not on a spot. */
  x: number | null;
  y: number | null;
  author: string;
  byAgent: boolean;
  state: "open" | "done";
  createdAt: number;
  closedAt: number | null;
  closedBy: string | null;
  /** The card that sent it to the workspace's agent, when someone sent it. */
  /** The thread the request went to with "Send to" (before threads, a card); the store keeps it as card_id. */
  threadId: string | null;
}

export interface DesignSectionView {
  notes: string;
  data: Record<string, unknown>;
  changedAt: number | null;
  changedBy: string | null;
}

/** One design system as the library's card shows it: its name and a short account of what it holds. */
export interface DesignSystemSummary {
  id: string;
  name: string;
  /** The Overview's summary, when it has one. */
  summary: string | null;
  /** The first colours, in their light look, for the card's strip of colour. */
  colours: string[];
  /**
   * The first font families of its text styles, the first one first and none twice, at most two, such as
   * ["Schibsted Grotesk", "Geist"], for the "Aa" on its card in the Artifacts place.
   */
  fonts: string[];
  /** How many items each section of lists holds. */
  counts: Partial<Record<DesignSection, number>>;
  /** How many of the twelve sections hold something. */
  filled: number;
  openComments: number;
  createdAt: number;
  createdBy: string | null;
  /** When anything in it last changed, or when it was made. */
  changedAt: number;
}

export interface DesignLibraryView {
  systems: DesignSystemSummary[];
  stamp: number;
  agent: string | null;
}

export interface DesignSystemView {
  /** Which design system of the workspace's library this is. */
  system: { id: string; name: string };
  sections: Record<DesignSection, DesignSectionView>;
  entries: DesignEntry[];
  comments: DesignComment[];
  /** The design's values as CSS variables, as the frame and an agent's own code use them. */
  css: string;
  /** Changes each time anything in this workspace's design systems changes, for the screen to ask cheaply. */
  stamp: number;
  /** The workspace's agent that a suggestion goes to, or null when there is none. */
  agent: string | null;
  /** That agent's id, so that the screen can open the thread of a request. */
  agentId: string | null;
  /** What is missing or broken in the design system, found by Catervas (design-system-check.ts). */
  checks: DesignChecks;
  /** The items that were deleted and can come back, the newest deletion first (design-system-versions.ts). */
  deleted: DesignDeleted[];
}

/** Who changes something: a person by name, or an agent. */
export interface DesignAuthor {
  name: string;
  agent: boolean;
  /** The person's id, for a card made on their behalf. */
  personId?: string | null;
}

/** The name as a CSS variable writes it: small letters, digits and dashes. */
export function slugOf(name: string): string {
  return (
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "item"
  );
}

function isSection(value: unknown): value is DesignSection {
  return typeof value === "string" && (DESIGN_SECTIONS as readonly string[]).includes(value);
}

/** The section a person or an agent names, in the app's words or the code's. */
export function sectionOf(value: unknown): DesignSection {
  const words = typeof value === "string" ? value.trim().toLowerCase() : "";
  const aliases: Record<string, DesignSection> = {
    colors: "colours",
    color: "colours",
    colour: "colours",
    type: "typography",
    fonts: "typography",
    "corner radius": "radius",
    corners: "radius",
    "corner-radius": "radius",
    radii: "radius",
    shadow: "shadows",
    stroke: "strokes",
    borders: "strokes",
    component: "components",
    animation: "animations",
    motion: "animations",
    mockup: "mockups",
    screens: "mockups",
    "communication style": "voice",
    "communication-style": "voice",
    communication: "voice",
    tone: "voice",
    asset: "assets",
    brand: "overview",
  };
  const found = isSection(words) ? words : aliases[words];
  if (!found) throw new CatervasError(400, `There is no section "${String(value)}". The sections are: ${DESIGN_SECTIONS.join(", ")}.`);
  return found;
}

function zodWords(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "value"}: ${issue.message}`).join("; ");
}

/** Leave out what is empty, so that what is kept and sent stays short. */
function compact(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, each]) => each !== undefined && each !== null && each !== "" && !(Array.isArray(each) && each.length === 0)));
}

/** A data address for an SVG, so that a style sheet can use it as a picture. */
export function svgAddress(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** The design's values as CSS variables, with the dark look under [data-theme="dark"]. */
export function designCss(entries: DesignEntry[]): string {
  const light: string[] = [];
  const dark: string[] = [];
  const rules: string[] = [];
  const faces: string[] = [];
  for (const entry of entries) {
    const data = entry.data;
    const s = entry.slug;
    switch (entry.section) {
      case "colours":
        light.push(`--ds-color-${s}: ${data.light};`);
        if (data.dark) dark.push(`--ds-color-${s}: ${data.dark};`);
        break;
      case "typography":
        light.push(`--ds-font-${s}-family: ${data.family};`, `--ds-font-${s}-size: ${data.size};`);
        if (data.weight) light.push(`--ds-font-${s}-weight: ${data.weight};`);
        if (data.lineHeight) light.push(`--ds-font-${s}-line-height: ${data.lineHeight};`);
        if (data.letterSpacing) light.push(`--ds-font-${s}-letter-spacing: ${data.letterSpacing};`);
        rules.push(
          `.ds-text-${s} { font-family: ${data.family}; font-size: ${data.size};${data.weight ? ` font-weight: ${data.weight};` : ""}${data.lineHeight ? ` line-height: ${data.lineHeight};` : ""}${data.letterSpacing ? ` letter-spacing: ${data.letterSpacing};` : ""}${data.transform ? ` text-transform: ${data.transform};` : ""} }`,
        );
        break;
      case "spacing":
        light.push(`--ds-space-${s}: ${data.value};`);
        break;
      case "radius":
        light.push(`--ds-radius-${s}: ${data.value};`);
        break;
      case "shadows":
        light.push(`--ds-shadow-${s}: ${data.value};`);
        if (data.dark) dark.push(`--ds-shadow-${s}: ${data.dark};`);
        break;
      case "strokes":
        light.push(`--ds-stroke-${s}: ${data.width} ${data.style ?? "solid"} ${data.colour ?? "currentColor"};`);
        if (data.dark) dark.push(`--ds-stroke-${s}: ${data.width} ${data.style ?? "solid"} ${data.dark};`);
        break;
      case "animations": {
        // Only speeds and easings become variables. An animation's own duration and easing are free text.
        const kind = motionKindOf(entry);
        if (kind && typeof data.value === "string") light.push(`${motionVariable(kind, s)}: ${data.value};`);
        break;
      }
      case "assets":
        if (data.kind === "font" && typeof data.dataUrl === "string" && data.family) {
          faces.push(`@font-face { font-family: ${data.family}; src: url("${data.dataUrl}"); font-display: swap; }`);
        } else if (typeof data.svg === "string" && data.svg.trim() !== "") {
          light.push(`--ds-asset-${s}: url("${svgAddress(data.svg)}");`);
        } else if (typeof data.dataUrl === "string") {
          light.push(`--ds-asset-${s}: url("${data.dataUrl}");`);
        }
        break;
    }
  }
  return [
    ...faces,
    `:root {\n  ${light.join("\n  ")}\n}`,
    ...(dark.length > 0 ? [`[data-theme="dark"] {\n  ${dark.join("\n  ")}\n}`] : []),
    ...rules,
  ].join("\n");
}

/** The same CSS without the files of assets, which are long, for an agent to read. */
function cssForAgent(entries: DesignEntry[]): string {
  return designCss(entries.filter((entry) => entry.section !== "assets")).trim();
}

/** A script never ends its own tag early. */
const scriptText = (code: string) => code.replace(/<\/script/gi, "<\\/script");
const styleText = (code: string) => code.replace(/<\/style/gi, "<\\/style");

/**
 * The frame's protective policy. The frame runs an agent's code, so it gets a sandbox without the dashboard's own
 * address: it cannot read the person's sign-in, call Catervas or load anything from the internet. Only what is in
 * the page itself runs, and pictures and fonts come only from inside it.
 */
export const FRAME_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
  "sandbox allow-scripts",
].join("; ");

/**
 * A free name for a design system among those `taken`, without regard to capitals: the name itself, or else the name
 * with the first number from 2 that is free, such as "Brand 2". For a design system brought back from the Deleted
 * list while a live one has its name.
 */
export function unusedDesignSystemName(taken: string[], name: string): string {
  const used = new Set(taken.map((each) => each.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let number = 2; ; number += 1) {
    const suffix = ` ${number}`;
    const next = `${name.slice(0, NAME_MAX - suffix.length)}${suffix}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

/**
 * The words of each live design system of a workspace, as a search reads them (items.ts, `searchPages`): Markdown with
 * a heading for each section that holds something, under it the section's notes, and its fields or its items. An item
 * gives its name and, where it has them, its description and its use. Colours, type styles, components and mockups
 * are found by their names this way. Code and files are never read.
 */
export function designSystemSearchText(store: Store, groupId: string): { id: string; name: string; markdown: string }[] {
  const systems = store.designSystems(groupId);
  if (systems.length === 0) return [];
  const { sections, entries } = store.designSystemWords(groupId);
  return systems.map((system) => {
    const parts: string[] = [];
    for (const section of DESIGN_SECTIONS) {
      const lines: string[] = [];
      const kept = sections.find((row) => row.system_id === system.id && row.section === section);
      if (kept) {
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(kept.data) as Record<string, unknown>;
        } catch {
          // A broken row adds no fields.
        }
        for (const [field, value] of Object.entries(data)) {
          if (field === "name" || field === "styles") continue;
          if (typeof value === "string" && value.trim() !== "") lines.push(value.trim());
          else if (Array.isArray(value)) {
            for (const each of value) {
              if (typeof each === "string" && each.trim() !== "") lines.push(each.trim());
              else if (each && typeof each === "object") lines.push(Object.values(each as Record<string, unknown>).filter((part) => typeof part === "string" && part.trim() !== "").join(" — "));
            }
          }
        }
        if (kept.notes.trim() !== "") lines.push(kept.notes.trim());
      }
      for (const entry of entries.filter((row) => row.system_id === system.id && row.section === section)) {
        lines.push(`- ${[entry.name, entry.description, entry.usage].filter((part): part is string => typeof part === "string" && part.trim() !== "").map((part) => part.trim().replace(/\s+/g, " ")).join(": ")}`);
      }
      const shown = lines.filter((line) => line.trim() !== "");
      if (shown.length > 0) parts.push(`# ${SECTION_TITLES[section]}`, "", ...shown, "");
    }
    return { id: system.id, name: system.name, markdown: parts.join("\n") };
  });
}

/**
 * What the Design System and its tools say of a design system in the Deleted list. It is "not found", as a design
 * system that is gone is, so that the Design System's screen returns the person to the library, showing these words.
 */
function inDeletedList(row: DesignSystemRow): CatervasError {
  return new CatervasError(
    404,
    `The design system "${row.name}" (${row.id}) is in the Deleted list, so it cannot be read or changed. Bring it back with delete_artifact and "restore": true, or the person can from the Deleted list in the dashboard.`,
  );
}

/** What runs React inside the frame, built with the dashboard (packages/web/vite.frame.config.ts). */
const FRAME_LIBRARY = fileURLToPath(new URL("../../web/dist/design-frame/react.js", import.meta.url));
let library: string | null = null;

/** The scripts and the style sheet that draw an item in React. A fault in it shows in the frame, where the item is. */
function reactFrame(entry: DesignEntry, entries: DesignEntry[], example: string | undefined): { library: string; start: string; css: string; code: string } {
  try {
    library ??= scriptText(fs.readFileSync(FRAME_LIBRARY, "utf8"));
    const { plan, css } = planReact(entry, entries, example);
    const code = plan.modules.map((each) => `${JSON.stringify(each.id)}:function(exports,$need,$h,$Fragment){${each.code}\n}`).join(",\n");
    const { modules: _modules, ...rest } = plan;
    return { library, start: scriptText(`dsReact.run(${JSON.stringify(rest)},{${code}});`), css, code };
  } catch (error) {
    const words = error instanceof CatervasError ? error.message : "The part of Catervas that runs React is missing. Build Catervas again.";
    const start = `(function(m){document.getElementById("ds-stage").innerHTML='<p class="ds-failed"></p>';document.querySelector(".ds-failed").textContent=m;parent.postMessage({dsFrame:"error",value:m.slice(0,300),empty:true},"*")})(${JSON.stringify(words)});`;
    return { library: "", start: scriptText(start), css: "", code: "" };
  }
}

/** How many design systems stay read. */
const READ_MAX = 4;

/** The width a frame asks for when its content hides itself on a narrow screen. */
const WIDE_FRAME = 1024;

/** Before a still item's own script: its timers never run, so that it draws only its first picture. */
const STILL_BEFORE = "window.setTimeout=window.setInterval=window.requestAnimationFrame=function(){return 0};";
/**
 * After it: every movement is held at three fifths of its way. Many begin from nothing, such as a message that fades
 * in, so that the first moment alone would be an empty card.
 */
const STILL_AFTER =
  "document.getAnimations().forEach(function(a){try{var t=a.effect.getComputedTiming();a.pause();a.currentTime=(t.delay||0)+(Number(t.duration)||0)*0.6}catch(e){}});";

export class DesignSystem {
  /** A number that changes with each change, per workspace, so the screen knows when to read again. */
  private readonly stamps = new Map<string, number>();
  private readonly kept: DesignVersions;
  /** The items of the design systems read last. A section with many previews reads all of them for each one. */
  private readonly read = new Map<string, DesignEntry[]>();

  constructor(
    private readonly store: Store,
    /** Opens a new thread with an agent and sends it the first message; gives the thread's id. Null where it cannot. */
    private readonly startThread: ((agentId: string, title: string, text: string) => Promise<string>) | null,
    /** The workspace's agent that people talk to, which a suggestion goes to. */
    private readonly chatAgent: (groupId: string) => { id: string; name: string } | null,
    /**
     * The workspace's artifacts, which a design system is one of: deleting one puts it in their Deleted list, and making
     * or renaming one tells the dashboard's list.
     */
    private readonly items: WorkspaceItems,
    private readonly now: () => number = Date.now,
  ) {
    // A design system moved, deleted or brought back as an artifact changes what the Design System shows.
    items.on("designSystem", (groupId) => this.changed(groupId));
    this.kept = new DesignVersions(store, now);
  }

  stamp(groupId: string): number {
    let stamp = this.stamps.get(groupId);
    if (stamp === undefined) {
      stamp = this.now();
      this.stamps.set(groupId, stamp);
    }
    return stamp;
  }

  private changed(groupId: string): void {
    this.read.clear();
    this.stamps.set(groupId, Math.max(this.stamp(groupId) + 1, this.now()));
  }

  // The library: the design systems of a workspace.

  private systemRows(groupId: string): DesignSystemRow[] {
    return this.store.designSystems(groupId);
  }

  /** A design system of the workspace in the Deleted list, by its id or else its name, or undefined. */
  private deletedRow(groupId: string, idOrName: string): DesignSystemRow | undefined {
    const live = new Set(this.systemRows(groupId).map((row) => row.id));
    const deleted = this.store.designSystems(groupId, true).filter((row) => !live.has(row.id));
    return deleted.find((row) => row.id === idOrName) ?? deleted.find((row) => row.name.toLowerCase() === idOrName.toLowerCase());
  }

  /**
   * The design system with this id in the workspace, or a plain refusal when it is gone. One in the Deleted list is
   * refused with words that say so.
   */
  private systemRow(groupId: string, systemId: string): DesignSystemRow {
    const row = this.systemRows(groupId).find((each) => each.id === systemId);
    if (!row) {
      const deleted = this.deletedRow(groupId, systemId);
      if (deleted && deleted.id === systemId) throw inDeletedList(deleted);
      throw new CatervasError(404, "That design system is no longer in this workspace. It may have been deleted.");
    }
    return row;
  }

  /** Find a design system by its id or its name. One in the Deleted list is refused with words that say so. */
  findSystem(groupId: string, idOrName: string): DesignSystemRow {
    const wanted = idOrName.trim();
    const rows = this.systemRows(groupId);
    const found = rows.find((row) => row.id === wanted) ?? rows.find((row) => row.name.toLowerCase() === wanted.toLowerCase());
    if (found) return found;
    const deleted = this.deletedRow(groupId, wanted);
    if (deleted) throw inDeletedList(deleted);
    throw new CatervasError(
      404,
      rows.length === 0
        ? `This workspace has no design system "${wanted}". It has no design system yet.`
        : `This workspace has no design system "${wanted}". Its design systems are: ${rows.map((row) => `"${row.name}" (${row.id})`).join(", ")}.`,
    );
  }

  /** The library's cards: each design system in its order, with what it holds in short. */
  systems(groupId: string): DesignSystemSummary[] {
    const rows = this.systemRows(groupId);
    const counts = this.store.designSystemCounts(groupId);
    const colours = this.store.designSystemColours(groupId);
    const typography = this.store.designSystemTypography(groupId);
    const overviews = new Map(this.store.designSystemOverviews(groupId).map((row) => [row.system_id, row.data]));
    const comments = new Map(this.store.designSystemOpenComments(groupId).map((row) => [row.system_id, row.count]));
    return rows.map((row) => {
      const mine = counts.filter((each) => each.system_id === row.id && isSection(each.section));
      const listed: Partial<Record<DesignSection, number>> = {};
      for (const each of mine) if (each.count >= 0) listed[each.section as DesignSection] = each.count;
      let summary: string | null = null;
      try {
        const overview = JSON.parse(overviews.get(row.id) ?? "{}") as Record<string, unknown>;
        summary = typeof overview.summary === "string" && overview.summary.trim() !== "" ? overview.summary : null;
      } catch {
        // A broken row shows no summary.
      }
      const strip = colours
        .filter((each) => each.system_id === row.id)
        .slice(0, 8)
        .flatMap((each) => {
          try {
            const light = (JSON.parse(each.data) as Record<string, unknown>).light;
            return typeof light === "string" ? [light] : [];
          } catch {
            return [];
          }
        });
      const fonts: string[] = [];
      for (const each of typography) {
        if (each.system_id !== row.id || fonts.length >= 2) continue;
        try {
          const family = fontFamilyName((JSON.parse(each.data) as Record<string, unknown>).family);
          if (family && !fonts.includes(family)) fonts.push(family);
        } catch {
          // A broken row gives no font.
        }
      }
      return {
        id: row.id,
        name: row.name,
        summary,
        colours: strip,
        fonts,
        counts: listed,
        filled: new Set(mine.map((each) => each.section)).size,
        openComments: comments.get(row.id) ?? 0,
        createdAt: row.created_at,
        createdBy: row.created_by,
        changedAt: Math.max(row.created_at, ...mine.map((each) => each.changed_at)),
      };
    });
  }

  library(groupId: string): DesignLibraryView {
    return { systems: this.systems(groupId), stamp: this.stamp(groupId), agent: this.chatAgent(groupId)?.name ?? null };
  }

  checkName(groupId: string, name: unknown, except: string | null): string {
    const words = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
    if (words === "") throw new CatervasError(400, "Give the design system a name.");
    if (words.length > NAME_MAX) throw new CatervasError(400, `A name may hold at most ${NAME_MAX} characters.`);
    const clash = this.systemRows(groupId).find((row) => row.id !== except && row.name.toLowerCase() === words.toLowerCase());
    if (clash) throw new CatervasError(409, `This workspace already has a design system called "${clash.name}".`);
    return words;
  }

  /**
   * A new, empty design system at the end of the library, and at the end of the workspace's top level among the
   * artifacts. Without a name it is "Design system", or "Design system 2" and so on. Those in the Deleted list do not
   * count towards the limit.
   */
  createSystem(groupId: string, input: { name?: unknown }, by: DesignAuthor): DesignSystemSummary {
    const rows = this.systemRows(groupId);
    if (rows.length >= SYSTEMS_MAX) throw new CatervasError(400, `A workspace holds at most ${SYSTEMS_MAX} design systems. Delete one first.`);
    let name: string;
    if (typeof input.name === "string" && input.name.trim() !== "") name = this.checkName(groupId, input.name, null);
    else {
      const taken = new Set(rows.map((row) => row.name.toLowerCase()));
      let number = 1;
      while (taken.has((number === 1 ? "design system" : `design system ${number}`).toLowerCase())) number += 1;
      name = number === 1 ? "Design system" : `Design system ${number}`;
    }
    const row: DesignSystemRow = {
      id: newId("dsy"),
      name,
      position: rows.length === 0 ? 1 : Math.max(...rows.map((each) => each.position)) + 1,
      created_at: this.now(),
      created_by: by.name,
    };
    this.store.inTransaction(() => {
      this.store.putDesignSystem(groupId, row);
      this.store.pages.placeAtEnd(row.id);
    });
    this.changed(groupId);
    this.items.listChanged(groupId);
    return this.systems(groupId).find((each) => each.id === row.id)!;
  }

  renameSystem(groupId: string, systemId: string, name: unknown): DesignSystemSummary {
    const row = this.systemRow(groupId, systemId);
    this.store.putDesignSystem(groupId, { ...row, name: this.checkName(groupId, name, row.id) });
    this.changed(groupId);
    this.items.listChanged(groupId);
    return this.systems(groupId).find((each) => each.id === row.id)!;
  }

  /**
   * Delete a design system: it goes to the workspace's Deleted list, with the pages and design systems inside it, and
   * keeps everything it holds until it is brought back or removed for good there. Gives how many went with it.
   */
  deleteSystem(groupId: string, systemId: string, by: string | null = null): { inside: number } {
    this.systemRow(groupId, systemId);
    return this.items.remove(systemId, by);
  }

  // One design system.

  /** The entries of a design system. One in the Deleted list is refused, as is everything read through this. */
  entries(groupId: string, systemId: string): DesignEntry[] {
    this.systemRow(groupId, systemId);
    const known = this.read.get(systemId);
    if (known) this.read.delete(systemId);
    const entries = known ?? this.readEntries(groupId, systemId);
    this.read.set(systemId, entries);
    if (this.read.size > READ_MAX) this.read.delete(this.read.keys().next().value!);
    return entries.map((entry) => ({ ...entry, data: { ...entry.data } }));
  }

  private readEntries(groupId: string, systemId: string): DesignEntry[] {
    return this.store.designSystemEntries(groupId, systemId).flatMap((row) => {
      if (!isSection(row.section)) return [];
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(row.data) as Record<string, unknown>;
      } catch {
        // A broken row shows as empty rather than hiding the rest.
      }
      return [{ id: row.id, section: row.section, name: row.name, slug: slugOf(row.name), position: row.position, data, changedAt: row.changed_at, changedBy: row.changed_by }];
    });
  }

  comments(groupId: string, systemId: string): DesignComment[] {
    this.systemRow(groupId, systemId);
    return this.store.designSystemComments(groupId, systemId).map((row) => ({
      id: row.id,
      target: row.target,
      parentId: row.parent_id,
      kind: row.kind === "suggestion" ? "suggestion" : "comment",
      text: row.text,
      x: row.x,
      y: row.y,
      author: row.author,
      byAgent: row.by_agent === 1,
      state: row.state === "done" ? "done" : "open",
      createdAt: row.created_at,
      closedAt: row.closed_at,
      closedBy: row.closed_by,
      threadId: row.card_id,
    }));
  }

  /** The sections as kept. The Overview's name is always the design system's own name, so the two never differ. */
  private sections(groupId: string, systemId: string): Record<DesignSection, DesignSectionView> {
    const system = this.systemRow(groupId, systemId);
    const rows = new Map(this.store.designSystemSections(groupId, systemId).map((row) => [row.section, row]));
    return Object.fromEntries(
      DESIGN_SECTIONS.map((section) => {
        const row = rows.get(section);
        let data: Record<string, unknown> = {};
        try {
          data = row ? (JSON.parse(row.data) as Record<string, unknown>) : {};
        } catch {
          // As above.
        }
        if (section === "overview" && Object.keys(data).length > 0) data = { ...data, name: system.name };
        return [section, { notes: row?.notes ?? "", data, changedAt: row?.changed_at ?? null, changedBy: row?.changed_by ?? null }];
      }),
    ) as Record<DesignSection, DesignSectionView>;
  }

  /** The design system as the screen and an agent read it: of the files that came with an item, only their places. */
  view(groupId: string, systemId: string): DesignSystemView {
    const whole = this.whole(groupId, systemId);
    return { ...whole, entries: whole.entries.map((entry) => (modulesIn(entry.data) ? { ...entry, data: { ...entry.data, modules: modulesIn(entry.data)!.files.map((file) => file.path) } } : entry)) };
  }

  private whole(groupId: string, systemId: string): DesignSystemView {
    const system = this.systemRow(groupId, systemId);
    const entries = this.entries(groupId, systemId);
    const agent = this.chatAgent(groupId);
    return {
      system: { id: system.id, name: system.name },
      sections: this.sections(groupId, systemId),
      entries,
      comments: this.comments(groupId, systemId),
      css: designCss(entries),
      stamp: this.stamp(groupId),
      agent: agent?.name ?? null,
      agentId: agent?.id ?? null,
      checks: checksOf(entries, this.stylesOf(groupId, systemId)),
      deleted: this.kept.deleted(groupId, systemId),
    };
  }

  /**
   * Change a section's notes or, for the Overview and the communication style, its fields. Fields not given stay. A
   * name in the Overview's fields renames the design system itself.
   */
  saveSection(groupId: string, systemId: string, sectionName: unknown, change: { notes?: unknown; data?: unknown }, by: DesignAuthor): DesignSectionView {
    const section = sectionOf(sectionName);
    const was = this.sections(groupId, systemId)[section];
    let notes = was.notes;
    if (change.notes !== undefined && change.notes !== null) {
      if (typeof change.notes !== "string") throw new CatervasError(400, "The notes must be text.");
      if (change.notes.length > NOTES_MAX) throw new CatervasError(400, `The notes may hold at most ${NOTES_MAX.toLocaleString("en-US")} characters.`);
      notes = change.notes;
    }
    let data = was.data;
    let rename: string | null = null;
    if (change.data !== undefined && change.data !== null) {
      if (!FORM_SECTIONS.includes(section)) throw new CatervasError(400, `${SECTION_TITLES[section]} keeps a list of items, not fields. Give items instead.`);
      if (typeof change.data !== "object" || Array.isArray(change.data)) throw new CatervasError(400, "The fields must be an object.");
      const parsed = (section === "overview" ? OVERVIEW : VOICE).safeParse({ ...was.data, ...(change.data as Record<string, unknown>) });
      if (!parsed.success) throw new CatervasError(400, `${SECTION_TITLES[section]}: ${zodWords(parsed.error)}`);
      data = compact(parsed.data);
      if (section === "overview") {
        const given = (change.data as Record<string, unknown>).name;
        if (typeof given === "string" && given.trim() !== "") rename = this.checkName(groupId, given, systemId);
      }
    }
    // The design system keeps its name in one place only: the library.
    const { name: _name, ...kept } = data;
    if (section === "overview") data = kept;
    if (rename !== null) this.store.putDesignSystem(groupId, { ...this.systemRow(groupId, systemId), name: rename });
    this.putSection(groupId, systemId, section, { notes, data }, by);
    if (rename !== null) this.items.listChanged(groupId);
    return this.sections(groupId, systemId)[section];
  }

  /** Write a section's notes and fields, and keep what they were as an earlier version. */
  private putSection(groupId: string, systemId: string, section: DesignSection, now: { notes: string; data: Record<string, unknown> }, by: DesignAuthor): void {
    const was = this.sectionContent(groupId, systemId, section);
    const next = sectionData(now.notes, now.data);
    this.store.inTransaction(() => {
      if (was && JSON.stringify(was.data) !== JSON.stringify(next)) this.kept.keep(groupId, systemId, `section:${section}`, was, by.name);
      this.store.putDesignSystemSection(groupId, systemId, { section, notes: now.notes, data: JSON.stringify(now.data), changed_at: this.now(), changed_by: by.name });
    });
    this.changed(groupId);
    this.items.designSystemSaved(groupId, systemId);
  }

  /** A section as its versions hold it: its notes beside its fields. Null while nobody wrote anything in it. */
  private sectionContent(groupId: string, systemId: string, section: DesignSection): DesignContent | null {
    const { notes, data, changedAt, changedBy } = this.sections(groupId, systemId)[section];
    // The Overview's name is the design system's own, which its versions do not hold.
    const { name: _name, ...fields } = data;
    return changedAt === null ? null : { section, name: SECTION_TITLES[section], position: 0, data: sectionData(notes, section === "overview" ? fields : data), changedAt, changedBy };
  }

  /** The project's own style sheet, from the Overview, or "". */
  private stylesOf(groupId: string, systemId: string): string {
    const { styles } = this.sections(groupId, systemId).overview.data;
    return typeof styles === "string" && styles.trim() !== "" ? styles : "";
  }

  /**
   * Refuse a style sheet for the Overview that Tailwind cannot read. Every save of one waits for this first. The design
   * system is named by its id, its name or its path, and one that is not there yet has no values of its own.
   */
  async checkStyles(groupId: string, named: unknown, fields: unknown): Promise<void> {
    const row = this.namedRow(groupId, named);
    await checkStyles(fields, row ? this.entries(groupId, row.id) : []);
  }

  /**
   * What `modulesOf` asks for an item's file that an agent gives: whether this design system has what an import takes,
   * and the file that its Overview's style sheet came from, which every preview has already.
   */
  importsOf(groupId: string, named: unknown, section: unknown, item: unknown): { knows: Knows; styles: string | null } {
    const row = this.namedRow(groupId, named);
    const entries = row ? this.entries(groupId, row.id) : [];
    const name = typeof item === "string" ? item.trim().toLowerCase() : "";
    const self = entries.find((entry) => entry.name.toLowerCase() === name && entry.section === String(section ?? "").trim().toLowerCase())?.id ?? "";
    const files = row ? (this.sections(groupId, row.id).overview.data.files as Record<string, string> | undefined) : undefined;
    return { knows: (from, names, tags) => knowsImport(from, names, tags, self, entries), styles: files?.styles ?? null };
  }

  /** The files of the project that the components of a design system are, for `componentsLeft` (design-system-files.ts). */
  componentFiles(groupId: string, systemId: string): string[] {
    return this.entries(groupId, systemId).flatMap((entry) => {
      const file = entry.section === "components" ? (entry.data.files as Record<string, string> | undefined)?.react : undefined;
      return file ? [file] : [];
    });
  }

  /** The files of the project that the items of an agent's reading came from, for `changedFiles` (design-system-files.ts). */
  fromFiles(groupId: string, systemId: string, args: { section?: unknown; item?: unknown }): FromFiles[] {
    const section = given(args.section) ? sectionOf(args.section) : undefined;
    const one = given(args.item) ? this.findEntry(groupId, systemId, String(args.item), section).id : undefined;
    // Where a file that came with an item is a component here, the item shows that component. Its own line names the file.
    const components = new Set(this.componentFiles(groupId, systemId));
    const filesOf = (name: string, data: Record<string, unknown>): FromFiles => ({
      name,
      files: [
        ...Object.entries((data.files as Record<string, string> | undefined) ?? {}).map(([field, path]) => ({ path, code: String((field === "file" ? (data.svg ?? data.dataUrl) : data[field]) ?? "") })),
        ...(modulesIn(data)?.files ?? []).flatMap(({ path, code }) => (components.has(path) ? [] : [{ path, code }])),
      ],
    });
    const overview = one === undefined && (section === undefined || section === "overview") ? [filesOf(SECTION_TITLES.overview, this.sections(groupId, systemId).overview.data)] : [];
    const entries = this.entries(groupId, systemId)
      .filter((entry) => (one === undefined ? section === undefined || entry.section === section : entry.id === one))
      .sort((a, b) => DESIGN_SECTIONS.indexOf(a.section) - DESIGN_SECTIONS.indexOf(b.section));
    return [...overview, ...entries.map((entry) => filesOf(entry.name, entry.data))].filter((each) => each.files.length > 0);
  }

  /** The design system that an agent's call names by its id, its name or its path, or the first one, or none. */
  private namedRow(groupId: string, named: unknown): DesignSystemRow | undefined {
    const rows = this.systemRows(groupId);
    const name = typeof named === "string" ? named.trim() : "";
    const last = name.split("/").at(-1)!.trim().toLowerCase();
    return name === "" ? rows[0] : (rows.find((each) => each.id === name) ?? rows.find((each) => each.name.toLowerCase() === last));
  }

  /** Wait for the reader of React code, where a call is about to give or show some. Everything else starts without it. */
  async ready(groupId: string, systemId: string | null, entryId: string | null, given?: unknown, version?: number): Promise<void> {
    const gives = Array.isArray(given) && given.some((item: unknown) => item !== null && typeof item === "object" && ("react" in item || "examples" in item));
    const shows = systemId !== null && entryId !== null && this.entries(groupId, systemId).some((entry) => entry.id === entryId && isReact(entry));
    if (gives || shows || version !== undefined) await readyForReact();
  }

  /**
   * Add an entry, or change one: the one with `id`, else the one of the same name in the section. Fields not given
   * keep what the entry held, so a change can name only what changes. `rename` gives a changed entry a new name.
   */
  saveEntry(
    groupId: string,
    systemId: string,
    sectionName: unknown,
    input: { id?: unknown; name?: unknown; rename?: unknown; data?: unknown },
    by: DesignAuthor,
  ): DesignEntry {
    const section = sectionOf(sectionName);
    if (FORM_SECTIONS.includes(section)) throw new CatervasError(400, `${SECTION_TITLES[section]} keeps fields, not a list of items.`);
    this.systemRow(groupId, systemId);
    const all = this.entries(groupId, systemId);
    const inSection = all.filter((entry) => entry.section === section);
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const was =
      typeof input.id === "string" && input.id !== ""
        ? all.find((entry) => entry.id === input.id)
        : inSection.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    if (typeof input.id === "string" && input.id !== "" && !was) throw new CatervasError(404, "That item is no longer in the design system. It may have been deleted.");
    if (was && was.section !== section) throw new CatervasError(400, `"${was.name}" is in ${SECTION_TITLES[was.section]}, not in ${SECTION_TITLES[section]}.`);
    const newName = typeof input.rename === "string" && input.rename.trim() !== "" ? input.rename.trim() : was ? was.name : name;
    if (newName === "") throw new CatervasError(400, "Give the item a name.");
    if (newName.length > NAME_MAX) throw new CatervasError(400, `A name may hold at most ${NAME_MAX} characters.`);
    const clash = inSection.find((entry) => entry.id !== was?.id && entry.name.toLowerCase() === newName.toLowerCase());
    if (clash) throw new CatervasError(409, `${SECTION_TITLES[section]} already has an item called "${clash.name}".`);
    if (!was && inSection.length >= ENTRIES_MAX) throw new CatervasError(400, `${SECTION_TITLES[section]} holds at most ${ENTRIES_MAX} items.`);
    const given = input.data && typeof input.data === "object" && !Array.isArray(input.data) ? { ...(input.data as Record<string, unknown>) } : {};
    if (section === "mockups" && by.agent) {
      if (given.state === "approved" && was?.data.state !== "approved")
        throw new CatervasError(400, `"${newName}": only a person approves a mockup. Give state "proposal", and the person approves it in the Design System.`);
      const shows = SHOWN_FIELDS.some((field) => given[field] !== undefined && JSON.stringify(given[field]) !== JSON.stringify(was?.data[field]));
      if (was?.data.state === "approved" && shows && (given.state === undefined || given.state === "approved")) given.state = "proposal";
    }
    if (given.files && was?.data.files) given.files = { ...(was.data.files as object), ...(given.files as object) };
    const parsed = ENTRY_DATA[section as keyof typeof ENTRY_DATA].safeParse({ ...(was?.data ?? {}), ...given });
    if (!parsed.success) throw new CatervasError(400, `"${newName}": ${zodWords(parsed.error)}`);
    let data = compact(parsed.data);
    // HTML or a canvas given for an item in React takes the place of its React code.
    if (given.react === undefined && (given.html || given.canvas)) delete data.react;
    if (section === "animations") data = motionData(newName, data);
    const id = was?.id ?? newId("dse");
    if (data.react) {
      // What the code exports, imports and takes is read once, here, where its writer still looks at it.
      const same = was?.data.parts !== undefined && was.data.react === data.react && JSON.stringify([was.data.examples, was.data.modules]) === JSON.stringify([data.examples, data.modules]);
      data.parts = same ? was.data.parts : readReact(newName, id, section, data, all);
      delete data.html;
      delete data.canvas;
    }
    if (section === "mockups" && !data.html && !data.canvas && !data.react) throw new CatervasError(400, `"${newName}": a mockup needs its code, as react or html, or components placed on a canvas.`);
    if (section === "assets" && !data.svg && !data.dataUrl) throw new CatervasError(400, `"${newName}": an asset needs its SVG or its file.`);
    if (section === "assets" && data.kind === "font" && !data.family) throw new CatervasError(400, `"${newName}": a font needs the family name that styles use, such as "Inter".`);
    if (data.canvas) {
      const known = new Set(all.filter((entry) => entry.section === "components").map((entry) => entry.id));
      const canvas = data.canvas as z.infer<typeof CANVAS>;
      const unknown = canvas.placed.find((placed) => !known.has(placed.entry));
      if (unknown) throw new CatervasError(400, `"${newName}": the canvas holds a component that is not in Components (${unknown.entry}).`);
    }
    const at = this.now();
    const entry: DesignEntry = {
      id,
      section,
      name: newName,
      slug: slugOf(newName),
      position: was?.position ?? (inSection.length === 0 ? 1 : Math.max(...inSection.map((each) => each.position)) + 1),
      data,
      changedAt: at,
      changedBy: by.name,
    };
    const others = all.reduce((sum, each) => (each.id === id ? sum : sum + sizeOfItem(each.data)), 0);
    if (others + sizeOfItem(data) > SYSTEM_SIZE_MAX && sizeOfItem(data) > (was ? sizeOfItem(was.data) : 0))
      throw new CatervasError(413, `"${newName}": this design system holds too much code and too many files. Delete some of its assets first, or use a second design system.`);
    this.putEntry(groupId, systemId, entry, was ?? null, by);
    this.changed(groupId);
    // One call can save many items. So what was read stays, with this one change, and is not read again for each of them.
    const now = { ...entry, data: JSON.parse(JSON.stringify(data)) as Record<string, unknown> };
    this.read.set(systemId, inOrder(was ? all.map((each) => (each.id === id ? now : each)) : [...all, now]));
    this.items.designSystemSaved(groupId, systemId);
    return entry;
  }

  /** Write an item, and keep what it was as an earlier version when its name or its data changed. */
  private putEntry(groupId: string, systemId: string, entry: DesignEntry, was: DesignEntry | null, by: DesignAuthor): void {
    this.store.inTransaction(() => {
      if (was && changedFields(was, entry).length > 0) this.kept.keep(groupId, systemId, was.id, was, by.name);
      this.read.delete(systemId);
      this.store.putDesignSystemEntry(groupId, systemId, { id: entry.id, section: entry.section, name: entry.name, position: entry.position, data: JSON.stringify(entry.data), changed_at: entry.changedAt, changed_by: entry.changedBy });
    });
  }

  /** What a version belongs to: an item, there or deleted, or a section named as "section:<name>". */
  private versionTarget(groupId: string, systemId: string, target: string): { section: DesignSection; now: DesignContent | null } {
    this.systemRow(groupId, systemId);
    if (target.startsWith("section:")) {
      const section = sectionOf(target.slice("section:".length));
      return { section, now: this.sectionContent(groupId, systemId, section) };
    }
    const now = this.entries(groupId, systemId).find((each) => each.id === target);
    if (now) return { section: now.section, now };
    const gone = this.kept.deleted(groupId, systemId).find((each) => each.id === target);
    if (!gone) throw new CatervasError(404, "That item is no longer in the design system.");
    return { section: sectionOf(gone.section), now: null };
  }

  /** The versions of an item or a section, newest first. Values come whole; code and files are too long for a list. */
  versions(groupId: string, systemId: string, target: string): DesignVersion[] {
    const { now } = this.versionTarget(groupId, systemId, target);
    return this.kept.list(groupId, systemId, target, now, (each) => {
      // The start of the notes is enough to know them again.
      if (target.startsWith("section:")) return typeof each.data.notes === "string" ? { notes: each.data.notes.slice(0, 300) } : undefined;
      if (!isLong(each)) return each.data;
      // The size and the layout of a screen are short, and the preview of an earlier version needs them.
      const { width, height, canvas } = each.data;
      const seen = each.section === "assets" ? {} : compact({ width, height, canvas });
      return Object.keys(seen).length > 0 ? seen : undefined;
    });
  }

  /**
   * Bring back a version of an item or a section, also of a deleted item, which gets its id again. It becomes the newest
   * version, and those after it stay. An agent's call never approves a screen, as in saveEntry.
   */
  restoreVersion(groupId: string, systemId: string, target: string, number: number, by: DesignAuthor): DesignEntry | null {
    const { section, now } = this.versionTarget(groupId, systemId, target);
    const old = this.kept.at(groupId, systemId, target, number);
    if (target.startsWith("section:")) {
      const { notes, ...data } = old.data;
      this.putSection(groupId, systemId, section, { notes: typeof notes === "string" ? notes : "", data }, by);
      return null;
    }
    const all = this.entries(groupId, systemId);
    const was = all.find((each) => each.id === target) ?? null;
    const others = all.filter((each) => each.section === section && each.id !== target);
    if (!was && others.length >= ENTRIES_MAX) throw new CatervasError(400, `${SECTION_TITLES[section]} holds at most ${ENTRIES_MAX} items.`);
    const taken = new Set(others.map((each) => each.name.toLowerCase()));
    let name = old.name;
    for (let count = 2; taken.has(name.toLowerCase()); count += 1) name = `${old.name.slice(0, NAME_MAX - 4)} ${count}`;
    const data = { ...old.data };
    if (section === "mockups" && by.agent && data.state === "approved") data.state = "proposal";
    const canvas = data.canvas as z.infer<typeof CANVAS> | undefined;
    if (canvas) data.canvas = { ...canvas, placed: canvas.placed.filter((placed) => all.some((each) => each.id === placed.entry)) };
    const entry: DesignEntry = { id: target, section, name, slug: slugOf(name), position: now?.position ?? old.position, data, changedAt: this.now(), changedBy: by.name };
    this.putEntry(groupId, systemId, entry, was, by);
    this.changed(groupId);
    this.items.designSystemSaved(groupId, systemId);
    return entry;
  }

  /** Move an entry just above another of the same section, or to the end of its section when `before` is null. */
  moveEntry(groupId: string, systemId: string, id: string, before: string | null, by: DesignAuthor): DesignEntry[] {
    const all = this.entries(groupId, systemId);
    const entry = all.find((each) => each.id === id);
    if (!entry) throw new CatervasError(404, "That item is no longer in the design system.");
    const order = all.filter((each) => each.section === entry.section && each.id !== id);
    const at = before === null ? -1 : order.findIndex((each) => each.id === before);
    if (at === -1) order.push(entry);
    else order.splice(at, 0, entry);
    const now = this.now();
    order.forEach((each, index) => {
      if (each.position === index + 1 && each.id !== id) return;
      this.read.delete(systemId);
      this.store.putDesignSystemEntry(groupId, systemId, {
        id: each.id,
        section: each.section,
        name: each.name,
        position: index + 1,
        data: JSON.stringify(each.data),
        changed_at: each.id === id ? now : each.changedAt,
        changed_by: each.id === id ? by.name : each.changedBy,
      });
    });
    this.changed(groupId);
    this.items.designSystemSaved(groupId, systemId);
    return this.entries(groupId, systemId).filter((each) => each.section === entry.section);
  }

  /** Delete an item with its comments. The item itself can come back (restoreVersion). */
  deleteEntry(groupId: string, systemId: string, id: string, by: DesignAuthor): void {
    const all = this.entries(groupId, systemId);
    const entry = all.find((each) => each.id === id);
    if (!entry) throw new CatervasError(404, "That item is no longer in the design system.");
    // A mockup's canvas that holds the component loses it.
    for (const mockup of all.filter((each) => each.section === "mockups" && each.data.canvas)) {
      const canvas = mockup.data.canvas as z.infer<typeof CANVAS>;
      if (!canvas.placed.some((placed) => placed.entry === id)) continue;
      this.putEntry(groupId, systemId, { ...mockup, changedAt: this.now(), changedBy: by.name, data: { ...mockup.data, canvas: { ...canvas, placed: canvas.placed.filter((placed) => placed.entry !== id) } } }, mockup, by);
    }
    this.store.inTransaction(() => {
      this.kept.keep(groupId, systemId, id, entry, by.name, true);
      this.read.delete(systemId);
      this.store.deleteDesignSystemEntry(groupId, systemId, id);
    });
    this.changed(groupId);
    this.items.designSystemSaved(groupId, systemId);
  }

  /** Find an entry by its id or its name, in one section or in all of them. */
  findEntry(groupId: string, systemId: string, idOrName: string, section?: DesignSection): DesignEntry {
    const wanted = idOrName.trim();
    const all = this.entries(groupId, systemId).filter((entry) => section === undefined || entry.section === section);
    const found = all.find((entry) => entry.id === wanted) ?? all.filter((entry) => entry.name.toLowerCase() === wanted.toLowerCase());
    if (!Array.isArray(found)) return found;
    if (found.length === 1) return found[0]!;
    if (found.length > 1) throw new CatervasError(409, `Several items are called "${wanted}": ${found.map((entry) => `${entry.id} in ${SECTION_TITLES[entry.section]}`).join(", ")}. Name the section too, or use the id.`);
    throw new CatervasError(404, `The design system has no item "${wanted}"${section ? ` in ${SECTION_TITLES[section]}` : ""}.`);
  }

  /** Write a comment or a suggestion on an entry or a section, or a reply to one. */
  comment(
    groupId: string,
    systemId: string,
    input: { target?: unknown; parentId?: unknown; kind?: unknown; text?: unknown; x?: unknown; y?: unknown },
    by: DesignAuthor,
  ): DesignComment {
    this.systemRow(groupId, systemId);
    const words = typeof input.text === "string" ? input.text.trim() : "";
    if (words === "") throw new CatervasError(400, "Write something in the comment.");
    if (words.length > COMMENT_MAX) throw new CatervasError(400, `A comment may hold at most ${COMMENT_MAX.toLocaleString("en-US")} characters.`);
    const comments = this.comments(groupId, systemId);
    if (comments.length >= COMMENTS_MAX) throw new CatervasError(400, `The design system holds at most ${COMMENTS_MAX.toLocaleString("en-US")} comments. Delete closed ones first.`);
    let target: string;
    let parentId: string | null = null;
    if (typeof input.parentId === "string" && input.parentId !== "") {
      const parent = comments.find((each) => each.id === input.parentId);
      if (!parent) throw new CatervasError(404, "The comment you reply to is no longer there.");
      parentId = parent.parentId ?? parent.id;
      target = parent.target;
    } else {
      target = this.targetOf(groupId, systemId, input.target);
    }
    const spot = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null);
    const comment: DesignComment = {
      id: newId("dsc"),
      target,
      parentId,
      kind: parentId === null && input.kind === "suggestion" ? "suggestion" : "comment",
      text: words,
      x: parentId === null ? spot(input.x) : null,
      y: parentId === null ? spot(input.y) : null,
      author: by.name,
      byAgent: by.agent,
      state: "open",
      createdAt: this.now(),
      closedAt: null,
      closedBy: null,
      threadId: null,
    };
    this.putComment(groupId, systemId, comment);
    return comment;
  }

  private targetOf(groupId: string, systemId: string, value: unknown): string {
    if (typeof value !== "string" || value.trim() === "") throw new CatervasError(400, "Say what the comment is about: an item or a section.");
    if (value.startsWith("section:")) return `section:${sectionOf(value.slice("section:".length))}`;
    return this.findEntry(groupId, systemId, value).id;
  }

  private putComment(groupId: string, systemId: string, comment: DesignComment): void {
    this.store.putDesignSystemComment(groupId, systemId, {
      id: comment.id,
      target: comment.target,
      parent_id: comment.parentId,
      kind: comment.kind,
      text: comment.text,
      x: comment.x,
      y: comment.y,
      author: comment.author,
      by_agent: comment.byAgent ? 1 : 0,
      state: comment.state,
      created_at: comment.createdAt,
      closed_at: comment.closedAt,
      closed_by: comment.closedBy,
      card_id: comment.threadId,
    });
    this.changed(groupId);
  }

  /** Close a comment as done, or open it again. */
  setCommentState(groupId: string, systemId: string, id: string, state: unknown, by: DesignAuthor): DesignComment {
    const comment = this.comments(groupId, systemId).find((each) => each.id === id);
    if (!comment) throw new CatervasError(404, "That comment is no longer there.");
    if (state !== "open" && state !== "done") throw new CatervasError(400, 'A comment is "open" or "done".');
    const next: DesignComment = { ...comment, state, closedAt: state === "done" ? this.now() : null, closedBy: state === "done" ? by.name : null };
    this.putComment(groupId, systemId, next);
    return next;
  }

  deleteComment(groupId: string, systemId: string, id: string): void {
    if (!this.comments(groupId, systemId).some((each) => each.id === id)) throw new CatervasError(404, "That comment is no longer there.");
    this.store.deleteDesignSystemComment(groupId, systemId, id);
    this.changed(groupId);
  }

  /** Where a thing of the design system is in the words of its section, for a card or an answer. */
  private whereIs(groupId: string, systemId: string, target: string): string {
    if (target.startsWith("section:")) return `the section ${SECTION_TITLES[sectionOf(target.slice(8))]}`;
    const entry = this.entries(groupId, systemId).find((each) => each.id === target);
    return entry ? `"${entry.name}" (id ${entry.id}) in ${SECTION_TITLES[entry.section]}` : "an item that was deleted";
  }

  /**
   * Send a suggestion, or any request about a design system, to the workspace's agent: a new thread with it, whose
   * first message is the request (threads, 19 December 2026; before, a card on the board). With a comment, the thread
   * names it, so that the agent closes it with a reply when the change is made. The comment keeps the thread's id.
   */
  async askAgent(groupId: string, systemId: string, input: { commentId?: unknown; text?: unknown }, by: DesignAuthor): Promise<{ threadId: string; agent: string; agentId: string }> {
    if (!this.startThread) throw new CatervasError(404, "This Catervas cannot send the request to an agent.");
    const system = this.systemRow(groupId, systemId);
    const agent = this.chatAgent(groupId);
    if (!agent) throw new CatervasError(400, "This workspace has no agent yet. Add one, then send the request again.");
    const open = openAddress(groupId, systemId);
    const named = `the design system "${system.name}" (system "${system.id}")`;
    let title: string;
    let description: string;
    let comment: DesignComment | undefined;
    if (typeof input.commentId === "string" && input.commentId !== "") {
      comment = this.comments(groupId, systemId).find((each) => each.id === input.commentId);
      if (!comment) throw new CatervasError(404, "That comment is no longer there.");
      if (comment.threadId) throw new CatervasError(409, `${agent.name} already has this ${comment.kind}.`);
      const where = this.whereIs(groupId, systemId, comment.target);
      title = `Design System: ${comment.text.replace(/\s+/g, " ").slice(0, 70)}${comment.text.length > 70 ? "…" : ""}`;
      description = [
        `${comment.author} left a ${comment.kind} on ${where} in ${named}, in the workspace's Design System:`,
        "",
        `> ${comment.text.replace(/\n/g, "\n> ")}`,
        "",
        `Read it with read_design_system, make the change with write_design_system, then reply and close the comment with comment_on_design_system (reply_to "${comment.id}", close true). Give each tool system "${system.id}". Change only what it asks for. Then give the person the link [Open ${system.name}](${open}).`,
      ].join("\n");
    } else {
      const words = typeof input.text === "string" ? input.text.trim() : "";
      if (words === "") throw new CatervasError(400, "Write what the agent is to do.");
      if (words.length > COMMENT_MAX) throw new CatervasError(400, `A request may hold at most ${COMMENT_MAX.toLocaleString("en-US")} characters.`);
      title = `Design System: ${words.replace(/\s+/g, " ").slice(0, 70)}${words.length > 70 ? "…" : ""}`;
      description = [
        `${by.name} asks this about ${named}, in the workspace's Design System:`,
        "",
        `> ${words.replace(/\n/g, "\n> ")}`,
        "",
        `Read it with read_design_system and make the change with write_design_system, giving each tool system "${system.id}". Then give the person the link [Open ${system.name}](${open}).`,
      ].join("\n");
    }
    const thread = await this.startThread(agent.id, title, description);
    if (comment) this.putComment(groupId, systemId, { ...comment, threadId: thread });
    return { threadId: thread, agent: agent.name, agentId: agent.id };
  }

  /**
   * The page the closed frame shows: one component, animation or mockup, with the values of its own design system. With
   * `still`, for an animation's card, nothing moves: the item is drawn once and held part of the way through. `example`
   * draws one example of a component, and `bare` puts no room around it, as on a canvas. `version` shows an earlier one.
   */
  async frameHtml(groupId: string, systemId: string, entryId: string, theme: string | undefined, { still = false, example, bare = false, version }: { still?: boolean; example?: string; bare?: boolean; version?: number } = {}): Promise<string> {
    let entries = this.entries(groupId, systemId);
    // An earlier version shows with the values and the components of now, as it does when it comes back.
    if (version !== undefined) {
      const { section, now } = this.versionTarget(groupId, systemId, entryId);
      const old = this.kept.at(groupId, systemId, entryId, version);
      const shown: DesignEntry = { ...old, id: entryId, section, slug: slugOf(old.name) };
      entries = now ? entries.map((each) => (each.id === entryId ? shown : each)) : [...entries, shown];
    }
    const entry = entries.find((each) => each.id === entryId);
    if (!entry || !isCodeEntry(entry)) throw new CatervasError(404, "That preview is no longer in the design system.");
    const dark = theme === "dark";
    const made = isReact(entry) ? reactFrame(entry, entries, example) : null;
    const examples = made ? [] : examplesOf(entry.data);
    const one = examples.filter((each) => each.name === example);
    // The examples of a component in HTML show side by side with their names, as those in React do (designFrame.tsx).
    const drawn =
      examples.length === 0
        ? entry.data.html
        : one.length > 0
          ? one[0]!.code
          : examples.map((each) => `<figure class="ds-example">${each.code}<figcaption>${each.name.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</figcaption></figure>`).join("\n");
    const written = made || typeof drawn !== "string" ? "" : drawn;
    const html = withAssets(written, entries);
    const css = made ? made.css : typeof entry.data.css === "string" ? entry.data.css : "";
    const js = typeof entry.data.js === "string" ? entry.data.js : "";
    const styles = this.stylesOf(groupId, systemId);
    // The project's rules come before the item's own, so that the item's own win.
    let rules = css;
    let fault: string | null = null;
    try {
      if (styles) rules = await stylesFor(styles, entries, `${made?.code ?? ""}\n${html}\n${js}`, css);
    } catch (error) {
      fault = (error as Error).message;
    }
    const values = withoutUnusedFiles(entries, [written, rules, css, js, made?.start ?? ""].join("\n"));
    const screen = entry.section === "mockups";
    // The frame tells the screen how tall and how wide its content is, so a preview is as large as what it shows, and
    // passes on a failure of the script so that the screen can say so, and the colour of its page. Only a number or a short
    // text leaves the frame.
    // A component whose own CSS hides all of it on a narrow screen asks for a computer's width, so its card is not empty.
    // CSS that gives the body room of its own makes the page taller than its stage. A screen fills its frame instead.
    const tall = screen ? "s.getBoundingClientRect().height" : "Math.max(s.getBoundingClientRect().height,document.body.offsetHeight)";
    const report = `(function(){var s=document.getElementById("ds-stage");function w(){var n=Math.ceil(Math.max(s.scrollWidth,document.documentElement.scrollWidth));if(innerWidth<${WIDE_FRAME}){var a=s.querySelectorAll("svg,img,input,textarea,button,canvas,a,p,span,b,h1,h2,h3,li,label"),i=0;while(i<a.length&&!a[i].getClientRects().length)i++;if(a.length&&i===a.length)n=${WIDE_FRAME}}return n}function h(){try{parent.postMessage({dsFrame:"width",value:w()},"*");parent.postMessage({dsFrame:"height",value:Math.ceil(${tall})},"*")}catch(e){}}function g(){try{var c=getComputedStyle(document.body).backgroundColor,t=getComputedStyle(document.documentElement).backgroundColor;parent.postMessage({dsFrame:"ground",value:c==="rgba(0, 0, 0, 0)"?t:c},"*")}catch(e){}}if(window.ResizeObserver)new ResizeObserver(h).observe(s);addEventListener("load",h);addEventListener("load",g);h();g();addEventListener("error",function(e){try{parent.postMessage({dsFrame:"error",value:String(e.message||"The script failed.").slice(0,300)},"*")}catch(x){}})})();`;
    return [
      "<!doctype html>",
      `<html lang="en" data-theme="${dark ? "dark" : "light"}"${styles && dark ? ' class="dark"' : ""}>`,
      "<head>",
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<style>${styleText(designCss(values))}
html { color-scheme: ${dark ? "dark" : "light"}; }
html, body { margin: 0; }
@layer ds-frame { body { font-family: ui-sans-serif, system-ui, sans-serif; background: transparent; } }
${bare && styles ? "html, body { background: transparent !important; }\n" : ""}#ds-stage { ${screen ? "min-height: 100vh;" : bare ? "display: flow-root;" : "display: flex; flex-wrap: wrap; align-items: center; justify-content: safe center; gap: 16px; padding: 24px; box-sizing: border-box;"} }
.ds-example { margin: 0; max-width: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.ds-example > figcaption { font: 500 11px/1.4 ui-sans-serif, system-ui, sans-serif; color: ${dark ? "#9aa1ab" : "#666d78"}; }
.ds-failed { margin: 0; font: 13px/1.5 ui-sans-serif, system-ui, sans-serif; color: ${dark ? "#ff9a9a" : "#a3202c"}; }
</style>`,
      rules ? `<style>${styleText(rules)}</style>` : "",
      "</head>",
      "<body>",
      `<div id="ds-stage"${typeof entry.data.width === "number" ? " data-wide" : ""}>${html}</div>`,
      `<script>${report}</script>`,
      fault ? `<script>${scriptText(`parent.postMessage({dsFrame:"error",value:${JSON.stringify(fault.slice(0, 300))}},"*")`)}</script>` : "",
      made ? `<script>${made.library}</script>` : "",
      still ? `<script>${STILL_BEFORE}</script>` : "",
      made ? `<script>${made.start}</script>` : "",
      js ? `<script>${scriptText(js)}</script>` : "",
      still ? `<script>${STILL_AFTER}</script>` : "",
      "</body>",
      "</html>",
    ].join("\n");
  }

  // What agents get (workspace-mcp.ts).

  /** The library in short, for an agent's answer: each design system's id, name and summary. */
  private libraryForAgent(groupId: string): Record<string, unknown>[] {
    return this.systems(groupId).map((each) => compact({ id: each.id, name: each.name, summary: each.summary, filled: `${each.filled} of 12 sections`, open: openLink(groupId, each.id, each.name).link }));
  }

  /**
   * The design system an agent's call is about: the one it names, by id or name, else the only one. Reading without a
   * name, with several, takes the first. Writing without a name, with several, is refused, so that nothing lands in
   * the wrong one. With none at all, a write makes the first.
   */
  private systemForAgent(groupId: string, args: Record<string, unknown>, writing: boolean, by: DesignAuthor, mayMake = writing): { row: DesignSystemRow | null; created: boolean } {
    const named = typeof args.system === "string" && args.system.trim() !== "" ? args.system.trim() : null;
    const rows = this.systemRows(groupId);
    if (named !== null) {
      const found = rows.find((row) => row.id === named) ?? rows.find((row) => row.name.toLowerCase() === named.toLowerCase());
      if (found) return { row: found, created: false };
      // A design system in the Deleted list is named as such, and never made again under its name.
      const deleted = this.deletedRow(groupId, named);
      if (deleted) throw inDeletedList(deleted);
      if (writing && args.create === true) {
        const made = this.createSystem(groupId, { name: named }, by);
        return { row: this.systemRow(groupId, made.id), created: true };
      }
      throw new CatervasError(
        404,
        `This workspace has no design system "${named}".${rows.length > 0 ? ` Its design systems are: ${rows.map((row) => `"${row.name}" (${row.id})`).join(", ")}.` : ""}${writing ? " To make a new one with this name, call write_design_system again with create true." : ""}`,
      );
    }
    if (rows.length === 0) {
      if (writing && !mayMake) throw new CatervasError(404, "This workspace has no design system yet, so there is nothing to comment on.");
      if (!writing) return { row: null, created: false };
      const made = this.createSystem(groupId, {}, by);
      return { row: this.systemRow(groupId, made.id), created: true };
    }
    if (rows.length === 1 || !writing) return { row: rows[0]!, created: false };
    throw new CatervasError(
      400,
      `This workspace has several design systems: ${rows.map((row) => `"${row.name}" (${row.id})`).join(", ")}. Say which one with system, by its id or its name.`,
    );
  }

  /** The design system as an agent reads it: everything in short, or one section in full. */
  forAgent(groupId: string, args: { system?: unknown; section?: unknown; item?: unknown }): Record<string, unknown> {
    const { row } = this.systemForAgent(groupId, args as Record<string, unknown>, false, { name: "agent", agent: true });
    if (!row) {
      return {
        open: { address: libraryAddress(groupId), link: `[Open the Design System](${libraryAddress(groupId)})` },
        designSystems: [],
        nextStep:
          "This workspace has no design system yet. When you design or build anything people see, make one first with write_design_system: it makes the first design system by itself. To give it a name, pass system with the name and create true.",
      };
    }
    const systemId = row.id;
    const view = this.view(groupId, systemId);
    const link = openLink(groupId, systemId, row.name);
    const all = this.systemRows(groupId);
    const others = all.length > 1 ? { designSystems: this.libraryForAgent(groupId), note: `This workspace holds ${all.length} design systems. This answer is about "${row.name}". To read another, call again with system, its id or its name.` } : {};
    const commentsOn = (target: string) =>
      view.comments
        .filter((comment) => comment.target === target && comment.parentId === null && comment.state === "open")
        .map((comment) => ({
          id: comment.id,
          kind: comment.kind,
          by: comment.author,
          text: comment.text,
          ...(comment.x !== null && { spot: `${Math.round(comment.x * 100)}% across, ${Math.round((comment.y ?? 0) * 100)}% down` }),
          replies: view.comments.filter((reply) => reply.parentId === comment.id).map((reply) => ({ by: reply.author, text: reply.text })),
        }));
    const full = (entry: DesignEntry) => {
      const { parts, ...data } = entry.data;
      const props = (parts as { props?: unknown } | undefined)?.props;
      if (props) data.props = props;
      if (entry.section === "assets") {
        if (typeof data.dataUrl === "string") data.dataUrl = `(a file of ${Math.round(data.dataUrl.length / 1365)} KB)`;
        if (typeof data.svg === "string" && data.svg.length > 4000) data.svg = `${data.svg.slice(0, 4000)}… (cut)`;
      }
      return { id: entry.id, name: entry.name, variable: variableOf(entry), ...data, comments: commentsOn(entry.id) };
    };
    const inShort = (entry: DesignEntry) => {
      const { html: _html, react: _react, examples, parts: _parts, css: _css, js: _js, canvas, ...rest } = entry.data;
      return compact({ id: entry.id, name: entry.name, ...rest, react: _react ? true : undefined, examples: examples ? examplesOf(entry.data).map((each) => each.name) : undefined, canvas: canvas ? "made of components on a canvas" : undefined, characters: codeLength(entry), comments: commentsOn(entry.id) });
    };
    const system = { id: row.id, name: row.name };
    if (typeof args.item === "string" && args.item.trim() !== "") {
      const section = args.section === undefined || args.section === null || args.section === "" ? undefined : sectionOf(args.section);
      const { id } = this.findEntry(groupId, systemId, args.item, section);
      // From the view, which has only the places of the files that came with the item.
      const entry = view.entries.find((each) => each.id === id)!;
      return { system, open: link, section: SECTION_TITLES[entry.section], item: full(entry), ...(agreed([entry]) && { nextStep: BUILD_STEP }), ...others };
    }
    if (args.section !== undefined && args.section !== null && args.section !== "") {
      const section = sectionOf(args.section);
      const kept = view.sections[section];
      const listed = view.entries.filter((entry) => entry.section === section);
      // The code of a whole section can be longer than an answer an agent can read. Then it is a list with sizes.
      const long = listed.reduce((sum, entry) => sum + codeLength(entry), 0) > SECTION_CODE_MAX;
      return {
        system,
        open: link,
        section: SECTION_TITLES[section],
        notes: kept.notes,
        ...(FORM_SECTIONS.includes(section) ? { fields: kept.data } : { items: long ? listed.map((entry) => (isCodeEntry(entry) ? inShort(entry) : full(entry))) : listed.map(full) }),
        comments: commentsOn(`section:${section}`),
        ...((long || agreed(listed)) && { nextStep: [long && LONG_STEP, agreed(listed) && BUILD_STEP].filter(Boolean).join(" ") }),
        ...others,
      };
    }
    // Everything in short: the values of every token, the components by name, and what is still empty.
    const short = (entry: DesignEntry) => {
      if (isCodeEntry(entry)) {
        return compact({ id: entry.id, name: entry.name, state: entry.data.state, description: entry.data.description, react: isReact(entry) ? true : undefined, examples: isReact(entry) ? examplesOf(entry.data).map((each) => each.name) : undefined, canvas: entry.data.canvas ? "made of components on a canvas" : undefined });
      }
      if (entry.section === "assets") return compact({ id: entry.id, name: entry.name, kind: entry.data.kind, usage: entry.data.usage, variable: variableOf(entry) });
      return { id: entry.id, name: entry.name, variable: variableOf(entry), ...entry.data };
    };
    const sections = Object.fromEntries(
      DESIGN_SECTIONS.map((section) => {
        const kept = view.sections[section];
        const items = view.entries.filter((entry) => entry.section === section);
        return [
          section,
          compact({
            title: SECTION_TITLES[section],
            notes: kept.notes,
            ...(FORM_SECTIONS.includes(section) ? { fields: Object.keys(kept.data).length > 0 ? fieldsInShort(kept.data) : undefined } : { items: items.map(short) }),
          }),
        ];
      }),
    );
    const empty = emptySections(view);
    const openComments = view.comments.filter((comment) => comment.parentId === null && comment.state === "open");
    return {
      system,
      open: link,
      sections,
      css: cssForAgent(view.entries),
      ...(empty.length > 0 && { emptySections: empty }),
      openComments: openComments.map((comment) => ({ id: comment.id, kind: comment.kind, on: this.whereIs(groupId, systemId, comment.target), by: comment.author, text: comment.text })),
      ...others,
      nextStep: `${speedsMissing(view) ? `${SPEEDS_STEP} ` : ""}Follow this design in anything people see. To design a website, an app or a screen, first make it here as a mockup with write_design_system (section mockups), so that the person sees it in the Design System, then give them the link in open. Build it in files only after that, or when the person asks.`,
    };
  }

  /** write_design_system: a section's notes or fields, items added or changed by name, and items removed. */
  writeForAgent(groupId: string, agentName: string, args: Record<string, unknown>): Record<string, unknown> {
    const section = sectionOf(args.section);
    const by: DesignAuthor = { name: agentName, agent: true };
    const { row, created } = this.systemForAgent(groupId, args, true, by);
    const systemId = row!.id;
    const saved: string[] = [];
    const removed: string[] = [];
    const problems: string[] = [];
    const savedIds: string[] = [];
    const approvalEnded: string[] = [];
    if (args.notes !== undefined || args.fields !== undefined) {
      let fields = args.fields === undefined ? undefined : fieldsFromAgent(args.fields);
      // The Overview's name is the design system's own name. A name that another design system has is left out, and
      // said, so that the other fields are still saved.
      if (section === "overview" && fields && typeof fields === "object" && typeof (fields as Record<string, unknown>).name === "string") {
        try {
          this.checkName(groupId, (fields as Record<string, unknown>).name, systemId);
        } catch (error) {
          const { name: _refused, ...rest } = fields as Record<string, unknown>;
          fields = rest;
          problems.push(`The design system kept its name "${row!.name}": ${(error as Error).message}`);
        }
      }
      try {
        this.saveSection(groupId, systemId, section, { notes: args.notes, data: fields }, by);
        saved.push(args.fields !== undefined ? `${SECTION_TITLES[section]} fields` : `${SECTION_TITLES[section]} notes`);
      } catch (error) {
        problems.push((error as Error).message);
      }
    }
    if (args.items !== undefined) {
      if (!Array.isArray(args.items)) problems.push("items must be a list.");
      else
        for (const item of args.items as unknown[]) {
          if (!item || typeof item !== "object") {
            problems.push("Each item must be an object with a name.");
            continue;
          }
          const { name, rename, id, ...rest } = item as Record<string, unknown>;
          try {
            const approved = section === "mockups" ? new Set(this.entries(groupId, systemId).filter((each) => each.data.state === "approved").map((each) => each.id)) : null;
            const entry = this.saveEntry(groupId, systemId, section, { id, name, rename, data: dataFromAgent(section, rest, groupId, systemId, this) }, by);
            if (approved?.has(entry.id) && entry.data.state === "proposal") approvalEnded.push(entry.name);
            saved.push(entry.name);
            savedIds.push(entry.id);
          } catch (error) {
            problems.push((error as Error).message);
          }
        }
    }
    if (args.remove !== undefined) {
      for (const name of Array.isArray(args.remove) ? (args.remove as unknown[]) : [args.remove]) {
        try {
          const entry = this.findEntry(groupId, systemId, String(name), section);
          this.deleteEntry(groupId, systemId, entry.id, by);
          removed.push(entry.name);
        } catch (error) {
          problems.push((error as Error).message);
        }
      }
    }
    if (saved.length === 0 && removed.length === 0 && problems.length === 0) {
      problems.push("Nothing to write: give notes, fields, items or remove.");
    }
    const view = this.whole(groupId, systemId);
    const empty = emptySections(view);
    const link = openLink(groupId, systemId, view.system.name);
    const speeds = speedsMissing(view);
    // Movements in the code just saved whose time or easing is not a speed or an easing of this design system.
    const code = view.entries.filter((entry) => savedIds.includes(entry.id) && isCodeEntry(entry));
    const outside = code.flatMap((entry) => motionOutside(entry, view.entries).map((line) => `${entry.name}: ${line}`));
    // Names that are not there, which show as black or as nothing, and colours and fonts written out (design-system-check.ts).
    const unknown = code.flatMap((entry) => {
      const names = unknownNames(entry, view.entries, this.stylesOf(groupId, systemId));
      return names.length > 0 ? [`${entry.name}: ${names.join(", ")}`] : [];
    });
    const values = code.flatMap((entry) => outsideLine(entry, view.entries) ?? []);
    const styles = section === "overview" && args.fields !== null && typeof args.fields === "object" ? (args.fields as Record<string, unknown>).styles : undefined;
    // A file that is a component here already needs no word: every item shows the component.
    const have = new Set(view.entries.filter((each) => each.section === "components").map((each) => (each.data.files as Record<string, string> | undefined)?.react));
    const taken = code.flatMap((entry) => {
      const mine = (args.items as unknown[]).some((item) => item !== null && typeof item === "object" && (item as Record<string, unknown>).modules && String((item as Record<string, unknown>).rename ?? (item as Record<string, unknown>).name).trim().toLowerCase() === entry.name.toLowerCase());
      const came = mine ? (modulesIn(entry.data)?.files ?? []).map((file) => file.path).filter((file) => !have.has(file)) : [];
      return came.length > 0 ? [`${entry.name}: ${came.join(", ")}`] : [];
    });
    const bare = this.stylesOf(groupId, systemId) === "" ? code.flatMap((entry) => {
      const words = classesWithoutRules([entry.data.html, entry.data.react, ...examplesOf(entry.data).map((each) => each.code)].join("\n"), String(entry.data.css ?? ""));
      return words.length > 0 ? [`${entry.name}: ${words.slice(0, 12).join(", ")}${words.length > 12 ? ` and ${words.length - 12} more` : ""}`] : [];
    }) : [];
    const notLoaded = [...(typeof styles === "string" ? sheetOf(styles).notLoaded : []), ...(taken.length > 0 ? code.flatMap((entry) => missingPackages(entry, view.entries)) : [])];
    return compact({
      system: view.system,
      created: created ? `A new design system "${view.system.name}" was made for this.` : undefined,
      section: SECTION_TITLES[section],
      saved,
      removed,
      problems,
      motionOutside: outside,
      unknownNames: unknown,
      outsideDesign: values,
      approvalEnded,
      filesTaken: taken.length > 0 ? taken : undefined,
      classesWithoutRules: bare.length > 0 ? bare : undefined,
      notLoaded: notLoaded.length > 0 ? notLoaded : undefined,
      emptySections: empty,
      open: link,
      nextStep: `${taken.length > 0 ? `${TAKEN_STEP} ` : ""}${bare.length > 0 ? `${BARE_STEP} ` : ""}${notLoaded.length > 0 ? `${NOT_LOADED_STEP} ` : ""}${outside.length > 0 ? `${MOTION_OUTSIDE_STEP} ` : ""}${unknown.length > 0 ? `${UNKNOWN_STEP} ` : ""}${values.length > 0 ? `${OUTSIDE_STEP} ` : ""}${approvalEnded.length > 0 ? `${APPROVAL_STEP} ` : ""}${
        empty.length > 0
          ? `When the person asked you to create the design system, fill each section in emptySections too: ${empty.join(", ")}. Make Animations and Mockups as code, and give Assets the logo as SVG.${speeds ? ` ${SPEEDS_STEP}` : ""} Give each call system "${systemId}". Then give the person the Markdown link in open, so that they can see the design system in their dashboard.`
          : `${speeds ? `${SPEEDS_STEP} ` : ""}When you finish, give the person the Markdown link in open, so that they can see the design system in their dashboard.`
      }`,
    });
  }

  /** artifact_versions on a design system: the versions of an item or a section, one of them, or its return. */
  versionsForAgent(groupId: string, agentName: string, args: { system: string; item?: unknown; section?: unknown; version?: number; restore?: number }): Record<string, unknown> {
    const { system: systemId, version, restore } = args;
    const system = this.systemRow(groupId, systemId);
    const section = given(args.section) ? sectionOf(args.section) : undefined;
    const open = openLink(groupId, systemId, system.name).link;
    const gone = this.kept.deleted(groupId, systemId);
    if (!given(args.item) && section === undefined) {
      if (version !== undefined || restore !== undefined) throw new CatervasError(400, 'Each item of a design system has versions of its own. Give "item", its name, or "section" for the notes and fields of a section.');
      return {
        deletedItems: gone.map((each) => ({ id: each.id, name: each.name, section: SECTION_TITLES[sectionOf(each.section)], by: each.deletedBy, at: new Date(each.deletedAt).toISOString(), version: each.version })),
        message: 'Each item of a design system has versions of its own: give "item", its name, or "section" for the notes and fields of a section. To bring a deleted item back, give "item" and "restore" with its version.',
        open,
      };
    }
    let target: string;
    let name: string;
    if (given(args.item)) {
      const wanted = String(args.item).trim().toLowerCase();
      // An item that is there comes before a deleted one of the same name.
      const back = gone.find((each) => each.id === String(args.item).trim() || (each.name.toLowerCase() === wanted && (section === undefined || each.section === section)));
      let found: { id: string; name: string } | undefined;
      try {
        found = this.findEntry(groupId, systemId, String(args.item), section);
      } catch (error) {
        if (!back || !(error instanceof CatervasError) || error.status !== 404) throw error;
        found = back;
      }
      ({ id: target, name } = found);
    } else {
      target = `section:${section}`;
      name = SECTION_TITLES[section!];
    }
    if (restore !== undefined) {
      const back = this.restoreVersion(groupId, systemId, target, restore, { name: agentName, agent: true });
      const [now] = this.versions(groupId, systemId, target);
      return { item: back?.name ?? name, version: now?.number, message: `Version ${restore} is back, as a new version. The versions after it stay.`, open };
    }
    if (version !== undefined) {
      const { parts: _parts, ...content } = this.kept.at(groupId, systemId, target, version).data;
      if (typeof content.dataUrl === "string") content.dataUrl = "(a file)";
      if (content.modules) content.modules = modulesIn(content)!.files.map((file) => file.path);
      return { item: name, version, content, message: 'This is an earlier version. "restore" brings it back.' };
    }
    return {
      item: name,
      versions: this.versions(groupId, systemId, target).map((each) => compact({ version: each.number, current: each.current ? true : undefined, by: each.changedBy, at: new Date(each.changedAt).toISOString(), changed: each.changed, value: each.data })),
      open,
    };
  }

  /** comment_on_design_system: a comment, a reply, or a reply that closes what it answers. */
  commentForAgent(groupId: string, agentName: string, args: Record<string, unknown>): Record<string, unknown> {
    const by: DesignAuthor = { name: agentName, agent: true };
    const replyTo = typeof args.reply_to === "string" && args.reply_to !== "" ? args.reply_to : undefined;
    // A reply belongs to the design system of the comment it answers.
    const home = replyTo !== undefined ? this.store.designSystemOfComment(groupId, replyTo) : null;
    if (replyTo !== undefined && home === null) throw new CatervasError(404, "The comment you reply to is no longer there.");
    const systemId = home ?? this.systemForAgent(groupId, { system: args.system }, true, by, false).row!.id;
    let made: DesignComment | null = null;
    if (typeof args.text === "string" && args.text.trim() !== "") {
      const target =
        replyTo !== undefined
          ? undefined
          : typeof args.item === "string" && args.item.trim() !== ""
            ? this.findEntry(groupId, systemId, args.item, args.section ? sectionOf(args.section) : undefined).id
            : args.section
              ? `section:${sectionOf(args.section)}`
              : undefined;
      made = this.comment(groupId, systemId, { target, parentId: replyTo, kind: "comment", text: args.text }, by);
    }
    let closed = false;
    if (args.close === true) {
      if (replyTo === undefined) throw new CatervasError(400, "Give reply_to, the comment to close.");
      const comment = this.comments(groupId, systemId).find((each) => each.id === replyTo);
      this.setCommentState(groupId, systemId, comment?.parentId ?? replyTo, "done", by);
      closed = true;
    }
    if (!made && !closed) throw new CatervasError(400, "Give text for a comment, or reply_to with close true.");
    const name = this.systemRow(groupId, systemId).name;
    return compact({ comment: made?.id, closed: closed ? replyTo : undefined, open: openLink(groupId, systemId, name).link });
  }
}

const given = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";

/** A section's notes beside its fields, as its versions hold them. */
const sectionData = (notes: string, data: Record<string, unknown>): Record<string, unknown> => (notes === "" ? { ...data } : { ...data, notes });

/** Whether what an item holds is too long for a list of versions: code, a style sheet or a file. */
const isLong = (each: DesignContent): boolean => each.section === "assets" || typeof each.data.styles === "string" || isCodeEntry({ section: sectionOf(each.section), data: each.data });

/** The address of the library's cards in the dashboard. */
function libraryAddress(groupId: string): string {
  return `/workspaces/${encodeURIComponent(groupId)}/design-system`;
}

/** The address of one design system in the dashboard. */
export function openAddress(groupId: string, systemId: string): string {
  return `${libraryAddress(groupId)}/${encodeURIComponent(systemId)}`;
}

function openLink(groupId: string, systemId: string, name: string): { address: string; link: string } {
  const address = openAddress(groupId, systemId);
  return { address, link: `[Open ${name.replace(/[[\]]/g, "")} in the Design System](${address})` };
}

/** What an agent hears while a design system has animations or components but no speeds or easings for small movements. */
const SPEEDS_STEP =
  'Animations also needs speeds and easings for small movements, such as hover and press: add items with kind "speed" (value such as 120ms) and kind "easing" (value such as cubic-bezier(0.2, 0, 0, 1)), and use them as var(--ds-motion-NAME) and var(--ds-ease-NAME) in every transition and animation.';

/** Whether a design system that holds components or animations still has no speed or no easing. */
function speedsMissing(view: DesignSystemView): boolean {
  const kinds = new Set(view.entries.map((entry) => motionKindOf(entry)));
  const hasCode = view.entries.some((entry) => entry.section === "components" || (entry.section === "animations" && motionKindOf(entry) === null));
  return hasCode && (!kinds.has("speed") || !kinds.has("easing"));
}

/** The sections of a design system that hold nothing yet, in their titles. */
function emptySections(view: DesignSystemView): string[] {
  return DESIGN_SECTIONS.filter((section) =>
    FORM_SECTIONS.includes(section)
      ? Object.keys(view.sections[section].data).length === 0 && view.sections[section].notes === ""
      : // Speeds and easings alone do not fill Animations: it still needs an animation to show.
        !view.entries.some((entry) => entry.section === section && (section !== "animations" || isCodeEntry(entry))),
  ).map((section) => SECTION_TITLES[section]);
}

const LONG_STEP = "The code of this section is too long for one answer, so each item comes with its size in characters. Read the code one item at a time with item.";
/** Whether a person approved a mockup that nobody built yet. */
const agreed = (entries: DesignEntry[]): boolean => entries.some((entry) => entry.section === "mockups" && entry.data.state === "approved");
/** Without it, a real agent built an approved screen and left it "approved", so nobody saw that the product has it. */
const BUILD_STEP =
  'When you build an approved mockup, copy its code into the project and add only what the screen needs to work. Then write the mockup again with state "built" and files that name the screen in the project, such as {"react": "src/screens/Orders.tsx"}, so that the design system shows what the product has.';
const MOTION_OUTSIDE_STEP =
  "The movements in motionOutside use a time or an easing that is not a speed or an easing of this design system. Change them to var(--ds-motion-NAME) and var(--ds-ease-NAME), or add the value to Animations as a speed or an easing first and use its variable, then write the item again.";
const TAKEN_STEP =
  "The files in filesTaken came with the item, because its code imports them. When one of them is a component that people see, save it in Components too: then every mockup shows that one, and a change to it reaches all of them.";
const BARE_STEP =
  'The Tailwind classes in classesWithoutRules do nothing yet, because this design system has no style sheet. Give the project\'s own in the fields of overview: styles with @import "tailwindcss", or files {"styles": "src/index.css"}.';
const NOT_LOADED_STEP =
  "The previews cannot load what is in notLoaded, because the frame has no packages and no internet. Where an item needs the rules of a style sheet, write them in the css of the item. Give a font as an asset. A part that uses a package that is not there says so in the preview: when people see that part, write it without the package.";
const UNKNOWN_STEP =
  'The names in unknownNames are not in this design system, so the preview shows black or nothing there. Use a name that it has, or add the item first, then write the code again. When a name comes from the project\'s own style sheet, give that file in the fields of overview: files {"styles": "src/index.css"}.';
const OUTSIDE_STEP =
  "The values in outsideDesign are written out and are not in this design system. Use its variables and text classes in their place. Add a value to the design system only when the design needs it.";
const APPROVAL_STEP =
  "The mockups in approvalEnded were approved by a person before this change, so they are proposals again. Tell the person, so that they can approve them again.";

/** The most code, in characters, that the answer about one section holds. */
const SECTION_CODE_MAX = 40_000;

/** How long an item's code is, in characters. */
function codeLength(entry: DesignEntry): number {
  return examplesOf(entry.data).reduce((sum, each) => sum + each.code.length, 0) + ["html", "react", "css", "js"].reduce((sum, part) => sum + (typeof entry.data[part] === "string" ? (entry.data[part] as string).length : 0), 0);
}

const EASE_WORDS = new Set(["ease", "ease-in", "ease-out", "ease-in-out", "linear", "step-start", "step-end"]);

/**
 * The transitions and animations in an item's code whose time or easing is not a speed or an easing of the design
 * system, written as "transition: transform .1s (outside: .1s)". A var() names a value, so it is left alone, and so is 0s.
 */
export function motionOutside(entry: DesignEntry, entries: DesignEntry[]): string[] {
  const speeds = new Set(entries.filter((each) => motionKindOf(each) === "speed").map((each) => String(each.data.value).trim().toLowerCase()));
  const easings = new Set(entries.filter((each) => motionKindOf(each) === "easing").map((each) => String(each.data.value).replace(/\s+/g, "").toLowerCase()));
  const html = typeof entry.data.html === "string" ? entry.data.html : "";
  const code = withoutComments([
    typeof entry.data.css === "string" ? entry.data.css : "",
    ...[...html.matchAll(/<style[^>]*(?:>([\s\S]*?)(?:<\/style>|$)|$)/gi)].map((match) => match[1] ?? ""),
    ...[...html.matchAll(/style\s*=\s*(["'])([\s\S]*?)\1/gi)].map((match) => match[2]),
  ]
    .join(";\n"));
  const found: string[] = [];
  for (const match of code.matchAll(/(?<![\w-])(transition|animation)(-duration|-delay|-timing-function)?\s*:\s*([^;{}]+)/gi)) {
    const value = match[3]!.trim();
    if (value === "none") continue;
    const rest = value.replace(/var\(\s*--[\w-]+\s*(?:,(?:(?!var\()[^)])*)?\)/gi, " ");
    const times = (rest.match(/(?<![\w.-])(?:\d+(?:\.\d+)?|\.\d+)m?s\b/g) ?? []).filter((time) => !/^0?\.?0*m?s$/.test(time) && !speeds.has(time.toLowerCase()));
    const curves = [...(rest.match(/(?:cubic-bezier|steps|linear)\([^()]*\)/gi) ?? []), ...rest.split(/[\s,]+/).filter((word) => EASE_WORDS.has(word.toLowerCase()))].filter(
      (curve) => !easings.has(curve.replace(/\s+/g, "").toLowerCase()),
    );
    const off = [...times, ...curves];
    if (off.length > 0) found.push(`${match[1]}${match[2] ?? ""}: ${value} (outside: ${off.join(", ")})`);
  }
  return [...new Set(found)].slice(0, 20);
}

/**
 * Pictures of the design's assets in a preview's HTML: `src="asset:logo"`, or `src="var(--ds-asset-logo)"` as agents
 * also write it, become the asset's own data address, so that the picture shows inside the closed frame.
 */
export function withAssets(html: string, entries: DesignEntry[]): string {
  return html.replace(/\bsrc=(["'])([^"']*)\1/gi, (whole, quote: string, value: string) => {
    // The parts are taken one after the other. One pattern for all of it tried each space again for each other one.
    const words = value.trim();
    const start = /^(?:asset:|var\(\s*--ds-asset-)/i.exec(words);
    if (!start) return whole;
    const name = words.slice(start[0].length).replace(/\)$/, "").trim();
    if (name === "" || name.includes(")")) return whole;
    // The asset's own name works too: "asset:Logo mark" is the asset "Logo mark".
    const slug = slugOf(name);
    const asset = entries.find((entry) => entry.section === "assets" && entry.slug === slug);
    if (!asset) return whole;
    const address = typeof asset.data.svg === "string" && asset.data.svg.trim() !== "" ? svgAddress(asset.data.svg) : typeof asset.data.dataUrl === "string" ? asset.data.dataUrl : null;
    return address ? `src=${quote}${address}${quote}` : whole;
  });
}

/**
 * An Animations item checked for its kind. A speed needs a time, such as 120ms or 0.2s, and an easing a CSS timing
 * function. Either keeps only its value, usage and description, and an animation keeps no value.
 */
function motionData(name: string, data: Record<string, unknown>): Record<string, unknown> {
  const kind = data.kind === "speed" || data.kind === "easing" ? data.kind : null;
  if (kind === null) {
    const { kind: _kind, value: _value, ...rest } = data;
    return rest;
  }
  const value = typeof data.value === "string" ? data.value.trim() : "";
  if (kind === "speed" && !SPEED_SHAPE.test(value)) throw new CatervasError(400, `"${name}": a speed needs value, a time such as 120ms or 0.2s.`);
  if (kind === "easing" && !EASING_SHAPE.test(value.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")")))
    throw new CatervasError(400, `"${name}": an easing needs value, such as ease-out or cubic-bezier(0.2, 0, 0, 1).`);
  return compact({ kind, value, usage: data.usage, description: data.description });
}

/** The CSS variable an agent uses for an entry, or nothing for code. */
function variableOf(entry: DesignEntry): string | undefined {
  switch (entry.section) {
    case "colours":
      return `var(--ds-color-${entry.slug})`;
    case "typography":
      return `class ds-text-${entry.slug}, or var(--ds-font-${entry.slug}-size) and the like`;
    case "spacing":
      return `var(--ds-space-${entry.slug})`;
    case "radius":
      return `var(--ds-radius-${entry.slug})`;
    case "shadows":
      return `var(--ds-shadow-${entry.slug})`;
    case "strokes":
      return `var(--ds-stroke-${entry.slug})`;
    case "animations": {
      const kind = motionKindOf(entry);
      return kind ? `var(${motionVariable(kind, entry.slug)})` : undefined;
    }
    case "assets":
      return entry.data.kind === "font" ? `font-family: ${String(entry.data.family)}` : `var(--ds-asset-${entry.slug})`;
    default:
      return undefined;
  }
}

/** The tools' fields are written with underscores; the app keeps them in its own names. */
const AGENT_NAMES: Record<string, string> = {
  line_height: "lineHeight",
  letter_spacing: "letterSpacing",
  reading_level: "readingLevel",
  data_url: "dataUrl",
  color: "colour",
  dark_value: "dark",
  value_dark: "dark",
  light_value: "light",
};

function renamed(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [AGENT_NAMES[key] ?? key, each]));
}

/** A form's fields for the short answer. The style sheet can be long, so only its length is there. */
function fieldsInShort(fields: Record<string, unknown>): Record<string, unknown> {
  return typeof fields.styles === "string" && fields.styles !== "" ? { ...fields, styles: `${fields.styles.length} characters. Read section overview for them.` } : fields;
}

function fieldsFromAgent(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return renamed(value as Record<string, unknown>);
}

/** An agent's item: its fields renamed, a colour's "value" taken as its light value, and a canvas's components by name. */
function dataFromAgent(section: DesignSection, value: Record<string, unknown>, groupId: string, systemId: string, system: DesignSystem): Record<string, unknown> {
  const data = renamed(value);
  if (section === "colours" && data.light === undefined && data.value !== undefined) {
    data.light = data.value;
    delete data.value;
  }
  // A speed or an easing written with the field names of an animation keeps its value all the same.
  if (section === "animations" && (data.kind === "speed" || data.kind === "easing") && data.value === undefined) {
    const value = data.kind === "speed" ? (data.duration ?? data.time) : data.easing;
    if (value !== undefined) data.value = value;
  }
  if (section === "strokes") Object.assign(data, strokeColours(data, system.entries(groupId, systemId)));
  if (section === "mockups" && data.canvas && typeof data.canvas === "object") {
    const canvas = data.canvas as { placed?: unknown };
    if (Array.isArray(canvas.placed)) {
      canvas.placed = canvas.placed.map((placed) => {
        if (!placed || typeof placed !== "object") return placed;
        const each = placed as Record<string, unknown>;
        const named = each.entry ?? each.component;
        return { ...each, entry: typeof named === "string" ? system.findEntry(groupId, systemId, named, "components").id : named };
      });
    }
  }
  return data;
}

/** A stroke's colours, where an agent gave the name of a colour of the design system, such as "Line", in place of its value. */
function strokeColours(data: Record<string, unknown>, entries: DesignEntry[]): Record<string, unknown> {
  const colours = entries.filter((entry) => entry.section === "colours");
  const named = (value: unknown) => {
    const words = typeof value === "string" ? value.trim().replace(/^var\(\s*--ds-color-([\w-]+)\s*\)$/, "$1") : "";
    return words === "" ? undefined : colours.find((entry) => entry.name.toLowerCase() === words.toLowerCase() || entry.slug === words.toLowerCase());
  };
  const out: Record<string, unknown> = {};
  const colour = named(data.colour);
  if (colour) {
    out.colour = colour.data.light;
    // "Line (dark)" is no colour of CSS. It means the dark value of the same colour.
    const dark = typeof data.dark === "string" ? data.dark.trim() : "";
    if (dark === "" || (/\s/.test(dark) && !/^[\w-]+\(.*\)$/.test(dark))) out.dark = colour.data.dark ?? null;
  }
  const dark = named(data.dark);
  if (dark) out.dark = dark === colour ? (dark.data.dark ?? dark.data.light) : dark.data.light;
  return out;
}
