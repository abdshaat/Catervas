import fs from "node:fs";

/**
 * Linux's own name for this start of the computer, or null where there is none. A time cannot tell two starts apart:
 * in WSL the clock goes on while the computer sleeps, and the time since the start does not.
 */
export function bootId(): string | null {
  try {
    return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() || null;
  } catch {
    return null;
  }
}
