import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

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

function install(dir: string, spec: BridgeSpec): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  return new Promise<void>((resolve, reject) => {
    execFile(
      npm,
      [
        "install",
        "--prefix",
        dir,
        ...(spec.optional ? [] : ["--omit=optional"]),
        "--no-audit",
        "--no-fund",
        `${spec.package}@${spec.version}`,
      ],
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

/** Where a helper is kept, inside Catervas's folder. */
export function bridgeDir(catervasHome: string, spec: BridgeSpec): string {
  const name = `${spec.package.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-/, "")}-${spec.version}`;
  return path.join(catervasHome, "bridges", name);
}

/** Make sure the helper is installed and return the program to run. */
export function ensureBridge(catervasHome: string, spec: BridgeSpec): Promise<string> {
  const dir = bridgeDir(catervasHome, spec);
  const existing = entryPoint(dir, spec);
  const ready = spec.setup === undefined || fs.existsSync(path.join(dir, READY_FILE));
  if (existing !== null && fs.existsSync(existing) && ready) return Promise.resolve(existing);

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
