import { spawn } from "node:child_process";
import fs from "node:fs";
import { readable, wslProgram } from "./host.js";

/** One Linux system of WSL. */
export interface LinuxSystem {
  name: string;
  /** The one that Windows opens when none is named. */
  main: boolean;
  /** The version of WSL it runs on. Catervas needs 2. */
  version: number;
}

/** Linux systems that other programs keep for themselves. A person has nothing in them. */
const TOOLS = /^(docker-desktop(-data)?|rancher-desktop(-data)?|podman-.*)$/i;

/**
 * The answer of `wsl --list --verbose`. Its words are in the language of Windows, so only its shape is read: a star
 * for the main system, the name, a word for its state, and the version.
 */
export function readSystems(text: string): LinuxSystem[] {
  const systems: LinuxSystem[] = [];
  for (const line of text.replaceAll("\0", "").split(/\r?\n/)) {
    const found = /^\s*(\*)?\s*(\S.*?)\s{2,}\S.*?\s+([12])\s*$/.exec(line);
    if (found) systems.push({ name: found[2]!, main: found[1] === "*", version: Number(found[3]) });
  }
  return systems;
}

/**
 * The Linux system that Catervas uses: the one the person chose before, or else the main one, or else the first that
 * is not another program's own. One on WSL 2 goes before one on WSL 1, which cannot run Catervas.
 */
export function chooseSystem(systems: LinuxSystem[], chosen: string | null): LinuxSystem | null {
  const own = systems.filter((system) => !TOOLS.test(system.name));
  const kept = own.find((system) => system.name === chosen);
  if (kept) return kept;
  const rank = (system: LinuxSystem) => (system.version === 2 ? 0 : 2) + (system.main ? 0 : 1);
  return [...own].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** Run wsl.exe itself and give what it says. */
export function wsl(args: string[], limitMs = 30_000): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    const child = spawn(wslProgram(), args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WSL_UTF8: "1" } });
    const timer = setTimeout(() => child.kill(), limitMs);
    child.stdout.on("data", (bytes: Buffer) => parts.push(bytes));
    child.stderr.on("data", (bytes: Buffer) => parts.push(bytes));
    child.once("error", () => {
      clearTimeout(timer);
      resolve({ code: null, out: "" });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out: readable(Buffer.concat(parts)) });
    });
  });
}

/** Every Linux system of WSL. None when WSL is not on this computer, and null when Windows gave no answer in time. */
export async function linuxSystems(): Promise<LinuxSystem[] | null> {
  if (!fs.existsSync(wslProgram())) return [];
  const { code, out } = await wsl(["--list", "--verbose"], 60_000);
  return code === null ? null : readSystems(out);
}
