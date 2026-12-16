import { isSource, mapReadsText, needsText, type CodeParser, type ParsedFile } from "./map.js";
import { writablePath, type RepoFile } from "./tar.js";

/*
 * The heavy part of a code map build: the files of one commit, and what the parser read in each code file. The
 * installed version does it in the daemon. The cloud does it in a container (box-main.ts), because a Worker may not
 * compile WebAssembly from bytes, which tree-sitter needs for each grammar, and has too little memory for a large
 * repository. Both hosts then give the same read to the same builder (builder.ts), so the map is the same.
 */

/** The files of one commit and what the parser read in each code file. */
export interface RepositoryRead {
  files: RepoFile[];
  parsed: Map<string, ParsedFile>;
}

/** A read as JSON, as the container sends it: the parsed files as pairs of path and names. */
export interface RepositoryReadWire {
  files: RepoFile[];
  parsed: [string, ParsedFile][];
}

/** Parse each code file that the parser has a grammar for. `pause` gives other work a turn between every few files. */
export async function parseFiles(files: readonly RepoFile[], parser: CodeParser, pause?: () => Promise<void>): Promise<Map<string, ParsedFile>> {
  const parsed = new Map<string, ParsedFile>();
  try {
    let since = 0;
    for (const file of files) {
      if (file.text === null || !isSource(file.path) || parser.grammarOf(file.path) === null) continue;
      const result = await parser.parse(file.path, file.text);
      if (result) parsed.set(file.path, result);
      if (pause && ++since % 50 === 0) await pause();
    }
  } finally {
    parser.close?.();
  }
  return parsed;
}

/**
 * The read with only the text the map itself reads: the package lists and test settings (`mapReadsText`), never a code
 * file's text, which only the parser needs. Both hosts give buildCodemap this, so its input is the same.
 */
export function slimRead(read: RepositoryRead): RepositoryReadWire {
  return {
    files: read.files.map((file) => ({ path: file.path, size: file.size, text: mapReadsText(file.path) ? file.text : null })),
    parsed: [...read.parsed],
  };
}

/** A name the parser gives (tree-sitter.ts NAME), or a Go method as "Receiver.Name". */
const PARSED_NAME = /^[A-Za-z_$][\w$]{0,59}(\.[A-Za-z_$][\w$]{0,59})?$/;
/** The most names or imports one file may have in a read from a container, and the longest import. */
const MOST_PER_FILE = 20_000;
const LONGEST_IMPORT = 1_000;

const isStrings = (value: unknown, most: number): value is string[] => Array.isArray(value) && value.length <= most && value.every((each) => typeof each === "string");
const refused = (why: string) => new Error(`The container's read of the repository ${why}.`);

/**
 * A read from its JSON. A container is the agent's own computer, where the agent has a shell, so its answer is not
 * trusted: each path, name and text that the map can write must pass the same rules as on the installed version
 * (tar.ts `writablePath`, tree-sitter.ts names, `mapReadsText` and `needsText`), or the whole read is refused, never
 * mended, and nothing is saved.
 */
export function readFromWire(value: unknown): RepositoryRead {
  const wire = value as Partial<RepositoryReadWire> | null;
  if (!wire || !Array.isArray(wire.files) || !Array.isArray(wire.parsed)) throw refused("has no files");
  const paths = new Set<string>();
  const files: RepoFile[] = wire.files.map((file) => {
    if (!file || typeof file.path !== "string" || typeof file.size !== "number" || !Number.isSafeInteger(file.size) || file.size < 0 || !(file.text === null || typeof file.text === "string")) {
      throw refused("holds a file it cannot describe");
    }
    if (!writablePath(file.path) || file.path === "" || file.path.split("/").some((part) => part === "" || part === "." || part === "..") || paths.has(file.path)) {
      throw refused(`holds a path that cannot be written into the map`);
    }
    if (file.text !== null && (!mapReadsText(file.path) || !needsText(file.path, file.size) || file.text.length > file.size)) {
      throw refused("holds text of a file the map does not read");
    }
    paths.add(file.path);
    return { path: file.path, size: file.size, text: file.text };
  });
  const parsed = new Map<string, ParsedFile>();
  for (const pair of wire.parsed) {
    const [path, result] = Array.isArray(pair) ? pair : [];
    if (typeof path !== "string" || !paths.has(path) || !isSource(path) || parsed.has(path) || !result) throw refused("names a parsed file it does not hold");
    if (!isStrings(result.names, MOST_PER_FILE) || !result.names.every((name) => PARSED_NAME.test(name))) throw refused(`holds a name the parser does not give, in ${path}`);
    if (!isStrings(result.imports, MOST_PER_FILE) || !result.imports.every((each) => each.length <= LONGEST_IMPORT)) throw refused(`holds imports the parser does not give, in ${path}`);
    parsed.set(path, { names: result.names, imports: result.imports });
  }
  return { files, parsed };
}
