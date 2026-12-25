// A source edit needs a build. Only package or runtime changes need an install.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const hash = createHash("sha256");
hash.update([process.platform, process.arch, process.versions.modules].join("/"));
function include(file) {
  hash.update(file + "\0");
  hash.update(readFileSync(file));
  hash.update("\0");
}
for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "site/package.json"]) include(file);
const build = process.argv[2] === "build";
function sources(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = dir + "/" + item.name;
    if (item.isDirectory()) {
      if (["src", "public"].includes(item.name) || dir.split("/").length > 2) sources(file);
    } else if (!item.name.endsWith(".tsbuildinfo") && item.isFile()) include(file);
  }
}
for (const name of readdirSync("packages").sort()) {
  const dir = "packages/" + name;
  // Git leaves the ignored folders of a package that a release removed, such as its node_modules. Skip them.
  if (!existsSync(dir + "/package.json")) continue;
  if (build) sources(dir);
  else include(dir + "/package.json");
}
if (build) {
  include("tsconfig.json");
  include("tsconfig.base.json");
}
const key = hash.digest("hex");
if (process.argv[2] !== "ready") {
  console.log(key);
} else {
  // Older installations predate the key. Accept a matching pnpm lock and working native modules.
  const stamp = "node_modules/.catervas-install";
  if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() !== key) process.exit(1);
  try {
    const { createRequire } = await import("node:module");
    const Database = createRequire(new URL("../packages/daemon/package.json", import.meta.url))("better-sqlite3");
    new Database(":memory:").close();
    createRequire(new URL("../packages/runtimes/package.json", import.meta.url))("node-pty");
  } catch {
    process.exit(1);
  }
}
