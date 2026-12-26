import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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

/** Run wsl.exe itself and give what it says. `onText` hears it as it comes. */
export function wsl(args: string[], limitMs = 30_000, onText: (text: string) => void = () => undefined): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    const child = spawn(wslProgram(), args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WSL_UTF8: "1" } });
    const timer = setTimeout(() => child.kill(), limitMs);
    child.stdout.on("data", (bytes: Buffer) => {
      parts.push(bytes);
      onText(readable(bytes));
    });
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

/** The Linux system that the app installs for a person who has none. */
export const UBUNTU = "Ubuntu-24.04";

/** Start a program of Windows by its full path. Gives its exit code, or null when it did not start. */
export function windowsProgram(name: string, args: string[]): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", name), args, { windowsHide: true, stdio: "ignore" });
    child.once("error", () => resolve(null));
    child.once("close", resolve);
  });
}

/** Whether the part of Windows that runs Linux is on this computer, and only a Linux system is missing. */
export async function hasWsl(): Promise<boolean> {
  return fs.existsSync(wslProgram()) && (await wsl(["--version"])).code === 0;
}

/**
 * Ask Windows to install WSL, without a Linux system. Windows shows its own question for permission. No black window
 * of a terminal opens for it.
 */
export async function installWsl(): Promise<boolean> {
  const command = `$done = Start-Process -FilePath '${wslProgram()}' -ArgumentList '--install','--no-distribution' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $done.ExitCode`;
  const code = await windowsProgram(path.win32.join("WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", command]);
  // Windows also says 3010 for "done, after a restart".
  return code === 0 || code === 3010;
}

/** The last percentage in what wsl.exe wrote, from 0 to 1, or null when there is none. */
export function percentIn(text: string): number | null {
  const last = [...text.matchAll(/(\d{1,3})(?:[.,]\d+)?\s?%/g)].at(-1);
  return last ? Math.min(100, Number(last[1])) / 100 : null;
}

/** A name that Linux takes, from the person's name in Windows. */
export function linuxName(name: string): string {
  const plain = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9_-]/g, "").replace(/^[^a-z]+/, "").slice(0, 30);
  return plain === "" || TAKEN.has(plain) ? "me" : plain;
}
const TAKEN = new Set(["root", "admin", "adm", "sudo", "daemon", "bin", "sys", "sync", "games", "man", "lp", "mail", "news", "uucp", "proxy", "backup", "list", "irc", "nobody", "users", "staff", "ubuntu", "test"]);

/**
 * The script that makes the person in a new Linux system, run as its administrator. The person has no password there.
 * Windows opens Linux as its administrator for them without one: `wsl -u root`.
 */
export function makePerson(name: string): string {
  return [
    "set -e",
    `id ${name} >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --groups adm,sudo ${name}`,
    // The systemd setting that Ubuntu brings is kept.
    `grep -q '^default=' /etc/wsl.conf 2>/dev/null || printf '\\n[user]\\ndefault=${name}\\n' >> /etc/wsl.conf`,
  ].join("; ");
}

/**
 * Install Ubuntu, with the person in it, and no terminal at any moment. `onPart` hears how far it is, or null while
 * Windows does not say.
 */
export async function installLinux(person: string, onPart: (part: number | null) => void): Promise<{ done: true } | { done: false; said: string }> {
  onPart(null);
  const { code, out } = await wsl(["--install", UBUNTU, "--no-launch"], 30 * 60_000, (text) => {
    const part = percentIn(text);
    if (part !== null) onPart(part);
  });
  const systems = (await linuxSystems()) ?? [];
  if (!systems.some((system) => system.name === UBUNTU)) return { done: false, said: code === 0 ? "" : out };
  onPart(null);
  const made = await wsl(["--distribution", UBUNTU, "--user", "root", "--exec", "/bin/sh", "-c", makePerson(linuxName(person))], 5 * 60_000);
  if (made.code !== 0) return { done: false, said: made.out };
  // The next start of the system opens it as the person.
  await wsl(["--terminate", UBUNTU]);
  return { done: true };
}

/** Open the app one time after Windows starts again, so that the person need not look for it. */
export async function openAfterRestart(program: string, store: boolean): Promise<void> {
  // Windows keeps what an app of its Store writes there to that app, so it has no effect.
  if (store) return;
  await windowsProgram("reg.exe", ["add", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce", "/v", "Catervas", "/t", "REG_SZ", "/d", `"${program}"`, "/f"]);
}

/**
 * Hold Linux awake while the installer has the app closed. Windows stops Linux 15 seconds after the last connection to
 * it, and Catervas and its agents with it. The program goes on when the app ends, and ends by itself.
 */
export function keepLinuxAwake(system: string): void {
  const child = spawn(wslProgram(), ["--distribution", system, "--exec", "/bin/sleep", "180"], { detached: true, windowsHide: true, stdio: "ignore" });
  child.on("error", () => undefined);
  child.unref();
}
