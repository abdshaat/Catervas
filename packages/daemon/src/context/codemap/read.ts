import { isSource, type CodeParser, type ParsedFile } from "./map.js";
import type { RepoFile } from "./tar.js";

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
 * The read with only the text the map itself reads. buildCodemap reads the text of manifests (package.json, go.mod,
 * Cargo.toml and the pytest files) and never the text of a code file, which only the parser needs. So the container
 * sends no code, and nothing it sends is written into the map as text, except through the same pure function.
 */
export function slimRead(read: RepositoryRead): RepositoryReadWire {
  return {
    files: read.files.map((file) => ({ path: file.path, size: file.size, text: isSource(file.path) ? null : file.text })),
    parsed: [...read.parsed],
  };
}

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((each) => typeof each === "string");

/** A read from its JSON, checked, so that a wrong answer from a container is refused and never saved. */
export function readFromWire(value: unknown): RepositoryRead {
  const wire = value as Partial<RepositoryReadWire> | null;
  if (!wire || !Array.isArray(wire.files) || !Array.isArray(wire.parsed)) throw new Error("The container's read of the repository has no files.");
  const files: RepoFile[] = wire.files.map((file) => {
    if (!file || typeof file.path !== "string" || typeof file.size !== "number" || !(file.text === null || typeof file.text === "string")) {
      throw new Error("The container's read of the repository holds a file it cannot describe.");
    }
    return { path: file.path, size: file.size, text: file.text };
  });
  const paths = new Set(files.map((file) => file.path));
  const parsed = new Map<string, ParsedFile>();
  for (const pair of wire.parsed) {
    const [path, result] = Array.isArray(pair) ? pair : [];
    if (typeof path !== "string" || !paths.has(path) || !result || !isStrings(result.names) || !isStrings(result.imports)) {
      throw new Error("The container's read of the repository names a parsed file it does not hold.");
    }
    parsed.set(path, { names: result.names, imports: result.imports });
  }
  return { files, parsed };
}
