import { CatervasError } from "./errors.js";
import { slugOf, svgAddress, type DesignEntry } from "./design-system.js";
import { ICON_TYPES, iconOf, iconsLike, PACKAGE_NAMES, PACKAGE_WORDS, type IconDrawing } from "./design-system-packages.js";
import { isCodeFile, isPictureFile, isStyleFile, type ItemModules, type ModuleFile } from "./design-system-modules.js";
import { reactCode, ReactCodeError, type ReactCode, type ReactProp } from "./react-code.js";

/*
 * Items of a design system written in React (25 December 2026). An agent writes a component as the project writes it,
 * with imports and exports, and the closed frame runs that same code. So a mockup is made of the real components, and
 * the code goes into the product as it is. An import finds a component of the same design system by its name or by a name
 * that it exports, wherever the project keeps it: "./Button", "@/components/button" and "../ui" all find Button.
 */

/** What a save keeps about an item's React code, so that nothing reads the code again only to list it. */
export interface ReactParts {
  exports: string[];
  imports: { from: string; names: string[] }[];
  /** The items it is made of, by id. */
  uses: string[];
  /** The props of the component that shows, from its type. */
  props?: ReactProp[];
}

export interface DesignExample {
  name: string;
  code: string;
}

/** Where an import leads: a component, a package of the frame, the icons of lucide-react, a style sheet, a picture, or several components by name. */
type Target = { item: string } | { library: string } | { missing: string } | { icons: true } | { styles: true } | { picture: string } | { names: Record<string, string> };

/** What the frame runs (packages/web/src/designFrame.tsx). */
export interface FramePlan {
  modules: { id: string; code: string }[];
  links: Record<string, Record<string, Target>>;
  /** What to draw: each example with its name, or the item itself. */
  show: { name: string; id: string; export: string }[];
  /** Whether to write each example's name under it. */
  named: boolean;
  pictures: Record<string, string>;
  /** The icons that the code uses, by the names that it imports. */
  icons: Record<string, IconDrawing>;
}

const words = (value: unknown): string => (typeof value === "string" ? value : "");
const plain = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export const isReact = (entry: DesignEntry): boolean => words(entry.data.react).trim() !== "";
/** The files of the project that came with the item's code. */
export const modulesIn = (data: Record<string, unknown>): ItemModules | null => (data.modules as ItemModules | undefined) ?? null;
export const examplesOf = (data: Record<string, unknown>): DesignExample[] => (Array.isArray(data.examples) ? (data.examples as DesignExample[]) : []);
const partsOf = (entry: DesignEntry): ReactParts | null => (isReact(entry) ? ((entry.data.parts as ReactParts | undefined) ?? { exports: [], imports: [], uses: [] }) : null);

// The code of the last items shown, as reading one takes a few thousandths of a second and a section shows many.
const KEPT = 400;
const kept = new Map<string, ReactCode>();
function read(source: string): ReactCode {
  const known = kept.get(source);
  if (known) {
    kept.delete(source);
    kept.set(source, known);
    return known;
  }
  const code = reactCode(source);
  kept.set(source, code);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return code;
}

/** An example as code of its own. One that is only JSX, such as <Button>Save</Button>, gets a component around it. */
function exampleSource(code: string): string {
  return /^[^\S\r\n\u2028\u2029]*(import|export)\b/m.test(code) ? code : `export default () => (<>${code}</>);`;
}

const PICTURE = /\.(svg|png|jpe?g|webp|gif)$/i;

/** The last part of an import's path, as a name: "@/components/button/index.tsx" is "button". */
function nameIn(from: string): string {
  const parts = from.replace(/\?.*$/, "").split("/").filter((part) => part !== "" && part !== ".");
  const last = (parts.at(-1) ?? "").replace(/\.(tsx?|jsx?|mjs)$/i, "");
  return last === "index" ? (parts.at(-2) ?? "") : last;
}

/** Where an import leads in this design system, or null when it leads nowhere. */
function targetOf(from: string, names: string[], self: string, entries: DesignEntry[]): Target | null {
  if (from === "lucide-react") return { icons: true };
  if (from === "classnames") return { library: "clsx" };
  if (Object.hasOwn(PACKAGE_NAMES, from)) return { library: from };
  if (/\.module\.\w+$/.test(from) || /\.(css|scss|sass|less)$/.test(from)) return { styles: true };
  if (PICTURE.test(from)) {
    const slug = slugOf(nameIn(from).replace(PICTURE, ""));
    const asset = entries.find((entry) => entry.section === "assets" && entry.data.kind !== "font" && entry.slug === slug);
    return asset ? { picture: asset.slug } : null;
  }
  const others = entries.filter((entry) => entry.section !== "mockups" && isReact(entry));
  const wanted = plain(nameIn(from));
  const own = others.find((entry) => plain(entry.name) === wanted) ?? others.find((entry) => entry.id !== self && partsOf(entry)!.exports.some((name) => plain(name) === wanted));
  if (own && own.id !== self) return { item: own.id };
  if (names.length > 0 && names.every((name) => name === "cn" || name === "clsx" || name === "cx")) return { library: "clsx" };
  // One import of several components, as from "@/components/ui".
  if (names.length > 0 && !names.includes("*") && !names.includes("default") && /^[.@~#/]/.test(from)) {
    const found: Record<string, string> = {};
    for (const name of names) {
      const holder = others.find((entry) => entry.id !== self && partsOf(entry)!.exports.includes(name));
      if (holder) found[name] = holder.id;
    }
    // A name left over can be a type. checkImports says so when it is not.
    return Object.keys(found).length > 0 ? { names: found } : null;
  }
  return null;
}

/** Whether code uses an imported name as a value. A type can be imported without the word type, and it is nothing when the code runs. */
const isValue = (name: string, tags: string[]): boolean => name === "default" || tags.includes(name) || /^\p{Ll}/u.test(name) || /^[\p{Lu}\d_]+$/u.test(name);

/** Whether the design system gives every value that an import takes from `target`. */
function gives(target: Target, names: string[], tags: string[], entries: DesignEntry[]): boolean {
  if (!("item" in target) && !("names" in target)) return true;
  const has = "names" in target ? Object.keys(target.names) : partsOf(entries.find((entry) => entry.id === target.item)!)!.exports;
  return names.every((name) => name === "*" || has.includes(name) || !isValue(name, tags));
}

/** Whether an import needs no file of the project, because the design system or a package of the frame has it. */
export function knowsImport(from: string, names: string[], tags: string[], self: string, entries: DesignEntry[]): boolean {
  const target = targetOf(from, names, self, entries);
  // A style sheet leads somewhere without its file too, but then its rules are not there.
  return target !== null && !("styles" in target) && gives(target, names, tags, entries);
}

const FILE = "file:";
/** Whether an import names a package, and not a place in the project. */
const isPackage = (from: string): boolean => /^(?:[a-z]|@[a-z])/i.test(from);

/** The packages that the files of an item name and that a preview does not have, each with the file. */
export function missingPackages(entry: DesignEntry, entries: DesignEntry[]): string[] {
  return (modulesIn(entry.data)?.files ?? []).flatMap((file) =>
    isCodeFile(file.path) ? read(file.code).imports.flatMap((each) => (isPackage(each.from) && !Object.hasOwn(file.links, each.from) && targetOf(each.from, each.names, "", entries) === null ? [`${file.path}: ${each.from}`] : [])) : [],
  );
}

/** Where an import of an item, or of a file that came with it, leads. The design system comes before the files. */
function leads(from: string, names: string[], tags: string[], self: string, links: Record<string, string>, home: { id: string; file: string | null }, entries: DesignEntry[], inFile = false): Target | null {
  const target = targetOf(from, names, self, entries);
  const file = Object.hasOwn(links, from) ? links[from]! : null;
  // A helper of a helper often names a package that the item never uses. So it fails only where something uses it.
  if (target === null && file === null && inFile && isPackage(from)) return { missing: from };
  if (file === null || (target && !("styles" in target) && gives(target, names, tags, entries))) return target;
  if (isStyleFile(file)) return { styles: true };
  if (isPictureFile(file)) return { picture: file };
  return { item: file === home.file ? home.id : FILE + file };
}

const homeOf = (id: string, data: Record<string, unknown>): { id: string; file: string | null } => ({ id, file: ((data.files as Record<string, string> | undefined)?.react ?? null) });

/** A file of data as a module whose default is what it holds. */
const dataModule = (file: ModuleFile): ReactCode => ({ code: `"use strict";Object.defineProperty(exports,"default",{enumerable:true,value:${JSON.stringify(JSON.parse(file.code))}});`, imports: [], exports: ["default"], stars: [], types: [], props: {}, tags: [] });

function readFile(file: ModuleFile): ReactCode {
  if (isCodeFile(file.path)) return read(file.code);
  try {
    return dataModule(file);
  } catch {
    throw new CatervasError(400, `${file.path} does not read as JSON.`);
  }
}

/** Every name that a file gives, with those of the modules that it exports everything of. */
function exportsOf(file: ModuleFile, files: ModuleFile[], entries: DesignEntry[], seen = new Set<string>()): string[] {
  if (seen.has(file.path)) return [];
  seen.add(file.path);
  const code = readFile(file);
  const more = code.stars.flatMap((from) => {
    const target = targetOf(from, ["*"], "", entries);
    if (target && "item" in target) return partsOf(entries.find((entry) => entry.id === target.item)!)!.exports;
    const next = files.find((each) => each.path === file.links[from]);
    return next ? exportsOf(next, files, entries, seen) : [];
  });
  return [...new Set([...code.exports, ...more.filter((name) => name !== "default")])];
}

/** The imports of an item that lead nowhere, as an agent and the screen name them. */
export function unknownImports(entry: DesignEntry, entries: DesignEntry[]): string[] {
  const links = modulesIn(entry.data)?.links ?? {};
  return (partsOf(entry)?.imports ?? []).filter((each) => !Object.hasOwn(links, each.from) && targetOf(each.from, each.names, entry.id, entries) === null).map((each) => `import "${each.from}"`);
}

/** The export that shows: the default, else the one with the item's name, else the last one that is a component. */
function shown(exports: string[], name: string): string | null {
  if (exports.includes("default")) return "default";
  const components = exports.filter((each) => /^\p{Lu}/u.test(each));
  return components.find((each) => plain(each) === plain(name)) ?? components.at(-1) ?? null;
}

const problem = (name: string, error: unknown, where = ""): never => {
  if (error instanceof ReactCodeError) throw new CatervasError(400, `"${name}"${where}: ${error.message}`);
  throw error;
};

/**
 * Read the React code of an item that is about to be saved, and say what is wrong with it while its writer still
 * looks at it: code that does not read, an import that leads nowhere, a name that the other component does not export.
 */
export function readReact(name: string, id: string, section: string, data: Record<string, unknown>, entries: DesignEntry[]): ReactParts {
  let code: ReactCode;
  try {
    code = read(words(data.react));
  } catch (error) {
    return problem(name, error);
  }
  const modules = modulesIn(data);
  const home = homeOf(id, data);
  const show = shown(code.exports, name);
  if (!show) throw new CatervasError(400, `"${name}": the React code exports no component. Export it, as in export function Button(props) { … }.`);
  checkImports(`"${name}"`, id, code, entries, modules?.links ?? {}, home, modules?.files ?? []);
  for (const file of modules?.files ?? []) {
    if (isStyleFile(file.path) || isPictureFile(file.path)) continue;
    const where = `"${name}", file ${file.path}`;
    try {
      checkImports(where, "", readFile(file), entries, file.links, home, modules!.files);
    } catch (error) {
      if (error instanceof ReactCodeError) throw new CatervasError(400, `${where}: ${error.message}`);
      throw error;
    }
  }
  const examples = examplesOf(data);
  if (section === "components" && examples.length === 0)
    throw new CatervasError(400, `"${name}": a component in React needs examples, one for each state or kind, such as [{"name": "Main", "code": "<Button>Save</Button>"}]. They are what people see.`);
  const self: DesignEntry = { id, name, slug: slugOf(name), section: section as DesignEntry["section"], position: 0, data: { ...data, parts: { exports: code.exports, imports: [], uses: [] } }, changedAt: 0, changedBy: null };
  const all = [...entries.filter((entry) => entry.id !== id), self];
  for (const example of examples) {
    const where = `, example "${example.name}"`;
    try {
      const made = read(exampleSource(example.code));
      if (!made.exports.includes("default") && !shown(made.exports, example.name)) throw new CatervasError(400, `"${name}"${where}: it exports no component.`);
      checkImports(`"${name}, example ${example.name}"`, `${id}:`, made, all, {}, home, []);
      const lost = lostTags(example, made, self, all);
      if (lost.length > 0) throw new CatervasError(400, `"${name}"${where}: ${lost.map((tag) => `<${tag}>`).join(", ")} is not exported by this component or another one of this design system.`);
    } catch (error) {
      problem(name, error, where);
    }
  }
  const props = code.props[show] ?? code.props[plain(name)] ?? Object.values(code.props)[0];
  return {
    exports: code.exports,
    imports: [...new Set(code.imports.map((each) => each.from))].map((from) => ({ from, names: code.imports.filter((each) => each.from === from).flatMap((each) => each.names) })),
    uses: [
      ...new Set(
        [{ code, links: modules?.links ?? {}, self: id }, ...(modules?.files ?? []).filter((file) => isCodeFile(file.path)).map((file) => ({ code: read(file.code), links: file.links, self: "" }))].flatMap((each) =>
          each.code.imports.flatMap(({ from, names }) => {
            const target = leads(from, names, each.code.tags, each.self, each.links, home, entries, each.self === "");
            return target && "item" in target ? [target.item] : target && "names" in target ? Object.values(target.names) : [];
          }),
        ),
      ),
    ].filter((each) => each !== id && !each.startsWith(FILE)),
    ...(props && { props }),
  };
}

/** Refuse an import that leads nowhere, or that takes a name that is not there. `where` names the code, in marks of its own. */
function checkImports(where: string, id: string, code: ReactCode, entries: DesignEntry[], links: Record<string, string>, home: { id: string; file: string | null }, files: ModuleFile[]): void {
  for (const each of code.imports) {
    const target = leads(each.from, each.names, code.tags, id, links, home, entries, id === "");
    if (!target) {
      const wanted = plain(nameIn(each.from));
      const drawn = entries.find((entry) => entry.section === "components" && !isReact(entry) && plain(entry.name) === wanted);
      const known = entries.filter((entry) => entry.section !== "mockups" && isReact(entry)).map((entry) => entry.name);
      throw new CatervasError(
        400,
        `${where}: line ${each.line} imports "${each.from}", which this design system does not have. ${
          drawn
            ? `"${drawn.name}" is there, but in HTML. Write it in React first, with react and examples.`
            : `The frame loads no packages. An item can import ${PACKAGE_WORDS}, a style sheet (its rules go in css), a picture of Assets, and the components of this design system${known.length > 0 ? `: ${known.slice(0, 40).join(", ")}` : ", which has none in React yet"}. Save a component before the items that use it, and write what another package does as code of your own.`
        }`,
      );
    }
    if ("icons" in target) {
      if (each.names.some((wanted) => wanted === "*" || wanted === "default" || wanted === "icons")) throw new CatervasError(400, `${where}: line ${each.line}: import the icons of lucide-react one by one, as in import { Check } from "lucide-react".`);
      for (const wanted of each.names) {
        if (ICON_TYPES.has(wanted) || iconOf(wanted)) continue;
        const like = iconsLike(wanted);
        throw new CatervasError(400, `${where}: line ${each.line}: lucide-react has no icon ${wanted}. ${like.length > 0 ? `It has ${like.join(", ")}.` : "Use another one, or write it as SVG."}`);
      }
      continue;
    }
    if ("library" in target) {
      const gives = PACKAGE_NAMES[target.library];
      // Names in small letters are values. One with a capital can be a type, and it counts when the code shows it.
      const lost = gives ? each.names.filter((wanted) => wanted !== "*" && !gives.includes(wanted) && (/^\p{Ll}/u.test(wanted) || code.tags.includes(wanted))) : [];
      if (lost.length > 0) throw new CatervasError(400, `${where}: line ${each.line} imports ${lost.join(", ")} from "${each.from}", but a preview has only ${gives!.join(", ")} of it. Write what it does as code of your own.`);
      continue;
    }
    if (!("item" in target) && !("names" in target)) continue;
    // The item's own file is read as the item itself, which is checked on its own.
    if ("item" in target && target.item === home.id) continue;
    const file = "item" in target && target.item.startsWith(FILE) ? files.find((one) => FILE + one.path === target.item) : undefined;
    const other = "item" in target && !file ? entries.find((entry) => entry.id === target.item)! : null;
    const has = "names" in target ? Object.keys(target.names) : file ? exportsOf(file, files, entries) : partsOf(other!)!.exports;
    const lost = each.names.filter((wanted) => wanted !== "*" && !has.includes(wanted) && isValue(wanted, code.tags));
    if (lost.length > 0)
      throw new CatervasError(400, `${where}: line ${each.line} imports ${lost.join(", ")} from "${each.from}", but ${file ? `${file.path} exports ${has.join(", ") || "nothing"}` : other ? `"${other.name}" exports ${has.join(", ")}` : "no component of this design system exports it"}.`);
  }
}

/** The components an example of plain JSX shows that nothing exports. */
function lostTags(example: DesignExample, code: ReactCode, self: DesignEntry, entries: DesignEntry[]): string[] {
  if (exampleSource(example.code) === example.code) return [];
  return code.tags.filter((tag) => !REACT_TAGS.has(tag) && !holderOf(tag, self, entries));
}

/** What plain JSX can use of React without an import. */
const REACT_TAGS = new Set(["React", "Fragment", "Suspense"]);

const holderOf = (tag: string, self: DesignEntry, entries: DesignEntry[]): DesignEntry | undefined =>
  [self, ...entries.filter((entry) => entry.id !== self.id && entry.section !== "mockups")].find((entry) => {
    const parts = partsOf(entry);
    return parts !== null && (parts.exports.includes(tag) || (parts.exports.includes("default") && plain(entry.name) === plain(tag)));
  });

/** Everything the frame needs to draw an item in React, and the style sheets of the components it is made of. */
export function planReact(entry: DesignEntry, entries: DesignEntry[], only?: string): { plan: FramePlan; css: string } {
  const plan: FramePlan = { modules: [], links: {}, show: [], named: false, pictures: {}, icons: {} };
  const css: string[] = [];
  const seen = new Set<string>();
  /** `from` is the item that the code belongs to, with the files that came with it. */
  const add = (id: string, code: ReactCode, from: DesignEntry, places: Record<string, string> = {}) => {
    const links: Record<string, Target> = {};
    const files = modulesIn(from.data)?.files ?? [];
    for (const each of code.imports) {
      const target = leads(each.from, each.names, code.tags, id.startsWith(FILE) ? "" : id, places, homeOf(from.id, from.data), entries, id.startsWith(FILE));
      if (!target) throw new CatervasError(400, `"${entry.name}" needs "${each.from}", which this design system does not have.`);
      const before = links[each.from];
      links[each.from] = before && "names" in before && "names" in target ? { names: { ...before.names, ...target.names } } : target;
      if ("item" in target) {
        if (target.item.startsWith(FILE)) includeFile(target.item.slice(FILE.length), from);
        else include(target.item);
      }
      if ("styles" in target && Object.hasOwn(places, each.from)) sheet(files.find((file) => file.path === places[each.from])?.code);
      if ("names" in target) Object.values(target.names).forEach(include);
      if ("picture" in target) {
        const file = files.find((one) => one.path === target.picture);
        if (file) plan.pictures[target.picture] = file.code;
        else picture(target.picture);
      }
      if ("icons" in target) for (const name of each.names) if (iconOf(name)) plan.icons[name] = iconOf(name)!;
    }
    for (const match of code.code.matchAll(/["'`]asset:([^"'`]+)["'`]/g)) picture(match[1]!);
    plan.links[id] = links;
    plan.modules.push({ id, code: code.code });
  };
  const picture = (name: string) => {
    const slug = slugOf(name);
    const asset = entries.find((each) => each.section === "assets" && each.slug === slug);
    const address = words(asset?.data.svg).trim() !== "" ? svgAddress(words(asset!.data.svg)) : words(asset?.data.dataUrl);
    // By the name as the code writes it, which is how the frame looks it up.
    if (address) plan.pictures[name] = address;
  };
  const sheet = (rules: string | undefined) => {
    if (rules && !css.includes(rules)) css.push(rules);
  };
  /** A file that two items brought is one module, so that they share what it holds, such as a context of React. */
  const includeFile = (place: string, from: DesignEntry) => {
    const id = FILE + place;
    if (seen.has(id)) return;
    seen.add(id);
    const file = modulesIn(from.data)?.files.find((each) => each.path === place);
    if (!file) throw new CatervasError(400, `"${from.name}" needs ${place}, which did not come with it. Take its file again.`);
    try {
      add(id, readFile(file), from, file.links);
    } catch (error) {
      problem(from.name, error, `, file ${place}`);
    }
  };
  const include = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const item = entries.find((each) => each.id === id)!;
    try {
      add(id, read(words(item.data.react)), item, modulesIn(item.data)?.links);
    } catch (error) {
      problem(item.name, error);
    }
    // After the style sheets of what it is made of, so that its own rules win.
    sheet(words(item.data.css));
  };
  include(entry.id);
  const all = examplesOf(entry.data);
  const some = only === undefined ? all : all.filter((each) => each.name === only);
  const examples = some.length > 0 ? some : all;
  examples.forEach((example, index) => {
    const id = `${entry.id}:${index}`;
    const source = exampleSource(example.code);
    try {
      const code = read(source);
      if (source === example.code) add(id, code, entry);
      else {
        // The names plain JSX uses, each from the component that exports it.
        const heads = code.tags.flatMap((tag) => {
          const holder = holderOf(tag, entry, entries);
          if (!holder && REACT_TAGS.has(tag)) {
            (plan.links[id] ??= {})[`:${tag}`] = { library: "react" };
            return [`const ${tag}=$need(":${tag}").${tag === "React" ? "default" : tag};`];
          }
          if (!holder) return [];
          include(holder.id);
          (plan.links[id] ??= {})[`:${tag}`] = { item: holder.id };
          return [`const ${tag}=$need(":${tag}")${partsOf(holder)!.exports.includes(tag) ? `.${tag}` : ".default"};`];
        });
        const links = plan.links[id];
        add(id, { ...code, code: code.code.replace('"use strict";', () => `"use strict";${heads.join("")}`) }, entry);
        plan.links[id] = { ...links, ...plan.links[id] };
      }
      plan.show.push({ name: example.name, id, export: shown(code.exports, example.name) ?? "default" });
    } catch (error) {
      problem(entry.name, error, `, example "${example.name}"`);
    }
  });
  if (examples.length === 0) plan.show.push({ name: entry.name, id: entry.id, export: shown(read(words(entry.data.react)).exports, entry.name) ?? "default" });
  plan.named = only === undefined && examples.length > 1;
  return { plan, css: css.join("\n") };
}
