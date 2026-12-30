import { startOf } from "../../relevance.js";
import type { GraphFile } from "./map.js";

/*
 * The files of a repository that fit the words of a request, for the note on a conversation's first message: each with
 * a test and a few files that use it. The note once listed every area of the repository with the path of its note, and
 * in 144 test runs of 30 December 2026 no agent opened one. On 51 past changes of an open-source project, these lines
 * named 72 % of the source files that the change touched, in about 900 characters. A table of the files that changed
 * together in past commits named 15 %, so it was not built.
 *
 * Plain words and counts, with no model. It is a start for the agent's own search, and the note says so.
 */

/**
 * The most files, tests of one file, users of one file, and characters. `score` is the least score of a file, and
 * `share` its least part of the best score. `later` is what a word counts that only stands after the start of the
 * request: with a long text on how to work after each request, the lines still named as many of the files.
 */
export const PLACE_LIMITS = { files: 8, tests: 1, users: 2, characters: 1600, score: 4, share: 0.3, later: 0.2 } as const;

/** Words that say nothing about which file a request is about. */
const COMMON = new Set(
  ("the and for are its this that with from not when use used using add adds added fix fixes fixed feat chore docs test tests make makes must should have has can will into only also new now which what where how why does did " +
    "file files code change changes work repository type types value values name names set get all any one two").split(" "),
);

/** The words of a path or a name of code: "UploadFile", "upload_file" and "upload-file" give the same two. */
function wordsOf(text: string): string[] {
  return (text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().match(/[\p{L}][\p{L}\p{N}]+/gu) ?? [])
    .map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word))
    .filter((word) => !COMMON.has(word));
}

const TEST_FILE = /(?:^|\/)(?:tests?|__tests__)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)\.[a-z]+$/i;
/** Folders whose code is not the product's: a request is seldom about them. */
const ASIDE = /(?:^|\/)(?:docs?|examples?|samples?|benchmarks?|fixtures|scripts|tools|test_apps)\//i;

interface Prepared {
  path: string;
  names: ReadonlySet<string>;
  words: ReadonlyMap<string, number>;
  /** Longer files share more words with any request, so a score is divided by this. */
  length: number;
  test: boolean;
  aside: boolean;
  usedBy: number[];
}

const prepared = new WeakMap<readonly GraphFile[], Prepared[]>();

function prepare(graph: readonly GraphFile[]): Prepared[] {
  const known = prepared.get(graph);
  if (known) return known;
  const files = graph.map(([path, names]): Prepared => {
    const words = new Map<string, number>();
    for (const word of wordsOf(`${path.replace(/\.[^./]*$/, "")} ${names.join(" ")}`)) words.set(word, (words.get(word) ?? 0) + 1);
    return { path, names: new Set(names), words, length: 1 + 0.25 * Math.log(1 + words.size), test: TEST_FILE.test(path), aside: ASIDE.test(path), usedBy: [] };
  });
  graph.forEach(([, , uses], at) => {
    for (const use of uses) files[use]?.usedBy.push(at);
  });
  prepared.set(graph, files);
  return files;
}

/** The words of a request, each with what it counts. */
function wordsAsked(request: string): Map<string, number> {
  const { start, rest } = startOf(request);
  const words = new Map<string, number>();
  for (const word of wordsOf(start)) words.set(word, 1);
  for (const word of wordsOf(rest)) if (!words.has(word)) words.set(word, PLACE_LIMITS.later);
  return words;
}

/** How well each of these files fits the request: a rare word counts more, and a name of code written out counts most. */
function scores(files: readonly Prepared[], among: readonly number[], request: string): Map<number, number> {
  const wanted = wordsAsked(request);
  const written = new Set(request.match(/[A-Za-z_$][\w$]{3,}/g) ?? []);
  const holders = new Map<string, number>();
  for (const at of among) for (const word of files[at]!.words.keys()) if (wanted.has(word)) holders.set(word, (holders.get(word) ?? 0) + 1);
  return new Map(
    among.map((at) => {
      const file = files[at]!;
      let score = 0;
      for (const [word, held] of holders) score += wanted.get(word)! * Math.log(1 + among.length / held) * Math.min(2, file.words.get(word) ?? 0);
      let named = 0;
      for (const name of written) if (file.names.has(name)) named += 1;
      return [at, score / file.length + 8 * named];
    }),
  );
}

/** One file that fits a request, with its score. */
export interface Place {
  path: string;
  score: number;
  tests: string[];
  users: string[];
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** The name of a file without its ending and marks, by which its test is found: "_multipart.py" and "test_multipart.py". */
const plainName = (path: string) => baseName(path).replace(/\..*$/, "").replace(/^(?:test_|_+)|(?:_test|_+)$/gi, "").toLowerCase();

/** The files of one repository that fit a request, the best first. */
export function placesFor(graph: readonly GraphFile[], request: string): Place[] {
  const asked = request.slice(0, 2_000);
  if (graph.length === 0 || asked.trim() === "") return [];
  const files = prepare(graph);
  const every = files.map((_, at) => at);
  const main = every.filter((at) => !files[at]!.test && !files[at]!.aside);
  const fit = scores(files, main, asked);
  const best = main
    .filter((at) => fit.get(at)! > PLACE_LIMITS.score)
    .sort((a, b) => fit.get(b)! - fit.get(a)! || a - b)
    .filter((at, _, all) => fit.get(at)! >= PLACE_LIMITS.share * fit.get(all[0]!)!)
    .slice(0, PLACE_LIMITS.files);
  if (best.length === 0) return [];
  const tests = every.filter((at) => files[at]!.test);
  const testFit = scores(files, tests, asked);
  return best.map((at) => {
    const file = files[at]!;
    // A test with the file's name can be of another file, such as "utils": first one that also uses this file.
    const alike = tests.filter((test) => plainName(files[test]!.path) === plainName(file.path));
    const own = [...alike.filter((test) => file.usedBy.includes(test)), ...(main.filter((at) => plainName(files[at]!.path) === plainName(file.path)).length === 1 ? alike : [])];
    const using = file.usedBy.filter((user) => files[user]!.test).sort((a, b) => testFit.get(b)! - testFit.get(a)! || a - b);
    const users = file.usedBy.filter((user) => fit.has(user)).sort((a, b) => fit.get(b)! - fit.get(a)! || a - b);
    const paths = (list: readonly number[], most: number) => [...new Set(list)].slice(0, most).map((each) => files[each]!.path);
    return { path: file.path, score: fit.get(at)!, tests: paths([...own, ...using], PLACE_LIMITS.tests), users: paths(users, PLACE_LIMITS.users) };
  });
}

/** A repository's files and which uses which, as a build of the code map kept them. */
export interface RepositoryGraph {
  repository: string;
  graph: readonly GraphFile[];
}

/** The files that fit a request, of all the workspace's repositories together, the best first. */
export function bestPlaces(repositories: readonly RepositoryGraph[], request: string): { repository: string; place: Place }[] {
  return repositories
    .flatMap(({ repository, graph }) => placesFor(graph, request).map((place) => ({ repository, place })))
    .sort((a, b) => b.place.score - a.place.score)
    .slice(0, PLACE_LIMITS.files);
}

/** The lines of the note for the files that fit a request. */
export function placeLines(repositories: readonly RepositoryGraph[], request: string): Map<string, string[]> {
  const found = bestPlaces(repositories, request);
  const lines = new Map<string, string[]>();
  let used = 0;
  for (const { repository, place } of found) {
    const parts = [
      ...(place.tests.length > 0 ? [`test ${place.tests.map((each) => `\`${each}\``).join(", ")}`] : []),
      ...(place.users.length > 0 ? [`used by ${place.users.map((each) => `\`${each}\``).join(", ")}`] : []),
    ];
    const line = `- \`${place.path}\`${parts.length > 0 ? `: ${parts.join("; ")}` : ""}`;
    if (used + line.length > PLACE_LIMITS.characters) continue;
    used += line.length + 1;
    lines.set(repository, [...(lines.get(repository) ?? []), line]);
  }
  return lines;
}
