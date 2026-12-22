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

// ---- the first page of the app -------------------------------------------------
const setup = path.join(here, "..", "src", "setup");
const script = (await build({ entryPoints: [path.join(setup, "page.ts")], bundle: true, write: false, format: "iife" })).outputFiles[0].text;
const words = await import(`data:text/javascript,${encodeURIComponent((await build({ entryPoints: [path.join(setup, "words.ts")], bundle: true, write: false, format: "esm" })).outputFiles[0].text)}`);
const html = fs.readFileSync(path.join(setup, "index.html"), "utf8").replace('<link rel="stylesheet" href="setup.css" />', `<style>${fs.readFileSync(path.join(setup, "setup.css"), "utf8")}</style>`).replace('<script src="setup.js"></script>', "");
const moments = {
  linux: { at: "linux", host: "Ubuntu-24.04" },
  copy: { at: "copy", host: "Ubuntu-24.04", part: 0.6 },
  start: { at: "start", first: true },
  "no-wsl": { at: "problem", title: "One step first", text: "Catervas runs in Linux for Windows (WSL), a free part of Windows from Microsoft. Windows asks for your permission to install it.", help: "install-wsl" },
  problem: { at: "problem", title: "Catervas did not start", text: "Error: listen EADDRINUSE: address already in use 127.0.0.1:4777", help: "again" },
};
for (const scheme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, colorScheme: scheme });
  for (const [name, moment] of Object.entries(moments)) {
    await page.setContent(scheme === "dark" ? html.replace("<html", "<html data-dark") : html);
    await page.evaluate(() => (window.catervas = { onShow: (listener) => (window.show = listener), press: () => undefined }));
    await page.addScriptTag({ content: script });
    await page.evaluate((shown) => window.show(shown), words.shown(moment));
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(shots, `setup-${name}-${scheme}.png`) });
  }
  await page.close();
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
