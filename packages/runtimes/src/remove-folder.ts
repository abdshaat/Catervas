import fs from "node:fs";
import { Worker } from "node:worker_threads";

/**
 * Remove a folder and everything in it. A project can hold 100,000 files, and Catervas would stand still for more than a
 * second while it removed them itself. So a second thread does it. It ends with Catervas, so when Catervas is killed in
 * the middle, nothing goes on removing files behind the back of the next start.
 *
 * What is left then goes the way it always did. That call also gives the error when the folder cannot be removed, and
 * what the caller does next follows it at once: nothing can come into the folder in between.
 */
export async function removeFolder(folder: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const thread = new Worker(`const { workerData } = require("node:worker_threads"); require("node:fs").rmSync(workerData, { recursive: true, force: true });`, { eval: true, workerData: folder });
    thread.on("error", () => resolve());
    thread.on("exit", () => resolve());
  });
  fs.rmSync(folder, { recursive: true, force: true });
}
