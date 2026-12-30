import type { RepoFile } from "./tar.js";

/*
 * Whether the code still holds what a guide names. A guide says which files, classes and options a change touches, and
 * it stays as it was when the code moves on: in the test runs of 30 December 2026 one guide told agents of an option that the
 * project had removed. Each build of the code map looks for the names between backticks, with no model, and
 * ContextCenter.saveGuideNames keeps which were found and which left.
 */

/** The most names of one guide that a build looks for. */
const MOST_NAMES = 400;

const PATH = /^[\w@.-]+(?:\/[\w@.-]+)*\/?$/;
const NAME = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const FILE_ENDING = /\.[A-Za-z][A-Za-z0-9]{0,5}$/;

const isPath = (name: string) => name.includes("/") || FILE_ENDING.test(name);

/** The paths and the names of code between backticks in a guide, each one time: no commands, numbers or short words. */
export function guideCodeNames(text: string): string[] {
  const names = new Set<string>();
  // Short texts count here too, or the end of one is taken for the start of the next.
  for (const [, inside] of text.matchAll(/`([^`\n]+)`/g)) {
    // `file.py:12` and `call()` name the file and the function.
    const name = inside!.trim().replace(/:\d+(?:-\d+)?$/, "").replace(/\(\)$/, "").replace(/^\.\//, "");
    if (name.length < 4 || !(PATH.test(name) || NAME.test(name))) continue;
    names.add(name);
    if (names.size >= MOST_NAMES) break;
  }
  return [...names];
}

/** What a build found of the names of all guides: the names it holds, and the paths into its folders where nothing is. */
export interface NamesRead {
  found: Set<string>;
  missing: Set<string>;
}

/** Look for names in the files of a repository. `pause` gives other work a turn. */
export async function findNames(files: readonly RepoFile[], names: ReadonlySet<string>, pause: () => Promise<void> = async () => {}): Promise<NamesRead> {
  const found = new Set<string>();
  const missing = new Set<string>();
  if (names.size === 0) return { found, missing };
  const places = new Set<string>();
  const folders = new Set<string>();
  for (const { path } of files) {
    // A guide often names a file by the end of its path, such as `base_dto.py`.
    const parts = path.split("/");
    for (let at = 0; at < parts.length; at++) places.add(parts.slice(at).join("/"));
    for (let to = parts.length - 1; to > 0; to--) {
      if (folders.has(parts.slice(0, to).join("/"))) break;
      folders.add(parts.slice(0, to).join("/"));
    }
  }
  const insideOf = (folder: string) => [...folders].some((each) => each.endsWith(`/${folder}`));
  // "Router.register" is found when the code holds both words.
  const wanted = new Set([...names].filter((name) => NAME.test(name)).flatMap((name) => name.split(".")));
  const words = new Set<string>();
  let since = Date.now();
  for (const file of files) {
    if (file.text === null) continue;
    for (const [word] of file.text.matchAll(/[A-Za-z_$][\w$]*/g)) if (wanted.has(word)) words.add(word);
    if (Date.now() - since < 50) continue;
    await pause();
    since = Date.now();
  }
  for (const name of names) {
    const path = name.replace(/\/$/, "");
    if (places.has(path) || folders.has(path) || (name.includes("/") && insideOf(path)) || (NAME.test(name) && name.split(".").every((word) => words.has(word)))) found.add(name);
    else if (isPath(name) && name.includes("/") && (name.endsWith("/") || FILE_ENDING.test(name)) && folders.has(name.split("/")[0]!)) missing.add(name);
  }
  return { found, missing };
}
