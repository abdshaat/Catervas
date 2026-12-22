import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codexBrowserLogin, signInPage } from "../src/browser-sign-in.js";
import { tempHome } from "./helpers.js";

/** A stand-in for `codex login`, written after what codex-cli 0.177.4 does: its page comes back to a port of this computer. */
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

it("stops when the person stops it, and leaves nothing on the disk", async () => {
  const stop = new AbortController();
  await expect(codexBrowserLogin(home, program("codex", CODEX), { signal: stop.signal, show: () => stop.abort() })).rejects.toThrow("stopped");
  expect(fs.readdirSync(home)).toEqual(["codex"]);
});

it("keeps the person's own keys from the program", async () => {
  process.env.OPENAI_API_KEY = "sk-of-the-person";
  try {
    const curious = program("codex", CODEX.replace("const server", 'if (process.env.OPENAI_API_KEY) { console.error("a key of the person reached this program"); process.exit(1); }\nconst server'));
    expect(await codexBrowserLogin(home, curious, { signal: new AbortController().signal, show: ({ page }) => approve(page) })).not.toBeNull();
  } finally {
    delete process.env.OPENAI_API_KEY;
  }
});

it("shows only OpenAI's own page", () => {
  expect(signInPage("https://auth.openai.com/oauth/authorize?x=1")).not.toBeNull();
  for (const page of ["http://auth.openai.com/oauth/authorize", "https://auth.openai.com.evil.example/oauth/authorize", "https://auth.openai.com:8443/oauth/authorize", "https://user@auth.openai.com/oauth/authorize", "https://auth.openai.com/other", "https://claude.com/oauth/authorize", "javascript:alert(1)"]) {
    expect(signInPage(page)).toBeNull();
  }
});
