// Proves that the ready-made Catervas starts on a computer that has nothing: no Node.js, no npm and no build tools.
// It unpacks the archive into an empty folder, starts it with an empty PATH but for the system's own programs, has the
// stand-in agent answer one message through the connection of the desktop app, and stops it. On Linux with Docker it
// does the same inside bare systems of others.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const target = `${process.platform}-${process.arch}`;
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const archive = path.join(root, "release", `catervas-runtime-${version}-${target}.tar.gz`);
const { Tunnel } = await import(pathToFileURL(path.join(root, "packages", "core", "dist", "tunnel.js")).href);

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-ready-"));
const home = path.join(scratch, "home");
const place = path.join(scratch, "catervas");
fs.mkdirSync(home);
fs.mkdirSync(place);
execFileSync("tar", ["-xzf", archive, "-C", place]);
console.log(`${(fs.statSync(archive).size / 1e6).toFixed(1)} MB packed, ${execFileSync("du", ["-sk", place], { encoding: "utf8" }).split("\t")[0] / 1000 | 0} MB unpacked, ${execFileSync("sh", ["-c", `find '${place}' -type f | wc -l`], { encoding: "utf8" }).trim()} files`);

const began = Date.now();
const child = spawn(path.join(place, "bin", "catervas"), ["desktop"], {
  env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", CATERVAS_KEYCHAIN: "off", CATERVAS_UPDATE_CHECK: "off", CATERVAS_SIGN_IN_RELAY: "off", CATERVAS_PORT: "28310" },
  stdio: ["pipe", "pipe", "inherit"],
});
const tunnel = new Tunnel((bytes) => void child.stdin.write(bytes));
child.stdout.on("data", (bytes) => tunnel.take(bytes));
const hello = await new Promise((resolve, reject) => {
  tunnel.once("message", resolve);
  child.once("exit", (code) => reject(new Error(`It ended with ${code}.`)));
  setTimeout(() => reject(new Error("It did not start in 60 seconds.")), 60_000).unref();
});
if (hello.type !== "ready") throw new Error(JSON.stringify(hello));
console.log(`It answers after ${Date.now() - began} ms: Catervas ${hello.version}, ${hello.kind}, started ${hello.started}`);
if (hello.version !== version || hello.kind !== "ready") throw new Error("It is not the Catervas of this archive.");

const call = async (method, route, body) => {
  const answer = await fetch(`http://127.0.0.1:${hello.port}${route}`, { method, headers: { authorization: `Bearer ${hello.token}`, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${method} ${route} answered ${answer.status}: ${text}`);
  return text === "" ? undefined : JSON.parse(text);
};
try {
  if (!(await (await fetch(`http://127.0.0.1:${hello.port}/`)).text()).includes('<div id="root">')) throw new Error("It serves no dashboard.");
  const agent = await call("POST", "/api/agents", { harness: { id: "fake" }, name: "check", start: true });
  const thread = await call("POST", `/api/agents/${agent.id}/sessions`);
  await call("POST", `/api/agents/${agent.id}/sessions/${thread.id}/prompt`, { text: "hello" });
  let reply = "";
  for (let tries = 0; tries < 200 && !reply.includes("echo: hello"); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    reply = (await call("GET", `/api/agents/${agent.id}/events?after=0&limit=100`)).filter(({ event }) => event.type === "message.delta" && event.role === "assistant").map(({ event }) => event.text).join("");
  }
  if (!reply.includes("echo: hello")) throw new Error(`The agent said: ${reply}`);
  console.log("An agent answers.");
  // A program in a terminal of its own, as the sign-in to Claude needs, with the library of the archive.
  const said = execFileSync(path.join(place, "node", "bin", "node"), ["-e", `const p = require("node:module").createRequire(${JSON.stringify(path.join(place, "app/node_modules/@catervas/runtimes/dist/index.js"))})("node-pty").spawn("/bin/echo", ["from a terminal"], {}); p.onData((d) => process.stdout.write(d)); p.onExit(() => process.exit(0))`], { encoding: "utf8" });
  if (!said.includes("from a terminal")) throw new Error(`A terminal said: ${said}`);
  await call("POST", `/api/agents/${agent.id}/stop`);
} finally {
  const stopped = new Promise((resolve) => tunnel.once("message", resolve));
  tunnel.send({ type: "stop" });
  console.log("Stopped:", JSON.stringify(await stopped));
  child.stdin.end();
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

// Systems with nothing in them. `--version` of Node.js and opening a database show that the native parts load.
const docker = process.platform === "linux" ? spawnSync("docker", ["info"], { encoding: "utf8" }) : null;
if (docker && docker.status !== 0) console.log(`Docker is not here, so the bare systems were not tried: ${docker.stderr || docker.error}`);
if (docker?.status === 0) {
  for (const image of ["debian:12-slim", "ubuntu:22.04", "ubuntu:24.04", "fedora:41"]) {
    const script = `mkdir /c && tar -xzf /a.tgz -C /c && cd /c/app/node_modules/@catervas/daemon && /c/node/bin/node -e '
      const { createRequire } = require("module"); const need = createRequire("/c/app/node_modules/@catervas/daemon/dist/index.js");
      new (need("better-sqlite3"))(":memory:").exec("select 1"); createRequire("/c/app/node_modules/@catervas/runtimes/dist/index.js")("node-pty").spawn("/bin/true", [], {});
      console.log("native parts load on", process.report.getReport().header.glibcVersionRuntime); setTimeout(() => process.exit(0), 200)'`;
    const ran = spawnSync("docker", ["run", "--rm", "-v", `${archive}:/a.tgz:ro`, image, "sh", "-c", script], { encoding: "utf8" });
    console.log(`${image}: ${(ran.stdout + ran.stderr).trim().split("\n").pop()}`);
    if (ran.status !== 0) throw new Error(`${image} does not run it:\n${ran.stderr}`);
  }
}
console.log("The ready-made Catervas works.");
process.exit(0);
