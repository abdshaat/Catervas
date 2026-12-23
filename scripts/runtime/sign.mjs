// Signs the programs of the ready-made Catervas for a Mac, before they are packed. macOS and Apple's check also look at
// what is inside an archive that an app carries, and the build of the app signs only the app around it.
//
// With CATERVAS_SIGN_IDENTITY, the name of a Developer ID in the keychain, each gets that name and Apple's time stamp.
// Without it, each gets a signature without a name, which is enough to try the app on one's own computer.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const MACH = new Set(["cffaedfe", "cafebabe", "cafebabf"]);

/** Every program and library for a Mac in a folder. */
export function programs(folder) {
  const found = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...programs(file));
    else if (entry.isFile()) {
      const start = Buffer.alloc(4);
      const open = fs.openSync(file, "r");
      fs.readSync(open, start, 0, 4, 0);
      fs.closeSync(open);
      if (MACH.has(start.toString("hex"))) found.push(file);
    }
  }
  return found;
}

/** Whether its makers signed it with a Developer ID of their own and it is as they made it, as the official Node.js is. */
function signedByMakers(file) {
  if (spawnSync("codesign", ["--verify", "--strict", file]).status !== 0) return false;
  const about = spawnSync("codesign", ["-d", "--verbose=4", file], { encoding: "utf8" }).stderr;
  return /^Authority=Developer ID Application: /m.test(about) && /^Timestamp=/m.test(about) && /flags=0x[0-9a-f]+\([^)]*runtime/.test(about);
}

export function signAll(folder, identity = process.env.CATERVAS_SIGN_IDENTITY ?? "-") {
  for (const file of programs(folder)) {
    if (signedByMakers(file)) {
      console.log(`Signed by its makers: ${path.relative(folder, file)}`);
      continue;
    }
    // Writable for the moment, as some libraries come without that.
    fs.chmodSync(file, fs.statSync(file).mode | 0o200);
    execFileSync("codesign", ["--force", "--sign", identity, "--options", "runtime", identity === "-" ? "--timestamp=none" : "--timestamp", file], { stdio: "inherit" });
    console.log(`Signed: ${path.relative(folder, file)}`);
  }
}
