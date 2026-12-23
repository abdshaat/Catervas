/**
 * An update that runs. It is a program of its own (`catervas update` in `packages/cli/src/update.ts`), because it stops
 * Catervas, builds it and starts it again. It writes how far it is into `update-run.json` in Catervas's folder, so that
 * the dashboard, the next Catervas and the desktop app all know of it. The person starts it, with the button in the
 * dashboard or with scripts/update.sh. Catervas never starts one by itself.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { bootId } from "./boot-id.js";
import { CatervasError } from "./errors.js";
import type { Install } from "./update-check.js";

/** "returning" is the way back to the version from before. The last two are the end. */
export type UpdatePhase = "checking" | "installing" | "starting" | "returning" | "done" | "failed";

export interface UpdateRun {
  /** The version it installs. */
  version: string;
  /** The version that ran before. */
  from: string;
  /** The program that does it. */
  pid: number;
  startedAt: number;
  phase: UpdatePhase;
  /** Why it failed, and what runs now, for the person. */
  words?: string;
  /** The start of the computer that it runs in, where the computer names one. After a restart its number says nothing. */
  boot?: string;
}

/** After this time the number of its program can belong to another one. No update takes so long. */
const LONGEST = 3_600_000;

const fileOf = (home: string) => path.join(home, "update-run.json");

/** Where an update writes what its programs print. */
export const updateLog = (home: string): string => path.join(home, "logs", "update.log");

const ended = (run: UpdateRun) => run.phase === "done" || run.phase === "failed";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The last update, or null when there was none. One whose program ended in the middle of it counts as failed. */
export function readUpdateRun(home: string): UpdateRun | null {
  let run: UpdateRun;
  try {
    run = JSON.parse(fs.readFileSync(fileOf(home), "utf8")) as UpdateRun;
  } catch {
    return null;
  }
  if (typeof run?.version !== "string" || typeof run.pid !== "number" || typeof run.startedAt !== "number") return null;
  const sameStart = run.boot === undefined || run.boot === bootId();
  if (ended(run) || (sameStart && alive(run.pid) && Date.now() - run.startedAt < LONGEST)) return run;
  return { ...run, phase: "failed", words: "The update stopped before it was finished." };
}

/** The update that runs now, or null. */
export function updateUnderWay(home: string): UpdateRun | null {
  const run = readUpdateRun(home);
  return run && !ended(run) ? run : null;
}

export function writeUpdateRun(home: string, run: UpdateRun): void {
  // Written beside it and renamed, so that nobody reads half of it.
  const file = fileOf(home);
  const boot = run.boot ?? bootId();
  fs.writeFileSync(`${file}.new`, JSON.stringify({ ...run, ...(boot && { boot }) }), { mode: 0o600 });
  fs.renameSync(`${file}.new`, file);
}

/** Start the update for the Catervas on this folder and port, or answer with the one that runs already. */
export function beginUpdate({ home, port, install, version }: { home: string; port: number; install: Install | null; version: string }): UpdateRun {
  if (install?.kind === "ready") throw new CatervasError(409, "This Catervas belongs to the desktop app. It is updated with the newest desktop app.");
  if (install?.kind !== "clone") throw new CatervasError(409, "This copy of Catervas cannot update itself from the dashboard.");
  const running = updateUnderWay(home);
  if (running) return running;
  fs.mkdirSync(path.dirname(updateLog(home)), { recursive: true });
  const log = fs.openSync(updateLog(home), "w", 0o600);
  try {
    // A process of its own, which goes on when this Catervas stops. It is told the folder and the port, because the
    // new Catervas must come back where this one was. Nobody can answer a question of a program that it runs.
    const child = spawn(process.execPath, [path.join(install.root, "packages", "cli", "dist", "main.js"), "update"], {
      detached: true,
      cwd: install.root,
      stdio: ["ignore", log, log],
      env: { ...process.env, CATERVAS_HOME: path.resolve(home), CATERVAS_PORT: String(port), COREPACK_ENABLE_DOWNLOAD_PROMPT: "0", npm_config_confirm_modules_purge: "false" },
    });
    child.on("error", (error) => console.error("The update did not start:", error));
    child.unref();
    if (child.pid === undefined) throw new CatervasError(500, "The update did not start. Restart Catervas, then try again.");
    const run: UpdateRun = { version, from: install.version, pid: child.pid, startedAt: Date.now(), phase: "checking" };
    writeUpdateRun(home, run);
    return run;
  } finally {
    fs.closeSync(log);
  }
}
