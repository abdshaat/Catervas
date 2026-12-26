import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CodeParser, ParsedFile } from "./map.js";

/*
 * What the parser read in each code file of a repository, kept on the disk between two builds of its code map. A merge
 * changes a few files, and parsing all the others again took nearly all the time of a build.
 *
 * Each result is kept by the hash of the file's text and the grammar that read it, so it holds wherever the file moves
 * and whatever happens to the history. The file is only a copy of what a parse gives: one that is missing, broken or
 * made by another version of the parser counts as empty, and the build parses every file. It is never in a backup.
 */

/** Goes up when the form of the file changes. */
const FORMAT = 1;
/** More is not kept. */
export const MOST_KEPT_BYTES = 20_000_000;

/** A hash of texts one after the other. They are not joined first, because a repository's texts take much memory. */
function sha256(...texts: string[]): string {
  const hash = createHash("sha256");
  for (const text of texts) hash.update(text);
  return hash.digest("base64url");
}

/** One result: the hash of the grammar and the text, the names and the imports. */
type Row = [string, string[], string[]];

/** The name of the file of one workspace's repository. Each workspace has its own, because nothing crosses between workspaces. */
const nameOf = (groupId: string, repository: string) => `${sha256(`${groupId}\n${repository.toLowerCase()}`)}.json`;

export class KeptParses {
  constructor(private readonly folder: string) {}

  /**
   * The parser with what was kept for this repository, and `save` for after the last file. Only what this build used is
   * saved, so the file never grows past one commit of the repository.
   */
  parser(inner: CodeParser, groupId: string, repository: string): { parser: CodeParser; save(): void } {
    const { version } = inner;
    if (version === undefined) return { parser: inner, save: () => {} };
    const file = path.join(this.folder, nameOf(groupId, repository));
    const before = read(file, version);
    const used = new Map<string, ParsedFile>();
    return {
      parser: {
        grammarOf: (each) => inner.grammarOf(each),
        async parse(each, text) {
          const key = sha256(`${inner.grammarOf(each)}\n`, text);
          const result = used.get(key) ?? before.get(key) ?? (await inner.parse(each, text));
          // No result can come from a slow moment, so the next build tries that file again.
          if (result) used.set(key, result);
          return result;
        },
        close: () => inner.close?.(),
      },
      save: () => write(file, version, used),
    };
  }

  /** Delete what belongs to no connected repository of these, and what a stop in the middle of a write left. */
  keepOnly(connected: readonly { groupId: string; repository: string }[]): void {
    let names: string[];
    try {
      names = fs.readdirSync(this.folder);
    } catch {
      return; // Nothing was kept yet.
    }
    const wanted = new Set(connected.map((each) => nameOf(each.groupId, each.repository)));
    for (const name of names) if (!wanted.has(name)) fs.rmSync(path.join(this.folder, name), { recursive: true, force: true });
  }
}

/** The first line of the file: a hash of all the rest and of the parser, which a broken file or another parser never matches. */
const seal = (version: string, body: string) => sha256(`${FORMAT}\n${version}\n`, body);

function read(file: string, version: string): Map<string, ParsedFile> {
  try {
    if (fs.statSync(file).size > MOST_KEPT_BYTES + 100) return new Map();
    const text = fs.readFileSync(file, "utf8");
    const line = text.indexOf("\n");
    const body = text.slice(line + 1);
    if (line === -1 || text.slice(0, line) !== seal(version, body)) return new Map();
    return new Map((JSON.parse(body) as Row[]).map(([key, names, imports]) => [key, { names, imports }]));
  } catch {
    return new Map();
  }
}

/** Written beside the old file and put in its place at the end, so that a stop in the middle leaves the old one whole. */
function write(file: string, version: string, used: ReadonlyMap<string, ParsedFile>): void {
  const partial = `${file}.${process.pid}.tmp`;
  try {
    const body = JSON.stringify([...used].map(([key, { names, imports }]): Row => [key, names, imports]));
    if (Buffer.byteLength(body) > MOST_KEPT_BYTES) return fs.rmSync(file, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(partial, `${seal(version, body)}\n${body}`, { mode: 0o600 });
    fs.renameSync(partial, file);
  } catch (error) {
    // The map is made all the same. Only the next build takes longer.
    console.warn(`catervas: what the code map read could not be kept: ${(error as Error).message}`);
    try {
      fs.rmSync(partial, { force: true });
    } catch {
      // The check of the code maps clears it away later (keepOnly).
    }
  }
}
