/**
 * "Start with this computer" with the real service manager of this computer: systemd on Linux, launchd on a Mac. It
 * switches it on with the command, lets the system run the file that Catervas made, stops that job again and switches
 * it off. Only for the computers of GitHub Actions, which are thrown away: it starts and stops Catervas.
 * Catervas must be built and stopped.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

if (process.env.GITHUB_ACTIONS !== "true") {
  console.error("This check changes what starts with the computer, so it runs only on GitHub Actions.");
  process.exit(1);
}

const mac = process.platform === "darwin";
const home = path.join(os.homedir(), ".catervas");
const file = mac ? path.join(os.homedir(), "Library", "LaunchAgents", "com.catervas.start.plist") : path.join(os.homedir(), ".config", "systemd", "user", "catervas.service");
const run = (program, ...args) => execFileSync(program, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const check = (good, what) => {
  console.log(`${good ? "ok  " : "FAIL"} ${what}`);
  if (!good) {
    for (const name of ["autostart.log", "daemon.log"]) {
      const log = path.join(home, "logs", name);
      if (fs.existsSync(log)) console.log(`--- ${name}\n${fs.readFileSync(log, "utf8").slice(-4000)}`);
    }
    process.exit(1);
  }
};
const answers = async () => {
  try {
    const { port } = JSON.parse(fs.readFileSync(path.join(home, "daemon.json"), "utf8"));
    return (await fetch(`http://127.0.0.1:${port}/api/health`)).ok;
  } catch {
    return false;
  }
};
const soon = async (what) => {
  for (let attempt = 0; attempt < 120; attempt++, await sleep(500)) if (await what()) return true;
  return false;
};

check(!(await answers()), "Catervas is stopped");
console.log(run("scripts/catervas.sh", "autostart", "on"));
check(fs.existsSync(file), `the file is there: ${file}`);
console.log(fs.readFileSync(file, "utf8"));

const domain = `gui/${process.getuid()}`;
if (mac) run("launchctl", "bootstrap", domain, file);
else {
  run("systemd-analyze", "--user", "verify", file);
  try {
    run("systemctl", "--user", "start", "catervas.service");
  } catch {
    console.log(run("journalctl", "--user-unit", "catervas.service", "--no-pager"));
    check(false, "systemd ran the file that Catervas made");
  }
}
check(await soon(answers), "the system started Catervas from the file");
const printed = mac ? fs.readFileSync(path.join(home, "logs", "autostart.log"), "utf8") : run("journalctl", "--user-unit", "catervas.service", "--no-pager");
console.log(printed);
check(!printed.includes("#code="), "the start wrote no sign-in link into a log");

if (mac) run("launchctl", "bootout", `${domain}/com.catervas.start`);
else run("systemctl", "--user", "stop", "catervas.service");
await sleep(3000);
check(await answers(), "Catervas runs on after the system's job ended");
console.log(run("scripts/catervas.sh", "autostart", "status"));

console.log(run("scripts/catervas.sh", "stop"));
console.log(run("scripts/catervas.sh", "autostart", "off"));
check(!fs.existsSync(file), "switching off removed the file");
