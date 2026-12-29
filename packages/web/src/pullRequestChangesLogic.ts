import type { ChangedLine } from "./fileChangesLogic";

const PLACE = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * The lines of one file of a pull request, from the text that GitHub gives: places of the file, each with a head that
 * says where it is and how many lines it holds. A line that begins like a mark is still a line of the file, so the
 * numbers of the head decide where a place ends.
 */
export function patchLines(patch: string): ChangedLine[] {
  const lines: ChangedLine[] = [];
  /** The next line of the new file, and how many lines of the old and the new file this place still holds. */
  let [next, before, after] = [1, 0, 0];
  for (const line of patch.split("\n")) {
    if (before <= 0 && after <= 0) {
      const place = PLACE.exec(line);
      if (!place) continue;
      [before, after] = [Number(place[1] ?? 1), Number(place[3] ?? 1)];
      // A place with no new lines names the line before it.
      const start = Number(place[2]) + (after === 0 ? 1 : 0);
      if (start > next) lines.push({ kind: "skip", text: String(start - next) });
      next = start;
      continue;
    }
    const sign = line.charAt(0);
    // "\ No newline at end of file" is a remark, not a line.
    if (sign === "\\") continue;
    const kind = sign === "+" ? "add" : sign === "-" ? "remove" : "same";
    lines.push({ kind, text: line.slice(1) });
    if (kind !== "add") before -= 1;
    if (kind !== "remove") {
      after -= 1;
      next += 1;
    }
  }
  return lines;
}
