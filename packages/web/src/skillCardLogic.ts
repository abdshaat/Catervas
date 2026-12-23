import { attachmentSize } from "@catervas/core";

/** A file of a skill, as the daemon lists it. */
interface Listed {
  path: string;
  bytes: number;
}

const INSTRUCTIONS = "SKILL.md";

/** A skill's instructions without the header at their top, which the card shows as its title and description. */
export function skillText(text: string): string {
  const header = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return header ? text.slice(header[0].length).replace(/^\s*\n/, "") : text;
}

/** One line of the card's list of files. */
export interface FileRow {
  kind: "file" | "folder";
  path: string;
  /** The last part of its path. */
  name: string;
  depth: number;
  open: boolean;
}

/** The files as rows: the instructions first, then folders, then the other files. A folder shows its files while it is open. */
export function fileRows(files: Listed[], open: ReadonlySet<string>): FileRow[] {
  const rows: FileRow[] = [];
  const walk = (prefix: string, depth: number) => {
    const inside = files.filter((file) => file.path.startsWith(prefix)).map((file) => file.path.slice(prefix.length));
    const folders = [...new Set(inside.filter((rest) => rest.includes("/")).map((rest) => rest.slice(0, rest.indexOf("/"))))];
    const own = inside.filter((rest) => !rest.includes("/"));
    const first: string[] = prefix === "" ? own.filter((name) => name === INSTRUCTIONS) : [];
    const file = (name: string) => rows.push({ kind: "file", path: prefix + name, name, depth, open: false });
    first.forEach(file);
    for (const name of folders) {
      const path = prefix + name;
      rows.push({ kind: "folder", path, name, depth, open: open.has(path) });
      if (open.has(path)) walk(`${path}/`, depth + 1);
    }
    own.filter((name) => !first.includes(name)).forEach(file);
  };
  walk("", 0);
  return rows;
}

/** The folders a file is in, from the top: "a/b/c.md" is in "a" and "a/b". */
export function foldersOf(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, at) => parts.slice(0, at + 1).join("/"));
}

/** The most files a skill has for its folders to be open from the start. */
const OPEN_UP_TO = 12;

/** The folders that are open when the card opens: all of a small skill, none of a large one. */
export function foldersAtFirst(files: Listed[]): Set<string> {
  return new Set(files.length <= OPEN_UP_TO ? files.flatMap((file) => foldersOf(file.path)) : []);
}

/**
 * The file of the skill that a link in one of its texts leads to, or null when it leads anywhere else. Many skills
 * name a file from the skill's own folder wherever they are, so that is tried after the folder of the open file.
 */
export function linkedFile(from: string, target: string, files: Listed[]): string | null {
  const wanted = target.replace(/[#?].*$/, "");
  if (wanted === "" || wanted.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(wanted)) return null;
  for (const start of [from.split("/").slice(0, -1), []]) {
    const parts = [...start];
    let outside = false;
    for (const part of wanted.split("/")) {
      if (part === "" || part === ".") continue;
      if (part !== "..") parts.push(part);
      else if (parts.pop() === undefined) outside = true;
    }
    const path = parts.join("/");
    if (!outside && files.some((file) => file.path === path)) return path;
  }
  return null;
}

const KINDS: [RegExp, string][] = [
  [/\.(woff2?|ttf|otf|eot)$/i, "Font"],
  [/\.(mp3|wav|ogg|m4a|aac|flac|opus)$/i, "Sound"],
  [/\.(mp4|webm|mov|mkv)$/i, "Video"],
  [/\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?)$/i, "Picture"],
  [/\.(zip|t?gz|tar|7z|rar)$/i, "Archive"],
  [/\.(pdf|docx?|xlsx?|pptx?)$/i, "Office file"],
];

/** What a file is and how large, for one the card cannot show: "Font, 28 KB". */
export function fileWords(path: string, bytes: number): string {
  return `${KINDS.find(([ending]) => ending.test(path))?.[1] ?? "File"}, ${attachmentSize(bytes)}`;
}

export const isMarkdown = (path: string): boolean => /\.(md|mdx|markdown)$/i.test(path);
