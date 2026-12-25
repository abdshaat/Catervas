// Makes the ready-made Catervas: one archive that starts on a computer with no Node.js and no build tools.
//
// Run `pnpm install` and `pnpm build` first, with the Node.js version of node.json, on the system the archive is for.
// The result is release/catervas-runtime-<version>-<system>.tar.gz and a .json file beside it with its SHA-256.
//
//   node/    the official Node.js, checked against the SHA-256 in node.json
//   app/     Catervas, already built, with its libraries at the versions of pnpm-lock.yaml
//   bin/     the `catervas` command
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bridgeName } from "../../packages/adapters/dist/index.js";
import { planModules, writeModules } from "./layout.mjs";
import { signAll } from "./sign.mjs";
import { tryIt } from "./try.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(path.dirname(here));
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const node = read(path.join(here, "node.json"));
const target = `${process.platform}-${process.arch}`;
const expected = node.sha256[target];
if (!expected) throw new Error(`There is no ready-made Catervas for ${target}.`);
if (process.versions.modules !== "137") {
  throw new Error(`Run this with Node.js ${node.version}, because the native parts are built for it. This is ${process.version}.`);
}

const version = read(path.join(root, "package.json")).version;
const release = path.join(root, "release");
const stage = path.join(release, "runtime");
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, "bin"), { recursive: true });
const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// Node.js, from its makers.
const name = `node-v${node.version}-${target}`;
const archive = path.join(release, `${name}.tar.gz`);
if (!fs.existsSync(archive)) {
  const answer = await fetch(`https://nodejs.org/dist/v${node.version}/${name}.tar.gz`);
  if (!answer.ok) throw new Error(`nodejs.org answered ${answer.status} for ${name}.`);
  fs.writeFileSync(archive, Buffer.from(await answer.arrayBuffer()));
}
if (sha256(archive) !== expected) {
  fs.rmSync(archive);
  throw new Error(`${name}.tar.gz is not the file that node.json names. It was removed.`);
}
execFileSync("tar", ["-xzf", archive, "-C", stage]);
fs.renameSync(path.join(stage, name), path.join(stage, "node"));
for (const extra of ["include", "share", "CHANGELOG.md", "README.md", "lib/node_modules/corepack", "bin/corepack"]) {
  fs.rmSync(path.join(stage, "node", extra), { recursive: true, force: true });
}

// Its npm starts with the Node.js beside it, also on a computer whose own Node.js is older.
for (const [name, file] of [["npm", "npm-cli.js"], ["npx", "npx-cli.js"]]) {
  const command = path.join(stage, "node", "bin", name);
  fs.rmSync(command, { force: true });
  fs.writeFileSync(command, `#!/bin/sh\nhere=$(cd "$(dirname "$0")" && pwd -P)\nexec "$here/node" "$here/../lib/node_modules/npm/bin/${file}" "$@"\n`, { mode: 0o755 });
}

// Catervas and its libraries.
const OWN = ["core", "adapters", "runner", "runtimes", "daemon", "cli"];
const modules = path.join(stage, "app", "node_modules");
const plan = planModules(OWN.map((part) => ({ name: `@catervas/${part}`, source: path.join(root, "packages", part) })));
writeModules(plan, modules, target);
// node-pty's helper for a Mac comes without the permission to run.
for (const folder of ["build/Release", `prebuilds/${target}`]) {
  const helper = path.join(modules, "node-pty", folder, "spawn-helper");
  if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
}
// The dashboard is already built into plain files, so its own libraries are not needed.
fs.cpSync(path.join(root, "packages", "web", "dist"), path.join(modules, "@catervas", "web", "dist"), { recursive: true });
fs.writeFileSync(path.join(stage, "app", "package.json"), `${JSON.stringify({ name: "catervas", version, private: true, license: "MIT", ready: true }, null, 2)}\n`);
for (const file of ["LICENSE", "NOTICE"]) fs.copyFileSync(path.join(root, file), path.join(stage, file));
// The licences of the dashboard's libraries, which its build drops (scripts/pack.mjs gathers them).
const packed = path.join(release, `catervas-${version}.tgz`);
if (process.env.CATERVAS_PACKED !== "yes") execFileSync(process.execPath, [path.join(root, "scripts", "pack.mjs")], { stdio: ["ignore", "ignore", "inherit"] });
execFileSync("tar", ["-xzf", packed, "-C", stage, "--strip-components", "1", "package/THIRD_PARTY_NOTICES.md"]);

// The helper programs that connect Catervas to Claude Code and Codex, at the versions and checksums of the lock files
// in packages/adapters/assets/helpers/. A package whose licence does not let others hand it out stays out. Catervas fetches it from its makers.
const FREE = /^\(?(MIT|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|0BSD|BlueOak-1\.0\.0|Unlicense|CC0-1\.0)( (OR|AND) [\w.-]+)*\)?$/;
const locked = path.join(root, "packages", "adapters", "assets", "helpers");
for (const helper of fs.readdirSync(locked)) {
  const work = path.join(release, "helpers", helper);
  fs.rmSync(work, { recursive: true, force: true });
  fs.cpSync(path.join(locked, helper), work, { recursive: true });
  execFileSync(path.join(stage, "node", "bin", "npm"), ["ci", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: work, stdio: "inherit" });
  const [[name, helperVersion]] = Object.entries(read(path.join(work, "package.json")).dependencies);
  const lock = read(path.join(work, "package-lock.json")).packages;
  // Libraries that a package names only as peers stay out. The Claude helper's own library brings what it needs of
  // them inside its files, and with them the helper is ten times as large.
  const plan = planModules([{ name, source: path.join(work, "node_modules", name) }]);
  const missing = [];
  for (const place of [...plan.keys()]) {
    const { name: of, license } = read(path.join(plan.get(place), "package.json"));
    if (FREE.test(typeof license === "string" ? license : "")) continue;
    if (place !== of) throw new Error(`${of} must be fetched from its makers, but it is needed at ${place}.`);
    const { resolved, integrity } = lock[`node_modules/${of}`];
    missing.push({ name: of, resolved, integrity });
    plan.delete(place);
  }
  const place = path.join(stage, "helpers", bridgeName({ package: name, version: helperVersion }));
  writeModules(plan, path.join(place, "node_modules"), target);
  fs.writeFileSync(path.join(place, "missing.json"), `${JSON.stringify(missing, null, 2)}\n`);
  console.log(`The helper ${name} ${helperVersion}, without ${missing.map((each) => each.name).join(", ") || "nothing"}.`);
}

fs.writeFileSync(
  path.join(stage, "bin", "catervas"),
  `#!/bin/sh
# Starts Catervas with the Node.js that travels with it. The command may be a link.
self=$0
while [ -L "$self" ]; do
  to=$(readlink "$self")
  case $to in /*) self=$to ;; *) self=$(dirname "$self")/$to ;; esac
done
top=$(cd "$(dirname "$self")/.." && pwd -P)
# Node.js keeps the code it prepared here, so that the next start is quicker.
export NODE_COMPILE_CACHE="$top/cache" NODE_COMPILE_CACHE_PORTABLE=1
export CATERVAS_HELPERS="$top/helpers"
exec "$top/node/bin/node" "$top/app/node_modules/@catervas/cli/dist/main.js" "$@"
`,
  { mode: 0o755 },
);

// Before the start below, so that what is tried is what goes out.
if (process.platform === "darwin") for (const folder of ["node", "app", "helpers"]) signAll(path.join(stage, folder));

// One start here, so that the archive brings the code as Node.js prepares it, and the first start on the person's
// computer is as quick as the second.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-first-"));
await tryIt(stage, home);
fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
if (!fs.existsSync(path.join(stage, "cache"))) throw new Error("Node.js kept no prepared code.");

const file = path.join(release, `catervas-runtime-${version}-${target}.tar.gz`);
const parts = ["node", "app", "bin", "cache", "helpers", "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"];
if (spawnSync("pigz", ["--version"]).status === 0) {
  // The same format and size, made on every core at once.
  const plain = `${file}.tar`;
  execFileSync("tar", ["-cf", plain, "-C", stage, ...parts], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  const to = fs.openSync(file, "w");
  execFileSync("pigz", ["-9", "-c", plain], { stdio: ["ignore", to, "inherit"] });
  fs.closeSync(to);
  fs.rmSync(plain);
} else execFileSync("tar", ["-czf", file, "-C", stage, ...parts], { env: { ...process.env, GZIP: "-9", COPYFILE_DISABLE: "1" } });
const about = { version, target, node: node.version, sha256: sha256(file), bytes: fs.statSync(file).size };
fs.writeFileSync(`${file}.json`, `${JSON.stringify(about, null, 2)}\n`);
console.log(`${file}\n${JSON.stringify(about)}`);
