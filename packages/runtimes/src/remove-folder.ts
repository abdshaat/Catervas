import { spawn } from "node:child_process";
import fs from "node:fs";

/**
 * Remove a folder and everything in it. A project can hold 100,000 files, and Catervas would stand still for more than a
 * second while it removed them itself. So a program of its own does it.
 *
 * What is left then, as where that program is missing, goes the way it always did. That call also gives the error when
 * the folder cannot be removed, and what the caller does next follows it at once: nothing can come into the folder in between.
 */
export async function removeFolder(folder: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const program = spawn("rm", ["-rf", "--", folder], { stdio: "ignore" });
    program.on("error", () => resolve());
    program.on("close", () => resolve());
  });
  fs.rmSync(folder, { recursive: true, force: true });
}
