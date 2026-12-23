import fs from "node:fs";
import type { DaemonInfo } from "@catervas/daemon";

/**
 * Whether the Catervas that runs was started from this folder and holds code from before the folder was built again.
 * One that runs from another folder is left alone, and so is one whose command line cannot be read.
 * `entry` is the file the service starts from here, and `code` is the mark of the code that is here now.
 */
export function runsOldCode(info: DaemonInfo, commandLine: string | null, entry: string, code: string): boolean {
  if (!commandLine?.includes(entry)) return false;
  if (info.code !== undefined) return info.code !== code;
  // A Catervas from before 23 December 2026 kept no mark. The time of the build is the best that is known.
  return info.startedAt < fs.statSync(entry).mtimeMs;
}
