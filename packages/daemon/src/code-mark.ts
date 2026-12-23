import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Packages whose code the service does not hold in memory: the dashboard, the command, and the agents' supervisor. */
const NOT_THE_SERVICE = new Set(["web", "cli", "runner"]);

/**
 * A mark of the built code that the service loads, made from the files themselves. The same code built again has the
 * same mark, and two builds of one version with different code do not. `packages` is the folder that holds the
 * packages of Catervas; left out, it is the one this file runs from.
 */
export function codeMark(packages: string = fileURLToPath(new URL("../..", import.meta.url))): string {
  const hash = createHash("sha256");
  for (const name of fs.readdirSync(packages).sort()) {
    const dist = path.join(packages, name, "dist");
    if (NOT_THE_SERVICE.has(name) || !fs.existsSync(dist)) continue;
    const files = fs.readdirSync(dist, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".js"));
    for (const file of files.sort()) hash.update(`${name}/${file}\0`).update(fs.readFileSync(path.join(dist, file))).update("\0");
  }
  return hash.digest("hex");
}
