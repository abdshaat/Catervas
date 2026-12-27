// A walk through the installed app, as a person makes it on the first day: install, open, write the first message,
// approve, and read the answer. It takes a picture and a time at each step.
//
//   node e2e/walk.mjs <installer, app program or package for the Microsoft Store>
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const WINDOWS = process.platform === "win32";
const given = path.resolve(process.argv[2]);
const shots = path.resolve("e2e/shots");
fs.mkdirSync(shots, { recursive: true });
const system = process.env.WALK_LINUX ?? "Ubuntu-24.04";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const times = [];
let began = Date.now();
const mark = (what) => {
  times.push([what, (Date.now() - began) / 1000]);
  console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s  ${what}`);
};
const failures = [];
const check = (what, fine) => {
  console.log(`${fine ? "  ok" : "FAIL"}    ${what}`);
  if (!fine) failures.push(what);
};
/** A command inside Linux, or on this computer where Catervas runs without Linux beside it. */
const inside = (script, user) =>
  (WINDOWS
    ? spawnSync("wsl.exe", ["-d", system, ...(user ? ["-u", user] : []), "--exec", "sh", "-c", script], { encoding: "utf8", env: { ...process.env, WSL_UTF8: "1" } })
    : spawnSync("sh", ["-c", script], { encoding: "utf8" })
  ).stdout.trim();

// The stand-in for the model, beside the person's own programs. It must not be what keeps Linux awake, so it ends
// before that is checked.
const model =
  process.env.WALK_MODEL !== "yes"
    ? null
    : WINDOWS
      ? spawn("wsl.exe", ["-d", system, "-u", "root", "--exec", "sh", "-c", "exec python3 /opt/walk/model.py 2>/opt/walk/model.log"], { stdio: "ignore" })
      : spawn("sh", ["-c", "exec python3 /opt/walk/model.py 2>/opt/walk/model.log"], { stdio: "ignore" });
if (model) await sleep(3000);

// ---- install ----------------------------------------------------------------
let program = given;
if (WINDOWS && given.toLowerCase().endsWith(".exe") && path.basename(given).includes("Setup")) {
  const done = spawnSync(given, ["/S"], { stdio: "inherit" });
  if (done.status !== 0) throw new Error(`The installer ended with ${done.status}.`);
  program = path.join(process.env.LOCALAPPDATA, "Programs", "catervas-desktop", "Catervas.exe");
  if (!fs.existsSync(program)) {
    console.log(fs.readdirSync(path.join(process.env.LOCALAPPDATA, "Programs")));
    program = path.join(process.env.LOCALAPPDATA, "Programs", "Catervas", "Catervas.exe");
  }
  mark("installed");
}
// The package for the Store, which Windows starts by a name and not by a file.
const powershell = (file, arg, env = {}) =>
  spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.resolve("e2e", file), arg], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, ...env } });
let packaged = null;
if (WINDOWS && given.toLowerCase().endsWith(".appx")) {
  const done = powershell("store.ps1", given);
  console.log(done.stdout);
  packaged = done.stdout.trim().split(/\r?\n/).at(-1);
  if (done.status !== 0 || !/^[\w.-]+![\w.]+$/.test(packaged)) throw new Error("The package was not installed.");
  mark(`installed as ${packaged}`);
}
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
/** The app as Windows started it: only its number is known. */
function openPackaged(...words) {
  const done = powershell("activate.ps1", packaged, { APP_WORDS: words.join(" ") });
  const pid = Number(done.stdout.trim());
  if (!pid) throw new Error(`Windows did not start the package. ${done.stdout}`);
  return {
    pid,
    get exitCode() {
      return alive(pid) ? null : 0;
    },
    once: async (_event, done) => {
      while (alive(pid)) await sleep(100);
      done(0);
    },
  };
}

// ---- open ---------------------------------------------------------------------
const debug = 9333;
function openApp(...more) {
  if (packaged) return openPackaged(`--remote-debugging-port=${debug}`, ...more);
  // The app keeps the key of its cookies in the keychain of the Mac. Without Apple's signature, each build counts as the
  // app of another maker, and macOS then asks for the person's password before a newer one may read that key. Nobody
  // answers here, and the app waited (seen on 23 December 2026). A signed app is tried with the real keychain.
  const mock = process.platform === "darwin" && process.env.APPLE_FINAL !== "yes" ? ["--use-mock-keychain"] : [];
  return spawn(program, [`--remote-debugging-port=${debug}`, ...mock, ...more], { stdio: ["ignore", "inherit", "inherit"] });
}
async function browserOf() {
  for (let tries = 0; ; tries++) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${debug}`);
    } catch (error) {
      if (tries > 150) throw error;
      await sleep(100);
    }
  }
}
async function pageAt(browser, matches, limit = 90_000) {
  for (const until = Date.now() + limit; Date.now() < until; await sleep(50)) {
    for (const context of browser.contexts()) for (const page of context.pages()) if (matches(page.url())) return page;
  }
  throw new Error(`No such page. There are: ${browser.contexts().flatMap((context) => context.pages().map((page) => page.url())).join(", ")}`);
}
const dashboardUrl = (url) => /^http:\/\/127\.0\.0\.1:\d+\//.test(url);
const shoot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) }).catch((error) => console.log(`no picture ${name}: ${error.message}`));

const appLog = () => {
  const file = packaged
    ? path.join(process.env.LOCALAPPDATA, "Packages", packaged.split("!")[0], "LocalCache", "Roaming", "Catervas", "logs", "app.log")
    : WINDOWS ? path.join(process.env.APPDATA, "catervas-desktop", "logs", "app.log") : path.join(os.homedir(), process.platform === "darwin" ? "Library/Logs/catervas-desktop/app.log" : ".config/catervas-desktop/logs/app.log");
  return [...new Set([file, file.replaceAll("catervas-desktop", "Catervas")])].filter((each) => fs.existsSync(each)).map((each) => fs.readFileSync(each, "utf8")).join("\n");
};
/** What the app handed to the person's browser, and each time that it came back to the front after a sign-in. */
const handed = () => appLog().split("\n").flatMap((line) => /opened in the browser: (\S+)/.exec(line)?.[1] ?? (line.endsWith("the sign-in is done") ? "back" : []));
const logs = () => {
  console.log("---- app.log");
  console.log(appLog());
  console.log("---- Claude Code's log");
  console.log(inside("grep -iE 'error|fail|certificate|connect|401|403|retry' /tmp/walk-claude.log | grep -v 'Failed to stat' | cut -c1-200 | tail -n 12; echo; tail -n 6 /tmp/walk-claude.log | cut -c1-240"));
  console.log("---- daemon.log");
  console.log(inside("tail -n 60 ~/.catervas/logs/daemon.log"));
};

let app = openApp();
let browser = await browserOf().catch((error) => {
  if (packaged) {
    const said = (command) => spawnSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8" }).stdout.trim();
    const place = path.join(process.env.LOCALAPPDATA, "Packages", packaged.split("!")[0]);
    console.log(`the app is ${app.exitCode === null ? "there" : "gone"}, number ${app.pid}`);
    console.log(said("Get-CimInstance Win32_Process -Filter \"Name='Catervas.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"));
    console.log(said("Get-WinEvent -FilterHashtable @{LogName='Application'; StartTime=(Get-Date).AddMinutes(-3)} -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Catervas' } | Select-Object -First 4 | ForEach-Object { $_.Message }"));
    console.log(said("Get-WinEvent -LogName 'Microsoft-Windows-AppModel-Runtime/Admin' -MaxEvents 12 -ErrorAction SilentlyContinue | ForEach-Object { $_.Message }"));
    console.log(said(`Get-ChildItem -Recurse '${place}' -ErrorAction SilentlyContinue | Select-Object -First 60 | ForEach-Object { $_.FullName.Substring(${place.length}) }`));
    logs();
  }
  throw error;
});
try {
  const setup = await pageAt(browser, (url) => url.startsWith("catervas-app:"), 15_000);
  await setup.waitForSelector("h1");
  mark("the first page shows");
  await shoot(setup, "01-first-page");
  await sleep(1200);
  await shoot(setup, "02-getting-ready");
  check("the first page can reach nothing of Node.js", await setup.evaluate(() => typeof require === "undefined" && typeof process === "undefined"));
} catch (error) {
  console.log(`the first page was gone already: ${error.message.split("\n")[0]}`);
}


try {
  const page = await pageAt(browser, dashboardUrl);
  const problems = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  await page.getByRole("heading", { name: "Welcome to Catervas" }).waitFor({ timeout: 90_000 });
  await page.getByRole("button", { name: "Continue without an account" }).click();
  await page.getByRole("heading", { name: "What should your agent do first?" }).waitFor({ timeout: 60_000 });
  mark("the person can write");
  await sleep(700);
  await shoot(page, "03-start-page");
  // The title bar is not a part of the dashboard's page, so on a Mac the whole screen is taken too.
  if (process.platform === "darwin") spawnSync("screencapture", ["-x", path.join(shots, "03-screen.png")], { timeout: 20_000 });
  check("the dashboard has no way to the app or to Node.js", await page.evaluate(() => typeof window.catervas === "undefined" && typeof require === "undefined"));
  check("the address holds no secret", !page.url().includes("token"));
  check("the window cannot reach the internet", await page.evaluate(() => fetch("https://example.com/", { mode: "no-cors" }).then(() => false, () => true)));
  check("the sign-in cookie is out of the page's reach", await page.evaluate(() => !document.cookie.includes("catervas_session")));

  await page.getByLabel("The first message to your agent").fill("Build a one-page website for my bakery");
  await shoot(page, "04-first-message");
  const pressed = Date.now();
  await page.getByRole("button", { name: "Connect Claude" }).click();
  const link = page.getByRole("link", { name: /Open the (page again|sign-in page)/ });
  await link.waitFor({ timeout: 60_000 });
  mark("the sign-in page opens in the browser");
  await sleep(300);
  await shoot(page, "05-approve");
  const back = new URL(await link.getAttribute("href")).searchParams.get("redirect_uri");
  // The person approves: their browser on Windows goes to the address inside Linux.
  let approved = false;
  for (let tries = 0; tries < 20 && !approved; tries++) {
    approved = await fetch(`${back}?code=yes`).then((answer) => answer.ok, () => false);
    if (!approved) await sleep(250);
  }
  check("the browser comes back to Catervas by itself", approved);
  const said = Date.now();
  mark("approved");
  await page.getByRole("heading", { name: "What should your agent do first?" }).waitFor({ state: "detached", timeout: 60_000 });
  await page.getByText("Build a one-page website for my bakery").first().waitFor({ timeout: 20_000 });
  mark("the chat is open with the message in it");
  await sleep(500);
  const pages = handed();
  check(`one page opened in the browser, and then the app came back (${pages})`, pages.length === 2 && pages[1] === "back");
  await shoot(page, "06-chat");
  if (process.env.WALK_ANSWER !== "no") {
    await page.getByText("This answer came through the whole of Catervas").first().waitFor({ timeout: 120_000 });
    mark("the agent answered");
    console.log(`        from the press on Connect to the sign-in page: ${((said - pressed) / 1000).toFixed(1)} s; from the approval to the answer: ${((Date.now() - said) / 1000).toFixed(1)} s`);
    // Where the seconds after the approval went.
    const events = await page.evaluate(async () => {
      const [agent] = await (await fetch("/api/agents")).json();
      const events = await (await fetch(`/api/agents/${agent.id}/events?after=0&limit=200`)).json();
      return events.map(({ at, ts, time, event }) => [at ?? ts ?? time, event.type]);
    });
    const seen = new Set();
    console.log(`        events: ${events.filter(([, type]) => !seen.has(type) && seen.add(type)).map(([at, type]) => `${type} ${((new Date(at).getTime() - said) / 1000).toFixed(1)}`).join(", ")}`);
    console.log(`        ${inside("head -n 1 /tmp/walk-claude.log | cut -c1-24; ls ~/.catervas/bridges 2>/dev/null; date -u -r ~/.catervas/daemon.json +daemon:%T").replaceAll("\n", "  ")}  approved:${new Date(said).toISOString().slice(11, 19)}`);
    await sleep(800);
    await shoot(page, "07-answer");
  }

  // With WALK_ONLY, the walk goes from the first answer to an update, and other walks try what lies between.
  if (!process.env.WALK_ONLY) {
    console.log(`the page's own errors: ${JSON.stringify([...new Set(problems)].slice(0, 6))}`);

    // ---- a second start -----------------------------------------------------------
    if (WINDOWS) spawnSync("taskkill", ["/PID", String(app.pid), "/T", "/F"]);
    else app.kill("SIGKILL");
    await browser.close().catch(() => undefined);
    await sleep(1500);
    began = Date.now();
    app = openApp();
    browser = await browserOf();
    const again = await pageAt(browser, dashboardUrl);
    await again.getByText("Build a one-page website for my bakery").first().waitFor({ timeout: 60_000 });
    mark("second start: the dashboard shows the same work");
    await sleep(600);
    await shoot(again, "08-second-start");
    const listening = inside("if command -v ss >/dev/null; then ss -ltnH | awk '{print $4}'; else netstat -anp tcp | awk '/LISTEN/ {print $4}' | sed 's/\\.\\([0-9]*\\)$/:\\1/'; fi");
    check("Catervas listens only on this computer", !/(0\.0\.0\.0|\*|\[::\]):47\d\d/.test(listening) && /127\.0\.0\.1:47\d\d/.test(listening));
    check("one Catervas runs", inside("ps -eo args | grep -c '[d]aemon/dist/main.js'") === "1");
    check("no command line holds the secret", inside(`t=$(sed -n 's/.*"token":"\\([a-f0-9]*\\)".*/\\1/p' ~/.catervas/auth.json); ps -eo args | grep -v grep | grep -c "$t" || true`) === "0");

    // ---- what Linux and Windows do beside the app --------------------------------------
    if (WINDOWS) {
      const wsl = (...args) => spawnSync("wsl.exe", args, { encoding: "utf8", env: { ...process.env, WSL_UTF8: "1" } }).stdout;
      // Nothing but the app holds Linux now. Without a connection, Windows stops it after 15 seconds.
      if (model) inside("pkill -f /opt/walk/model.py", "root");
      model?.kill();
      await sleep(40_000);
      check("the app keeps Linux awake", wsl("--list", "--running").includes(system));

      began = Date.now();
      wsl("--terminate", system);
      await sleep(300);
      await again.getByText("Lost the connection").first().waitFor({ timeout: 8_000 }).then(() => shoot(again, "09-linux-stopped"), () => console.log("        the page noticed nothing"));
      let back = false;
      for (let tries = 0; tries < 120 && !back; tries++) {
        back = await again.evaluate(() => fetch("/api/agents").then((answer) => answer.ok, () => false)).catch(() => false);
        if (!back) await sleep(250);
      }
      check("the app starts Catervas again after Linux was stopped", back);
      mark("Catervas is back after Linux was stopped");
      await sleep(1_500);
      check("the page says no more that it lost Catervas", (await again.getByText("Lost the connection").count()) === 0);
      await shoot(again, "10-back-again");
    }

    if (packaged) {
      // What the package adds to Windows: a start with Windows that is off until the person switches it on.
      const said = spawnSync("powershell.exe", ["-NoProfile", "-Command", `$name = '${packaged.split("!")[0]}'; $root = "HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\$name\\CatervasStart"; if (Test-Path $root) { (Get-ItemProperty $root).State } else { 'not there' }`], { encoding: "utf8" }).stdout.trim();
      check(`the start with Windows is off at first (${said})`, said !== "2" && said !== "4");
      check("the dashboard knows that the app came from the Store", (await again.evaluate(() => navigator.userAgent)).includes("CatervasStore"));
    }

    // ---- the window closes, and the app goes on ---------------------------------------------
    const hidden = () => again.evaluate(() => document.visibilityState).catch(() => "gone");
    // On Windows as the person does it, with the cross of the window. A Mac asks for a permission before a program may
    // press one, so there the page closes itself.
    if (WINDOWS) spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${app.pid}).CloseMainWindow()`]);
    else await (await pageAt(browser, (url) => url.startsWith("catervas-app:"))).evaluate(() => window.close());
    await sleep(1_200);
    check("the app goes on when its window closes", app.exitCode === null && inside("ps -eo args | grep -c '[d]aemon/dist/main.js'") === "1");
    console.log(`        the page is ${await hidden()}`);
    const second = openApp();
    const ended = await Promise.race([new Promise((resolve) => second.once("exit", () => resolve(true))), sleep(15_000).then(() => false)]);
    check("a second start only shows the window that is there", ended === true);
    await sleep(1_000);
    const window = (await hidden()) === "gone" ? await pageAt(browser, dashboardUrl, 15_000) : again;
    await window.getByText("Build a one-page website for my bakery").first().waitFor({ timeout: 15_000 });
    check("the window shows again", (await window.evaluate(() => document.visibilityState)) === "visible");
    await shoot(window, "11-opened-again");
  }

  // ---- Catervas is updated, and the app follows by itself ------------------------------------------
  if (process.env.WALK_ONLY === "follow") {
    // The person's own Catervas, as a copy of the repository, on the data from above. It belongs to the person and not
    // to the app, so the app only opens it.
    const own = "$HOME/own-catervas";
    const daemon = () => JSON.parse(inside("cat ~/.catervas/daemon.json"));
    spawnSync("taskkill", ["/PID", String(app.pid), "/T", "/F"]);
    await browser.close().catch(() => undefined);
    inside(`~/.local/share/catervas-app/*/bin/catervas stop; cp -r ~/.local/share/catervas-app/* ${own} && mkdir -p ${own}/app/.git ${own}/app/scripts && touch ${own}/app/scripts/build.sh && sed -i 's/"ready": true/"ready": false/' ${own}/app/package.json`);
    console.log(inside(`${own}/bin/catervas start --no-open 2>&1 | grep -v code=`));
    const before = daemon();
    check(`a Catervas of the person's own runs (${before.kind} ${before.version})`, before.kind === "clone" && before.version !== "99.0.0");

    // GitHub's answers, with the next installer. The walk must not wait for a program while the app downloads it.
    const next = path.resolve(process.env.WALK_NEXT);
    const asked = [];
    const releases = http.createServer((request, response) => {
      asked.push(request.url);
      const here = `http://127.0.0.1:${releases.address().port}`;
      if (request.url === "/file") return void fs.createReadStream(next).pipe(response);
      if (request.url !== "/tags/v99.0.0") return void response.writeHead(404).end("{}");
      const digest = `sha256:${createHash("sha256").update(fs.readFileSync(next)).digest("hex")}`;
      response.end(JSON.stringify({ tag_name: "v99.0.0", assets: [{ name: "Catervas-Setup-99.0.0.exe", size: fs.statSync(next).size, digest, browser_download_url: `${here}/file` }] }));
    });
    await new Promise((resolve) => releases.listen(0, "127.0.0.1", resolve));
    process.env.CATERVAS_DESKTOP_RELEASES = `http://127.0.0.1:${releases.address().port}`;
    const versionOfApp = () => spawnSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Item '${program}' -ErrorAction SilentlyContinue).VersionInfo.ProductVersion`], { encoding: "utf8" }).stdout.trim();
    const running = () => spawnSync("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process Catervas -ErrorAction SilentlyContinue).Count"], { encoding: "utf8" }).stdout.trim() !== "0";

    // Each terminal window of Windows 11 has one of these.
    const terminals = () => spawnSync("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process OpenConsole -ErrorAction SilentlyContinue).Count"], { encoding: "utf8" }).stdout.trim();

    app = openApp();
    browser = await browserOf();
    const page = await pageAt(browser, dashboardUrl);
    await page.getByText("Build a one-page website for my bakery").first().waitFor({ timeout: 60_000 });
    await sleep(8_000);
    const old = versionOfApp();
    const open = terminals();
    check(`the app stays as it is while Catervas has the same version (${old})`, asked.length === 0 && old.startsWith(before.version));
    await shoot(page, "20-before-the-update");

    // What the Update button does with the running Catervas: stop it, change its files, start it. The app stays open,
    // and from here on nobody touches it.
    const film = path.join(shots, "film-follow");
    spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.resolve("e2e/film.ps1"), "-To", film, "-Every", "500", "-Seconds", "240"], { stdio: "ignore" });
    began = Date.now();
    inside(`${own}/bin/catervas stop; sed -i 's/"version": "[^"]*"/"version": "99.0.0"/' ${own}/app/package.json; ${own}/bin/catervas start --no-open >/dev/null 2>&1`);
    const updated = daemon();
    check(`Catervas is updated (${before.version}, then ${updated.version})`, updated.version === "99.0.0" && updated.pid !== before.pid);
    mark("Catervas is updated, and the app is still open");
    const log = appLog().length;
    let followed = false;
    for (const until = Date.now() + 150_000; Date.now() < until && !followed; await sleep(2_000)) followed = /Catervas 99\.0\.0 with 99\.0\.0[^]*dashboard shown/.test(appLog().slice(log));
    check(`the app followed by itself and shows the dashboard (${old}, then ${versionOfApp()})`, followed && versionOfApp().startsWith("99.0.0") && running());
    mark("the wait for the app ended");
    check(`no terminal window opened (${open}, then ${terminals()})`, terminals() === open);
    // Longer than Windows leaves Linux awake without a connection.
    await sleep(20_000);
    fs.writeFileSync(path.join(film, "stop"), "");
    check("the same Catervas went on all the time", daemon().pid === updated.pid && inside("ps -eo args | grep -c '[d]aemon/dist/main.js'") === "1");
    check("the app loaded the installer one time", asked.filter((each) => each === "/file").length === 1);
    const kept = ["Catervas", "catervas-desktop"].map((name) => path.join(process.env.APPDATA, name, "updates")).filter((each) => fs.existsSync(each)).flatMap((each) => fs.readdirSync(each));
    check(`nothing of the download stays (${kept})`, kept.length === 0);

    // Only a start with this word lets the walk look at the page.
    spawnSync("taskkill", ["/F", "/T", "/IM", "Catervas.exe"], { stdio: "ignore" });
    await browser.close().catch(() => undefined);
    await sleep(1_500);
    app = openApp();
    browser = await browserOf();
    const after = await pageAt(browser, dashboardUrl);
    await after.getByText("Build a one-page website for my bakery").first().waitFor({ timeout: 60_000 });
    check(`the new app shows the same work (${await after.evaluate(() => /CatervasDesktop\/\S+/.exec(navigator.userAgent)?.[0])})`, (await after.evaluate(() => navigator.userAgent)).includes("CatervasDesktop/99.0.0"));
    await sleep(600);
    await shoot(after, "21-after-the-update");
    releases.close();
  }

  // ---- the next version of the app ---------------------------------------------------------
  if (process.env.WALK_NEXT && process.env.WALK_ONLY !== "follow") {
    if (!WINDOWS) {
      const deadline = Date.now() + 180_000;
      while (!fs.existsSync(process.env.WALK_NEXT)) {
        if (Date.now() > deadline) throw new Error(`The next app did not appear at ${process.env.WALK_NEXT}.`);
        await sleep(250);
      }
    }
    const versionInside = () => inside(`sed -n 's/.*"version":"\\([^"]*\\)".*/\\1/p' ~/.catervas/daemon.json`);
    const before = versionInside();
    began = Date.now();
    if (WINDOWS) {
      // The person runs the newer installer while the app is open. It closes the app by itself.
      const done = spawnSync(path.resolve(process.env.WALK_NEXT), ["/S"], { stdio: "inherit" });
      check("the newer installer ends well over the older app", done.status === 0);
    } else {
      app.kill("SIGKILL");
      program = path.resolve(process.env.WALK_NEXT);
    }
    await browser.close().catch(() => undefined);
    await sleep(2_000);
    check("the older app is closed", app.exitCode !== null || app.signalCode !== null);
    app = openApp();
    browser = await browserOf();
    const newer = await pageAt(browser, dashboardUrl, 180_000);
    await newer.getByText("Build a one-page website for my bakery").first().waitFor({ timeout: 60_000 });
    mark("the newer app shows the same work");
    check(`the newer Catervas runs (${before}, then ${versionInside()})`, versionInside() === "99.0.0" && before !== "99.0.0");
    check("the agent's answer is still there", process.env.WALK_ANSWER === "no" || (await newer.evaluate(async () => {
      const [agent] = await (await fetch("/api/agents")).json();
      return (await fetch(`/api/agents/${agent.id}/events?after=0&limit=500`)).text();
    })).includes("This answer came through"));
    check("one Catervas runs after the update", inside("ps -eo args | grep -c '[d]aemon/dist/main.js'") === "1");
    // The next app has the same layout of the data, so nothing is copied, and never the folders of the agents.
    check("the update made no copy that it does not need", inside("ls -d ~/.catervas/catervas.db.before-update ~/.catervas/backups/* 2>/dev/null") === "");
    await shoot(newer, "12-newer-app");
  }
} catch (error) {
  failures.push(error.message.split("\n")[0]);
  console.log(error);
  for (const context of browser.contexts()) for (const [index, page] of context.pages().entries()) await shoot(page, `99-stopped-${index}`);
} finally {
  logs();
  await browser.close().catch(() => undefined);
  if (WINDOWS) spawnSync("taskkill", ["/PID", String(app.pid), "/T", "/F"]);
  else app.kill("SIGKILL");
  model?.kill();
}
fs.writeFileSync(path.join(shots, "times.json"), JSON.stringify(times, null, 2));
if (failures.length > 0) {
  console.log(`\n${failures.length} failed:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nEverything passed.");
process.exit(0);
