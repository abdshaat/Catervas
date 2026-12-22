import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeLogin, codexBrowserLogin, signInPage, type SignInPrompt } from "../src/browser-sign-in.js";
import { tempHome } from "./helpers.js";

/**
 * Stand-ins for `claude setup-token` and `codex login`, written after what Claude Code 2.1.354 and codex-cli 0.177.4
 * do: they open a page that comes back to a port of this computer, and Claude also prints a second link, whose page
 * ends with a code to paste.
 */
const TOKEN = `sk-ant-oat01-${"aB3_-".repeat(19)}AA`;
const CLAUDE = `#!${process.execPath}
const http = require("node:http"), { execFile } = require("node:child_process");
if (process.argv[2] !== "setup-token" || !process.stdout.isTTY) { console.log("needs a terminal"); process.exit(1); }
if (process.env.ANTHROPIC_API_KEY) { console.log("a key of the person reached this program"); process.exit(1); }
process.stdout.write("\\x1b[2J\\x1b[38;5;174mWelcome to Claude Code\\x1b[39m\\r\\n");
const done = () => { const t = ${JSON.stringify(TOKEN)}; process.stdout.write("\\x1b[32m✓ Token created\\x1b[39m\\r\\n\\x1b[33m" + t.slice(0, 70)); setTimeout(() => process.stdout.write(t.slice(70) + "\\x1b[39m\\r\\nStore it securely.\\r\\n"), 120); setTimeout(() => process.exit(0), 5000); };
const server = http.createServer((q, a) => { a.end("ok"); if (q.url.startsWith("/callback?code=yes")) done(); });
server.listen(0, "127.0.0.1", () => {
  const back = encodeURIComponent("http://localhost:" + server.address().port + "/callback");
  execFile(process.env.BROWSER, ["https://claude.com/cai/oauth/authorize?code=true&redirect_uri=" + back]);
  setTimeout(() => { const m = "https://claude.ai/oauth/authorize?manual=1"; process.stdout.write("Browser didn't open? Use the URL below\\r\\n\\x1b]8;;" + m + "\\x07\\x1b[38;5;248m" + m + "\\x1b[39m\\x1b]8;;\\x07\\r\\nPaste code here if prompted > "); }, 100);
});
process.stdin.setRawMode(true); let typed = "";
process.stdin.on("data", (d) => { typed += d; if (typed.includes("\\r")) { if (typed.trim() === "pasted#code") done(); else { console.log("Invalid code"); process.exit(1); } } });
`;
const CODEX = `#!${process.execPath}
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
if (process.env.BUSY_TEST) { console.error("Error: port 1455 is in use"); process.exit(1); }
const server = http.createServer((q, a) => { a.end("ok"); fs.writeFileSync(path.join(process.env.CODEX_HOME, "auth.json"), JSON.stringify({ tokens: { access_token: "a" } })); process.exit(q.url.includes("yes") ? 0 : 1); });
server.listen(0, "127.0.0.1", () => console.error("Starting local login server\\nhttps://auth.openai.com/oauth/authorize?redirect_uri=" + encodeURIComponent("http://localhost:" + server.address().port + "/auth/callback") + "\\n"));
`;

let home: string;
beforeEach(() => {
  home = tempHome();
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function program(name: string, source: string): string {
  const file = path.join(home, name);
  fs.writeFileSync(file, source, { mode: 0o755 });
  return file;
}

/** What the browser does when the person approves: it goes to the address in the page. */
function approve(page: string, answer = "yes"): void {
  const back = new URL(page).searchParams.get("redirect_uri")!;
  http.get(`${back.replace("localhost", "127.0.0.1")}?code=${answer}`, (response) => response.resume());
}

describe("signing in to a Claude plan", () => {
  it("finishes when the person approves in the browser, with nothing to copy", async () => {
    const seen: SignInPrompt[] = [];
    process.env.ANTHROPIC_API_KEY = "sk-ant-api03-of-the-person";
    try {
      const token = await claudeLogin(home, program("claude", CLAUDE), {
        signal: new AbortController().signal,
        show: (prompt) => {
          if (seen.length === 0) setTimeout(() => approve(prompt.page), 300);
          seen.push(prompt);
        },
      });
      expect(token).toBe(TOKEN);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
    expect(seen[0]!.page).toMatch(/^https:\/\/claude\.com\/cai\/oauth\/authorize\?/);
    expect(seen.at(-1)!.pastePage).toBe("https://claude.ai/oauth/authorize?manual=1");
    // Nothing of the sign-in stays on the disk.
    expect(fs.readdirSync(home)).toEqual(["claude"]);
  });

  it("takes a code that the person pastes, for a browser that cannot come back", async () => {
    let send: ((code: string) => void) | null = null;
    const token = await claudeLogin(home, program("claude", CLAUDE), {
      signal: new AbortController().signal,
      show: (prompt) => prompt.pastePage && send?.("pasted#code"),
      takesCode: (give) => (send = give),
    });
    expect(token).toBe(TOKEN);
  });

  it("stops when the person stops it, and says so when the program fails", async () => {
    const stop = new AbortController();
    await expect(claudeLogin(home, program("claude", CLAUDE), { signal: stop.signal, show: () => stop.abort() })).rejects.toThrow("stopped");
    await expect(claudeLogin(home, program("claude", "#!/bin/sh\nexit 3\n"), { signal: new AbortController().signal, show: () => undefined })).rejects.toThrow("did not complete");
    expect(fs.readdirSync(home)).toEqual(["claude"]);
  });
});

describe("signing in to a ChatGPT plan", () => {
  it("finishes when the person approves in the browser", async () => {
    const file = await codexBrowserLogin(home, program("codex", CODEX), { signal: new AbortController().signal, show: ({ page }) => approve(page) });
    expect(JSON.parse(file!)).toEqual({ tokens: { access_token: "a" } });
    expect(fs.readdirSync(home)).toEqual(["codex"]);
  });

  it("answers null when Codex can show no such page, so that the code is offered instead", async () => {
    const busy = program("codex", CODEX.replace("process.env.BUSY_TEST", "true"));
    expect(await codexBrowserLogin(home, busy, { signal: new AbortController().signal, show: () => undefined })).toBeNull();
  });

  it("says so when the person refuses in the browser", async () => {
    await expect(codexBrowserLogin(home, program("codex", CODEX), { signal: new AbortController().signal, show: ({ page }) => approve(page, "no") })).rejects.toThrow("did not complete");
  });
});

it("shows only pages of the makers", () => {
  expect(signInPage("claude", "https://claude.com/cai/oauth/authorize?x=1")).not.toBeNull();
  for (const page of ["http://claude.com/oauth/authorize", "https://claude.com.evil.example/oauth/authorize", "https://claude.com:8443/oauth/authorize", "https://user@claude.com/oauth/authorize", "https://claude.com/other", "javascript:alert(1)"]) {
    expect(signInPage("claude", page)).toBeNull();
  }
  expect(signInPage("codex", "https://claude.com/oauth/authorize")).toBeNull();
});
