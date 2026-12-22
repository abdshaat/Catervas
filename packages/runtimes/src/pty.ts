import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import pty from "node-pty";

/**
 * On a Mac, node-pty starts each program through a small helper of its own, which its package brings without the
 * permission to run ("posix_spawnp failed"). The permission is given once, before the first terminal.
 */
let ready = process.platform !== "darwin";
export function readyPty(): typeof pty {
  if (!ready) {
    ready = true;
    const top = path.dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
    for (const folder of ["build/Release", `prebuilds/darwin-${process.arch}`]) {
      const helper = path.join(top, folder, "spawn-helper");
      try {
        if ((fs.statSync(helper).mode & 0o111) === 0) fs.chmodSync(helper, 0o755);
      } catch {
        // It is not in this folder.
      }
    }
  }
  return pty;
}
