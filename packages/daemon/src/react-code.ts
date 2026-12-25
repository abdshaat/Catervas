import { Script } from "node:vm";
import type { Node, Parser, Tree } from "@vscode/tree-sitter-wasm";
import { limited, NoTimeLeft, TooLong, type LimitedAnswer } from "./limited.js";
import { sitterParser } from "./context/codemap/tree-sitter.js";

/*
 * Turns a React component as projects write it (TSX or JSX, with imports and exports) into plain JavaScript that a
 * design system's closed frame can run (25 December 2026). It reads the code with the same parser as the code map, so
 * it needs no new library, and it runs nothing. It takes the types out, writes JSX as calls of `$h`, and turns imports
 * into calls of `$need` and exports into fields of `exports`. What it cannot turn, it refuses with the line it is on.
 */

export interface ReactImport {
  from: string;
  /** The names it takes from there: "default", "*" or the name as it is exported. */
  names: string[];
  line: number;
}

/** One field of a component's props, as its type says. */
export interface ReactProp {
  name: string;
  type?: string;
  required?: boolean;
  default?: string;
  about?: string;
}

export interface ReactCode {
  /** The body of a function of (exports, $need, $h, $Fragment). */
  code: string;
  imports: ReactImport[];
  /** Every name it exports that is a value, with "default" for its default export. */
  exports: string[];
  /** The modules that it exports everything of, as in export * from "./Button". */
  stars: string[];
  /** Every name it exports that is a type, which nothing needs when it runs. */
  types: string[];
  /** For each exported component, the props its type names. */
  props: Record<string, ReactProp[]>;
  /** Every component it shows in JSX by a name of its own, such as Button. */
  tags: string[];
}

/** What is wrong with a piece of React code, in words for whoever wrote it. */
export class ReactCodeError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(`Line ${line}: ${message}`);
    this.said = message;
  }
  /** What is wrong, without the line. */
  readonly said: string;
}

let parser: Parser | null = null;
let loading: Promise<void> | null = null;

/** Load the parser once, before `readReactCode`. */
export function readyForReact(): Promise<void> {
  loading ??= sitterParser("tsx").then(
    (made) => {
      parser = made;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Types and other words that only TypeScript reads. Nothing takes their place. */
const LEFT_OUT = new Set([
  "type_annotation",
  "type_predicate_annotation",
  "asserts_annotation",
  "type_parameters",
  "type_arguments",
  "implements_clause",
  "accessibility_modifier",
  "override_modifier",
  "function_signature",
  "abstract_method_signature",
  "index_signature",
]);
const LEFT_OUT_STATEMENTS = new Set(["interface_declaration", "type_alias_declaration", "ambient_declaration"]);

const REFUSED: Record<string, string> = {
  enum_declaration: "an enum cannot run here. Write an object instead, such as const Size = { small: 1 }.",
  internal_module: "a namespace cannot run here. Export the names one by one.",
  module: "a module block cannot run here.",
  decorator: "decorators cannot run here.",
  import_require_clause: 'write import x from "…" instead of import x = require("…").',
};

/**
 * The body of a function that runs the code. Throws a ReactCodeError when the code cannot run in the frame. The code is
 * read with a limit of time (limited.ts), because some short hostile code needs minutes.
 */
export function reactCode(source: string): ReactCode {
  let answer: LimitedAnswer;
  try {
    answer = limited("react", source);
  } catch (error) {
    if (error instanceof TooLong) throw new ReactCodeError("the code takes too long to read. Write it in smaller files.", 1);
    if (error instanceof NoTimeLeft) throw new ReactCodeError(error.message, 1);
    throw error;
  }
  if ("value" in answer) return answer.value as ReactCode;
  if (answer.line !== undefined) throw new ReactCodeError(answer.problem, answer.line);
  throw new Error(answer.problem);
}

/** The reading itself, in its thread. */
export function readReactCode(source: string): ReactCode {
  if (!parser) throw new Error("The reader of React code is not ready.");
  const tree = parsed(parser, source);
  if (!tree) throw new ReactCodeError("the code could not be read.", 1);
  try {
    const made = new Writer(source, tree.rootNode).write();
    // Node reads the result once, without running it, because the parser lets some faults pass.
    try {
      new Script(`(function(exports,$need,$h,$Fragment){${made.code}\n})`, { filename: "item" });
    } catch (error) {
      const line = Number(/^item:(\d+)/.exec((error as Error).stack ?? "")?.[1] ?? 1);
      throw new ReactCodeError(`${(error as Error).message.replace(/\.$/, "")}.`, line);
    }
    return made;
  } catch (error) {
    // Code nested thousands deep, which nobody writes, would otherwise end as a fault of Catervas.
    if (error instanceof RangeError) throw new ReactCodeError("the code is nested too deep to read.", 1);
    throw error;
  } finally {
    tree.delete();
  }
}

/**
 * The code as a tree. JSX lets an & stand alone in text, as in "Skills & Files", and this parser does not, so each
 * one it stumbles over is hidden from it behind a letter of the same length. The writer reads the text from the source.
 */
function parsed(from: Parser, source: string): Tree | null {
  const alone = /(?<!&)&(?!&|=|#?\w+;)/g;
  let shown = source;
  let tree = from.parse(shown);
  if (tree?.rootNode.hasError && alone.test(source)) {
    // Most code has no other use for an &, so all of them at once is the quick way. A type such as A & B needs the slow one.
    const all = from.parse(source.replace(alone, "\uE000"));
    if (all && !all.rootNode.hasError) {
      tree.delete();
      return all;
    }
    all?.delete();
  }
  const until = Date.now() + 1_500;
  for (let tries = 0; tree?.rootNode.hasError && tries < 60 && Date.now() < until; tries += 1) {
    const wrong = firstError(tree.rootNode)!;
    alone.lastIndex = shown.lastIndexOf("\n", wrong.startIndex) + 1;
    const next = alone.exec(shown);
    if (!next) break;
    const hidden = `${shown.slice(0, next.index)}\uE000${shown.slice(next.index + 1)}`;
    const again = from.parse(hidden);
    const left = again?.rootNode.hasError ? firstError(again.rootNode)!.startIndex : Infinity;
    // It helped only when the parser came further. Otherwise the fault is elsewhere, and the first tree says where.
    if (!again || left <= wrong.startIndex) {
      again?.delete();
      break;
    }
    tree.delete();
    tree = again;
    shown = hidden;
  }
  return tree;
}

class Writer {
  private readonly imports: ReactImport[] = [];
  private readonly heads: string[] = [];
  /** Each exported name with the name it has in the code. */
  private readonly out = new Map<string, string>();
  private readonly types = new Set<string>();
  private readonly stars: string[] = [];
  private readonly tags = new Set<string>();
  private made = 0;

  constructor(
    private readonly source: string,
    private readonly root: Node,
  ) {}

  write(): ReactCode {
    const wrong = this.root.hasError ? firstError(this.root) : null;
    if (wrong) this.tagsClose();
    if (wrong) throw new ReactCodeError(`the code does not read as React code near ${JSON.stringify(this.lineOf(wrong).slice(0, 80))}.`, lineAt(wrong));
    const body = this.children(this.root);
    // Exports come first and are read when they are used, so that two components can import each other.
    const outs = [...this.out].map(([name, local]) => `${JSON.stringify(name)}:{enumerable:true,get(){return ${local}}}`);
    return {
      code: `"use strict";${outs.length > 0 ? `Object.defineProperties(exports,{${outs.join(",")}});` : ""}${this.heads.join("")}${body}`,
      imports: this.imports,
      exports: [...this.out.keys()],
      stars: this.stars,
      types: [...this.types],
      props: this.props(),
      tags: [...this.tags],
    };
  }

  /** The most common slip in JSX is a tag that is not closed, and the parser points far from it. So look for it by name. */
  private tagsClose(): void {
    const open: { name: string; line: number }[] = [];
    const see = (node: Node) => {
      const name = () => this.text(node.childForFieldName("name") ?? node).replace(/^<\/?>?$/, "").replace(/^<\/?\s*|(?<!\s)\s*>$/g, "");
      if (node.type === "jsx_opening_element") open.push({ name: name(), line: lineAt(node) });
      if (node.type === "jsx_closing_element") {
        const last = open.pop();
        if (last && last.name !== name()) throw new ReactCodeError(`</${name()}> closes <${last.name}> of line ${last.line}. Close <${last.name}> first.`, lineAt(node));
      }
      for (const child of node.children) if (child) see(child);
    };
    see(this.root);
    const left = open.pop();
    if (left) throw new ReactCodeError(`<${left.name}> is not closed.`, left.line);
  }

  private text(node: Node): string {
    return this.source.slice(node.startIndex, node.endIndex);
  }

  private lineOf(node: Node): string {
    return (this.source.split("\n")[node.startPosition.row] ?? "").trim();
  }

  /** A node's text, with each of its children written in turn and all that is between them kept. */
  private children(node: Node): string {
    let text = "";
    let at = node.startIndex;
    for (const child of node.children) {
      if (!child) continue;
      text += this.source.slice(at, child.startIndex) + this.node(child);
      at = child.endIndex;
    }
    return text + this.source.slice(at, node.endIndex);
  }

  private node(node: Node): string {
    const type = node.type;
    if (REFUSED[type]) throw new ReactCodeError(REFUSED[type], lineAt(node));
    if (LEFT_OUT.has(type)) return "";
    if (LEFT_OUT_STATEMENTS.has(type)) return ";";
    switch (type) {
      case "comment":
        // A note between a type and the code after it can hold a line's end, which JavaScript reads as the end of a statement.
        return this.text(node);
      case "as_expression":
      case "satisfies_expression":
      case "non_null_expression":
      case "instantiation_expression":
        return this.node(node.namedChildren.find((child) => child && child.type !== "comment")!);
      case "required_parameter":
      case "optional_parameter":
        return this.parameter(node);
      case "formal_parameters":
        return this.parameters(node);
      case "variable_declarator":
        return this.without(node, ["!"]);
      case "public_field_definition":
        if (node.children.some((child) => child?.type === "declare" || child?.type === "abstract")) return "";
        return this.without(node, ["?", "!", "readonly"]);
      case "method_definition":
        return this.method(node);
      case "abstract_class_declaration":
        return this.without(node, ["abstract"]);
      case "import_statement":
        this.import(node);
        return "";
      case "export_statement":
        return this.export(node);
      case "jsx_element":
      case "jsx_self_closing_element":
        return this.jsx(node);
      case "call_expression":
        return node.childForFieldName("function")?.type === "import" ? this.late(node) : this.children(node);
      case "meta_property":
        // What a project's builder puts there. The frame is no project, so it says only that it is one.
        return /^import/.test(this.text(node)) ? '({env:{MODE:"development",DEV:true,PROD:false,SSR:false,BASE_URL:"/"},url:""})' : this.text(node);
      default:
        return node.childCount === 0 ? this.text(node) : this.children(node);
    }
  }

  /** `children`, without the marks that only TypeScript has. */
  private without(node: Node, marks: string[]): string {
    let text = "";
    let at = node.startIndex;
    for (const child of node.children) {
      if (!child) continue;
      const left = !child.isNamed && marks.includes(child.type);
      text += this.source.slice(at, child.startIndex) + (left ? "" : this.node(child));
      at = child.endIndex;
    }
    return text;
  }

  private parameter(node: Node): string {
    return this.without(node, ["?", "readonly"]);
  }

  /** A method. A constructor's parameter with private or readonly before it is a field of the object too. */
  private method(node: Node): string {
    const body = node.childForFieldName("body");
    const fields = (node.childForFieldName("parameters")?.namedChildren ?? []).flatMap((each) =>
      each?.children.some((child) => child?.type === "accessibility_modifier" || child?.type === "readonly" || child?.type === "override_modifier") ? [this.text(each.childForFieldName("pattern")!)] : [],
    );
    const text = this.without(node, ["?"]);
    if (!body || fields.length === 0) return text;
    // After super(), before which the object is not there yet.
    const above = body.namedChildren.find((child) => child && /^super\s*\(/.test(this.text(child)));
    const inside = this.children(body);
    const at = above ? inside.indexOf(this.node(above)) + this.node(above).length : 1;
    const made = `${inside.slice(0, at)};${fields.map((name) => `this.${name}=${name};`).join("")}${inside.slice(at)}`;
    return text.slice(0, text.length - inside.length) + made;
  }

  /** The parameters, without a first one called "this", which only TypeScript has. */
  private parameters(node: Node): string {
    const list = node.namedChildren.filter((child) => child && child.type !== "comment") as Node[];
    if (list[0]?.childForFieldName("pattern")?.type !== "this" && list[0]?.namedChildren[0]?.type !== "this" && list[0]?.children[0]?.type !== "this") return this.children(node);
    return `(${list.slice(1).map((each) => this.node(each)).join(", ")})`;
  }

  // Imports and exports.

  private from(node: Node): string {
    const source = node.childForFieldName("source");
    return source ? this.source.slice(source.startIndex + 1, source.endIndex - 1) : "";
  }

  private import(node: Node): void {
    if (node.children.some((child) => child?.type === "type" || child?.type === "typeof")) return;
    const refused = node.namedChildren.find((child) => child?.type === "import_require_clause");
    if (refused) throw new ReactCodeError(REFUSED.import_require_clause!, lineAt(node));
    const from = this.from(node);
    const names: string[] = [];
    const clause = node.namedChildren.find((child) => child?.type === "import_clause");
    const place = JSON.stringify(from);
    for (const part of clause?.namedChildren ?? []) {
      if (part?.type === "identifier") {
        names.push("default");
        this.heads.push(`const ${this.text(part)}=$need(${place}).default;`);
      } else if (part?.type === "namespace_import") {
        names.push("*");
        this.heads.push(`const ${this.text(part.namedChildren[0]!)}=$need(${place});`);
      } else if (part?.type === "named_imports") {
        const taken: string[] = [];
        for (const each of part.namedChildren) {
          if (each?.type !== "import_specifier" || each.children.some((child) => child?.type === "type" || child?.type === "typeof")) continue;
          const [name, local] = this.pair(each);
          names.push(name);
          taken.push(name === local ? name : `${JSON.stringify(name)}:${local}`);
        }
        if (taken.length > 0) this.heads.push(`const {${taken.join(",")}}=$need(${place});`);
      }
    }
    // An import of types alone is nothing when it runs, and neither is one with every name marked as a type.
    if (clause && names.length === 0) return;
    this.imports.push({ from, names, line: lineAt(node) });
  }

  /** import("./Late"), as in React's lazy: what it loads is in the frame already. */
  private late(node: Node): string {
    const given = node.childForFieldName("arguments")?.namedChildren.filter((child) => child && child.type !== "comment")[0];
    if (given?.type !== "string") throw new ReactCodeError("import() can only load a file that it names, as in import(\"./Late\").", lineAt(node));
    const from = this.source.slice(given.startIndex + 1, given.endIndex - 1);
    this.imports.push({ from, names: ["*"], line: lineAt(node) });
    return `Promise.resolve().then(()=>$need(${JSON.stringify(from)}))`;
  }

  /** The two names of "a as b", or the one name twice. */
  private pair(node: Node): [string, string] {
    const parts = node.namedChildren.filter((child) => child && child.type !== "comment").map((child) => this.text(child!).replace(/^["']|["']$/g, ""));
    return [parts[0]!, parts[1] ?? parts[0]!];
  }

  private export(node: Node): string {
    const children = node.children.filter((child): child is Node => child !== null && child.type !== "comment");
    const has = (type: string) => children.some((child) => child.type === type);
    const clause = children.find((child) => child.type === "export_clause");
    const from = node.childForFieldName("source") ? this.from(node) : null;
    if (from === null && children[1]?.type === "=") throw new ReactCodeError("write export default instead of export =.", lineAt(node));
    if (has("type") && (clause || has("*"))) {
      for (const each of clause?.namedChildren ?? []) if (each?.type === "export_specifier") this.types.add(this.pair(each)[1]);
      return ";";
    }
    if (clause) {
      const names: string[] = [];
      for (const each of clause.namedChildren) {
        if (each?.type !== "export_specifier") continue;
        const [local, name] = this.pair(each);
        if (each.children.some((child) => child?.type === "type")) this.types.add(name);
        else if (from !== null) {
          names.push(local);
          this.out.set(name, `$need(${JSON.stringify(from)})[${JSON.stringify(local)}]`);
        } else this.out.set(name, local);
      }
      if (from !== null && names.length > 0) this.imports.push({ from, names, line: lineAt(node) });
      return ";";
    }
    if (from !== null) {
      const place = JSON.stringify(from);
      const all = children.find((child) => child.type === "namespace_export");
      this.imports.push({ from, names: ["*"], line: lineAt(node) });
      if (all) this.out.set(this.text(all.namedChildren[0]!), `$need(${place})`);
      else {
        this.stars.push(from);
        // Its own names come before those of the other module, and default is never one of them.
        this.heads.push(`{const m=$need(${place});for(const k of Object.keys(m))if(k!=="default"&&!Object.hasOwn(exports,k))Object.defineProperty(exports,k,{enumerable:true,get(){return m[k]}})}`);
      }
      return ";";
    }
    const declared = node.childForFieldName("declaration");
    if (has("default")) {
      const value = declared ?? node.childForFieldName("value") ?? children[2]!;
      if (LEFT_OUT_STATEMENTS.has(value.type)) return ";";
      const name = value.childForFieldName("name");
      if (name && /declaration$/.test(value.type)) {
        this.out.set("default", this.text(name));
        return `${this.node(value)};`;
      }
      const local = `$default${(this.made += 1)}`;
      this.out.set("default", local);
      return `const ${local}=${this.node(value)};`;
    }
    if (!declared) return ";";
    if (LEFT_OUT_STATEMENTS.has(declared.type)) {
      const name = declared.childForFieldName("name");
      if (name) this.types.add(this.text(name));
      return ";";
    }
    if (declared.type === "function_signature") return ";";
    const name = declared.childForFieldName("name");
    if (name) this.out.set(this.text(name), this.text(name));
    else for (const each of declared.namedChildren) if (each?.type === "variable_declarator") for (const made of namesIn(each.childForFieldName("name"))) this.out.set(this.text(made), this.text(made));
    return this.node(declared);
  }

  // JSX.

  private jsx(node: Node): string {
    const closed = node.type === "jsx_self_closing_element";
    const opening = closed ? node : node.namedChildren.find((child) => child?.type === "jsx_opening_element")!;
    const name = opening.childForFieldName("name") ?? null;
    const parts = [name ? this.tag(name) : "$Fragment", this.attributes(opening, name)];
    if (!closed) parts.push(...this.inside(node));
    return `$h(${parts.join(", ")})`;
  }

  private tag(name: Node): string {
    const text = this.text(name);
    if (name.type === "identifier") {
      if (/^[a-z]/.test(text) || text.includes("-")) return JSON.stringify(text);
      this.tags.add(text);
      return text;
    }
    if (name.type === "jsx_namespace_name") return JSON.stringify(text.replace(/\s+/g, ""));
    this.tags.add(text.split(".")[0]!.trim());
    return text;
  }

  private attributes(opening: Node, name: Node | null): string {
    const given: string[] = [];
    for (const child of opening.namedChildren) {
      if (!child || child.type === "comment" || child.type === "type_arguments" || (name && child.startIndex === name.startIndex)) continue;
      if (child.type === "jsx_expression") {
        const spread = child.namedChildren.find((each) => each?.type === "spread_element");
        if (spread) given.push(this.node(spread));
        continue;
      }
      if (child.type !== "jsx_attribute") continue;
      const parts = child.namedChildren.filter((each): each is Node => each !== null && each.type !== "comment");
      const key = JSON.stringify(this.text(parts[0]!).replace(/\s+/g, ""));
      const value = parts[1];
      given.push(`${key}: ${value ? this.attribute(value) : "true"}`);
    }
    return given.length > 0 ? `{ ${given.join(", ")} }` : "null";
  }

  private attribute(value: Node): string {
    if (value.type === "string") return JSON.stringify(withMarks(this.source.slice(value.startIndex + 1, value.endIndex - 1)));
    if (value.type === "jsx_expression") {
      const inside = value.namedChildren.find((each) => each && each.type !== "comment");
      if (!inside) throw new ReactCodeError("this attribute is empty. Give it a value.", lineAt(value));
      return this.value(inside);
    }
    return this.node(value);
  }

  /** An expression as one value of a list, so that a comma inside it does not end it. */
  private value(node: Node): string {
    return node.type === "sequence_expression" ? `(${this.node(node)})` : this.node(node);
  }

  private inside(node: Node): string[] {
    const list: string[] = [];
    let words = "";
    const flush = () => {
      const text = jsxText(words);
      if (text !== "") list.push(JSON.stringify(text));
      words = "";
    };
    // The text between tags is read from the source, because the parser gives it in pieces around marks such as &nbsp;.
    let at = node.namedChildren.find((child) => child?.type === "jsx_opening_element")!.endIndex;
    for (const child of node.namedChildren) {
      if (!child || child.type === "jsx_opening_element") continue;
      if (child.type === "jsx_text" || child.type === "html_character_reference") continue;
      words += this.source.slice(at, child.startIndex);
      at = child.endIndex;
      if (child.type === "jsx_closing_element") break;
      flush();
      if (child.type !== "jsx_expression") {
        list.push(this.node(child));
        continue;
      }
      const inside = child.namedChildren.find((each) => each && each.type !== "comment");
      if (inside) list.push(this.value(inside));
    }
    flush();
    return list;
  }

  // Props.

  /** The props of each exported component, from the type its first parameter names. */
  private props(): Record<string, ReactProp[]> {
    const kinds = new Map<string, Node>();
    const made = new Map<string, Node>();
    const see = (node: Node) => {
      if (node.type === "type_alias_declaration" || node.type === "interface_declaration") {
        const name = node.childForFieldName("name");
        const body = node.childForFieldName("value") ?? node.childForFieldName("body");
        if (name && body) kinds.set(this.text(name), body);
      }
      if (node.type === "function_declaration") {
        const name = node.childForFieldName("name");
        if (name) made.set(this.text(name), node);
      }
      if (node.type === "variable_declarator") {
        const name = node.childForFieldName("name");
        let value = node.childForFieldName("value");
        // memo(function …) and forwardRef((props, ref) => …) hold the component inside.
        while (value?.type === "call_expression") value = value.childForFieldName("arguments")?.namedChildren[0] ?? null;
        if (name && value && /function/.test(value.type)) made.set(this.text(name), value);
      }
    };
    for (const node of this.root.namedChildren) {
      if (!node) continue;
      see(node);
      for (const child of node.namedChildren) {
        if (!child) continue;
        see(child);
        for (const inner of child.namedChildren) if (inner && node.type === "export_statement") see(inner);
      }
    }
    const found: Record<string, ReactProp[]> = {};
    for (const [name, local] of this.out) {
      const component = made.get(local);
      const first = component?.childForFieldName("parameters")?.namedChildren.find((child) => child && child.type !== "comment");
      if (!first) continue;
      const pattern = first.childForFieldName("pattern");
      const defaults = new Map<string, string>();
      const taken: string[] = [];
      if (pattern?.type === "object_pattern") {
        for (const part of pattern.namedChildren) {
          if (part?.type === "shorthand_property_identifier_pattern") taken.push(this.text(part));
          if (part?.type === "pair_pattern") taken.push(this.text(part.childForFieldName("key")!));
          if (part?.type === "object_assignment_pattern") {
            taken.push(this.text(part.childForFieldName("left")!));
            defaults.set(this.text(part.childForFieldName("left")!), this.text(part.childForFieldName("right")!));
          }
        }
      }
      const list: ReactProp[] = [];
      this.fields(first.childForFieldName("type")?.namedChildren[0] ?? null, kinds, defaults, list, 0);
      // Without a type, as in JSX, the names it takes are what there is to say.
      if (list.length === 0) for (const each of taken) list.push({ name: each, ...(defaults.has(each) && { default: defaults.get(each)! }) });
      if (list.length > 0) found[name] = list.slice(0, 60);
    }
    return found;
  }

  private fields(node: Node | null, kinds: Map<string, Node>, defaults: Map<string, string>, list: ReactProp[], depth: number): void {
    if (!node || depth > 6) return;
    if (node.type === "type_identifier") return this.fields(kinds.get(this.text(node)) ?? null, kinds, defaults, list, depth + 1);
    if (node.type === "intersection_type" || node.type === "parenthesized_type" || node.type === "generic_type") {
      for (const child of node.namedChildren) this.fields(child?.type === "type_arguments" ? (child.namedChildren[0] ?? null) : child, kinds, defaults, list, depth + 1);
      return;
    }
    if (node.type !== "object_type" && node.type !== "interface_body") return;
    let about = "";
    let ended = -1;
    for (const child of node.namedChildren) {
      if (!child) continue;
      if (child.type === "comment") {
        const words = this.text(child).replace(/^\/\*+|(?<!\*)\*+\/$|^\/\//g, "").replace(/^[^\S\r\n\u2028\u2029]*\*\s?/gm, "").replace(/\s+/g, " ").trim();
        // A note on the same line as a prop is about that prop. One on a line of its own is about the next.
        const last = list.at(-1);
        if (child.startPosition.row === ended && last && !last.about) last.about = words.slice(0, 300);
        else about = words;
        continue;
      }
      if (child.type === "property_signature" || child.type === "method_signature") {
        const name = this.text(child.childForFieldName("name")!).replace(/^["']|["']$/g, "");
        const type = child.childForFieldName("type");
        const words = type ? this.text(type).replace(/^:\s*/, "").replace(/\s+/g, " ").slice(0, 200) : child.type === "method_signature" ? "function" : undefined;
        if (!list.some((each) => each.name === name))
          list.push({
            name,
            ...(words && { type: words }),
            required: !child.children.some((each) => each?.type === "?"),
            ...(defaults.has(name) && { default: defaults.get(name)! }),
            ...(about && { about: about.slice(0, 300) }),
          });
        ended = child.endPosition.row;
      }
      about = "";
    }
  }
}

const lineAt = (node: Node): number => node.startPosition.row + 1;

function firstError(node: Node): Node | null {
  if (node.isError || node.isMissing) return node;
  for (const child of node.children) {
    if (!child?.hasError && !child?.isMissing) continue;
    const found = firstError(child);
    if (found) return found;
  }
  return node.hasError ? node : null;
}

/** The names that a declaration gives a value, as in const { a, b: [c] } = …. */
function namesIn(pattern: Node | null): Node[] {
  if (!pattern) return [];
  if (pattern.type === "identifier" || pattern.type === "shorthand_property_identifier_pattern") return [pattern];
  if (pattern.type === "pair_pattern") return namesIn(pattern.childForFieldName("value"));
  if (pattern.type === "assignment_pattern" || pattern.type === "object_assignment_pattern") return namesIn(pattern.childForFieldName("left"));
  if (pattern.type === "object_pattern" || pattern.type === "array_pattern" || pattern.type === "rest_pattern") return pattern.namedChildren.flatMap(namesIn);
  return [];
}

/** Text between tags as React shows it: the space around line ends goes, and lines join with one space. */
function jsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  if (lines.length === 1) return withMarks(raw);
  return lines
    .map((line, index) => {
      let text = line;
      if (index > 0) text = text.replace(/^[ \t]+/, "");
      if (index < lines.length - 1) text = text.replace(/(?<![ \t])[ \t]+$/, "");
      return text;
    })
    .filter((line) => line !== "")
    .map(withMarks)
    .join(" ");
}

const LATIN =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(
    " ",
  );
const MARKS: Record<string, string> = {
  ...Object.fromEntries(LATIN.map((name, index) => [name, String.fromCharCode(160 + index)])),
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  OElig: "Œ", oelig: "œ", Scaron: "Š", scaron: "š", Yuml: "Ÿ", fnof: "ƒ", circ: "ˆ", tilde: "˜",
  ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", zwnj: "\u200c", zwj: "\u200d", lrm: "\u200e", rlm: "\u200f",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  dagger: "†", Dagger: "‡", bull: "•", hellip: "…", permil: "‰", prime: "′", Prime: "″", lsaquo: "‹", rsaquo: "›", oline: "‾", frasl: "⁄", euro: "€", trade: "™",
  larr: "←", uarr: "↑", rarr: "→", darr: "↓", harr: "↔", crarr: "↵", lArr: "⇐", uArr: "⇑", rArr: "⇒", dArr: "⇓", hArr: "⇔",
  minus: "−", infin: "∞", asymp: "≈", ne: "≠", equiv: "≡", le: "≤", ge: "≥", radic: "√", sum: "∑", prod: "∏", part: "∂", int: "∫", loz: "◊", spades: "♠", clubs: "♣", hearts: "♥", diams: "♦",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", lambda: "λ", mu: "μ", pi: "π", sigma: "σ", Sigma: "Σ", omega: "ω", Omega: "Ω",
}; // prettier-ignore

/** Marks such as &nbsp; and &#8217; as the letters they stand for. One that is not known stays as it is written. */
function withMarks(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{1,30});/gi, (whole, mark: string) => {
    if (!mark.startsWith("#")) return MARKS[mark] ?? whole;
    const code = /^#x/i.test(mark) ? parseInt(mark.slice(2), 16) : parseInt(mark.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
