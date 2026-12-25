import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { DetectedHarness, HostInfo } from "./types.js";

/** Folders where harnesses are commonly installed but which are not always on PATH. */
const EXTRA_DIRS = [
  ".local/bin",
  ".claude/local",
  ".npm-global/bin",
  ".bun/bin",
  ".cargo/bin",
  ".volta/bin",
];
const SYSTEM_DIRS = ["/opt/homebrew/bin", "/usr/local/bin"];
const VERSION_TIMEOUT_MS = 5_000;

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Inside Linux on Windows (WSL), the Windows folders are on PATH too. A program there, such as a `claude` that npm
 * installed on Windows, is not one that Linux can run agents with, and each look into those folders is slow.
 */
const WINDOWS_DIR = /^\/mnt\/[a-z](\/|$)/i;

/** The folders a harness is looked for in, in their order. */
export function harnessDirs(host: HostInfo): string[] {
  return [
    ...(host.env.PATH ?? "").split(path.delimiter).filter((dir) => dir !== "" && !WINDOWS_DIR.test(dir)),
    ...EXTRA_DIRS.map((dir) => path.join(host.home, dir)),
    ...SYSTEM_DIRS,
  ];
}

/** Find a program by name, the way a shell would, plus a few usual install folders. */
export function findBinary(names: string[], host: HostInfo): string | null {
  const dirs = harnessDirs(host);
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

function readVersion(binary: string, args: string[], host: HostInfo): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      binary,
      args,
      { timeout: VERSION_TIMEOUT_MS, env: host.env },
      (error, stdout, stderr) => {
        if (error) return resolve(null);
        const match = /(?<!\d)\d+\.\d+\.\d+[\w.-]*/.exec(`${stdout}\n${stderr}`);
        resolve(match ? match[0] : null);
      },
    );
  });
}

/** Whether a program answers a question with yes, which is exit code 0. What it prints is not read. */
export function answersYes(binary: string, args: string[], host: HostInfo): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(binary, args, { timeout: VERSION_TIMEOUT_MS, env: { ...host.env, HOME: host.home } }, (error) => resolve(error === null));
  });
}

export async function detectBinary(
  names: string[],
  versionArgs: string[],
  host: HostInfo,
): Promise<DetectedHarness | null> {
  const found = findBinary(names, host);
  if (found === null) return null;
  return { path: found, version: await readVersion(found, versionArgs, host) };
}
