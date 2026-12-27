// The first day of a person who has Windows and nothing of Linux in it: they open the installer and see its window,
// the app opens by itself and installs Ubuntu without a terminal. Then they install a newer version over it, and in
// the end they remove the app from Windows's list of apps. It films the whole screen, because the installer is no web page.
//
//   node e2e/first-day.mjs <installer>
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const setup = path.resolve(process.argv[2]);
const shots = path.resolve("e2e/shots");
fs.mkdirSync(shots, { recursive: true });
const home = path.join(process.env.LOCALAPPDATA, "Programs", "catervas-desktop");
const program = path.join(home, "Catervas.exe");
const system = "Ubuntu-24.04";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (what, fine) => {
  console.log(`${fine ? "  ok" : "FAIL"}    ${what}`);
  if (!fine) failures.push(what);
};
const powershell = (command) => spawnSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8", timeout: 60_000 }).stdout.trim();
const inside = (script, user) => spawnSync("wsl.exe", ["-d", system, ...(user ? ["-u", user] : []), "--exec", "sh", "-c", script], { encoding: "utf8", timeout: 60_000, env: { ...process.env, WSL_UTF8: "1" } }).stdout.trim();
const running = () => powershell("@(Get-Process Catervas -ErrorAction SilentlyContinue).Count") !== "0";
async function until(what, limit, look) {
  for (const end = Date.now() + limit; Date.now() < end; await sleep(500)) if (await look()) return true;
  check(what, false);
  return false;
}
/** Pictures of the whole screen until the given function is called. */
function film(name) {
  const to = path.join(shots, name);
  spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.resolve("e2e/film.ps1"), "-To", to, "-Every", "400", "-Seconds", "120"], { stdio: "ignore" });
  return () => fs.writeFileSync(path.join(to, "stop"), "");
}
/** Open the installer as a person does, with a press and no words. */
async function install() {
  const began = Date.now();
  const child = spawn(setup, [], { stdio: "ignore" });
  let old = false;
  const watch = setInterval(() => (old ||= powershell(`(Get-Process -Id ${child.pid} -ErrorAction SilentlyContinue).MainWindowHandle`) > "0"), 2_000);
  const code = await new Promise((resolve) => child.once("exit", resolve));
  clearInterval(watch);
  return { code, old, took: (Date.now() - began) / 1000 };
}
const debug = 9333;
async function open(...words) {
  spawn(program, [`--remote-debugging-port=${debug}`, ...words], { stdio: "ignore", detached: true }).unref();
  for (let tries = 0; ; tries++) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${debug}`);
    } catch (error) {
      if (tries > 100) throw error;
      await sleep(200);
    }
  }
}
async function pageAt(browser, matches, limit = 30_000) {
  for (const end = Date.now() + limit; Date.now() < end; await sleep(100)) for (const context of browser.contexts()) for (const page of context.pages()) if (matches(page.url())) return page;
  throw new Error(`No such page: ${matches}`);
}
const printLog = () => {
  console.log("---- app.log");
  const log = path.join(process.env.APPDATA, "Catervas", "logs", "app.log");
  if (fs.existsSync(log)) console.log(fs.readFileSync(log, "utf8"));
};
// A test that stops without a word teaches nothing. This one took no more than 3 minutes when it passed.
setTimeout(() => {
  console.log("FAIL    the first day took more than 12 minutes. It stopped after the last line above.");
  printLog();
  spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.resolve("e2e/film.ps1"), "-To", path.join(shots, "film-stopped"), "-Seconds", "2"], { timeout: 30_000 });
  process.exit(1);
}, 12 * 60_000);
const stopApp = () => spawnSync("taskkill", ["/F", "/T", "/IM", "Catervas.exe"], { stdio: "ignore" });

try {
  // ---- the installer --------------------------------------------------------------
  let stop = film("film-install");
  await sleep(2_500);
  const first = await install();
  console.log(`        installed and open after ${first.took.toFixed(1)} s`);
  check("the installer ends well", first.code === 0);
  check("the old window of the installer never shows", !first.old);
  check("the app opens by itself", running());
  await sleep(3_000);
  stop();
  check("nothing of the installer stays in the folder for temporary files", powershell("@(Get-ChildItem $env:TEMP -Filter 'ns*.tmp').Count") === "0");
  check("no copy of the installer stays on the disk", !fs.existsSync(path.join(process.env.LOCALAPPDATA, "catervas-desktop-updater")));

  // ---- Ubuntu, with no terminal -------------------------------------------------------
  stopApp();
  await sleep(1_500);
  let browser = await open();
  const setupPage = await pageAt(browser, (url) => url.startsWith("catervas-app://setup/index"));
  await setupPage.getByRole("heading", { name: "One step first" }).waitFor({ timeout: 60_000 });
  await setupPage.screenshot({ path: path.join(shots, "20-one-step.png") });
  stop = film("film-ubuntu");
  const began = Date.now();
  async function installUbuntu() {
    await setupPage.getByRole("button", { name: "Install Ubuntu" }).click();
    await setupPage.getByRole("heading", { name: "Installing Ubuntu" }).waitFor({ timeout: 10_000 });
  }
  await installUbuntu();
  let retries = 0;
  const seen = new Set();
  const start = pageAt(browser, (url) => /^http:\/\/127\.0\.0\.1:\d+\//.test(url), 8 * 60_000);
  let there = false;
  void start.then(() => (there = true), () => (there = true));
  while (!there) {
    const words = await setupPage.evaluate(() => ["title", "text", "percent"].map((id) => document.getElementById(id)).filter((each) => !each.hidden).map((each) => each.textContent).join(" | ")).catch(() => "");
    if (!seen.has(words)) {
      seen.add(words);
      if (seen.size < 40) console.log(`        ${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${words}`);
    }
    // WSL sometimes gets a 503 before it can download the list of systems. Use the same button a person sees.
    if (retries < 2 && words.startsWith("Ubuntu is not installed | Failed to fetch the distribution list") && words.includes("Service unavailable (503)")) {
      console.log(`        WSL distribution list unavailable. Retry ${++retries} of 2 in 15 s.`);
      await sleep(15_000);
      await installUbuntu();
      continue;
    }
    if (/problem|not installed/.test(words)) throw new Error(words);
    if (seen.size === 4) await setupPage.screenshot({ path: path.join(shots, "21-ubuntu.png") });
    await sleep(500);
  }
  const page = await start;
  await page.getByRole("heading", { name: "Welcome to Catervas" }).waitFor({ timeout: 90_000 });
  await page.getByRole("button", { name: "Continue without an account" }).click();
  await page.getByRole("heading", { name: "What should your agent do first?" }).waitFor({ timeout: 90_000 });
  console.log(`        Ubuntu and Catervas are ready after ${((Date.now() - began) / 1000).toFixed(0)} s`);
  stop();
  await page.screenshot({ path: path.join(shots, "22-start.png") });
  const person = inside("whoami");
  check(`Catervas runs as a person and not as the administrator of Linux (${person})`, person !== "" && person !== "root");
  check("the person can use sudo's group and keeps systemd", inside("id -nG").includes("sudo") && inside("cat /etc/wsl.conf").includes("systemd=true"));

  // ---- a newer version over it ----------------------------------------------------------
  const daemon = () => inside("pgrep -f '[d]aemon/dist/main.js'");
  const before = daemon();
  await browser.close().catch(() => undefined);
  stop = film("film-update");
  const second = await install();
  console.log(`        installed again after ${second.took.toFixed(1)} s`);
  check("a second installation ends well, and the app opens again", second.code === 0 && running());
  await sleep(6_000);
  stop();
  check(`Catervas went on while the app was replaced (${before})`, before !== "" && daemon() === before);

  // ---- the removal ---------------------------------------------------------------------
  const listed = () => powershell("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object DisplayName -match Catervas).UninstallString");
  check(`Windows's list of apps opens the app's own question (${listed()})`, listed().endsWith('Catervas.exe" --remove'));
  stopApp();
  await sleep(1_500);
  stop = film("film-remove");
  browser = await open("--remove");
  const question = await pageAt(browser, (url) => url.endsWith("/ask.html"));
  await question.getByRole("heading", { name: "Remove Catervas?" }).waitFor();
  await question.screenshot({ path: path.join(shots, "23-remove.png") });
  await question.getByRole("button", { name: "Remove", exact: true }).click();
  if (await until("the app is gone from Windows", 90_000, () => !fs.existsSync(program) && !running())) check("the app is gone from Windows", true);
  stop();
  // The removal deletes the program first and its line in the list a moment later (failed twice on 25 December 2026).
  if (await until("Windows does not list it any more", 30_000, () => listed() === "")) check("Windows does not list it any more", true);
  check("the program is gone from Linux, and the work stays", inside("test -e ~/.local/share/catervas-app && echo there; test -d ~/.catervas && echo work") === "work");
} catch (error) {
  failures.push(error.message.split("\n")[0]);
  console.log(error);
  powershell(`& '${path.resolve("e2e/film.ps1")}' -To '${path.join(shots, "film-stopped")}' -Seconds 1`);
}
printLog();
if (failures.length > 0) {
  console.log(`\n${failures.length} failed:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nEverything passed.");
process.exit(0);
