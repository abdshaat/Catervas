// Builds the package for the Microsoft Store into release/desktop, after scripts/build.mjs.
//
// Microsoft signs it, so it leaves here without a signature. The three names come from the page "Product identity" of
// Partner Center. Without them the package has stand-in names, which is enough for a test and never for the Store.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { storeVersion } from "./store-version.mjs";

const top = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const version = storeVersion(JSON.parse(fs.readFileSync(path.join(top, "..", "package.json"), "utf8")).version);
const names = { identityName: process.env.STORE_IDENTITY, publisher: process.env.STORE_PUBLISHER, publisherDisplayName: process.env.STORE_PUBLISHER_NAME };
const given = Object.entries(names).filter(([, value]) => value);
if (given.length !== 0 && given.length !== 3) throw new Error("Give all three names of the Store, or none.");
const builder = path.join(top, "node_modules", "electron-builder", "cli.js");
const compression = process.env.CATERVAS_FAST_ARCHIVE === "yes" ? ["-c.compression=store"] : [];
const done = spawnSync(process.execPath, [builder, "--win", "appx", "--x64", "--publish", "never", ...compression, `-c.extraMetadata.version=${version}`, ...given.map(([name, value]) => `-c.appx.${name}=${value}`)], { cwd: top, stdio: "inherit" });
if (done.status !== 0) process.exit(1);
console.log(`Made the Store package ${version}${given.length === 0 ? " with stand-in names, for a test only" : ""}.`);
