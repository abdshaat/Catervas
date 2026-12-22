import pty from "node-pty";

/** A program that runs in a terminal of its own, which some programs need before they say anything. */
export interface PtyProgram {
  write(data: string): void;
  kill(): void;
  onData(listener: (data: string) => void): void;
  onExit(listener: (code: number) => void): void;
}

/** Start a program in a terminal wide enough that a long link or code stays on one line. */
export function runInPty(command: string, args: string[], options: { cwd: string; env: Record<string, string>; cols?: number }): PtyProgram {
  const terminal = pty.spawn(command, args, { name: "xterm-256color", cols: options.cols ?? 2000, rows: 60, cwd: options.cwd, env: options.env });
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
