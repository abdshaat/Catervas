import { spawn, type ChildProcess } from "node:child_process";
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
const MISSING = "The part of Catervas that reads Tailwind is missing. Build Catervas again.";
/** The most time and memory (in megabytes) that Tailwind gets for one style sheet. A usual one takes less than a second. */
const MOST_MS = 10_000;
const MOST_MEMORY = 384;

/*
 * Tailwind runs beside Catervas, in a program of its own. A style sheet can ask for very many rules in one short line,
 * and the agent or the repository that it comes from is not trusted. When it takes too long or too much memory, that
 * program ends and Catervas goes on. A thread of Catervas is not enough: one that fills its memory in one step ends the
 * whole program.
 */
const PROGRAM = `
const made = import(${JSON.stringify(TAILWIND)});
made.catch(() => undefined);
process.on("disconnect", () => process.exit(0));
process.on("message", async ({ styles, names }) => {
  let tailwind;
  try { ({ tailwind } = await made); } catch { return process.send({ missing: true }); }
  try { process.send({ css: await tailwind(styles, names) }); }
  catch (error) { process.send({ problem: String(error && error.message || error).slice(0, 2000) }); }
});`;

let program: ChildProcess | null = null;
/** One style sheet at a time: each asks after the one before it ended. */
let before: Promise<unknown> = Promise.resolve();

function tailwind(styles: string, names: string[]): Promise<string> {
  const next = before.then(() => ask(styles, names));
  before = next.catch(() => undefined);
  return next;
}

function start(): ChildProcess {
  const child = spawn(process.execPath, [`--max-old-space-size=${MOST_MEMORY}`, "-e", PROGRAM], {
    // Nothing of Catervas's own surroundings, except what Windows needs to start a program.
    env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {},
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    windowsHide: true,
  });
  // One that ends can still tell of its error, and nobody else listens to it.
  child.on("error", () => undefined);
  return child;
}

function ask(styles: string, names: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const asked = (program ??= start());
    const finish = (work: () => void, ended = false) => {
      clearTimeout(timer);
      asked.off("message", answered).off("error", tooMuch).off("exit", tooMuch);
      if (ended) {
        program = null;
        asked.kill("SIGKILL");
      } else {
        // It waits for the next style sheet, and does not keep Catervas from its end.
        asked.unref();
        asked.channel?.unref();
      }
      work();
    };
    const tooMuch = () => finish(() => reject(new Error("it asks for too many rules. Remove the rules that make many classes at the same time.")), true);
    const timer = setTimeout(tooMuch, MOST_MS);
    const answered = (message: unknown) => {
      const answer = message as { css?: string; problem?: string; missing?: boolean };
      if (answer.missing) finish(() => reject(new CatervasError(500, MISSING)), true);
      else if (answer.css !== undefined) finish(() => resolve(answer.css!));
      else finish(() => reject(new Error(answer.problem)));
    };
    asked.ref();
    asked.channel?.ref();
    asked.on("message", answered).on("error", tooMuch).on("exit", tooMuch);
    asked.send({ styles, names }, (error) => error && tooMuch());
  });
}

interface Sheet {
  css: string;
  tailwind: boolean;
  /** What it names that a preview cannot load, such as a package or an address. */
  notLoaded: string[];
}

/*
 * A style sheet comes from an agent or from a repository, and all of Catervas waits while it is read. So each reading
 * below goes through the text one time, whatever is in it. One pattern for a whole rule tried every way to divide its
 * spaces, and a rule of a few hundred spaces stopped Catervas.
 */

/** The text without its comments. One that never ends stays, as a browser would read it to the end. */
export function withoutComments(styles: string): string {
  let css = "";
  for (let from = 0; ; ) {
    const start = styles.indexOf("/*", from);
    const end = start === -1 ? -1 : styles.indexOf("*/", start + 2);
    if (end === -1) return css + styles.slice(from);
    css += styles.slice(from, start);
    from = end + 2;
  }
}

/** Where the next of some signs is, looked for once however often it is asked from places before it. */
function nextOf(text: string, signs: RegExp): (from: number) => number {
  let asked = -1;
  let found = -1;
  return (from) => {
    if (asked !== -1 && asked <= from && from <= found) return found;
    signs.lastIndex = asked = from;
    found = signs.exec(text)?.index ?? text.length;
    return found;
  };
}

/** What a rule names between its first two quotes, such as `x.css` of `url("x.css") screen`, or nothing. */
function namedIn(rule: string): string {
  let rest = rule.trimStart();
  if (rest.startsWith("url(")) rest = rest.slice(4).trimStart();
  if (/^not\s/.test(rest)) rest = rest.slice(3).trimStart();
  if (rest.startsWith("inline(")) rest = rest.slice(7).trimStart();
  const end = rest[0] === '"' || rest[0] === "'" ? rest.indexOf(rest[0], 1) : -1;
  return end === -1 ? "" : rest.slice(1, end);
}

/** The text with each rule that loads something put through `change`: up to its `;`, its block, or the end of the text. */
function changeLoads(css: string, change: (whole: string, rule: string, from: string) => string): string {
  const starts = /@(import|plugin|config|source|reference)(?=\s)/g;
  const endOf = nextOf(css, /[;{}]/g);
  const braceAfter = nextOf(css, /[{}]/g);
  let changed = "";
  let from = 0;
  for (let start = starts.exec(css); start; start = starts.exec(css)) {
    const named = endOf(starts.lastIndex);
    let end = named;
    if (css[named] === "{") end = braceAfter(named + 1);
    // No rule that is whole: a block in its block, or one that ends before it begins.
    if (css[named] === "}" || (css[named] === "{" && css[end] !== "}")) continue;
    end = Math.min(end + 1, css.length);
    changed += css.slice(from, start.index) + change(css.slice(start.index, end), start[1]!, namedIn(css.slice(starts.lastIndex, named)));
    starts.lastIndex = from = end;
  }
  return changed + css.slice(from);
}

/** The text without its `@reference` rules. */
function withoutReferences(css: string): string {
  let kept = "";
  for (let from = 0; ; ) {
    const start = css.indexOf("@reference", from);
    const end = start === -1 ? -1 : css.indexOf(";", start);
    if (end === -1) return kept + css.slice(from);
    kept += css.slice(from, start);
    from = end + 1;
  }
}

/** The style sheet without what a preview cannot load. */
export function sheetOf(styles: string): Sheet {
  const notLoaded: string[] = [];
  let uses = false;
  let css = changeLoads(withoutComments(styles), (whole, rule, from) => {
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
  for (const [word] of code.matchAll(new RegExp(String.raw`(?:[^\s"'\`<>=;,{}()[\]\\]|${inside}|\((?:[\w-]*:--[\w-]+|(?=[\w-]*?--[\w-])[\w-]+)\))+`, "g"))) words.add(word);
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
  const rules = await made(ownNames(entries) + sheet.css + (mixed ? `\n${withoutReferences(withoutComments(own))}` : ""), code, mixed);
  return mixed ? rules : `${rules}\n${own}`;
}

async function made(whole: string, code: string, mixed: boolean): Promise<string> {
  // Whatever the readings above left of it: a source makes names by itself, and a preview needs none.
  if (/@source\b/i.test(whole)) throw new CatervasError(400, "A preview cannot use the rule @source. Remove it from the style sheet of Overview, or from the CSS of this item.");
  const words = classWords(code);
  const key = `${whole}\0${words.join(" ")}`;
  const known = kept.get(key);
  if (known !== undefined) {
    kept.delete(key);
    kept.set(key, known);
    return known;
  }
  let css: string;
  try {
    css = await tailwind(whole, words);
  } catch (error) {
    if (error instanceof CatervasError) throw error;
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
