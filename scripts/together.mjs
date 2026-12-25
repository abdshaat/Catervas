// Runs several commands at the same time, for the checks on GitHub (.github/workflows/):
//
//   node scripts/together.mjs "node a.mjs" "node b.mjs"
//
// Each one's words come out in one piece when it ends, so that two never mix. It waits for all of them, and fails when
// one of them failed.
import { spawn } from "node:child_process";

const began = Date.now();
const codes = await Promise.all(
  process.argv.slice(2).map(
    (command) =>
      new Promise((resolve) => {
        const child = spawn("bash", ["-eo", "pipefail", "-c", command], { stdio: ["ignore", "pipe", "pipe"] });
        const said = [];
        child.stdout.on("data", (bytes) => said.push(bytes));
        child.stderr.on("data", (bytes) => said.push(bytes));
        child.once("close", (code) => {
          console.log(`\n== ${code === 0 ? "ok" : `FAILED (${code})`} after ${((Date.now() - began) / 1000).toFixed(0)} s: ${command}`);
          process.stdout.write(Buffer.concat(said));
          resolve(code);
        });
      }),
  ),
);
process.exitCode = codes.every((code) => code === 0) ? 0 : 1;
