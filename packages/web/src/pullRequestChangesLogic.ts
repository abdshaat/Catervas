import type { PullRequestMerge } from "@catervas/daemon";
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

/** What the checks of a pull request came to, in words: the failed ones first, by name. */
export function checksWords(checks: PullRequestMerge["checks"]): string {
  if (checks === null) return "Catervas cannot read all its checks. Look at them on GitHub.";
  const { failed, running, passed } = checks;
  if (failed.length + running + passed === 0) return "It has no checks.";
  const several = (n: number) => `${n} check${n === 1 ? "" : "s"}`;
  const names = failed.length > 3 ? `${failed.slice(0, 3).join(", ")} and ${failed.length - 3} more` : failed.join(", ");
  return [
    ...(failed.length > 0 ? [`${several(failed.length)} failed: ${names}.`] : []),
    ...(running > 0 ? [`${several(running)} still ${running === 1 ? "runs" : "run"}.`] : []),
    ...(passed > 0 ? [`${several(passed)} passed.`] : []),
  ].join(" ");
}
