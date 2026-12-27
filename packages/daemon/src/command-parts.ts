/**
 * What the `catervas` command uses of the service: backups, updates, and which Catervas runs. The command asks for these
 * here and not at index.ts, because that loads the whole service, and each command waited half a second for it. So
 * nothing here may import the service, or `@catervas/core` as a whole.
 */
export { Autostart, type AutostartView } from "./autostart.js";
export { createBackup, listBackups, restoreBackup, type BackupInfo } from "./backup.js";
export { bringBack, copyBeforeUpdate, roomForUpdate, unprovenUpdate, workedVersion } from "./before-update.js";
export { bootId } from "./boot-id.js";
export { codeMark } from "./code-mark.js";
export { compareVersions, fetchLatestRelease, ownCommand, ownInstall, updateLine, type Install, type Release, type UpdateNews } from "./update-check.js";
export { updateLog, updateUnderWay, writeUpdateRun, type UpdateRun } from "./update-run.js";

export const DEFAULT_PORT = 4777;
