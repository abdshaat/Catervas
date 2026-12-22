import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import type { Readable } from "node:stream";

/**
 * The system that Catervas runs on: this computer on a Mac, and a Linux system inside Windows (WSL) on Windows. The
 * rest of the app only runs short shell scripts through it, so it does not know the difference.
 */
export interface Host {
  /** What the person knows it by, such as "Ubuntu-24.04". */
  readonly name: string;
  /** Start a shell script there, with its three streams as pipes. */
  start(script: string): ChildProcess;
}

export interface Ran {
  code: number | null;
  out: string;
  error: string;
}

/** Run a script to its end. `input` is written to its standard input. */
export function run(host: Host, script: string, options: { input?: Readable; limitMs?: number } = {}): Promise<Ran> {
  return new Promise((resolve) => {
    const child = host.start(script);
    let out = "";
    let error = "";
    const timer = setTimeout(() => child.kill(), options.limitMs ?? 60_000);
    child.stdout!.on("data", (bytes: Buffer) => (out += bytes));
    child.stderr!.on("data", (bytes: Buffer) => (error = (error + readable(bytes)).slice(-4_000)));
    // A script that ends before it read everything closes its input. Its exit code then says what went wrong.
    child.stdin!.on("error", () => undefined);
    if (options.input) options.input.pipe(child.stdin!);
    else child.stdin!.end();
    child.once("error", (problem) => {
      clearTimeout(timer);
      resolve({ code: null, out, error: problem.message });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out, error });
    });
  });
}

/** Text that Windows wrote. Its own programs may write two bytes for each letter, also when asked for one. */
export function readable(bytes: Buffer): string {
  return bytes.length > 1 && bytes[1] === 0 ? bytes.toString("utf16le") : bytes.toString("utf8");
}

/** This computer itself, on a Mac or Linux. */
export class ThisComputer implements Host {
  readonly name = "this computer";
  start(script: string): ChildProcess {
    return spawn("/bin/sh", ["-c", script], { stdio: ["pipe", "pipe", "pipe"] });
  }
}

/** A Linux system inside Windows. */
export class LinuxInWindows implements Host {
  constructor(readonly name: string) {}

  start(script: string): ChildProcess {
    // --exec starts the program itself, with no shell of the person in between that could print or change anything.
    return spawn(wslProgram(), ["--distribution", this.name, "--exec", "/bin/sh", "-c", script], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, WSL_UTF8: "1" },
    });
  }
}

/** The program of Windows that starts Linux, by its full path, so that no other program of that name is started. */
export function wslProgram(): string {
  return path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe");
}
