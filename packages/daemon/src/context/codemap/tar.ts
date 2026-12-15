import { promisify } from "node:util";
import zlib from "node:zlib";
import { CatervasError } from "../../errors.js";

/*
 * The files of a repository from GitHub's tarball (GET /repos/:owner/:name/tarball/:ref), which is a gzip of a tar
 * file. Every entry sits in one folder that GitHub names "<owner>-<name>-<commit>/", and that first part is taken off.
 * Only ordinary files are kept. A file's text is read only when the caller asks for it and it holds no zero byte.
 */

/** One file of the repository at the commit. `text` is null when it was not read: too big, binary or not asked for. */
export interface RepoFile {
  path: string;
  size: number;
  text: string | null;
}

export interface UntarLimits {
  /** The most bytes the unpacked tar may have. */
  maxUnpacked: number;
  /** The most files kept. A larger repository is refused rather than mapped in part. */
  maxFiles: number;
  /** Whether to read the text of the file at `path`, which has `size` bytes. */
  readText(path: string, size: number): boolean;
}

const BLOCK = 512;
const gunzip = promisify(zlib.gunzip);

/** The longest path kept. A longer one, or one with a backtick or a control character, is left out of the map. */
export const MAX_PATH_LENGTH = 300;

/** Whether a path can be written into the code map as it is: no backtick, which marks a path there, and no control character. */
export function writablePath(path: string): boolean {
  return path.length <= MAX_PATH_LENGTH && !/[`\u0000-\u001f\u007f]/.test(path);
}

function field(block: Buffer, start: number, length: number): string {
  const end = block.indexOf(0, start);
  return block.toString("utf8", start, end === -1 || end > start + length ? start + length : end);
}

function octal(block: Buffer, start: number, length: number): number {
  const text = field(block, start, length).trim();
  return text === "" ? 0 : Number.parseInt(text, 8);
}

/** The "path" record of a pax header ("<length> <key>=<value>\n" records), or null. */
function paxPath(body: Buffer): string | null {
  let at = 0;
  let found: string | null = null;
  while (at < body.length) {
    const space = body.indexOf(0x20, at);
    if (space === -1) break;
    const length = Number.parseInt(body.toString("utf8", at, space), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = body.toString("utf8", space + 1, at + length - 1);
    const equals = record.indexOf("=");
    if (equals > 0 && record.slice(0, equals) === "path") found = record.slice(equals + 1);
    at += length;
  }
  return found;
}

/** The repository's files from the bytes of a .tar.gz, in the order the tar holds them. Unpacking does not hold up the daemon. */
export async function untarGz(bytes: Uint8Array, limits: UntarLimits): Promise<RepoFile[]> {
  let tar: Buffer;
  try {
    tar = await gunzip(bytes, { maxOutputLength: limits.maxUnpacked });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ERR_BUFFER_TOO_LARGE" || (error instanceof RangeError)) {
      throw new CatervasError(413, `This repository is too large to map: its files take more than ${Math.round(limits.maxUnpacked / 1_000_000)} MB.`);
    }
    throw new CatervasError(502, "GitHub sent the repository's files in a form Catervas cannot read.");
  }
  const files: RepoFile[] = [];
  let longName: string | null = null;
  let at = 0;
  while (at + BLOCK <= tar.length) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] ?? 0);
    const bodyStart = at + BLOCK;
    const body = tar.subarray(bodyStart, bodyStart + size);
    at = bodyStart + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "x" || type === "L") {
      longName = type === "x" ? paxPath(body) : body.toString("utf8").replace(/\0+$/, "");
      continue;
    }
    if (type === "g") continue;
    const ustar = field(header, 257, 6) === "ustar";
    const prefix = ustar ? field(header, 345, 155) : "";
    const name = longName ?? (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100));
    longName = null;
    if (type !== "0" && type !== "\0" && type !== "7") continue;
    const slash = name.indexOf("/");
    const path = slash === -1 ? "" : name.slice(slash + 1);
    if (path === "" || path.endsWith("/") || !writablePath(path) || path.split("/").some((part) => part === ".." || part === ".")) continue;
    if (files.length >= limits.maxFiles) {
      throw new CatervasError(413, `This repository is too large to map: it holds more than ${limits.maxFiles.toLocaleString("en-US")} files.`);
    }
    let text: string | null = null;
    if (limits.readText(path, size)) {
      const head = body.subarray(0, Math.min(body.length, 8000));
      if (!head.includes(0)) text = body.toString("utf8");
    }
    files.push({ path, size, text });
  }
  return files;
}
