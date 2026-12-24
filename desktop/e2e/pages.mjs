// Takes a picture of each moment of the first start, in light and dark and in a narrow window, for a look at the
// design. It runs Catervas of this repository with stand-ins for Claude Code and Codex, and needs no Windows.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..");
const shots = path.join(here, "shots", "pages");
fs.mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });

// ---- the app's own pages: the first page, the title bar and the questions ----------
// They are served with the rules that the app gives them (src/pages.ts), so that a letter or a style that those rules
// refuse is missing here too.
const setup = path.join(here, "..", "src", "setup");
const bundle = async (file, format = "iife") => (await build({ entryPoints: [path.join(setup, file)], bundle: true, write: false, format })).outputFiles[0].text;
const words = await import(`data:text/javascript,${encodeURIComponent(await bundle("words.ts", "esm"))}`);
const rules = /const RULES = "([^"]+)"/.exec(fs.readFileSync(path.join(here, "..", "src", "pages.ts"), "utf8"))[1];
const letters = (name) => fs.readFileSync(path.join(here, "..", "node_modules", "@fontsource-variable", name, "files", `${name}-latin-wght-normal.woff2`));
const files = {
  "index.html": ["text/html", fs.readFileSync(path.join(setup, "index.html"))],
  "ask.html": ["text/html", fs.readFileSync(path.join(setup, "ask.html"))],
  "setup.css": ["text/css", fs.readFileSync(path.join(setup, "setup.css"))],
  "setup.js": ["text/javascript", await bundle("page.ts")],
  "ask.js": ["text/javascript", await bundle("ask.ts")],
  "geist.woff2": ["font/woff2", letters("geist")],
  "schibsted.woff2": ["font/woff2", letters("schibsted-grotesk")],
};
const problem = (help, title, text) => ({ at: "problem", title, text, help });
const moments = {
  linux: [{ at: "linux", host: "Ubuntu-24.04" }],
  copy: [{ at: "copy", host: "Ubuntu-24.04", part: 0.6 }],
  start: [{ at: "start", first: true }],
  usual: [{ at: "linux", host: "Ubuntu-24.04" }, true],
  "no-wsl": [problem("install-wsl", "One step first", "Catervas runs in Linux for Windows (WSL), a free part of Windows from Microsoft. Windows asks for your permission to install it.")],
  permission: [{ at: "permission" }],
  restart: [problem("restart", "Restart Windows one time", "Windows finishes the installation when it starts again. Then open Catervas, and it goes on from here.")],
  ubuntu: [{ at: "ubuntu", part: 0.42 }],
  problem: [problem("again", "Catervas did not start", "Error: listen EADDRINUSE: address already in use 127.0.0.1:4777")],
};
const questions = {
  quit: { title: "Rowan is still at work", text: "Its work stops when you quit. To let it go on, close the window instead.", buttons: [{ label: "Keep Catervas open", kind: "main" }, { label: "Quit" }], cancel: 0 },
  remove: { title: "Remove Catervas?", text: "Your agents stop, and the program is deleted. Your workspaces stay in the folder .catervas, so you can come back to them.", tick: "Also delete my workspaces, conversations and sign-ins", buttons: [{ label: "Remove", kind: "danger" }, { label: "Cancel" }], cancel: 1 },
  linux: { title: "Where should Catervas run?", text: "Each Linux system has its own workspaces and agents. The app starts again after a change.", choices: [{ label: "Ubuntu-24.04", note: "Runs here now" }, { label: "Debian" }], buttons: [{ label: "Cancel" }], cancel: 2 },
};
async function own(file, scheme, size, name, show) {
  const page = await browser.newPage({ viewport: size, colorScheme: scheme });
  const refused = [];
  page.on("console", (message) => message.type() === "error" && refused.push(message.text()));
  await page.route("http://setup.local/**", (route) => {
    const [type, body] = files[new URL(route.request().url()).pathname.slice(1)] ?? [];
    return type ? route.fulfill({ contentType: type, body, headers: { "content-security-policy": rules } }) : route.fulfill({ status: 404 });
  });
  await page.addInitScript(() => {
    window.catervas = { mac: false, press: () => undefined, answer: () => undefined, height: () => undefined };
    for (const each of ["onShow", "onFrame", "onAsk"]) window.catervas[each] = (listener) => (window[each] = listener);
  });
  await page.goto(`http://setup.local/${file}`);
  await show(page);
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
  if (refused.length > 0) {
    console.log(`${name}: ${refused.join("; ")}`);
    process.exitCode = 1;
  }
  await page.close();
}
for (const scheme of ["light", "dark"]) {
  const dark = scheme === "dark";
  await Promise.all([
    ...Object.entries(moments).map(([name, [moment, used]]) =>
      own("index.html", scheme, { width: 1280, height: 840 }, `setup-${name}`, (page) =>
        page.evaluate(([shown, dark]) => (window.onFrame({ open: false, dark, back: false, forward: false }), window.onShow(shown)), [words.shown(moment, used), dark]),
      ),
    ),
    ...Object.entries(questions).map(([name, question]) => own("ask.html", scheme, { width: 440, height: 300 }, `ask-${name}`, (page) => page.evaluate((question) => window.onAsk(question), { ...question, dark }))),
    own("index.html", scheme, { width: 420, height: 520 }, "setup-narrow", (page) => page.evaluate(([shown, dark]) => (window.onFrame({ open: false, dark, back: false, forward: false }), window.onShow(shown)), [words.shown(moments["no-wsl"][0]), dark])),
  ]);
}

// ---- the start page of the dashboard ----------------------------------------------
async function catervas(name, programs) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-pages-"));
  const bin = path.join(scratch, "bin");
  fs.mkdirSync(bin);
  for (const program of programs) fs.copyFileSync(path.join(here, "linux", `${program}.py`), path.join(bin, program));
  spawnSync("chmod", ["-R", "755", bin]);
  const port = 28400 + Math.floor(Math.random() * 300);
  const env = { HOME: scratch, SHELL: "/bin/sh", PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, CATERVAS_HOME: path.join(scratch, "data"), CATERVAS_PORT: String(port), CATERVAS_KEYCHAIN: "off", CATERVAS_UPDATE_CHECK: "off", CATERVAS_SIGN_IN_RELAY: "off" };
  const daemon = spawn(process.execPath, [path.join(root, "packages", "daemon", "dist", "main.js")], { env, stdio: "inherit" });
  for (let tries = 0; tries < 200; tries++) {
    if (await fetch(`http://127.0.0.1:${port}/api/health`).then((answer) => answer.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const { token } = JSON.parse(fs.readFileSync(path.join(scratch, "data", "auth.json"), "utf8"));
  return { address: `http://127.0.0.1:${port}/#token=${token}`, stop: () => daemon.kill("SIGTERM"), name };
}
async function walk(of, { scheme = "light", width = 1280, height = 840, plan = "Claude", reload = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: scheme });
  const name = (what) => path.join(shots, `start-${of.name}-${what}-${scheme}-${width}.png`);
  if (scheme === "dark") await page.addInitScript(() => localStorage.setItem("catervas-theme", "dark"));
  await page.goto(of.address);
  await page.getByRole("heading", { name: "Welcome to Catervas" }).waitFor({ timeout: 90_000 });
  await page.getByRole("button", { name: "Continue without an account" }).click();
  await page.getByRole("heading", { name: "What should your agent do first?" }).waitFor();
  await page.waitForTimeout(900);
  await page.screenshot({ path: name("1-open") });
  if (plan === null) return void (await page.close());
  await page.getByLabel("The first message to your agent").fill("Build a one-page website for my bakery, with the opening hours and a map.");
  if (await page.getByRole("radio", { name: new RegExp(plan) }).count()) await page.getByText(plan, { exact: true }).first().click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: name("2-written") });
  await page.context().route(/claude\.com|openai\.com/, (route) => route.fulfill({ body: "the maker's page" }));
  await page.getByRole("button", { name: `Connect ${plan}` }).click();
  await page.getByRole("link", { name: /Open the (page again|sign-in page)/ }).waitFor({ timeout: 20_000 });
  // The maker's page opened in front. A page behind another one does not play its movements.
  await page.bringToFront();
  await page.waitForTimeout(500);
  await page.screenshot({ path: name("3-approve") });
  if (plan === "Claude") {
    await page.getByRole("button", { name: "The page shows a code" }).click({ timeout: 8_000 }).catch(() => undefined);
    await page.waitForTimeout(800);
    await page.screenshot({ path: name("4-code") });
  }
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: `Connect ${plan}` }).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: name("5-cancelled") });
  if (plan === "Claude" && width > 1000) {
    // The person approves this time. The page makes room for the chat at once, with the message in it.
    await page.getByRole("button", { name: `Connect ${plan}` }).click();
    const again = page.getByRole("link", { name: /Open the (page again|sign-in page)/ });
    await again.waitFor({ timeout: 20_000 });
    await page.bringToFront();
    const back = new URL(await again.getAttribute("href")).searchParams.get("redirect_uri");
    if (reload) {
      // The page is loaded again in the middle. The sign-in goes on, and the message waits in the agent's chat.
      await page.reload();
      await page.getByText("Finish the sign-in on Claude's page").waitFor({ timeout: 15_000 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: name("7-reloaded") });
      await fetch(`${back}?code=yes`);
      await page.waitForFunction(() => [...document.querySelectorAll("textarea")].some((box) => box.value.startsWith("Build a one-page website")), null, { timeout: 15_000 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: name("8-after-reload") });
      return void (await page.close());
    }
    await fetch(`${back}?code=yes`);
    await page.getByRole("heading", { name: "What should your agent do first?" }).waitFor({ state: "detached", timeout: 15_000 });
    await page.getByText("Build a one-page website for my bakery").first().waitFor({ timeout: 15_000 });
    // No picture here: there is no real Claude Code behind this page. The walk of the installed app has one.
  }
  await page.close();
}
for (const [name, programs, options] of [
  ["both", ["claude", "codex"], {}],
  ["dark", ["claude", "codex"], { scheme: "dark", reload: true }],
  ["narrow", ["claude", "codex"], { width: 420, height: 760 }],
  ["chatgpt", ["claude", "codex"], { plan: "ChatGPT" }],
  ["none", [], { plan: null }],
]) {
  const running = await catervas(name, programs);
  try {
    await walk(running, options);
    console.log(`${name}: done`);
  } catch (error) {
    console.log(`${name}: ${error.message}`);
    process.exitCode = 1;
  } finally {
    running.stop();
  }
}
await browser.close();
