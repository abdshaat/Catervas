import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Some harnesses do not speak ACP themselves and need a small helper program
 * that does it for them. Catervas fetches the helper by itself the first time such a
 * harness is used and keeps it under its own folder. The helper is installed
 * without the copy of the harness it would normally bundle, because Catervas points
 * it at the copy already on the machine.
 */
export interface BridgeSpec {
  package: string;
  version: string;
  /**
   * True to keep the package's optional parts, for a package whose real program comes in one, such as
   * `@anthropic-ai/claude-code` 2.x, which keeps its program for each kind of computer in an optional package.
   */
  optional?: boolean;
  /**
   * A file inside the package to run with Node after the install, from the install's folder. npm 12 no longer runs a
   * package's own install script when it is installed this way, and Claude Code 2.x needs its `install.cjs` to put
   * its program in place.
   */
  setup?: string;
}

/** The file that says a helper with a `setup` step finished it, so that a stopped install is done again. */
const READY_FILE = ".catervas-ready";

const INSTALL_TIMEOUT_MS = 180_000;
const installing = new Map<string, Promise<string>>();

function entryPoint(dir: string, spec: BridgeSpec): string | null {
  const root = path.join(dir, "node_modules", ...spec.package.split("/"));
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
      bin?: string | Record<string, string>;
      main?: string;
    };
    const bin =
      typeof manifest.bin === "string"
        ? manifest.bin
        : (Object.values(manifest.bin ?? {})[0] ?? manifest.main);
    return bin ? path.join(root, bin) : null;
  } catch {
    return null;
  }
}

/** The lock files of the helpers that Catervas names itself: every package below them, with its version and checksum. */
const LOCKED = fileURLToPath(new URL("../assets/helpers/", import.meta.url));

/** The folder with the lock file of this helper at this version, or null for a helper that somebody else described. */
export function lockOf(spec: Pick<BridgeSpec, "package" | "version">, top = LOCKED): string | null {
  for (const name of fs.existsSync(top) ? fs.readdirSync(top) : []) {
    const dir = path.join(top, name);
    const { dependencies } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    if (dependencies[spec.package] === spec.version) return dir;
  }
  return null;
}

/**
 * How npm fetches a helper. No package may run a script of its own while it is installed. With a lock file, npm takes
 * exactly the packages that Catervas was tested with, and refuses one whose checksum differs.
 */
export function npmArguments(dir: string, spec: BridgeSpec, locked: boolean): string[] {
  const common = ["--prefix", dir, ...(spec.optional ? [] : ["--omit=optional"]), "--ignore-scripts", "--no-audit", "--no-fund"];
  return locked ? ["ci", ...common] : ["install", ...common, `${spec.package}@${spec.version}`];
}

function install(dir: string, spec: BridgeSpec): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  const lock = lockOf(spec);
  if (lock !== null) for (const file of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(lock, file), path.join(dir, file));
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  return new Promise<void>((resolve, reject) => {
    execFile(
      npm,
      npmArguments(dir, spec, lock !== null),
      { timeout: INSTALL_TIMEOUT_MS },
      (error, _stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              `Catervas could not fetch the helper it needs for this harness (${spec.package}). ` +
                `Check the internet connection and try again. ${stderr.trim().split("\n").pop() ?? ""}`,
            ),
          );
        } else resolve();
      },
    );
  }).then(() => (spec.setup === undefined ? undefined : runSetup(dir, spec, spec.setup)));
}

function runSetup(dir: string, spec: BridgeSpec, setup: string): Promise<void> {
  const root = path.join(dir, "node_modules", ...spec.package.split("/"));
  return new Promise<void>((resolve, reject) => {
    execFile(process.execPath, [path.join(root, setup)], { cwd: dir, timeout: INSTALL_TIMEOUT_MS }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(`Catervas fetched ${spec.package} but could not finish its install. ${stderr.trim().split("\n").pop() ?? ""}`));
        return;
      }
      fs.writeFileSync(path.join(dir, READY_FILE), `${spec.package}@${spec.version}\n`);
      resolve();
    });
  });
}

/** The name of a helper's folder, such as "agentclientprotocol-codex-acp-2.6.0". */
export function bridgeName(spec: Pick<BridgeSpec, "package" | "version">): string {
  return `${spec.package.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-/, "")}-${spec.version}`;
}

/** Where a helper is kept, inside Catervas's folder. */
export function bridgeDir(catervasHome: string, spec: BridgeSpec): string {
  return path.join(catervasHome, "bridges", bridgeName(spec));
}

/**
 * A package that a helper brought by the ready-made Catervas still lacks, because its makers' licence lets only them
 * hand it out. It is fetched from them, and used only when it is exactly the one that Catervas was built with.
 */
export interface MissingPackage {
  name: string;
  /** Its archive in npm's registry. */
  resolved: string;
  /** Its checksum, as a lock file has it: "sha512-" and the sum. */
  integrity: string;
}

/**
 * Complete a helper that travels with the ready-made Catervas (scripts/runtime/build.mjs) with the packages in its
 * missing.json. Each is unpacked beside its place and moved there whole.
 */
export async function completeHelper(dir: string, get: (address: string) => Promise<Buffer> = fetched): Promise<void> {
  const missing = JSON.parse(fs.readFileSync(path.join(dir, "missing.json"), "utf8")) as MissingPackage[];
  await Promise.all(
    missing.map(async ({ name, resolved, integrity }) => {
      const place = path.join(dir, "node_modules", ...name.split("/"));
      if (fs.existsSync(path.join(place, "package.json"))) return;
      if (!resolved.startsWith("https://registry.npmjs.org/")) throw new Error(`${name} comes from an address that is not npm's.`);
      const archive = await get(resolved);
      const [kind, sum] = integrity.split("-", 2);
      if (kind !== "sha512" || createHash("sha512").update(archive).digest("base64") !== integrity.slice(kind.length + 1) || !sum) {
        throw new Error(`${name} is not the package that Catervas was built with.`);
      }
      fs.mkdirSync(path.dirname(place), { recursive: true });
      const fresh = fs.mkdtempSync(path.join(dir, ".new-"));
      try {
        execFileSync("tar", ["-xzf", "-", "--strip-components", "1", "-C", fresh], { input: archive, stdio: ["pipe", "ignore", "ignore"] });
        fs.rmSync(place, { recursive: true, force: true });
        fs.renameSync(fresh, place);
      } finally {
        fs.rmSync(fresh, { recursive: true, force: true });
      }
    }),
  );
}

async function fetched(address: string): Promise<Buffer> {
  const answer = await fetch(address, { signal: AbortSignal.timeout(60_000) });
  if (!answer.ok) throw new Error(`npm's registry answered ${answer.status}.`);
  return Buffer.from(await answer.arrayBuffer());
}

const completing = new Map<string, Promise<string | null>>();

/** The helper that the ready-made Catervas brought (CATERVAS_HELPERS), or null when it brought none that works. */
function broughtHelper(spec: BridgeSpec): Promise<string | null> {
  const top = process.env.CATERVAS_HELPERS;
  if (!top || spec.setup !== undefined || spec.optional) return Promise.resolve(null);
  const dir = path.join(top, bridgeName(spec));
  if (!fs.existsSync(path.join(dir, "missing.json"))) return Promise.resolve(null);
  let pending = completing.get(dir);
  if (!pending) {
    pending = completeHelper(dir)
      .then(() => entryPoint(dir, spec))
      .catch((error: Error) => {
        console.error(`The helper ${spec.package} is fetched with npm instead: ${error.message}`);
        return null;
      })
      .finally(() => completing.delete(dir));
    completing.set(dir, pending);
  }
  return pending;
}

/** The folder with every helper that `entry`, a helper's program, is part of. A container gets it to read. */
export function helpersFolder(catervasHome: string, entry: string): string {
  const own = path.join(catervasHome, "bridges");
  const brought = process.env.CATERVAS_HELPERS;
  return brought && entry.startsWith(brought + path.sep) ? brought : own;
}

/** Make sure the helper is installed and return the program to run. */
export async function ensureBridge(catervasHome: string, spec: BridgeSpec): Promise<string> {
  const brought = await broughtHelper(spec);
  if (brought !== null) return brought;
  const dir = bridgeDir(catervasHome, spec);
  const existing = entryPoint(dir, spec);
  const ready = spec.setup === undefined || fs.existsSync(path.join(dir, READY_FILE));
  if (existing !== null && fs.existsSync(existing) && ready) return existing;

  let pending = installing.get(dir);
  if (!pending) {
    pending = install(dir, spec)
      .then(() => {
        const entry = entryPoint(dir, spec);
        if (entry === null) throw new Error(`The helper ${spec.package} was fetched but is unusable.`);
        return entry;
      })
      .finally(() => installing.delete(dir));
    installing.set(dir, pending);
  }
  return pending;
}
