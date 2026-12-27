import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setting } from "@catervas/core/paths";

/**
 * A place outside Catervas's folder that keeps the vault's key: the operating
 * system's keychain. `read` gives the key, or null when none is kept there.
 * `write` keeps a key there, and throws when it cannot.
 */
export interface KeyStore {
  /** Where the key is kept, in words, for `catervas doctor`. */
  readonly name: string;
  read(): string | null;
  write(key: string): void;
}

const TIMEOUT_MS = 5_000;
/** A locked keychain asks the person for their password before it answers, which takes a while. */
const READ_TIMEOUT_MS = 60_000;
const SERVICE = "Catervas";

function onPath(program: string, env: NodeJS.ProcessEnv): boolean {
  return (env.PATH ?? "")
    .split(path.delimiter)
    .filter((dir) => dir !== "")
    .some((dir) => {
      try {
        fs.accessSync(path.join(dir, program), fs.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
}

/**
 * The GNOME keyring and anything else that speaks the Secret Service, through
 * its own `secret-tool` program. The key goes in on standard input, so it never
 * appears in the list of running programs.
 */
export function secretToolStore(catervasHome: string, program = "secret-tool"): KeyStore {
  const attributes = ["service", SERVICE, "folder", catervasHome];
  const lookup = (service: string): string | null => {
    try {
      const value = execFileSync(program, ["lookup", "service", service, "folder", catervasHome], {
        encoding: "utf8",
        timeout: READ_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      return value === "" ? null : value;
    } catch {
      // Nothing kept there, or no keyring to ask: either way, no key from here.
      return null;
    }
  };
  return {
    name: "the system keyring (Secret Service)",
    read() {
      return lookup(SERVICE);
    },
    write(key) {
      execFileSync(program, ["store", `--label=${SERVICE} vault key (${catervasHome})`, ...attributes], {
        input: key,
        timeout: TIMEOUT_MS,
        stdio: ["pipe", "ignore", "pipe"],
      });
    },
  };
}

/** Quote a value for the command language of `security -i`. */
function quoted(value: string): string {
  return `"${value.replace(/(["\\])/g, "\\$1")}"`;
}

/**
 * The macOS Keychain, through its own `security` program. The command that
 * stores the key is given on standard input to `security -i`, so the key never
 * appears in the list of running programs.
 */
export function macKeychainStore(catervasHome: string, program = "security"): KeyStore {
  const find = (service: string): string | null => {
    try {
      const value = execFileSync(
        program,
        ["find-generic-password", "-s", service, "-a", catervasHome, "-w"],
        { encoding: "utf8", timeout: READ_TIMEOUT_MS, stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
      return value === "" ? null : value;
    } catch {
      return null;
    }
  };
  return {
    name: "the macOS Keychain",
    read() {
      return find(SERVICE);
    },
    write(key) {
      const command = `add-generic-password -U -s ${quoted(SERVICE)} -a ${quoted(catervasHome)} -w ${quoted(key)}\n`;
      execFileSync(program, ["-i"], {
        input: command,
        timeout: TIMEOUT_MS,
        stdio: ["pipe", "ignore", "pipe"],
      });
    },
  };
}

/**
 * The operating system's keychain for this Catervas folder, or null where there is
 * none to use. Each Catervas folder has its own entry, so a second copy of Catervas (a
 * test, or a trial with its own CATERVAS_HOME) never reads or replaces another's key.
 * CATERVAS_KEYCHAIN=off keeps the key in a file, as the tests do.
 */
export function systemKeyStore(catervasHome: string, env: NodeJS.ProcessEnv = process.env): KeyStore | null {
  if (setting("KEYCHAIN", env) === "off") return null;
  if (process.platform === "darwin" && onPath("security", env)) return macKeychainStore(catervasHome);
  // The Secret Service is reached over the desktop session's message bus; without one there is nothing to ask.
  if (process.platform === "linux" && env.DBUS_SESSION_BUS_ADDRESS && onPath("secret-tool", env)) {
    return secretToolStore(catervasHome);
  }
  return null;
}
