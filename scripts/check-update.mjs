// Does a real update as a person does it, with real work in Catervas:
//
// 1. The newest release that is published runs and gets the work of a made-up person.
// 2. The code of this folder opens that work, as a copy of the repository.
// 3. scripts/update.sh installs a good next release.
// 4. scripts/update.sh installs a release that deletes work and then ends. Catervas must go back by itself.
//
// The releases of steps 2 to 4 come from a repository in a scratch folder, so nothing is published. GitHub runs this
// for each change (ci.yml).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { caller, check, fill, replies, say, stopAgents } from "./old-data/work.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-update-"));
const home = path.join(scratch, "home");
const origin = path.join(scratch, "origin");
const copy = path.join(scratch, "Catervas");
const port = "28330";
const began = Date.now();
const told = (what) => console.log(`\n== ${((Date.now() - began) / 1000).toFixed(0)} s  ${what}`);

let newest = "99.0.0";
const github = http.createServer((_request, response) => response.end(JSON.stringify({ tag_name: `v${newest}`, body: "- A test.", assets: [] })));
await new Promise((resolve) => github.listen(0, "127.0.0.1", resolve));

const env = { ...process.env, CATERVAS_HOME: home, CATERVAS_PORT: port, CATERVAS_RELEASES_URL: `http://127.0.0.1:${github.address().port}/` };
for (const off of ["KEYCHAIN", "SIGN_IN_RELAY", "ACCOUNTS", "PHONE_RELAY"]) env[`CATERVAS_${off}`] = "off";
const run = (command, args, cwd = scratch) => execFileSync(command, args, { cwd, env, stdio: ["ignore", "inherit", "inherit"] });
// The releases above answer from this process, so it must not wait for the update without answering.
const later = (command, args, cwd) =>
  new Promise((resolve) => spawn(command, args, { cwd, env, stdio: ["ignore", "inherit", "inherit"] }).once("exit", resolve));
const call = () => caller({ port, token: JSON.parse(fs.readFileSync(path.join(home, "auth.json"), "utf8")).token });
const versionThatRuns = () => JSON.parse(fs.readFileSync(path.join(home, "daemon.json"), "utf8")).version;
const must = (what, fine) => {
  if (!fine) throw new Error(`Not so: ${what}`);
  console.log(`  ok  ${what}`);
};
/** How many steps the layout of the data has had, which SQLite keeps at this place of the file. Catervas must not run. */
const steps = () => fs.readFileSync(path.join(home, "catervas.db")).readUInt32BE(60);
const git = (...args) => execFileSync("git", ["-C", origin, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { stdio: ["ignore", "ignore", "inherit"] });
const publish = (version, change = () => undefined) => {
  const file = path.join(origin, "package.json");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/"version": "[^"]+"/, `"version": "${version}"`));
  change();
  git("commit", "-aqm", `Version ${version}`);
  git("tag", `v${version}`);
};

try {
  told("the newest release that is published");
  const answer = await fetch("https://api.github.com/repos/abdshaat/Catervas/releases/latest", { headers: process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {} });
  const release = await answer.json();
  const address = release.assets?.find(({ name }) => name === `catervas-${release.tag_name.slice(1)}.tgz`)?.browser_download_url;
  if (!address) throw new Error(`GitHub named no package: ${JSON.stringify(release).slice(0, 300)}`);
  run("npm", ["install", "--global", "--prefix", path.join(scratch, "released"), "--no-audit", "--no-fund", address]);
  const released = path.join(scratch, "released", "bin", "catervas");
  run(released, ["start", "--no-open"]);
  await fill(call());
  run(released, ["stop"]);
  const stepsBefore = steps();

  told(`the code of this folder opens the work of ${release.tag_name}, and its agent works on`);
  execFileSync("git", ["clone", "-q", "--no-hardlinks", root, origin], { stdio: "inherit" });
  git("checkout", "-qB", "main");
  publish("99.0.0");
  execFileSync("git", ["clone", "-q", "-b", "main", origin, copy], { stdio: "inherit" });
  execFileSync("bash", ["scripts/start.sh", "--no-open"], { cwd: copy, env, input: "y\n", stdio: ["pipe", "inherit", "inherit"] });
  const { agent, thread } = await check(call());
  must("Catervas 99.0.0 runs", versionThatRuns() === "99.0.0");
  await call()("POST", `/api/agents/${agent.id}/start`);
  await say(call(), agent.id, thread.id, "And now the prices");
  // The journal can still hold the new number, so the number of steps that this code knows is asked instead.
  const { LAYOUT } = await import(pathToFileURL(path.join(copy, "packages", "daemon", "dist", "store.js")).href);
  must("it keeps a copy of the data from before it only when it changed the layout", fs.existsSync(path.join(home, "catervas.db.before-update")) === (LAYOUT > stepsBefore));

  told("an update to a good release, with an agent that runs");
  publish("99.0.1");
  // Git leaves the ignored folders of a package that a release removed, as in every copy from before 0.1.10.
  fs.mkdirSync(path.join(copy, "packages", "gone", "node_modules"), { recursive: true });
  newest = "99.0.1";
  must("scripts/update.sh ends well", (await later("bash", ["scripts/update.sh"], copy)) === 0);
  must("Catervas 99.0.1 runs", versionThatRuns() === "99.0.1");
  await check(call());
  await say(call(), agent.id, thread.id, "And a picture");

  told("an update to a release that deletes work and then ends");
  publish("99.0.2", () => {
    const store = path.join(origin, "packages", "daemon", "src", "store.ts");
    const text = fs.readFileSync(store, "utf8");
    const at = text.indexOf("\n];", text.indexOf("const MIGRATIONS"));
    fs.writeFileSync(store, `${text.slice(0, at)}\n  "DELETE FROM events; DELETE FROM jobs;",${text.slice(at)}`);
    const main = path.join(origin, "packages", "daemon", "src", "main.ts");
    fs.appendFileSync(main, '\nsetTimeout(() => {\n  console.error("Error: this release does not work");\n  process.exit(1);\n}, 1_500);\n');
  });
  newest = "99.0.2";
  must("scripts/update.sh says that it did not work", (await later("bash", ["scripts/update.sh"], copy)) === 1);
  must("Catervas 99.0.1 runs again", versionThatRuns() === "99.0.1");
  await check(call());
  must("the last answer is still there", (await replies(call(), agent.id)).includes("echo: And a picture"));
  await say(call(), agent.id, thread.id, "And it goes on");
  must("the copy of the repository is clean", execFileSync("git", ["-C", copy, "status", "--porcelain"], { encoding: "utf8" }) === "");
  told("Every update worked as it must.");
} catch (error) {
  console.error(error);
  const log = path.join(home, "logs", "daemon.log");
  if (fs.existsSync(log)) console.error(`---- daemon.log\n${fs.readFileSync(log, "utf8").split("\n").slice(-60).join("\n")}`);
  process.exitCode = 1;
} finally {
  await stopAgents(call()).catch(() => undefined);
  if (fs.existsSync(path.join(copy, "packages", "cli", "dist", "main.js"))) spawnSync(process.execPath, ["packages/cli/dist/main.js", "stop"], { cwd: copy, env, stdio: "inherit" });
  github.close();
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
