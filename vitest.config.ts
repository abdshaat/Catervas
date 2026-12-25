import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { ByTime } from "./vitest.sequencer.js";

/** How many ports one test run's agents may use, and where the windows lie: from 22000 to below 32768. */
const WINDOW = 1_600;
const WINDOWS = 6;

/**
 * How many test files run at the same time. One on a person's computer, where the tests share Docker and the processor
 * with the person's own Catervas. GitHub's computers run nothing else, so ci.yml asks for more there.
 */
const WORKERS = Math.min(WINDOWS, Number(process.env.CATERVAS_TEST_WORKERS) || 1);

/** Whether a process is still running. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The first port of a window of ports that no other test run on this computer holds, claimed with a lock file that
 * names this run and is removed when it ends. A lock left by a run that died is taken over. Two runs side by side
 * once counted from places only a few blocks apart, so their agents were given the same ports; Docker refused the
 * second container with "port is already allocated". With every window taken, the run counts from a place of its
 * own as before.
 */
function portWindow(): number {
  const folder = path.join(os.tmpdir(), "catervas-test-ports");
  fs.mkdirSync(folder, { recursive: true });
  for (let window = 0; window < WINDOWS; window++) {
    const lock = path.join(folder, `${window}.lock`);
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
    } catch {
      const holder = Number(fs.readFileSync(lock, "utf8"));
      if (Number.isInteger(holder) && holder > 0 && alive(holder)) continue;
      fs.writeFileSync(lock, String(process.pid));
    }
    process.once("exit", () => {
      try {
        if (fs.readFileSync(lock, "utf8") === String(process.pid)) fs.rmSync(lock);
      } catch {
        // Already gone.
      }
    });
    return 22_000 + window * WINDOW;
  }
  return 22_000 + (process.pid % 480) * 20;
}

export default defineConfig({
  test: {
    coverage: {
      include: ["packages/*/src/**/*.{ts,tsx}"],
      reporter: ["text-summary", "json"],
    },
    // Tests keep the vault's key in a file, so they never read or replace a key in the owner's keychain.
    // Several test runs and the person's own Catervas share one Docker on this computer, and Docker holds an
    // agent's ports only while its container runs. If every run counted from Catervas's usual 21000, one could be
    // given a block that a stopped agent elsewhere starts again on a moment later, and Docker would refuse one of
    // the two. So the agents of each worker of a run take ports from a window of their own (portWindow above), from 22000 to below
    // 32768, where this computer's short-lived ports begin.
    // The stand-ins for Microsoft, Google and Slack answer at once and are asked far more often than a person would,
    // so Catervas's limits on calls are off, except in call-limits.test.ts, which gives its own.
    // No test daemon asks GitHub whether a newer release of Catervas exists; update-check.test.ts gives its own stand-in.
    env: { CATERVAS_UPDATE_CHECK: "off", CATERVAS_KEYCHAIN: "off", CATERVAS_SIGN_IN_RELAY: "off", CATERVAS_ACCOUNTS: "off", CATERVAS_PHONE_RELAY: "off", CATERVAS_CALL_LIMITS: "off", CATERVAS_TEST_PORTS: Array.from({ length: WORKERS }, portWindow).join() },
    // Gives each worker the window of ports that is its own.
    setupFiles: ["./vitest.setup.ts"],
    include: ["packages/*/test/**/*.test.ts"],
    exclude: ["**/node_modules/**"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    maxWorkers: WORKERS,
    sequence: { sequencer: ByTime },
  },
});
