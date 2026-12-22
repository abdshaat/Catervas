import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { detectToolchains, runInPty } from "@catervas/runtimes";
import { CatervasError } from "./errors.js";

/**
 * Signing in to a person's own Claude or ChatGPT plan with one press, through the installed Claude Code or Codex.
 *
 * Both programs open the maker's page in the browser and wait for it to come back to an address on this computer, so
 * the person copies nothing. Catervas runs the program in an empty profile of its own, takes the page it wants to
 * open, and shows it to the person. The person's own sign-in of that program is never read or changed.
 */

/** What the person needs to finish a sign-in. */
export interface SignInPrompt {
  /** The maker's page. */
  page: string;
  /** A code to type on that page. */
  code?: string;
  /** Another page of the maker, for a browser that cannot come back to this computer. It shows a code to paste here. */
  pastePage?: string;
}

/** A sign-in under way. */
export interface SignInHandle {
  signal: AbortSignal;
  show: (prompt: SignInPrompt) => void;
  /** Told how to hand the program a code that the person pasted. */
  takesCode?: (send: (code: string) => void) => void;
}

/** How long a person has to finish in the browser. */
const LIMIT_MS = 15 * 60_000;
/** The makers' own hosts. A page anywhere else is never shown. */
const HOSTS = {
  claude: ["claude.ai", "claude.com", "platform.claude.com", "console.anthropic.com"],
  codex: ["auth.openai.com"],
} as const;

/** What a program may see of the environment: how to reach the internet, and nothing of the person's keys. */
const PASSED = ["LANG", "LC_ALL", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR"];

/** The page, when it is a sign-in page of that maker, else null. */
export function signInPage(maker: keyof typeof HOSTS, text: string): string | null {
  try {
    const page = new URL(text.trim());
    const fine = page.protocol === "https:" && page.port === "" && page.username === "" && (HOSTS[maker] as readonly string[]).includes(page.hostname) && /\/oauth\/authorize$/.test(page.pathname);
    return fine ? page.href : null;
  } catch {
    return null;
  }
}

/**
 * An empty profile for one sign-in, with stand-ins for the programs that open a browser. Each stand-in writes the
 * page to a file instead, because the browser is opened by the dashboard or the desktop app.
 */
function profile(root: string, maker: keyof typeof HOSTS) {
  const dir = fs.mkdtempSync(path.join(root, `${maker}-sign-in-`));
  const bin = path.join(dir, "bin");
  const file = path.join(dir, "page");
  fs.mkdirSync(bin);
  const opener = path.join(bin, "open");
  fs.writeFileSync(opener, `#!/bin/sh\nfor page; do :; done\nprintf '%s\\n' "$page" > "${file}.new" && mv "${file}.new" "${file}"\n`, { mode: 0o700 });
  for (const name of ["xdg-open", "wslview", "sensible-browser"]) fs.symlinkSync("open", path.join(bin, name));
  const env: Record<string, string> = { HOME: dir, BROWSER: opener, TERM: "xterm-256color" };
  for (const name of PASSED) if (process.env[name] !== undefined) env[name] = process.env[name]!;
  // A program that a tool such as Volta or asdf starts looks for that tool in the home folder, which is another here.
  for (const toolchain of detectToolchains(os.homedir(), process.env)) Object.assign(env, toolchain.env);
  // Without the folders of Windows, so that no program there opens the page by itself.
  const dirs = (process.env.PATH ?? "").split(":").filter((each) => each !== "" && !/^\/mnt\/[a-z](\/|$)/i.test(each));
  env.PATH = [bin, ...dirs].join(":");
  return {
    dir,
    env,
    page: () => {
      try {
        return signInPage(maker, fs.readFileSync(file, "utf8"));
      } catch {
        return null;
      }
    },
    remove: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  };
}

const stopped = () => new CatervasError(409, "The sign-in was stopped.");
const TOKEN = /sk-ant-oat\d\d-[A-Za-z0-9_-]{40,}/g;

/** Sign in to a Claude plan with the installed Claude Code. Answers with a token that is valid for a year. */
export async function claudeLogin(root: string, binary: string, handle: SignInHandle): Promise<string> {
  if (handle.signal.aborted) throw stopped();
  const own = profile(root, "claude");
  try {
    return await new Promise<string>((resolve, reject) => {
      const program = runInPty(binary, ["setup-token"], { cwd: own.dir, env: { ...own.env, CLAUDE_CONFIG_DIR: path.join(own.dir, ".claude"), DISABLE_AUTOUPDATER: "1" } });
      let output = "";
      let token: string | null = null;
      let shown = "";
      let settle: NodeJS.Timeout | undefined;
      const finish = (result: string | Error) => {
        clearInterval(looking);
        clearTimeout(limit);
        clearTimeout(settle);
        handle.signal.removeEventListener("abort", cancel);
        program.kill();
        if (typeof result === "string") resolve(result);
        else reject(result);
      };
      const failed = () => new CatervasError(502, "Claude did not complete the sign-in. Try again.");
      const cancel = () => finish(stopped());
      const limit = setTimeout(() => finish(new CatervasError(504, "The sign-in took too long. Try again.")), LIMIT_MS);
      handle.signal.addEventListener("abort", cancel);
      if (handle.signal.aborted) return cancel();
      const began = Date.now();
      const look = () => {
        const page = own.page();
        // The page that comes back by itself is the better one, so it gets a moment to arrive first.
        if (page === null && Date.now() - began < 6_000 && !/open\?/.test(output)) return;
        // The link on the screen is for a browser on another computer. Its page ends with a code to paste.
        const pastePage = signInPage("claude", /https:\/\/[^\s\u0007\u001b]+\/oauth\/authorize\?[^\s\u0007\u001b]+/.exec(stripVTControlCharacters(output))?.[0] ?? "");
        const prompt = page ?? pastePage;
        if (!prompt) return;
        const next: SignInPrompt = { page: prompt, ...(pastePage !== null && { pastePage }) };
        if (JSON.stringify(next) === shown) return;
        shown = JSON.stringify(next);
        handle.show(next);
      };
      const looking = setInterval(look, 50);
      handle.takesCode?.((code) => program.write(`${code}\r`));
      program.onData((data) => {
        output = (output + data).slice(-64 * 1024);
        const found = stripVTControlCharacters(output).match(TOKEN);
        if (!found) return;
        token = found.reduce((longest, each) => (each.length > longest.length ? each : longest));
        // The screen may be drawn in several pieces, so the token counts once nothing more arrives.
        clearTimeout(settle);
        settle = setTimeout(() => finish(token!), 400);
      });
      program.onExit(() => finish(token ?? failed()));
    });
  } finally {
    own.remove();
  }
}

/**
 * Sign in to a ChatGPT plan with the installed Codex, through a page that comes back to this computer. Answers with
 * the sign-in file that Codex wrote, or null when Codex could not offer such a page, such as when another program
 * holds its port. A code to type is then the other way (`codexLogin`).
 */
export async function codexBrowserLogin(root: string, binary: string, handle: SignInHandle): Promise<string | null> {
  if (handle.signal.aborted) throw stopped();
  const own = profile(root, "codex");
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
        const page = signInPage("codex", /https:\/\/auth\.openai\.com\/oauth\/authorize\?\S+(?=\s)/.exec(stripVTControlCharacters(output))?.[0] ?? "");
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
