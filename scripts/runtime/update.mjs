// Updates the ready-made Catervas as the desktop app does, on this system, with real work in it. Run build.mjs first.
//
// The app puts each version into a folder of its own and starts `bin/catervas desktop` there. This does the same with
// copies of the archive that carry other version numbers: a good next one, one that ends a moment after its start, and
// one that does not start at all. After the last two, the version before must run again with all of the work, and must
// stay until the person asks for the new one or a newer one comes.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { caller, check, fill, replies, say, stopAgents } from "../old-data/work.mjs";

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const { Tunnel } = await import(pathToFileURL(path.join(root, "packages", "core", "dist", "tunnel.js")).href);
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const archive = path.join(root, "release", `catervas-runtime-${version}-${process.platform}-${process.arch}.tar.gz`);
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "catervas-app-")));
const top = path.join(scratch, "catervas-app");
const home = path.join(scratch, "home");
fs.mkdirSync(home);
const must = (what, fine) => {
  if (!fine) throw new Error(`Not so: ${what}`);
  console.log(`  ok  ${what}`);
};

/** A copy of the archive as another version, in the place where the app puts it. */
let made = 0;
function copyOf(its, change = () => undefined) {
  const folder = path.join(top, `${its}-${String(++made).padStart(12, "0")}`);
  fs.mkdirSync(folder, { recursive: true });
  execFileSync("tar", ["-xzf", archive, "-C", folder]);
  const about = path.join(folder, "app", "package.json");
  fs.writeFileSync(about, fs.readFileSync(about, "utf8").replace(/"version": "[^"]+"/, `"version": "${its}"`));
  change(path.join(folder, "app", "node_modules", "@catervas", "daemon", "dist"));
  fs.writeFileSync(path.join(folder, ".whole"), "");
  return folder;
}

/** Start the app's end in a copy. `next` gives what it says next, but for the words that it is at work. */
async function open(folder) {
  const child = spawn(path.join(folder, "bin", "catervas"), ["desktop"], {
    env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", CATERVAS_KEYCHAIN: "off", CATERVAS_UPDATE_CHECK: "off", CATERVAS_SIGN_IN_RELAY: "off", CATERVAS_ACCOUNTS: "off", CATERVAS_PHONE_RELAY: "off", CATERVAS_PORT: "28340" },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const tunnel = new Tunnel((bytes) => void child.stdin.write(bytes));
  child.stdout.on("data", (bytes) => tunnel.take(bytes));
  const heard = [];
  tunnel.on("message", (message) => message.type !== "working" && message.type !== "pong" && heard.push(message));
  const next = async () => {
    for (let tries = 0; heard.length === 0; tries++) {
      if (tries > 1_200) throw new Error("It said nothing for a minute.");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const said = heard.shift();
    console.log(`      ${JSON.stringify({ ...said, token: undefined })}`);
    return said;
  };
  /** The app ends without a word to Catervas, as when it is closed for its own update. */
  const close = async () => {
    const ended = new Promise((resolve) => child.once("exit", resolve));
    child.stdin.end();
    await ended;
  };
  const quit = async () => {
    tunnel.send({ type: "stop" });
    while ((await next()).type !== "stopped");
    await close();
  };
  return { next, close, quit, ask: (message) => tunnel.send(message) };
}

let app;
try {
  console.log("The first version, with work in it");
  app = await open(copyOf("1.0.0"));
  let hello = await app.next();
  must("it runs", hello.type === "ready" && hello.version === "1.0.0");
  await fill(caller(hello));
  const { agent, thread } = await check(caller(hello));
  await caller(hello)("POST", `/api/agents/${agent.id}/start`);
  await app.close();

  console.log("A good next version, while the agent runs");
  app = await open(copyOf("1.0.1"));
  hello = await app.next();
  must("the new version runs", hello.version === "1.0.1" && !hello.returned);
  await say(caller(hello), agent.id, thread.id, "And now the prices");
  await check(caller(hello));
  // Until the new version counts as good.
  await new Promise((resolve) => setTimeout(resolve, 6_000));
  await app.quit();

  console.log("A version that ends a moment after its start, after the computer was off");
  const ends = copyOf("1.0.2", (dist) => fs.appendFileSync(path.join(dist, "main.js"), "\nsetTimeout(() => process.exit(1), 1_500);\n"));
  app = await open(ends);
  for (hello = await app.next(); hello.version === "1.0.2"; ) hello = await app.next();
  must("the version before runs again, and the app hears why", hello.version === "1.0.1" && hello.returned === true && hello.newer === "1.0.2");
  await check(caller(hello));
  must("no answer is lost", (await replies(caller(hello), agent.id)).includes("echo: And now the prices"));
  await app.quit();
  app = await open(ends);
  hello = await app.next();
  must("the next start of the app does not try it again", hello.version === "1.0.1" && !hello.returned && hello.newer === "1.0.2");
  await app.quit();

  console.log("A version that does not start at all");
  app = await open(copyOf("1.0.3", (dist) => fs.writeFileSync(path.join(dist, "main.js"), 'throw new Error("this version does not start");\n')));
  hello = await app.next();
  must("the version before runs", hello.version === "1.0.1" && hello.returned === true);
  await check(caller(hello));
  await app.quit();

  console.log("A newer version that works");
  app = await open(copyOf("1.0.4"));
  hello = await app.next();
  must("it runs with all of the work", hello.version === "1.0.4" && !hello.returned);
  await check(caller(hello));
  await caller(hello)("POST", `/api/agents/${agent.id}/start`);
  await say(caller(hello), agent.id, thread.id, "And it goes on");
  await stopAgents(caller(hello));
  await app.quit();
  console.log("Every update worked as it must.");
} catch (error) {
  console.error(error);
  const log = path.join(home, ".catervas", "logs", "daemon.log");
  if (fs.existsSync(log)) console.error(`---- daemon.log\n${fs.readFileSync(log, "utf8").split("\n").slice(-60).join("\n")}`);
  await app?.quit().catch(() => undefined);
  process.exit(1);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(0);
