import fs from "node:fs";

/**
 * Why Catervas did not start, in words for a person who has never read a program's error. The daemon writes its own
 * error into its log. `catervas start` reads what the start added there and says what happened and what to do.
 */
export interface StartPlace {
  /** The folder that holds Catervas's data. */
  home: string;
  log: string;
  port: number;
  /** The command that starts Catervas on this computer, such as "cd /home/sam/Catervas && scripts/start.sh". */
  start: string;
  /** Any other command of Catervas, as the person types it here. */
  catervas: (args: string) => string;
}

export const ISSUES = "https://github.com/abdshaat/Catervas/issues";

/** A folder as a person types it in a command. */
const quoted = (folder: string) => (/^[\w./-]+$/.test(folder) ? folder : `'${folder.replaceAll("'", `'\\''`)}'`);

/** The start command with a setting in front of the program, behind the `cd` when it has one. */
function startWith(start: string, setting: string): string {
  const at = start.lastIndexOf("&& ");
  return at < 0 ? `${setting} ${start}` : `${start.slice(0, at + 3)}${setting} ${start.slice(at + 3)}`;
}

/** With less room than this, the start could not write its own error into the log either. */
const NO_ROOM_BYTES = 2_000_000;

/** The free room where Catervas keeps its data, or null when the computer does not say. */
export function freeRoom(folder: string): number | null {
  try {
    const disk = fs.statfsSync(folder);
    return disk.bavail * disk.bsize;
  } catch {
    return null;
  }
}

/**
 * The lines to print, the reason first. `output` is what the start wrote, or the error it ended with. On a full disk
 * it wrote nothing, so the free room (`free`, in bytes) tells it.
 */
export function startProblem(output: string, at: StartPlace, free: number | null = null): string[] {
  if (/EADDRINUSE/.test(output)) {
    return [
      `Catervas did not start, because another program on this computer already uses port ${at.port}.`,
      "It can be another copy of Catervas, for example one that another user of this computer started.",
      "Stop that program and start Catervas again, or start Catervas on another port:",
      "",
      `  ${startWith(at.start, `CATERVAS_PORT=${at.port < 65_535 ? at.port + 1 : at.port - 1}`)}`,
    ];
  }
  if (/ERR_SOCKET_BAD_PORT/.test(output)) return ["Catervas did not start, because CATERVAS_PORT must be a number from 1024 to 65535. Correct it, then start Catervas again."];
  if (/ENOSPC|SQLITE_FULL/.test(output) || (output.trim() === "" && free !== null && free < NO_ROOM_BYTES)) return ["Catervas did not start. The disk is full. Delete files that you do not need, then start Catervas again."];
  if (/SQLITE_NOTADB|SQLITE_CORRUPT/.test(output)) {
    return [
      `Catervas did not start, because its data file ${at.home}/catervas.db is damaged.`,
      "If you have a backup, put it back. The first command lists the backups:",
      "",
      `  ${at.catervas("backups")}`,
      `  ${at.catervas("restore <name>")}`,
      "",
      `If you have no backup, ask for help before you delete anything: ${ISSUES}`,
    ];
  }
  if (/NODE_MODULE_VERSION|ERR_DLOPEN_FAILED|Could not locate the bindings file/.test(output)) {
    return [
      "Catervas did not start, because one of its parts was built for another version of Node.js.",
      at.start.includes("scripts/start.sh")
        ? `Remove the folder node_modules in the Catervas folder, then start Catervas again: ${at.start}`
        : "Install Catervas again with the command that you used before. If you built it from the repository, first remove the folder node_modules there.",
    ];
  }
  if (/EACCES|EPERM|EROFS|SQLITE_READONLY|SQLITE_CANTOPEN/.test(output)) {
    return [
      `Catervas did not start, because it may not write in its folder ${at.home}.`,
      "Most often, somebody started Catervas with sudo before. This command makes the folder yours again:",
      "",
      `  sudo chown -R "$(id -un)" ${quoted(at.home)}`,
      "",
      "Then start Catervas again, without sudo.",
    ];
  }
  const reason = output.split("\n").filter((line) => /^\s*\w*Error\b/.test(line)).at(-1)?.trim();
  return [
    "Catervas did not start.",
    ...(reason ? [`The reason it gave: ${reason}`] : []),
    `The whole message is in ${at.log}.`,
    `If you cannot solve it, open an issue with the last lines of that file: ${ISSUES}`,
  ];
}
