// Builds the app's own code into dist/, with its icons, and takes note of the ready-made Catervas that it carries.
//
// The archive is made by scripts/runtime/build.mjs of the repository. On Windows the app carries the one for Linux.
// Its SHA-256 is written into the app's code here, so the app never starts another one.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { icons } from "./icons.mjs";
import { installer } from "./installer.mjs";

const top = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const release = path.join(top, "..", "release");
const target = process.env.CATERVAS_TARGET ?? (process.platform === "win32" ? "linux-x64" : `${process.platform}-${process.arch}`);
const version = JSON.parse(fs.readFileSync(path.join(top, "..", "package.json"), "utf8")).version;

const name = `catervas-runtime-${version}-${target}.tar.gz`;
const archive = path.join(release, name);
if (!fs.existsSync(archive)) throw new Error(`${archive} is missing. Make it first with "node scripts/runtime/build.mjs" on ${target}.`);
const sha256 = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
const resources = path.join(top, "resources");
fs.rmSync(resources, { recursive: true, force: true });
fs.mkdirSync(resources, { recursive: true });
fs.copyFileSync(archive, path.join(resources, name));

const dist = path.join(top, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, "setup"), { recursive: true });
const shared = { bundle: true, minify: false, logLevel: "warning", absWorkingDir: top, alias: { "@catervas/core/tunnel": path.join(top, "..", "packages", "core", "src", "tunnel.ts") } };
await build({
  ...shared,
  entryPoints: ["src/main.ts"],
  outfile: "dist/main.cjs",
  platform: "node",
  target: "node24",
  format: "cjs",
  external: ["electron"],
  define: { ARCHIVE: JSON.stringify({ version, target, sha256, name }) },
});
await build({ ...shared, entryPoints: ["src/setup/preload.ts"], outfile: "dist/preload.cjs", platform: "node", format: "cjs", external: ["electron"] });
for (const [from, to] of [["page", "setup"], ["ask", "ask"]]) await build({ ...shared, entryPoints: [`src/setup/${from}.ts`], outfile: `dist/setup/${to}.js`, platform: "browser", format: "iife" });
for (const file of ["index.html", "ask.html", "setup.css"]) fs.copyFileSync(path.join(top, "src", "setup", file), path.join(dist, "setup", file));
// The letters of the dashboard, so that the app's own pages and the dashboard look like one thing.
const letters = (name) => path.join(top, "node_modules", "@fontsource-variable", name, "files", `${name}-latin-wght-normal.woff2`);
fs.copyFileSync(letters("geist"), path.join(dist, "setup", "geist.woff2"));
fs.copyFileSync(letters("schibsted-grotesk"), path.join(dist, "setup", "schibsted.woff2"));
icons(path.join(top, "..", "docs", "brand"), dist, path.join(top, "build"));
installer(top);
console.log(`Built the app with Catervas ${version} for ${target} (${sha256.slice(0, 12)}).`);
