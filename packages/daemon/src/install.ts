import { spawn } from "node:child_process";

/**
 * Installing a harness on this machine, when the person asks for it from the
 * dashboard. The command is never chosen by the dashboard: it is the fixed
 * command in the harness's own description, as its makers publish it. It runs
 * as the person who started Catervas, with no way to answer a question (its input
 * is closed), so an installer that stops to ask fails instead of hanging, and
 * it is stopped after a time limit.
 *
 * It runs in bash with `pipefail`, because the makers' commands are a download into a shell. Without it, a download
 * that failed gives the shell nothing to do, which counts as a success.
 */

export interface InstallResult {
  ok: boolean;
  /** The end of what the command printed, for when it fails. */
  output: string;
}

const KEEP = 4000;
/** Claude Code alone is a download of about 300 MB, which takes more than 10 minutes on a slow connection. */
const TIME_LIMIT_MS = 45 * 60_000;
const TOO_SLOW = "The installer took too long and was stopped.";

export function runInstall(command: string, options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<InstallResult> {
  const timeoutMs = options.timeoutMs ?? TIME_LIMIT_MS;
  return new Promise((resolve) => {
    let output = "";
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-KEEP);
    };
    // A group of its own, so that the time limit stops the download too, and not only the shell that waits for it.
    const child = spawn("bash", ["-o", "pipefail", "-c", command], {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...(options.env ?? process.env), CI: "1", npm_config_yes: "true" },
    });
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => {
      output += `\n${TOO_SLOW}`;
      try {
        process.kill(-child.pid!, "SIGTERM");
      } catch {
        // It ended at this very moment.
      }
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, output: `${output}\n${error.message}`.trim() });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output: output.trim() });
    });
  });
}

/** What an installer's last lines mean for the person, in one or two sentences. The first line that fits is used. */
const REASONS: [RegExp, string][] = [
  [new RegExp(TOO_SLOW), "The download took too long. Check your internet connection, then try again."],
  [/ENOSPC|no space left|disk (is )?full/i, "The disk of this computer is full. Make some room, then try again."],
  [/(curl|wget)\S{0,40} (command )?not found|either curl or wget is required/i, "This computer has no curl, the tool that downloads it. Install curl, then try again."],
  [/supported-countries|not available in your region/i, "Its maker does not offer it over this internet connection or in this country."],
  [
    /curl: \((5|6|7|18|28|35|52|55|56|60|92)\)|could ?n.t resolve|could not resolve|failed to connect|connection (refused|reset|timed out)|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i,
    "This computer could not reach the download page. Check your internet connection, then try again.",
  ],
  [/curl: \(22\)/, "The download page refused the request. Try again in a few minutes. Its maker does not offer it in every country."],
  [/EACCES|EPERM|permission denied|operation not permitted|rejected by your operating system/i, "This computer did not let Catervas write into your own folder for programs, ~/.local. Ask the person who looks after this computer."],
];

/** Why an installation failed, in plain words. What the installer itself said goes beside it, never into it. */
export function whyInstallFailed(output: string): string {
  return REASONS.find(([lines]) => lines.test(output))?.[1] ?? "The installer stopped before it was finished. Try again.";
}

/** What an installer printed, as a person can read it: without colours, moving lines and empty lines. */
export function installerSaid(output: string, lines = 12): string {
  return output
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;?]*[A-Za-z]|\u001b[()][A-Z0-9]|\r(?!\n)/g, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "")
    .slice(-lines)
    .join("\n");
}
