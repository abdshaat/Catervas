import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import pty from "node-pty";

/**
 * On a Mac, node-pty starts each program through a small helper of its own, which its package brings without the
 * permission to run ("posix_spawnp failed"). The permission is given once, before the first terminal.
 */
let ready = process.platform !== "darwin";
export function readyPty(): typeof pty {
  if (!ready) {
    ready = true;
    const top = path.dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
    for (const folder of ["build/Release", `prebuilds/darwin-${process.arch}`]) {
      const helper = path.join(top, folder, "spawn-helper");
      try {
        if ((fs.statSync(helper).mode & 0o111) === 0) fs.chmodSync(helper, 0o755);
      } catch {
        // It is not in this folder.
      }
    }
  }
  return pty;
}

/** A program that runs in a terminal of its own, which some programs need before they say anything. */
export interface PtyProgram {
  write(data: string): void;
  kill(): void;
  onData(listener: (data: string) => void): void;
  onExit(listener: (code: number) => void): void;
}

/** Start a program in a terminal wide enough that a long link or code stays on one line. */
export function runInPty(command: string, args: string[], options: { cwd: string; env: Record<string, string>; cols?: number }): PtyProgram {
  const terminal = readyPty().spawn(command, args, { name: "xterm-256color", cols: options.cols ?? 2000, rows: 60, cwd: options.cwd, env: options.env });
  return {
    write: (data) => terminal.write(data),
    kill: () => {
      try {
        terminal.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    },
    onData: (listener) => void terminal.onData(listener),
    onExit: (listener) => void terminal.onExit(({ exitCode }) => listener(exitCode)),
  };
}
