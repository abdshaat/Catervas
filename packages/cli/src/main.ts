#!/usr/bin/env node
/**
 * The `catervas` command. It only starts and stops the daemon and reports on it;
 * everything else is done in the dashboard.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readAgentTextIfSafe } from "@catervas/core/agent-files";
import { catervasHome, daemonPaths, setting } from "@catervas/core/paths";
import type { DaemonInfo, ExportManifest, Finding } from "@catervas/daemon";
import {
  Autostart,
  bootId,
  bringBack,
  codeMark,
  copyBeforeUpdate,
  createBackup,
  listBackups,
  restoreBackup,
  roomForUpdate,
  unprovenUpdate,
  fetchLatestRelease,
  ownCommand,
  ownInstall,
  DEFAULT_PORT,
  updateLine,
  updateLog,
  updateUnderWay,
  writeUpdateRun,
  type BackupInfo,
  type UpdateNews,
  type UpdateRun,
} from "@catervas/daemon/command-parts";
import { commandLineOf, desktop, stillCatervas } from "./desktop.js";
import { runsOldCode } from "./outdated.js";
import { freeRoom, startProblem } from "./start-problem.js";
import { update } from "./update.js";

const paths = daemonPaths(catervasHome());
const daemonEntry = fileURLToPath(import.meta.resolve("@catervas/daemon/main"));
/** A command of Catervas as the person types it here. A copy of the repository has no `catervas` command. */
const own = (args: string) => ownCommand(ownInstall(), args);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The process that was found to be Catervas, so that this is asked once for each. */
let checked: number | null = null;

/**
 * What the running Catervas wrote about itself, or null when none runs. After a crash the file is still there, and its
 * number and its port can belong to other programs by now. They must get neither the secret nor a signal to stop.
 */
function readInfo(): DaemonInfo | null {
  try {
    const info = JSON.parse(fs.readFileSync(paths.info, "utf8")) as DaemonInfo;
    process.kill(info.pid, 0);
    if (checked !== info.pid) {
      if (!stillCatervas(info, commandLineOf(info.pid), Date.now() - os.uptime() * 1_000, bootId())) return null;
      checked = info.pid;
    }
    return info;
  } catch {
    return null;
  }
}

async function healthy(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    return response.ok;
  } catch {
    return false;
  }
}

function token(): string {
  return (JSON.parse(fs.readFileSync(paths.auth, "utf8")) as { token: string }).token;
}

/** The dashboard's address, carrying a code that lets one browser in. It works once and for ten minutes. */
async function dashboardLink(port: number): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${port}/api/auth/code`, { method: "POST", headers: { authorization: `Bearer ${token()}` } });
  if (!response.ok) throw new Error(`Catervas gave no link for the dashboard (${response.status}). Stop Catervas with ${own("stop")} and start it again.`);
  return `http://127.0.0.1:${port}/#code=${((await response.json()) as { code: string }).code}`;
}

function openInBrowser(link: string): void {
  try {
    if (process.platform === "darwin") {
      // Every user of a Mac can read the command line of a program, so the link goes to it another way.
      const opener = spawn("osascript", ["-"], { detached: true, stdio: ["pipe", "ignore", "ignore"] }).on("error", () => undefined);
      opener.stdin.on("error", () => undefined).end(`open location "${link}"\n`);
      opener.unref();
      return;
    }
    spawn("xdg-open", [link], { detached: true, stdio: "ignore" })
      .on("error", () => undefined)
      .unref();
  } catch {
    // No browser to open here. The printed link still works.
  }
}

async function announce(port: number, open: boolean): Promise<void> {
  // The link lets a browser in, and the update that the dashboard started prints into a log.
  if (!process.stdout.isTTY && updateUnderWay(paths.home)) return;
  console.log(`Open the dashboard: ${await dashboardLink(port)}`);
  console.log("This link works once, in the next 10 minutes. For a new link, run this command again.");
  // The browser that opens now gets a link of its own, so that the printed one still works in another browser.
  if (open) openInBrowser(await dashboardLink(port));
}

/** Say that a newer release exists, when the running Catervas learned of one. It asks nobody but Catervas itself. */
async function sayUpdate(port: number): Promise<void> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/update`, { headers: { authorization: `Bearer ${token()}` } });
    if (!response.ok) return;
    const line = updateLine((await response.json()) as UpdateNews);
    if (line) console.log(`\n${line}`);
  } catch {
    // Nothing is known about updates. That is no reason to trouble the person.
  }
}

/**
 * Start Catervas. `orStop` ends one that does not answer in time, so that an update can go back to the version before.
 * `atSignIn` is the start with the computer: nobody reads it, so it prints no link into the system's log.
 */
async function start(foreground: boolean, open: boolean, orStop = false, atSignIn = false): Promise<void> {
  let running = readInfo();
  if (running && runsOldCode(running, commandLineOf(running.pid), daemonEntry, codeMark()) && (await healthy(running.port))) {
    // scripts/start.sh built this folder again. The dashboard is new from that moment, so the service must be too.
    console.log("Catervas runs with the code from before this build. It starts again now, to use the new code.");
    if (!(await stop(60))) return;
    running = null;
  }
  if (running) {
    if (await healthy(running.port)) {
      console.log("Catervas is already running.");
      if (!atSignIn) await announce(running.port, open);
      await sayUpdate(running.port);
      return;
    }
    // The process is there but does not answer, for example because it was told to stop
    // and has not finished. Starting a second one beside it would only add to the trouble.
    console.error(
      `Catervas is running as process ${running.pid} but does not answer on port ${running.port}. ` +
        `Stop it, then start it again. If it still does not stop, end process ${running.pid}. This command stops it:\n\n  ${own("stop")}`,
    );
    process.exitCode = 1;
    return;
  }
  if (foreground) {
    await import(daemonEntry);
    return;
  }
  const logFile = path.join(paths.logs, "daemon.log");
  const failed = (output: string) => {
    const place = { home: paths.home, log: logFile, port: Number(setting("PORT") || DEFAULT_PORT), start: own("start"), catervas: own };
    console.error(startProblem(output, place, freeRoom(paths.home)).join("\n"));
    process.exitCode = 1;
  };
  let log: number;
  try {
    fs.mkdirSync(paths.logs, { recursive: true, mode: 0o700 });
    log = fs.openSync(logFile, "a");
  } catch (error) {
    failed(String(error));
    return;
  }
  // The log keeps the errors of earlier starts. Only what this start adds can say why it failed.
  const before = fs.fstatSync(log).size;
  const child = spawn(process.execPath, [daemonEntry], {
    detached: true,
    stdio: ["ignore", log, log],
  });
  child.unref();
  let ended = false;
  child.once("exit", () => (ended = true));
  // A start can take longer than usual, such as after an update that changes the database, or when the database is
  // written anew to give room back to the disk. As long as Catervas works on it, it did not fail. The first start of a
  // new version has more time, because a change of much data that is cut off in the middle helps nobody.
  for (let attempt = 0; attempt < (unprovenUpdate(paths.home) ? 18_000 : 1_800) && !ended; attempt++) {
    if (attempt === 100) console.log("Catervas still prepares its data. This start takes a little longer.");
    const info = readInfo();
    if (info && (await healthy(info.port))) {
      console.log("Catervas is running.");
      if (!atSignIn) await announce(info.port, open);
      await sayUpdate(info.port);
      return;
    }
    await sleep(100);
  }
  if (orStop && !ended) {
    child.kill("SIGTERM");
    for (let attempt = 0; attempt < 100 && !ended; attempt++) await sleep(100);
    if (!ended) child.kill("SIGKILL");
    while (!ended) await sleep(100);
  }
  failed(fs.readFileSync(logFile).subarray(before).toString("utf8"));
  const updating = unprovenUpdate(paths.home);
  // The update command brings the data back itself. This is for a new version that came in another way, as with git.
  if (updating && !orStop && copyBeforeUpdate(paths.home)) {
    console.error(
      `\nThis was the first start of Catervas ${updating.to} with your data. The data from before it is kept. ` +
        `To put it back, before you start the earlier version again, run:\n\n  ${own("restore before-update")}`,
    );
  }
}

/** Wait until the Catervas that just started counts as good, which it says itself after it worked for a moment. */
async function proven(): Promise<boolean> {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (!readInfo()) return false;
    if (!unprovenUpdate(paths.home)) return true;
    await sleep(100);
  }
  return false;
}

/** End a Catervas that does not work, without the time it has to close in the usual way, and put the data back. */
async function returnData(): Promise<void> {
  const info = readInfo();
  if (info) process.kill(info.pid, "SIGKILL");
  for (let attempt = 0; attempt < 100 && readInfo(); attempt++) await sleep(50);
  // False where the new version ended before it opened the data, which is then as it was.
  bringBack(paths.home);
}

/** How many agents run, or null when Catervas does not say. */
async function agentsAtWork(port: number): Promise<number | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/agents`, { headers: { authorization: `Bearer ${token()}` }, signal: AbortSignal.timeout(2_000) });
    return ((await response.json()) as { state: string }[]).filter((agent) => agent.state === "running").length;
  } catch {
    return null;
  }
}

/**
 * For scripts/stop.sh, which stops the agents before the service. It asks through `readInfo`, because after a crash
 * another program can have the port, and the script used to hand that program the secret of the dashboard.
 * Each stopped agent is a line on the standard output, and nothing else is.
 */
async function stopAgents(): Promise<void> {
  const info = readInfo();
  if (!info) return;
  try {
    const headers = { authorization: `Bearer ${token()}` };
    const base = `http://127.0.0.1:${info.port}/api/agents`;
    for (const agent of (await (await fetch(base, { headers })).json()) as { id: string; name: string; state: string }[]) {
      if (agent.state !== "running") continue;
      // "closing": work that breaks off now waits under Needs you after the next start.
      const answer = await fetch(`${base}/${agent.id}/stop`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ closing: true }) });
      if (answer.ok) console.log(`  stopped ${agent.name}`);
      else console.error(`  could not stop ${agent.name}`);
    }
  } catch {
    console.error("  Catervas did not answer, so no agent was asked to stop.");
  }
}

/** Stop Catervas, and say whether it is stopped at the end. */
async function stop(seconds = 10): Promise<boolean> {
  const info = readInfo();
  if (!info) {
    console.log("Catervas is not running.");
    return true;
  }
  const working = await agentsAtWork(info.port);
  process.kill(info.pid, "SIGTERM");
  for (let attempt = 0; attempt < seconds * 10 && readInfo(); attempt++) await sleep(100);
  if (readInfo()) {
    console.error(`Catervas did not stop within ${seconds} seconds. It is still running as process ${info.pid}.`);
    process.exitCode = 1;
    return false;
  }
  // scripts/stop.sh stops the agents first, and then nothing is left that keeps running.
  console.log(working === 0 ? "Catervas has stopped." : "Catervas has stopped. Agents that were running keep running.");
  return true;
}

async function status(): Promise<void> {
  const info = readInfo();
  if (!info || !(await healthy(info.port))) {
    console.log("Catervas is not running.");
    return;
  }
  console.log(`Catervas is running at http://127.0.0.1:${info.port}`);
  const response = await fetch(`http://127.0.0.1:${info.port}/api/agents`, {
    headers: { authorization: `Bearer ${token()}` },
  });
  const agents = (await response.json()) as { name: string; state: string; activity: string }[];
  if (agents.length === 0) console.log("No agents yet.");
  for (const agent of agents) {
    const detail = agent.state === "running" ? `running, ${agent.activity}` : agent.state;
    console.log(`  ${agent.name}: ${detail}`);
  }
  await sayUpdate(info.port);
}

/** Look over the setup and say, in plain words, what is fine and what is not. */
async function doctor(): Promise<void> {
  const info = readInfo();
  if (!info || !(await healthy(info.port))) {
    const major = Number(process.versions.node.split(".")[0]);
    console.log(
      major >= 22
        ? `✓ Node.js ${process.versions.node} is new enough.`
        : `✗ Node.js ${process.versions.node} is too old. Catervas needs version 22 or newer.`,
    );
    console.log("✗ Catervas is not running, so the rest could not be checked. Start it with: " + own("start"));
    process.exitCode = 1;
    return;
  }
  console.log("✓ Catervas is running.");
  const response = await fetch(`http://127.0.0.1:${info.port}/api/doctor`, {
    headers: { authorization: `Bearer ${token()}` },
  });
  const findings = (await response.json()) as Finding[];
  const mark = { ok: "✓", problem: "✗", todo: "→", note: "·" } as const;
  for (const finding of findings) console.log(`${mark[finding.level]} ${finding.text}`);
  const problems = findings.filter((finding) => finding.level === "problem").length;
  const todo = findings.filter((finding) => finding.level === "todo").length;
  const fixes = problems === 0 ? (todo === 0 ? "Nothing needs fixing." : "Catervas works.") : `${problems} thing${problems === 1 ? "" : "s"} need${problems === 1 ? "s" : ""} fixing, marked ✗ above.`;
  console.log(`\n${fixes}${todo === 0 ? "" : ` ${todo} thing${todo === 1 ? " is" : "s are"} left to do, marked → above.`}`);
  if (problems > 0) process.exitCode = 1;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function describe(backup: BackupInfo): string {
  return `${backup.name}  (${backup.bytes === null ? "size not known" : megabytes(backup.bytes)})`;
}

async function backup(): Promise<void> {
  if (!fs.existsSync(paths.db)) {
    console.log("There is nothing to back up yet. Catervas has not been started on this machine.");
    return;
  }
  // One line that changes in place. Written to a file or to another program, it would only fill it.
  let said = "";
  const say = (words: string) => {
    if (!process.stdout.isTTY || words === said) return;
    process.stdout.write(`\r\x1b[2K${words}`);
    said = words;
  };
  let made: BackupInfo;
  try {
    made = await createBackup(paths.home, undefined, {
      onProgress: ({ stage, done }) =>
        say(
          stage === "counting"
            ? "Counting the files…"
            : `[${"#".repeat(Math.floor(done * 30)).padEnd(30)}] ${Math.min(99, Math.floor(done * 100))}%`,
        ),
    });
  } catch (error) {
    say("");
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }
  say("");
  console.log(`Backup made: ${describe(made)}`);
  if (made.unread > 0) console.log(`Catervas could not read ${made.unread === 1 ? "1 file" : `${made.unread} files`}, so the backup does not hold ${made.unread === 1 ? "it" : "them"}.`);
  console.log("It holds your agents, conversations, keys and sign-ins. Project folders are not included.");
}

function backups(): void {
  const found = listBackups(paths.home);
  if (found.length === 0) console.log(`There are no backups yet. Make one with: ${own("backup")}`);
  for (const entry of found) console.log(describe(entry));
}

/** How many agents are running right now, judged by their supervisors being alive. */
function agentsRunning(): number {
  const agents = path.join(paths.home, "agents");
  let running = 0;
  try {
    for (const agentId of fs.readdirSync(agents)) {
      try {
        const pids = JSON.parse(
          // An agent in a container can put anything in this folder.
          readAgentTextIfSafe(path.join(agents, agentId, "run"), "runner.pid") ?? "",
        ) as { runnerPid: number };
        process.kill(pids.runnerPid, 0);
        running++;
      } catch {
        // No supervisor for this agent, or it is no longer alive.
      }
    }
  } catch {
    // No agents yet.
  }
  return running;
}

function restore(name: string | undefined): void {
  if (!name) {
    console.log(`Say which backup to put back, for example: ${own("restore 20261110-0712")}`);
    backups();
    process.exitCode = 1;
    return;
  }
  if (readInfo()) {
    console.log(`Catervas is running. Stop it first with: ${own("stop")}`);
    process.exitCode = 1;
    return;
  }
  // The copy from before an update. Agents may run on, because it holds nothing of their folders.
  if (name === "before-update") {
    if (bringBack(paths.home)) console.log(`Your data from before the update has been put back. Start Catervas with: ${own("start")}`);
    else {
      console.log("There is nothing to put back: the last update worked, or it did not change your data.");
      process.exitCode = 1;
    }
    return;
  }
  if (agentsRunning() > 0) {
    console.log(
      "Some agents are still running, and restoring would replace files they have open. " +
        "Start Catervas, stop those agents in the dashboard, stop Catervas again, then restore.",
    );
    process.exitCode = 1;
    return;
  }
  try {
    restoreBackup(paths.home, name);
    console.log(`Backup ${name} has been put back. Start Catervas with: ${own("start")}`);
  } catch (error) {
    console.log((error as Error).message);
    process.exitCode = 1;
  }
}

/**
 * Open a locked workspace export that was copied from the company's storage into a folder on this computer, with
 * its passphrase, read from the CATERVAS_EXPORT_PASSPHRASE setting so that it never shows in the list of commands.
 * The opened files are written beside it, in a folder of the same name ending in "-opened".
 */
async function unlock(folder: string | undefined): Promise<void> {
  const passphrase = process.env.CATERVAS_EXPORT_PASSPHRASE;
  if (!folder || !passphrase) {
    console.log(`Copy the export's folder from your storage, then run these two commands:\n\n  export CATERVAS_EXPORT_PASSPHRASE="your passphrase"\n  ${own("unlock-export <folder>")}`);
    process.exitCode = 1;
    return;
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, "manifest.json"), "utf8")) as ExportManifest;
    const files = new Map<string, Uint8Array>();
    // The one command that needs the service itself, and a rare one.
    const { unlockExport } = await import("@catervas/daemon");
    for (const entry of manifest.files) files.set(entry.path, fs.readFileSync(path.join(folder, entry.path)));
    const opened = unlockExport(files, manifest, passphrase);
    const out = `${folder.replace(/(?<![\\/])[\\/]+$/, "")}-opened`;
    const renamed: string[] = [];
    for (const [name, bytes] of opened) {
      // Exports from before 25 December 2026 can hold a page named "..", which leads to another folder. It gets another
      // name, so that the rest of the export still opens.
      let inside = name.split(/[\\/]/).map((part) => (/^\.*$/.test(part) ? "_".repeat(Math.max(1, part.length)) : part)).join("/");
      if (inside !== name) {
        for (let count = 2; opened.has(inside) || renamed.includes(inside); count++) inside = inside.replace(/( \(\d+\))?(\.[^./]*)?$/, (_all, _count, ending) => ` (${count})${ending ?? ""}`);
        renamed.push(inside);
      }
      const target = path.join(out, inside);
      if (!path.resolve(target).startsWith(path.resolve(out) + path.sep)) throw new Error(`The export names a file outside its folder: ${name}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
    }
    console.log(`Opened ${opened.size} files into ${out}`);
    if (renamed.length > 0) console.log(`These files got another name, because their own led out of the folder: ${renamed.join(", ")}`);
  } catch (error) {
    console.log((error as Error).message);
    process.exitCode = 1;
  }
}

/** Say or change whether Catervas starts when the person signs in to this computer. */
async function autostart(word: string | undefined): Promise<void> {
  if (word !== "on" && word !== "off" && word !== "status") {
    console.log(`Use: ${own("autostart on|off|status")}`);
    process.exitCode = 1;
    return;
  }
  const here = new Autostart({ home: paths.home, port: readInfo()?.port });
  try {
    const view = word === "status" ? await here.view() : await here.set(word === "on");
    console.log(view.on ? "Catervas starts when you sign in to this computer." : "Catervas does not start with this computer.");
    if (view.why ?? view.note) console.log(view.why ?? view.note);
  } catch (error) {
    console.log((error as Error).message);
    process.exitCode = 1;
  }
}

/** Install the newest release, one update at a time, and keep how far it is for the dashboard. */
async function updateOnce(): Promise<boolean> {
  const other = updateUnderWay(paths.home);
  if (other && other.pid !== process.pid) {
    console.log(`Catervas is updated to ${other.version} already. What it does is in ${updateLog(paths.home)}`);
    return false;
  }
  const install = ownInstall();
  let run: UpdateRun | null = other;
  let last = "";
  const keep = (next: Partial<UpdateRun>) => {
    run = { version: install?.version ?? "", from: install?.version ?? "", pid: process.pid, startedAt: Date.now(), phase: "checking", ...run, ...next };
    try {
      writeUpdateRun(paths.home, run);
    } catch {
      // The folder is not there yet, or cannot be written to. The update goes on without the dashboard's line.
    }
  };
  // The dashboard's program ends with a word in every case, or its line would say that the update runs.
  try {
    const fine = await update({
      install,
      latest: async () => {
        const release = await fetchLatestRelease();
        if (release) keep({ version: release.version });
        return release;
      },
      running: () => readInfo() !== null,
      // Catervas can need longer than usual to finish what it does. Once it was told to stop, it does stop.
      stop: () => stop(60),
      say: (line) => {
        last = line.trim();
        console.log(line);
      },
      onPhase: (phase) => keep({ phase }),
      room: () => roomForUpdate(paths.home),
      proven,
      returnData,
      self: process.argv[1]!,
    });
    if (fine) keep({ phase: "done" });
    else keep({ phase: "failed", words: last });
    return fine;
  } catch (error) {
    keep({ phase: "failed", words: `The update stopped before it was finished: ${(error as Error).message}` });
    throw error;
  }
}

/** Every command, as the person types it here. A copy of the repository has scripts, and no `catervas` command. */
function commandList(): string {
  const install = ownInstall();
  const clone = install?.kind === "clone";
  const typed = (name: string) => (!clone ? `catervas ${name}` : name === "start" || name === "update" ? `scripts/${name}.sh` : `scripts/catervas.sh ${name}`);
  const commands: [string, string][] = [
    [typed("start"), "Start Catervas and open the dashboard"],
    [typed("open"), "Open the dashboard again"],
    [typed("status"), "Say whether Catervas is running, and list the agents"],
    [typed("autostart on|off|status"), "Start Catervas when you sign in to this computer"],
    ...(clone ? [["scripts/stop.sh", "Stop Catervas and every agent"] as [string, string]] : []),
    [typed("stop"), "Stop Catervas. Agents that are running keep running"],
    [typed("doctor"), "Check the setup and say what needs fixing"],
    [typed("update"), "Install the newest release, and show what is new in it"],
    [typed("backup"), "Make a backup"],
    [typed("backups"), "List the backups"],
    [typed("restore <name>"), "Put a backup back (Catervas must be stopped)"],
    [typed("unlock-export <folder>"), "Open a workspace export locked with a passphrase"],
  ];
  const width = Math.max(...commands.map(([words]) => words.length)) + 3;
  return [...(clone ? [`Run these in the folder ${install.root}`, ""] : []), ...commands.map(([words, does]) => words.padEnd(width) + does)].join("\n");
}

const [command, ...flags] = process.argv.slice(2);
switch (command) {
  case "start":
    await start(flags.includes("--foreground"), !flags.includes("--no-open"), flags.includes("--or-stop"), flags.includes("--at-sign-in"));
    break;
  case "open": {
    const info = readInfo();
    if (info) await announce(info.port, !flags.includes("--no-open"));
    else console.log(`Catervas is not running. Start it with: ${own("start")}`);
    break;
  }
  case "stop":
    await stop();
    break;
  // For scripts/stop.sh only.
  case "stop-agents":
    await stopAgents();
    break;
  case "autostart":
    await autostart(flags[0]);
    break;
  case "status":
    await status();
    break;
  // For the desktop app only, which speaks to it over its standard input and output.
  case "desktop":
    await desktop({ paths, daemonEntry });
    break;
  case "doctor":
    await doctor();
    break;
  case "backup":
    await backup();
    break;
  case "backups":
    backups();
    break;
  case "restore":
    restore(flags[0]);
    break;
  case "unlock-export":
    await unlock(flags[0]);
    break;
  case "update": {
    if (!(await updateOnce())) process.exitCode = 1;
    break;
  }
  default:
    console.log(commandList());
    process.exitCode = command === undefined ? 0 : 1;
}
