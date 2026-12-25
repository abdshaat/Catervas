// Makes the ready-made Catervas once more under another version number, for the check of an update of the desktop app:
//
//   node scripts/runtime/next.mjs 99.0.0 linux-x64
//
// Only the number differs. It also writes the number into package.json, where the build of the app reads it, so it is
// only for a computer that is thrown away.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.CI !== "true") throw new Error("Only for a computer of GitHub.");
const [, , version, target] = process.argv;
const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const about = path.join(root, "package.json");
const change = (file) => fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/"version": "[^"]+"/, `"version": "${version}"`));
// In the folder of the archives and with their bare names: a tar on Windows takes "D:" for the name of a computer.
const release = path.join(root, "release");
const old = `catervas-runtime-${JSON.parse(fs.readFileSync(about, "utf8")).version}-${target}.tar.gz`;
const fresh = `catervas-runtime-${version}-${target}`;
const tar = (...args) => execFileSync("tar", args, { cwd: release, stdio: "inherit" });
fs.mkdirSync(path.join(release, "next"), { recursive: true });
fs.copyFileSync(path.join(release, old), path.join(release, `${fresh}.tar.gz`));
execFileSync("gzip", ["-df", `${fresh}.tar.gz`], { cwd: release, stdio: "inherit" });
tar("-xf", `${fresh}.tar`, "-C", "next", "app/package.json");
change(path.join(release, "next", "app", "package.json"));
// The last file of a name in an archive is the one that stays, so the rest needs no unpacking. On Windows that keeps
// the permissions of the programs for Linux.
tar("-rf", `${fresh}.tar`, "-C", "next", "app/package.json");
// Nobody downloads this one, so a quick archive is enough.
execFileSync("gzip", ["-1", "-f", `${fresh}.tar`], { cwd: release, stdio: "inherit" });
fs.rmSync(path.join(release, "next"), { recursive: true, force: true });
change(about);
console.log(`${fresh}.tar.gz`);
