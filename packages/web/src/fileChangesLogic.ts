/**
 * What an agent changes in a file, from what its program says about the step: a "diff" of the Agent Client Protocol,
 * with the old text and the new one. Claude Code and Codex both send it before they ask for permission. The phone app
 * reads the chat with the same code, so nothing here needs a browser.
 */
export interface FileChange {
  path: string;
  /** Each place that changes, in order. `before` is null when the program named no old text, as for a new file. */
  parts: { before: string | null; after: string }[];
  deleted?: true;
}

const NONE: FileChange[] = [];
/** Kept for each output: the chat is read again for every event, and a step is drawn again only when it changed. */
const read = new WeakMap<object, FileChange[]>();

/** The changed files that a step's output tells of, or null when it tells of none. */
export function changesIn(output: unknown): FileChange[] | null {
  if (typeof output !== "object" || output === null) return null;
  let changes = read.get(output);
  if (!changes) {
    const { content } = output as { content?: unknown };
    changes = Array.isArray(content) ? joined(content.flatMap(changeOf)) : NONE;
    read.set(output, changes);
  }
  return changes.length > 0 ? changes : null;
}

function changeOf(block: unknown): FileChange[] {
  const { type, path, oldText, newText, _meta } = (block ?? {}) as { type?: unknown; path?: unknown; oldText?: unknown; newText?: unknown; _meta?: { kind?: unknown } };
  if (type !== "diff" || typeof path !== "string" || typeof newText !== "string") return [];
  return [{ path, parts: [{ before: typeof oldText === "string" ? oldText : null, after: newText }], ...(_meta?.kind === "delete" && { deleted: true as const }) }];
}

/** The changes with one entry for each file, which holds every place that changed in it. */
export function joined(changes: FileChange[]): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const { path, parts, deleted } of changes) {
    files.set(path, { path, parts: [...(files.get(path)?.parts ?? []), ...parts], ...(deleted && { deleted }) });
  }
  return [...files.values()];
}

/** The folder of the project as an agent in a container sees it. */
const IN_CONTAINER = "/workspace";

/** A file by its place in the project, or by its full path when it is outside. */
export function shownPath(path: string, project: string): string {
  const root = [project, IN_CONTAINER].find((each) => path.startsWith(`${each}/`));
  return root === undefined ? path : path.slice(root.length + 1);
}

/** One line as the view shows it. A line of the kind "skip" stands for lines that stay the same, and holds their number. */
export interface ChangedLine {
  kind: "add" | "remove" | "same" | "skip";
  text: string;
}

export interface ComparedLines {
  lines: ChangedLine[];
  added: number;
  removed: number;
}

/** How many lines that stay the same show before and after a change. */
const AROUND = 3;
/** The most differing lines that are matched one by one. With more, the old lines show first and then the new ones. */
const MOST_STEPS = 1000;

const linesOf = (text: string) => {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

/** The lines that a change removes and adds, with a few of the lines around them. */
export function compareLines(before: string | null, after: string): ComparedLines {
  const [was, now] = [linesOf(before ?? ""), linesOf(after)];
  let start = 0;
  while (start < was.length && start < now.length && was[start] === now[start]) start += 1;
  let end = 0;
  while (end < was.length - start && end < now.length - start && was[was.length - 1 - end] === now[now.length - 1 - end]) end += 1;
  const all: ChangedLine[] = [
    ...was.slice(0, start).map(same),
    ...middle(was.slice(start, was.length - end), now.slice(start, now.length - end)),
    ...was.slice(was.length - end).map(same),
  ];
  const near = new Uint8Array(all.length);
  let [added, removed] = [0, 0];
  all.forEach((line, at) => {
    if (line.kind === "same") return;
    if (line.kind === "add") added += 1;
    else removed += 1;
    near.fill(1, Math.max(0, at - AROUND), at + AROUND + 1);
  });
  const lines: ChangedLine[] = [];
  let skipped = 0;
  const skip = () => {
    if (skipped > 0) lines.push({ kind: "skip", text: String(skipped) });
    skipped = 0;
  };
  all.forEach((line, at) => {
    if (!near[at]) return void (skipped += 1);
    skip();
    lines.push(line);
  });
  skip();
  return { lines, added, removed };
}

const same = (text: string): ChangedLine => ({ kind: "same", text });

/** The shortest way from the old lines to the new ones (Myers, 1986), as long as they do not differ too much. */
function middle(was: string[], now: string[]): ChangedLine[] {
  const whole = (): ChangedLine[] => [...was.map((text) => ({ kind: "remove" as const, text })), ...now.map((text) => ({ kind: "add" as const, text }))];
  if (was.length === 0 || now.length === 0) return whole();
  const most = Math.min(MOST_STEPS, was.length + now.length);
  // `far[k + most]`: how far into the old lines the way with k more lines removed than added has come.
  const far = new Int32Array(2 * most + 2);
  const steps: Int32Array[] = [];
  for (let step = 0; step <= most; step += 1) {
    steps.push(far.slice(most - step, most + step + 1));
    for (let k = -step; k <= step; k += 2) {
      const adds = k === -step || (k !== step && far[k - 1 + most]! < far[k + 1 + most]!);
      let x = adds ? far[k + 1 + most]! : far[k - 1 + most]! + 1;
      while (x < was.length && x - k < now.length && was[x] === now[x - k]) x += 1;
      far[k + most] = x;
      if (x >= was.length && x - k >= now.length) return wayBack(was, now, steps, k);
    }
  }
  return whole();
}

/** The lines of the way that `middle` found, read from its end. `steps[n]` holds `far` from -n to n before step n. */
function wayBack(was: string[], now: string[], steps: Int32Array[], last: number): ChangedLine[] {
  const lines: ChangedLine[] = [];
  let x = was.length;
  let k = last;
  for (let step = steps.length - 1; step > 0; step -= 1) {
    const before = (at: number) => steps[step]![at + step]!;
    const adds = k === -step || (k !== step && before(k - 1) < before(k + 1));
    const from = adds ? before(k + 1) : before(k - 1) + 1;
    while (x > from) lines.push(same(was[--x]!));
    if (adds) lines.push({ kind: "add", text: now[x - k - 1]! });
    else lines.push({ kind: "remove", text: was[--x]! });
    k += adds ? 1 : -1;
  }
  while (x > 0) lines.push(same(was[--x]!));
  return lines.reverse();
}
