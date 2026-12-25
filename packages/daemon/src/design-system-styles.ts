import { fileURLToPath, pathToFileURL } from "node:url";
import { CatervasError } from "./errors.js";
import type { DesignEntry } from "./design-system.js";

/*
 * The style sheet of the project in a design system's previews (25 December 2026). The Overview holds it, and it goes
 * into every preview before an item's own rules. When it uses Tailwind, Catervas makes the rules of the classes that
 * an item uses, so that a component of a real project shows as it shows there. Tailwind is built with the dashboard
 * (packages/web/src/designTailwind.ts): it loads no file, no plugin and nothing from the internet.
 */

const TAILWIND = pathToFileURL(fileURLToPath(new URL("../../web/dist/design-frame/tailwind.js", import.meta.url))).href;
type Tailwind = (styles: string, names: string[]) => Promise<string>;
let loaded: Promise<Tailwind> | null = null;

function tailwind(): Promise<Tailwind> {
  loaded ??= (import(TAILWIND) as Promise<{ tailwind: Tailwind }>).then(
    (made) => made.tailwind,
    () => {
      loaded = null;
      throw new CatervasError(500, "The part of Catervas that reads Tailwind is missing. Build Catervas again.");
    },
  );
  return loaded;
}

interface Sheet {
  css: string;
  tailwind: boolean;
  /** What it names that a preview cannot load, such as a package or an address. */
  notLoaded: string[];
}

const LOADS = /@(import|plugin|config|source|reference)\s+(?:url\()?\s*(?:not\s+)?(?:inline\()?\s*(["']?)((?:(?!\2)[^;{}])*?)\2\s*\)?([^;{}]*)(?:;|\{[^{}]*\}|$)/g;

/** The style sheet without what a preview cannot load. */
export function sheetOf(styles: string): Sheet {
  const notLoaded: string[] = [];
  let uses = false;
  let css = styles.replace(/\/\*[\s\S]*?\*\//g, "").replace(LOADS, (whole, rule: string, _quote: string, from: string) => {
    if (rule === "import" && /^tailwindcss(?:\/(?:index|theme|preflight|utilities)(?:\.css)?)?$/.test(from)) {
      uses = true;
      return whole;
    }
    // A source says where the project's code is, which a preview has already.
    if (rule !== "source") notLoaded.push(from);
    return "";
  });
  // Tailwind 3 wrote its three parts one by one.
  if (/@tailwind\s+(base|components|utilities)\s*;/.test(css)) {
    css = `@import "tailwindcss";\n${css.replace(/@tailwind\s+(base|components|utilities|variants|screens)\s*;/g, "")}`;
    uses = true;
  }
  return { css, tailwind: uses, notLoaded: [...new Set(notLoaded)] };
}

/** The design system's own values as names of Tailwind, for a class such as bg-ink. The project's own names win. */
function ownNames(entries: DesignEntry[]): string {
  const kinds: Record<string, [string, string]> = { colours: ["color", "color"], spacing: ["spacing", "space"], radius: ["radius", "radius"], shadows: ["shadow", "shadow"] };
  const lines = entries.flatMap((entry) => {
    const kind = kinds[entry.section];
    // A number alone means something else in Tailwind: p-4 is four steps, not the space with the name 4.
    return kind && !/^\d/.test(entry.slug) ? [`--${kind[0]}-${entry.slug}: var(--ds-${kind[1]}-${entry.slug});`] : [];
  });
  return `@theme default inline {${lines.join("")}}\n@custom-variant dark (&:where(.dark, .dark *));\n`;
}

/** Every word of an item's code that can be a Tailwind class. Tailwind leaves out those that are not. */
export function classWords(code: string): string[] {
  const words = new Set(code.split(/[\s"'`<>=;,{}()[\]\\]+/));
  // Classes with brackets, such as w-[13px], [&>svg]:size-4 and bg-(--ink).
  const inside = String.raw`\[(?:[^\s[\]]|\[[^\s[\]]*\])+\]`;
  for (const [word] of code.matchAll(new RegExp(String.raw`(?:[^\s"'\`<>=;,{}()[\]\\]|${inside}|\([\w-]*:?--[\w-]+\))+`, "g"))) words.add(word);
  return [...words].filter((word) => word !== "" && word.length < 200).sort();
}

const COMMON =
  /^(?:[a-z-]+:)*-?(?:(?:p|m)[xytrbl]?-(?:\d+(?:\.5)?|auto)|(?:w|h|size|gap|gap-x|gap-y|space-x|space-y)-(?:\d+(?:\.5)?|full)|text-(?:xs|sm|base|lg|[2-9]?xl)|(?:bg|text|border)-[a-z]+-\d{2,3}|rounded-(?:sm|md|lg|[23]?xl|full)|font-(?:medium|semibold|bold)|inline-flex|flex|grid|items-(?:center|start|end)|justify-(?:center|between|end|start)|flex-col|shadow-(?:sm|md|lg|xl))$/;

/** The Tailwind classes in an item's code that its own rules do not give, for a design system with no style sheet. A few can be chance. */
export function classesWithoutRules(code: string, css: string): string[] {
  const found = classWords(code).filter((word) => COMMON.test(word) && !css.includes(`.${word}`));
  return found.length >= 4 ? found : [];
}

// A section shows many previews at the same time, and each asks again when anything changes.
const KEPT = 150;
const kept = new Map<string, string>();

const TAILWIND_CSS = /@(?:apply|variant|reference)\b|--(?:spacing|alpha|theme)\(|\btheme\(/;

/**
 * The rules for one item: the project's style sheet, with the rules of the Tailwind classes in `code`, and after it the
 * item's own CSS, which can use Tailwind too.
 */
export async function stylesFor(styles: string, entries: DesignEntry[], code: string, own = ""): Promise<string> {
  const sheet = sheetOf(styles);
  if (!sheet.tailwind) return `${sheet.css}\n${own}`;
  const mixed = TAILWIND_CSS.test(own);
  const rules = await made(ownNames(entries) + sheet.css + (mixed ? `\n${own.replace(/@reference[^;]*;/g, "")}` : ""), code, mixed);
  return mixed ? rules : `${rules}\n${own}`;
}

async function made(whole: string, code: string, mixed: boolean): Promise<string> {
  const words = classWords(code);
  const key = `${whole}\0${words.join(" ")}`;
  const known = kept.get(key);
  if (known !== undefined) {
    kept.delete(key);
    kept.set(key, known);
    return known;
  }
  const make = await tailwind();
  let css: string;
  try {
    css = await make(whole, words);
  } catch (error) {
    throw new CatervasError(400, `Tailwind cannot read ${mixed ? "the CSS of this item, or " : ""}the style sheet of Overview: ${(error as Error).message}`);
  }
  kept.set(key, css);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return css;
}

/** Refuse a style sheet that Tailwind cannot read, before it is saved. */
export async function checkStyles(data: unknown, entries: DesignEntry[]): Promise<void> {
  const styles = data !== null && typeof data === "object" ? (data as Record<string, unknown>).styles : undefined;
  if (typeof styles === "string" && styles.trim() !== "") await stylesFor(styles, entries, "");
}
