import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { macKeychainStore, secretToolStore, systemKeyStore, type KeyStore } from "../src/keychain.js";
import { loadVaultKey, Vault } from "../src/vault.js";
import { startDaemon, type LibraryConnector } from "../src/index.js";
import { Client, backUp, tempHome } from "./helpers.js";

/** A keychain kept in memory, which can be told to refuse or to give back the wrong key. */
function memoryStore(options: { refuse?: boolean; garble?: boolean } = {}): KeyStore & { value: string | null } {
  const store = {
    name: "a test keychain",
    value: null as string | null,
    read() {
      return options.garble && store.value ? "0".repeat(64) : store.value;
    },
    write(key: string) {
      if (options.refuse) throw new Error("locked");
      store.value = key;
    },
  };
  return store;
}

let home: string;
let enc: string;
let keyFile: string;

beforeEach(() => {
  home = tempHome();
  enc = path.join(home, "vault.enc");
  keyFile = path.join(home, "vault.key");
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the vault's key with a keychain", () => {
  it("is kept in the keychain, and no key file is written", () => {
    const store = memoryStore();
    const vault = new Vault(enc, keyFile, store);
    vault.set("a", "secret");
    expect(store.value).toBe(vault.key.toString("hex"));
    expect(fs.existsSync(keyFile)).toBe(false);
    expect(new Vault(enc, keyFile, store).get("a")).toBe("secret");
  });

  it("moves an existing key file into the keychain, and the saved secrets still open", () => {
    new Vault(enc, keyFile, null).set("a", "secret");
    const before = fs.readFileSync(keyFile, "utf8");
    const store = memoryStore();
    expect(new Vault(enc, keyFile, store).get("a")).toBe("secret");
    expect(store.value).toBe(before);
    expect(fs.existsSync(keyFile)).toBe(false);
  });

  it("keeps the key file when the keychain refuses the key", () => {
    new Vault(enc, keyFile, null).set("a", "secret");
    expect(new Vault(enc, keyFile, memoryStore({ refuse: true })).get("a")).toBe("secret");
    expect(fs.existsSync(keyFile)).toBe(true);
  });

  it("keeps the key file when the keychain gives back a different key", () => {
    new Vault(enc, keyFile, null).set("a", "secret");
    expect(new Vault(enc, keyFile, memoryStore({ garble: true })).get("a")).toBe("secret");
    expect(fs.existsSync(keyFile)).toBe(true);
  });

  it("writes a key file for a new vault when the keychain refuses", () => {
    const vault = new Vault(enc, keyFile, memoryStore({ refuse: true }));
    expect(fs.readFileSync(keyFile, "utf8")).toBe(vault.key.toString("hex"));
  });

  it("uses whichever key opens the saved secrets, and puts that one in the keychain", () => {
    new Vault(enc, keyFile, null).set("a", "secret");
    const right = fs.readFileSync(keyFile, "utf8");
    const store = memoryStore();
    store.value = "ab".repeat(32); // left over from an earlier Catervas folder at the same place
    expect(new Vault(enc, keyFile, store).get("a")).toBe("secret");
    expect(store.value).toBe(right);
    expect(fs.existsSync(keyFile)).toBe(false);
  });

  it("refuses with a plain reason, and never makes a new key, when saved secrets have no key", () => {
    new Vault(enc, keyFile, null).set("a", "secret");
    fs.rmSync(keyFile);
    const saved = fs.readFileSync(enc);
    const store = memoryStore();
    expect(() => loadVaultKey(enc, keyFile, store)).toThrow(/may be locked: unlock it.*desktop session.*vault\.key/);
    expect(fs.readFileSync(enc).equals(saved)).toBe(true);
    expect(fs.existsSync(keyFile)).toBe(false);
    expect(store.value).toBeNull();
  });

  it("refuses the same way without a keychain", () => {
    new Vault(enc, keyFile, null).set("a", "secret");
    fs.writeFileSync(keyFile, "cd".repeat(32));
    expect(() => new Vault(enc, keyFile, null)).toThrow(/cannot open its saved keys/);
    expect(fs.readFileSync(keyFile, "utf8")).toBe("cd".repeat(32));
  });
});

describe("which keychain Catervas uses", () => {
  it("is none in the tests, so they never touch the owner's keychain", () => {
    expect(process.env.CATERVAS_KEYCHAIN).toBe("off");
    expect(systemKeyStore(home)).toBeNull();
  });

  it("uses none when CATERVAS_KEYCHAIN is off", () => {
    expect(systemKeyStore(home, { ...process.env, CATERVAS_KEYCHAIN: "off" })).toBeNull();
  });

  it("uses none on Linux without a desktop session to reach the keyring through", () => {
    if (process.platform !== "linux") return;
    expect(systemKeyStore(home, { PATH: process.env.PATH })).toBeNull();
  });
});

/** A stand-in program that writes down how it was called and what it was given on its input. */
function recorder(name: string, answer: string): { program: string; calls: () => { args: string[]; input: string }[] } {
  const dir = path.join(home, "bin");
  fs.mkdirSync(dir, { recursive: true });
  const log = path.join(home, `${name}.log`);
  const program = path.join(dir, name);
  fs.writeFileSync(
    program,
    `#!/usr/bin/env node\n` +
      `const fs = require("node:fs");\n` +
      `let input = ""; try { input = fs.readFileSync(0, "utf8"); } catch {}\n` +
      `fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), input }) + "\\n");\n` +
      `process.stdout.write(${JSON.stringify(answer)});\n`,
    { mode: 0o755 },
  );
  return {
    program,
    calls: () =>
      fs.existsSync(log)
        ? fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line))
        : [],
  };
}

describe("the keychain programs", () => {
  const key = "9f".repeat(32);

  it("gives the key to secret-tool on its input, never in its arguments", () => {
    const tool = recorder("secret-tool", key);
    const store = secretToolStore("/some/catervas home", tool.program);
    store.write(key);
    expect(store.read()).toBe(key);
    const [write, read] = tool.calls();
    expect(write!.args.slice(0, 1)).toEqual(["store"]);
    expect(write!.args).toEqual(expect.arrayContaining(["folder", "/some/catervas home"]));
    expect(write!.input).toBe(key);
    expect(read!.args).toEqual(["lookup", "service", "Catervas", "folder", "/some/catervas home"]);
    for (const call of tool.calls()) expect(call.args.join(" ")).not.toContain(key);
  });

  it("gives the key to the macOS security program on its input, never in its arguments", () => {
    const tool = recorder("security", key);
    const store = macKeychainStore('/Users/someone/"catervas"', tool.program);
    store.write(key);
    expect(store.read()).toBe(key);
    const [write, read] = tool.calls();
    expect(write!.args).toEqual(["-i"]);
    expect(write!.input).toBe(
      `add-generic-password -U -s "Catervas" -a "/Users/someone/\\"catervas\\"" -w "${key}"\n`,
    );
    expect(read!.args).toEqual([
      "find-generic-password",
      "-s",
      "Catervas",
      "-a",
      '/Users/someone/"catervas"',
      "-w",
    ]);
    for (const call of tool.calls()) expect(call.args.join(" ")).not.toContain(key);
  });

  it("reads no key when the program fails", () => {
    expect(secretToolStore(home, path.join(home, "missing")).read()).toBeNull();
    expect(macKeychainStore(home, path.join(home, "missing")).read()).toBeNull();
  });
});

describe("a backup when the key is in the keychain", () => {
  it("carries the key, so that it can be put back on its own", async () => {
    const store = memoryStore();
    const client = new Client(await startDaemon({ home, port: 0, keyStore: store }));
    try {
      const connector = await client.call<LibraryConnector>("POST", "/api/connectors", {
        kind: "stdio",
        name: "database",
        command: "db-mcp",
        secrets: ["DB_PASSWORD"],
      });
      const agent = await client.createAgent({ name: "keeper", start: false });
      await client.call("POST", `/api/agents/${agent.id}/connectors`, {
        connectorId: connector.id,
        secrets: { DB_PASSWORD: "hunter2" },
      });
      expect(fs.existsSync(keyFile)).toBe(false);
      const made = await backUp(client);
      const saved = path.join(home, "backups", made.name);
      expect(fs.readFileSync(path.join(saved, "vault.key"), "utf8")).toBe(store.value);
      // The backup opens with no keychain at all.
      expect(() => new Vault(path.join(saved, "vault.enc"), path.join(saved, "vault.key"), null)).not.toThrow();
    } finally {
      await client.destroyAll();
      await client.daemon.close();
    }
  });
});
