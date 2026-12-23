// Signs the programs of the ready-made Catervas for a Mac, before they are packed. macOS and Apple's check also look at
// what is inside an archive that an app carries, and the build of the app signs only the app around it.
//
// With CATERVAS_SIGN_IDENTITY, the name of a Developer ID in the keychain, each gets that name and Apple's time stamp.
// Without it, each gets a signature without a name, which is enough to try the app on one's own computer.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

/** What a program may do beside the usual, by its name. A library runs under the rules of the program that loads it. */
const RIGHTS = { node: fileURLToPath(new URL("node.entitlements.plist", import.meta.url)) };

export function signAll(folder, identity = process.env.CATERVAS_SIGN_IDENTITY ?? "-") {
  for (const file of programs(folder)) {
    // Writable for the moment, as some libraries come without that.
    fs.chmodSync(file, fs.statSync(file).mode | 0o200);
    const rights = RIGHTS[path.basename(file)];
    execFileSync("codesign", ["--force", "--sign", identity, "--options", "runtime", identity === "-" ? "--timestamp=none" : "--timestamp", ...(rights ? ["--entitlements", rights] : []), file], { stdio: "inherit" });
    console.log(`Signed: ${path.relative(folder, file)}`);
  }
}
