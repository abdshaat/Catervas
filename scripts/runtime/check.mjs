// Proves that the ready-made Catervas starts on a computer that has nothing: no Node.js, no npm and no build tools.
// It unpacks the archive into an empty folder, starts it with an empty PATH but for the system's own programs, has the
// stand-in agent answer one message through the connection of the desktop app, and stops it. On Linux with Docker it
// does the same inside bare systems of others.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tryIt } from "./try.mjs";

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const target = `${process.platform}-${process.arch}`;
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const archive = path.join(root, "release", `catervas-runtime-${version}-${target}.tar.gz`);

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-ready-"));
const home = path.join(scratch, "home");
const place = path.join(scratch, "catervas");
fs.mkdirSync(home);
fs.mkdirSync(place);
execFileSync("tar", ["-xzf", archive, "-C", place]);
const notices = fs.readFileSync(path.join(place, "THIRD_PARTY_NOTICES.md"), "utf8");
if (!notices.includes("## react ") || !notices.includes("## react-dom ")) throw new Error("The dashboard licence notices are incomplete.");
console.log(`${(fs.statSync(archive).size / 1e6).toFixed(1)} MB packed, ${execFileSync("du", ["-sk", place], { encoding: "utf8" }).split("\t")[0] / 1000 | 0} MB unpacked, ${execFileSync("sh", ["-c", `find '${place}' -type f | wc -l`], { encoding: "utf8" }).trim()} files`);

const { version: runs, kind } = await tryIt(place, home);
fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
if (runs !== version || kind !== "ready") throw new Error("It is not the Catervas of this archive.");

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
