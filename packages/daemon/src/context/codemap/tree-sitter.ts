import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import type { CodeParser, ParsedFile } from "./map.js";

/*
 * The parser of the code map: tree-sitter, from Microsoft's prebuilt WebAssembly files
 * (@vscode/tree-sitter-wasm, which needs no build on install). It reads each file's top-level names and the files or
 * packages it imports. It runs no model and no program of the repository. Only the installed version loads it, and
 * only when a code map is built, so that the daemon starts as fast as before.
 */

type Tree = import("@vscode/tree-sitter-wasm").Tree;
type Node = import("@vscode/tree-sitter-wasm").Node;
type Language = import("@vscode/tree-sitter-wasm").Language;
type Parser = import("@vscode/tree-sitter-wasm").Parser;

/** The grammar of each file ending, by the name of its .wasm file in @vscode/tree-sitter-wasm. */
const GRAMMARS: Record<string, string> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascript",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".cs": "c-sharp",
  ".c": "cpp",
  ".h": "cpp",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".hpp": "cpp",
  ".rb": "ruby",
  ".php": "php",
  ".sh": "bash",
  ".bash": "bash",
};

/** Declarations whose name is listed, by tree-sitter's node type. */
const DECLARATIONS = new Set([
  "function_declaration",
  "generator_function_declaration",
  "class_declaration",
  "abstract_class_declaration",
  "interface_declaration",
  "type_alias_declaration",
  "enum_declaration",
  "function_definition",
  "class_definition",
  "function_item",
  "struct_item",
  "enum_item",
  "trait_item",
  "type_item",
  "mod_item",
  "method_declaration",
  "type_spec",
  "class",
  "module",
  "method",
  "struct_declaration",
  "record_declaration",
  "class_specifier",
  "struct_specifier",
]);

/** Nodes looked inside for more top-level declarations. */
const WRAPPERS = new Set([
  "export_statement",
  "decorated_definition",
  "type_declaration",
  "namespace_declaration",
  "file_scoped_namespace_declaration",
  "declaration_list",
  "template_declaration",
  "php_tag",
  "program",
]);

const NAME = /^[A-Za-z_$][\w$]{0,59}$/;

function ending(path: string): string {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  return dot > slash ? path.slice(dot).toLowerCase() : "";
}

function nameOf(node: Node): string | null {
  let named = node.childForFieldName("name");
  if (!named && node.type === "function_definition") {
    // C and C++: the name sits inside the declarator, as in "int main(void)".
    let declarator = node.childForFieldName("declarator");
    while (declarator && declarator.type !== "identifier" && declarator.type !== "field_identifier" && declarator.type !== "qualified_identifier") {
      declarator = declarator.childForFieldName("declarator");
    }
    named = declarator;
  }
  const text = named?.text ?? "";
  return NAME.test(text) ? text : null;
}

function isPublic(node: Node, grammar: string, name: string): boolean {
  if (grammar === "go") return /^[A-Z]/.test(name);
  if (grammar === "python") return !name.startsWith("_");
  if (grammar === "rust") return node.children.some((child) => child?.type === "visibility_modifier");
  return true;
}

function stringText(node: Node | null): string | null {
  if (!node) return null;
  const text = node.text.trim();
  const quoted = /^(["'`])(.*)\1$/s.exec(text);
  return quoted ? quoted[2]! : text;
}

/** The names and imports of one parsed tree. */
function readTree(tree: Tree, grammar: string): ParsedFile {
  const names: string[] = [];
  const exported: string[] = [];
  const imports: string[] = [];
  let hasExports = false;
  const visit = (node: Node, inExport: boolean, depth: number) => {
    for (const child of node.namedChildren) {
      if (!child) continue;
      const type = child.type;
      if (type === "import_statement" && (grammar === "typescript" || grammar === "tsx" || grammar === "javascript")) {
        const source = stringText(child.childForFieldName("source"));
        if (source) imports.push(source);
        continue;
      }
      if (type === "import_statement" && grammar === "python") {
        for (const each of child.namedChildren) {
          const module = each?.type === "aliased_import" ? each.childForFieldName("name") : each;
          if (module?.type === "dotted_name") imports.push(module.text);
        }
        continue;
      }
      if (type === "import_from_statement") {
        const module = child.childForFieldName("module_name");
        if (module) imports.push(module.text);
        continue;
      }
      if (type === "import_declaration" && grammar === "go") {
        for (const spec of child.descendantsOfType("import_spec")) {
          const path = stringText(spec?.childForFieldName("path") ?? null);
          if (path) imports.push(path);
        }
        continue;
      }
      if (type === "export_statement") {
        hasExports = true;
        const source = stringText(child.childForFieldName("source"));
        if (source) imports.push(source);
      }
      if ((type === "lexical_declaration" || type === "variable_declaration") && inExport) {
        for (const declarator of child.namedChildren) {
          const name = declarator?.type === "variable_declarator" ? nameOf(declarator) : null;
          if (name) exported.push(name);
        }
        continue;
      }
      if (DECLARATIONS.has(type)) {
        let name = nameOf(child);
        if (name && type === "method_declaration" && grammar === "go") {
          const receiver = child.childForFieldName("receiver")?.descendantsOfType("type_identifier")[0]?.text;
          if (receiver && NAME.test(receiver)) name = `${receiver}.${name}`;
        }
        if (name && isPublic(child, grammar, name.split(".").pop()!)) (inExport ? exported : names).push(name);
        continue;
      }
      if (WRAPPERS.has(type) && depth < 3) visit(child, inExport || type === "export_statement", depth + 1);
    }
  };
  visit(tree.rootNode, false, 0);
  const listed = hasExports && (grammar === "typescript" || grammar === "tsx" || grammar === "javascript") ? exported : [...exported, ...names];
  return { names: [...new Set(listed)], imports: [...new Set(imports)] };
}

type Sitter = typeof import("@vscode/tree-sitter-wasm");

/** The runtime and each grammar, loaded once for the daemon's life, as each is compiled from WebAssembly. */
let loaded: Promise<{ sitter: Sitter; version: string; language(grammar: string): Promise<Language | null> }> | null = null;

function loadSitter() {
  loaded ??= (async () => {
    const require = createRequire(import.meta.url);
    const sitter = require("@vscode/tree-sitter-wasm") as Sitter;
    await sitter.Parser.init();
    const languages = new Map<string, Promise<Language | null>>();
    // This file and the grammars decide what a text gives, so a change of either is another version.
    const { version: grammars } = require("@vscode/tree-sitter-wasm/package.json") as { version: string };
    const version = createHash("sha256").update(fs.readFileSync(new URL(import.meta.url))).update(`\n${grammars}`).digest("base64url");
    return {
      sitter,
      version,
      language(grammar: string) {
        let language = languages.get(grammar);
        if (!language) {
          const file = require.resolve(`@vscode/tree-sitter-wasm/wasm/tree-sitter-${grammar}.wasm`);
          language = sitter.Language.load(file).catch(() => null);
          languages.set(grammar, language);
        }
        return language;
      },
    };
  })();
  loaded.catch(() => (loaded = null));
  return loaded;
}

/** The most time for one file. A long file of real code takes some tens of milliseconds. */
const FILE_MS = 1_000;
/** A file that takes longer than this is slow. After so much time for slow files, a build reads no more code files. */
const SLOW_MS = 100;
const MOST_SLOW_MS = 30_000;

/** Make a tree-sitter parser for one build. It loads each grammar the first time any build needs it. */
export async function treeSitterParser(): Promise<CodeParser> {
  const { sitter, version, language: load } = await loadSitter();
  const parser: Parser = new sitter.Parser();
  // Some files that nobody writes, such as one of only quotes, need an hour. Such a file is left out of the map.
  let slow = 0;
  return {
    version,
    grammarOf: (path) => GRAMMARS[ending(path)] ?? null,
    async parse(path, text) {
      const grammar = GRAMMARS[ending(path)];
      if (!grammar) return null;
      const language = await load(grammar);
      if (!language) return null;
      parser.setLanguage(language);
      let tree: Tree | null = null;
      if (slow >= MOST_SLOW_MS) return null;
      const from = Date.now();
      try {
        tree = parser.parse(text, null, { progressCallback: () => Date.now() - from > FILE_MS });
        // Without this, the next file goes on where this one stopped.
        if (!tree) parser.reset();
        return tree ? readTree(tree, grammar) : null;
      } catch {
        return null;
      } finally {
        tree?.delete();
        const took = Date.now() - from;
        if (took > SLOW_MS) slow += took;
      }
    },
    close() {
      parser.delete();
    },
  };
}

/** A parser of one grammar, such as "tsx", for the daemon's life. A design system reads its React code with it (react-code.ts). */
export async function sitterParser(grammar: string): Promise<Parser> {
  const { sitter, language: load } = await loadSitter();
  const language = await load(grammar);
  if (!language) throw new Error(`The grammar "${grammar}" could not be loaded.`);
  const parser: Parser = new sitter.Parser();
  parser.setLanguage(language);
  return parser;
}
