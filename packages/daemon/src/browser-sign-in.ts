import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { detectToolchains } from "@catervas/runtimes";
import { CatervasError } from "./errors.js";

/**
 * Signing in to a person's own ChatGPT plan with one press, through the installed Codex.
 *
 * Codex opens OpenAI's page in the browser and waits for it to come back to an address on this computer, so the person
 * copies nothing. Catervas runs Codex in an empty profile of its own, takes the page it wants to open, and shows it to
 * the person. The person's own sign-in of Codex is never read or changed. For Claude, Claude Code signs in itself in
 * the agent's own profile (claude-connectors.ts).
 */

/** What the person needs to finish a sign-in. */
export interface SignInPrompt {
  /** The maker's page. */
  page: string;
  /** A code to type on that page. */
  code?: string;
}

/** A sign-in under way. */
export interface SignInHandle {
  signal: AbortSignal;
  show: (prompt: SignInPrompt) => void;
}

/** How long a person has to finish in the browser. */
const LIMIT_MS = 15 * 60_000;
/** OpenAI's own host. A page anywhere else is never shown. */
const HOST = "auth.openai.com";

/** What a program may see of the environment: how to reach the internet, and nothing of the person's keys. */
const PASSED = ["LANG", "LC_ALL", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"];

/** The page, when it is OpenAI's sign-in page, else null. */
export function signInPage(text: string): string | null {
  try {
    const page = new URL(text.trim());
    const fine = page.protocol === "https:" && page.port === "" && page.username === "" && page.hostname === HOST && /\/oauth\/authorize$/.test(page.pathname);
    return fine ? page.href : null;
  } catch {
    return null;
  }
}

/**
 * An empty profile for one sign-in, with stand-ins that do nothing for the programs that open a browser, because
 * the dashboard or the desktop app opens it.
 */
function profile(root: string) {
  const dir = fs.mkdtempSync(path.join(root, "codex-sign-in-"));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const opener = path.join(bin, "open");
  fs.writeFileSync(opener, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  for (const name of ["xdg-open", "wslview", "sensible-browser"]) fs.symlinkSync("open", path.join(bin, name));
  const own = programEnv();
  const env: Record<string, string> = { ...own, HOME: dir, BROWSER: opener, TERM: "xterm-256color", PATH: `${bin}:${own.PATH}` };
  return {
    dir,
    env,
    remove: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  };
}

/** What a program that Catervas runs for itself sees of the environment: how to run, and nothing of the person's keys. */
export function programEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of PASSED) if (process.env[name] !== undefined) env[name] = process.env[name]!;
  // A program that a tool such as Volta or asdf starts looks for that tool in the home folder, which is another here.
  for (const toolchain of detectToolchains(os.homedir(), process.env)) Object.assign(env, toolchain.env);
  // Without the folders of Windows, so that no program there opens the page by itself.
  env.PATH = (process.env.PATH ?? "").split(":").filter((each) => each !== "" && !/^\/mnt\/[a-z](\/|$)/i.test(each)).join(":");
  return env;
}

const stopped = () => new CatervasError(409, "The sign-in was stopped.");

/**
 * Sign in to a ChatGPT plan with the installed Codex, through a page that comes back to this computer. Answers with
 * the sign-in file that Codex wrote, or null when Codex could not offer such a page, such as when another program
 * holds its port. A code to type is then the other way (`codexLogin`).
 */
export async function codexBrowserLogin(root: string, binary: string, handle: SignInHandle): Promise<string | null> {
  if (handle.signal.aborted) throw stopped();
  const own = profile(root);
  try {
    let shown = false;
    const ended = await new Promise<boolean>((resolve, reject) => {
      const child = spawn(binary, ["login", "-c", 'cli_auth_credentials_store="file"'], {
        cwd: own.dir,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...own.env, CODEX_HOME: own.dir, NO_COLOR: "1" },
      });
      let output = "";
      const limit = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new CatervasError(504, "The sign-in took too long. Try again."));
      }, LIMIT_MS);
      const cancel = () => {
        child.kill("SIGKILL");
        reject(stopped());
      };
      handle.signal.addEventListener("abort", cancel);
      const read = (chunk: Buffer) => {
        if (shown) return;
        output = (output + chunk.toString()).slice(-16_384);
        const page = signInPage(/https:\/\/auth\.openai\.com\/oauth\/authorize\?\S+(?=\s)/.exec(stripVTControlCharacters(output))?.[0] ?? "");
        if (!page) return;
        shown = true;
        handle.show({ page });
      };
      child.stdout.on("data", read);
      child.stderr.on("data", read);
      child.once("error", () => resolve(false));
      child.once("close", (status) => {
        clearTimeout(limit);
        handle.signal.removeEventListener("abort", cancel);
        resolve(status === 0);
      });
      if (handle.signal.aborted) cancel();
    });
    const file = path.join(own.dir, "auth.json");
    if (ended && fs.existsSync(file)) return fs.readFileSync(file, "utf8");
    if (shown) throw new CatervasError(502, "ChatGPT did not complete the sign-in. Try again.");
    return null;
  } finally {
    own.remove();
  }
}
