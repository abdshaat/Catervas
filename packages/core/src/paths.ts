import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** A setting from the environment, given as `CATERVAS_<name>`. */
export function setting(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[`CATERVAS_${name}`];
}

/**
 * Where Catervas keeps everything: `~/.catervas`, or the folder it is a link
 * to. Users never choose or type this. The folder is never moved: each
 * agent's history, and the repositories it has checked out, are recorded
 * under the folder's full path and would be lost by a move.
 */
export function catervasHome(): string {
  const chosen = setting("HOME");
  if (chosen) return chosen;
  const home = path.join(os.homedir(), ".catervas");
  const linked = linkedFolder(home);
  return linked ?? home;
}

/**
 * The real folder that `folder` is a link to, or null when it is not a link
 * to a folder. Catervas's folder may be a link, for example to a folder on
 * another disk. Everything is then recorded under the real folder's path, so
 * that each agent's history and checked-out repositories are found at the same
 * path as before the link was made.
 */
function linkedFolder(folder: string): string | null {
  try {
    if (!fs.lstatSync(folder).isSymbolicLink()) return null;
    const real = fs.realpathSync(folder);
    return fs.statSync(real).isDirectory() ? real : null;
  } catch {
    // No such folder, or a link that leads nowhere.
    return null;
  }
}

export const DB_NAME = "catervas.db";

/** The database in a folder. */
export function dbFile(dir: string): string {
  return path.join(dir, DB_NAME);
}

export interface AgentPaths {
  root: string;
  /** The agent's HOME. Harness config, history and sign-ins live under here. */
  home: string;
  workspace: string;
  /** The agent's own copies of the skills attached to it. */
  skills: string;
  logs: string;
  /** What the runner and Catervas pass to each other. A container can change everything in it. */
  run: string;
  /** What Catervas writes down for itself about a running agent, such as where its runner answers. No container gets it. */
  kept: string;
  socket: string;
  journal: string;
  launch: string;
  pid: string;
}

// Unix socket paths have a short hard limit (104 bytes on macOS, 108 on Linux).
export const SOCKET_PATH_LIMIT = 100;

export function agentPaths(agentId: string, home: string = catervasHome()): AgentPaths {
  const root = path.join(home, "agents", agentId);
  const run = path.join(root, "run");
  let socket = path.join(run, "runner.sock");
  if (Buffer.byteLength(socket) > SOCKET_PATH_LIMIT) {
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const temp = os.tmpdir();
    socket = path.join(temp, `catervas-${uid}`, `${agentId}.sock`);
    // Keep existing addresses for a runner that survives a restart. A long TMPDIR can
    // exhaust the same limit, so shorten only the labels, never the user or agent id.
    if (Buffer.byteLength(socket) > SOCKET_PATH_LIMIT) socket = path.join(temp, `cv-${uid}`, agentId);
  }
  return {
    root,
    home: path.join(root, "home"),
    workspace: path.join(root, "workspace"),
    skills: path.join(root, "skills"),
    logs: path.join(root, "logs"),
    run,
    kept: path.join(root, "kept"),
    socket,
    journal: path.join(run, "journal.jsonl"),
    launch: path.join(run, "launch.json"),
    pid: path.join(run, "runner.pid"),
  };
}

export interface DaemonPaths {
  home: string;
  db: string;
  auth: string;
  vault: string;
  vaultKey: string;
  info: string;
  logs: string;
  /** The pictures kept for each workspace, in a folder of its own. */
  files: string;
}

export function daemonPaths(home: string = catervasHome()): DaemonPaths {
  return {
    home,
    db: dbFile(home),
    auth: path.join(home, "auth.json"),
    vault: path.join(home, "vault.enc"),
    vaultKey: path.join(home, "vault.key"),
    info: path.join(home, "daemon.json"),
    logs: path.join(home, "logs"),
    files: path.join(home, "files"),
  };
}
