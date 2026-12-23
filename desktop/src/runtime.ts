import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { Transform } from "node:stream";
import { run, type Host } from "./host.js";

/** A ready-made Catervas that the app carries (scripts/runtime/build.mjs), as the app was built with it. */
export interface Archive {
  version: string;
  /** The system it is for, such as "linux-x64". */
  target: string;
  sha256: string;
  file: string;
}

/** Something that stands in the way, in words for the person. */
export class Obstacle extends Error {
  constructor(
    readonly title: string,
    text: string,
    /** What the app can do about it when the person presses its button. */
    readonly help: "again" | "install-wsl" | "install-linux" | "upgrade-wsl" | "restart" = "again",
  ) {
    super(text);
  }
}

/** The oldest C library that the ready-made Catervas runs with, as Ubuntu 22.04 and Debian 12 have it. */
const OLDEST_GLIBC = [2, 35] as const;
/** Where it is kept, beside the person's other programs and apart from Catervas's own data. */
const TOP = '"$HOME/.local/share/catervas-app"';

const folder = (archive: Archive) => `${archive.version}-${archive.sha256.slice(0, 12)}`;

/** What the system says about itself, before anything is copied into it. */
export interface Look {
  system: string;
  machine: string;
  glibc: string | null;
  freeMegabytes: number;
  ready: boolean;
}

export async function look(host: Host, archive: Archive): Promise<Look> {
  const script = [
    "echo system=$(uname -s)",
    "echo machine=$(uname -m)",
    "echo glibc=$( (getconf GNU_LIBC_VERSION 2>/dev/null || true) | cut -d ' ' -f 2)",
    `echo free=$(df -Pk "$HOME" | tail -n 1 | awk '{ print int($4 / 1024) }')`,
    `test -f ${TOP}/${folder(archive)}/.whole && echo ready=yes || echo ready=no`,
  ].join("; ");
  // The first start of Linux after the computer started can take many seconds.
  const answer = await run(host, script, { limitMs: 90_000 });
  const value = (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(answer.out)?.[1]?.trim() ?? "";
  if (answer.code !== 0 || value("system") === "") {
    throw new Obstacle(`${host.name} did not start`, tidy(answer.error || answer.out) || "Restart the computer, then open Catervas again.", "again");
  }
  return { system: value("system"), machine: value("machine"), glibc: value("glibc") || null, freeMegabytes: Number(value("free")) || 0, ready: value("ready") === "yes" };
}

/**
 * Take every copy of the ready-made Catervas out of the system, and the person's workspaces with it only when they
 * asked for that. Windows removes the app itself, and knows nothing of what is inside Linux.
 */
export async function remove(host: Host, work: boolean): Promise<void> {
  // Go and others keep downloads in folders that nobody can write to. They stopped the removal halfway, after the
  // record of the agents was gone already.
  const open = work ? 'find "$HOME/.catervas/" -type d ! -perm -u+w -exec chmod u+w {} + 2>/dev/null; ' : "";
  const answer = await run(host, `${open}rm -rf ${TOP}${work ? ' "$HOME/.catervas"' : ""}`, { limitMs: 300_000 });
  if (answer.code !== 0) throw new Obstacle("Catervas was not removed", tidy(answer.error) || "Try again.");
}

/** The archive for a system, such as "linux-x64". */
export function targetOf(seen: Pick<Look, "system" | "machine">): string {
  const system = seen.system === "Darwin" ? "darwin" : seen.system.toLowerCase();
  const machine = seen.machine === "x86_64" || seen.machine === "amd64" ? "x64" : seen.machine === "aarch64" || seen.machine === "arm64" ? "arm64" : seen.machine;
  return `${system}-${machine}`;
}

/** Why the ready-made Catervas cannot run there, or null when it can. */
export function obstacle(seen: Look, archive: Archive, host: string): Obstacle | null {
  if (targetOf(seen) !== archive.target) {
    return new Obstacle("This app is for another kind of computer", `${host} runs on ${seen.machine}. Download the app for that kind of computer from catervas.com.`);
  }
  if (seen.system === "Linux") {
    const [major = 0, minor = 0] = (seen.glibc ?? "").split(".").map(Number);
    if (major < OLDEST_GLIBC[0] || (major === OLDEST_GLIBC[0] && minor < OLDEST_GLIBC[1])) {
      return new Obstacle(`${host} is too old for Catervas`, "Catervas needs Ubuntu 22.04, Debian 12 or a newer Linux system.");
    }
  }
  if (!seen.ready && seen.freeMegabytes < 1_000) {
    return new Obstacle("The disk is almost full", `Catervas needs 1 GB of free space in ${host}. It has ${seen.freeMegabytes} MB.`);
  }
  return null;
}

/**
 * Put the ready-made Catervas in its place. It is unpacked into a folder of its own while its SHA-256 is worked out,
 * and gets its real name only when the sum is the one this app was built with. So a broken or changed archive, or an
 * unpacking that was cut short, is never started.
 */
export async function unpack(host: Host, archive: Archive, onProgress: (part: number) => void = () => undefined): Promise<void> {
  const fresh = `.new-${randomBytes(6).toString("hex")}`;
  const total = fs.statSync(archive.file).size;
  const sum = createHash("sha256");
  let done = 0;
  const counted = new Transform({
    transform(bytes: Buffer, _encoding, next) {
      sum.update(bytes);
      done += bytes.length;
      onProgress(done / total);
      next(null, bytes);
    },
  });
  const input = fs.createReadStream(archive.file, { highWaterMark: 256 * 1024 });
  input.on("error", (error) => counted.destroy(error));
  const answer = await run(host, `umask 077; mkdir -p ${TOP}/${fresh} && tar -xzf - -C ${TOP}/${fresh}`, { input: input.pipe(counted), limitMs: 300_000 });
  const discard = () => run(host, `rm -rf ${TOP}/${fresh}`);
  if (answer.code !== 0) {
    await discard();
    throw new Obstacle("Catervas could not be copied", tidy(answer.error) || "Try again.");
  }
  if (sum.digest("hex") !== archive.sha256) {
    await discard();
    throw new Obstacle("This copy of the app is damaged", "Download the app again from catervas.com, and install it again.");
  }
  const name = folder(archive);
  // An earlier folder of the same name without its mark is one that was never whole.
  const placed = await run(host, `cd ${TOP} && touch ${fresh}/.whole && { test -f ${name}/.whole && rm -rf ${fresh} || { rm -rf ${name}; mv ${fresh} ${name}; }; }`);
  if (placed.code !== 0) throw new Obstacle("Catervas could not be copied", tidy(placed.error) || "Try again.");
}

/** The script that opens the connection to Catervas. */
export function desktopScript(archive: Archive): string {
  return `exec ${TOP}/${folder(archive)}/bin/catervas desktop`;
}

/** One line of a message that a system program wrote. */
export function tidy(text: string): string {
  return text.replaceAll("\0", "").replace(/\s+/g, " ").trim().slice(0, 300);
}
