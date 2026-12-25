import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentPaths, daemonPaths, dbFile } from "@catervas/core";
import {
  createBackup,
  listBackups,
  restoreBackup,
  type AgentView,
  type BackupState,
  type Finding,
} from "../src/index.js";
import { modelSecretKey } from "../src/model-center.js";
import { Vault } from "../src/vault.js";
import { Client, PNG, backUp, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
});

afterEach(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("backup and restore", () => {
  it("brings back an agent that was deleted, with its history, its key and its own files", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Kept" });
    const agent = await client.createAgent({ name: "keeper", groupId: group.id, start: false });
    const { sources } = await client.call<{ sources: { id: string }[] }>("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-proj-in-the-backup-openai-KEEP" });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "write note.txt remembered");
    await client.call("POST", `/api/agents/${agent.id}/stop`);

    const made = await backUp(client);
    expect(made.bytes).toBeGreaterThan(0);
    expect((await client.call<{ name: string }[]>("GET", "/api/backups")).map((b) => b.name)).toEqual([
      made.name,
    ]);

    // Everything is lost.
    await client.call("DELETE", `/api/agents/${agent.id}`);
    expect(await client.call<AgentView[]>("GET", "/api/agents")).toEqual([]);
    await client.daemon.close();

    restoreBackup(home, made.name);
    client = await boot(home);

    const back = await client.agent(agent.id);
    expect(back.name).toBe("keeper");
    expect(back.group).toMatchObject({ id: group.id, name: "Kept" });
    expect((await client.events(agent.id)).length).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(agentPaths(agent.id, home).home, "note.txt"), "utf8")).toBe(
      "remembered",
    );

    // The key came back with it and still reaches the agent.
    await client.call("POST", `/api/agents/${agent.id}/start`);
    const fresh = await client.newSession(agent.id);
    // The agent itself holds only a stand-in for the key. The real one stays in the vault.
    expect(await client.ask(agent.id, fresh.id, "env FAKE_OPENAI_KEY")).toMatch(/^sk-catervas-standin-/);
    expect(new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key")).get(modelSecretKey(agent.id, sources[0]!.id))).toBe("sk-proj-in-the-backup-openai-KEEP");
  });

  it("can be made while agents are working", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 20 20");
    const made = await createBackup(home);
    expect(listBackups(home).map((backup) => backup.name)).toContain(made.name);
    await client.waitForEvents(agent.id, (events) =>
      events.some((stored) => stored.event.type === "turn.end"),
    );
  });

  it("leaves workspaces out", async () => {
    const agent = await client.createAgent({ start: false });
    fs.writeFileSync(path.join(agentPaths(agent.id, home).workspace, "big.bin"), "x".repeat(1000));
    const made = await createBackup(home);
    expect(
      fs.existsSync(path.join(home, "backups", made.name, "agents", agent.id, "workspace")),
    ).toBe(false);
  });

  it("brings back a workspace's pictures", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "launch" });
    const send = await fetch(`${client.daemon.url}/api/groups/${group.id}/files?name=dot.png`, {
      method: "POST",
      headers: { authorization: `Bearer ${client.daemon.token}`, "content-type": "image/png" },
      body: PNG,
    });
    const file = (await send.json()) as { id: string };
    const made = await createBackup(home);

    // The workspace is deleted, and its pictures with it.
    await client.call("DELETE", `/api/groups/${group.id}`);
    expect(fs.existsSync(path.join(home, "files", group.id))).toBe(false);
    await client.daemon.close();

    restoreBackup(home, made.name);
    client = await boot(home);
    expect(fs.readFileSync(path.join(home, "files", group.id, file.id))).toEqual(PNG);
    const got = await fetch(`${client.daemon.url}/api/groups/${group.id}/files/${file.id}`, {
      headers: { authorization: `Bearer ${client.daemon.token}` },
    });
    expect(Buffer.from(await got.arrayBuffer())).toEqual(PNG);
  });

  it("refuses to put back a backup that does not exist", () => {
    expect(() => restoreBackup(home, "no-such-backup")).toThrow(/no backup named/);
  });
});

describe("a backup of a large and busy Catervas", () => {
  /** An agent's own folder, with a file in it for each path given. */
  async function agentWith(files: Record<string, string>): Promise<string> {
    const agent = await client.createAgent({ start: false });
    const own = agentPaths(agent.id, home).home;
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(own, name)), { recursive: true });
      fs.writeFileSync(path.join(own, name), text);
    }
    return agent.id;
  }
  const inBackup = (name: string, agentId: string, file: string) =>
    path.join(home, "backups", name, "agents", agentId, "home", file);

  it("is made and listed when a link in an agent's folder leads nowhere", async () => {
    // As pnpm and npx leave them. In the backup the link leads nowhere, because it counts folders upwards.
    const id = await agentWith({ "note.txt": "kept" });
    fs.symlinkSync("../../nowhere/pnpm.js", path.join(agentPaths(id, home).home, "pnpm"));
    const made = await createBackup(home);
    expect(fs.readlinkSync(inBackup(made.name, id, "pnpm"))).toBe("../../nowhere/pnpm.js");
    expect(listBackups(home).map((backup) => backup.name)).toEqual([made.name]);
  });

  it("leaves out what programs download again by themselves, and keeps sign-ins and settings", async () => {
    const id = await agentWith({
      ".cache/pip/wheel": "big",
      ".npm/_cacache/content": "big",
      ".local/share/pnpm/store/v10/file": "big",
      ".cargo/registry/src/crate": "big",
      ".claude/.credentials.json": "sign-in",
      ".claude/projects/a/session.jsonl": "conversation",
      ".codex/auth.json": "sign-in",
      ".config/gh/hosts.yml": "sign-in",
      ".ssh/id_ed25519": "key",
      ".local/share/pnpm/global/tool": "installed",
      ".local/bin/tool": "installed",
      "notes/.cache/mine": "a folder of the agent's own with the same name",
    });
    const made = await createBackup(home);
    for (const gone of [".cache", ".npm", ".local/share/pnpm/store", ".cargo/registry"]) {
      expect(fs.existsSync(inBackup(made.name, id, gone)), gone).toBe(false);
    }
    for (const kept of [
      ".claude/.credentials.json", ".claude/projects/a/session.jsonl", ".codex/auth.json", ".config/gh/hosts.yml",
      ".ssh/id_ed25519", ".local/share/pnpm/global/tool", ".local/bin/tool", "notes/.cache/mine",
    ]) {
      expect(fs.existsSync(inBackup(made.name, id, kept)), kept).toBe(true);
    }
  });

  it("does not remove the left-out folders of an agent when it is put back", async () => {
    const id = await agentWith({ ".cache/pip/wheel": "big", ".local/share/pnpm/store/file": "big", "note.txt": "old" });
    const own = agentPaths(id, home).home;
    const made = await createBackup(home);
    fs.writeFileSync(path.join(own, "note.txt"), "new");
    fs.writeFileSync(path.join(own, "later.txt"), "made after the backup");
    await client.daemon.close();
    restoreBackup(home, made.name);
    client = await boot(home);
    expect(fs.readFileSync(path.join(own, "note.txt"), "utf8")).toBe("old");
    expect(fs.existsSync(path.join(own, "later.txt"))).toBe(false);
    expect(fs.existsSync(path.join(own, ".cache/pip/wheel"))).toBe(true);
    expect(fs.existsSync(path.join(own, ".local/share/pnpm/store/file"))).toBe(true);
  });

  it("keeps Catervas answering while it is made, and says how far it is", async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 3000; index++) files[`many/${index % 50}/${index}`] = "x".repeat(2000);
    await agentWith(files);
    const started = await client.call<BackupState>("POST", "/api/backups");
    expect(started.phase).toBe("running");
    const seen: number[] = [];
    let slowest = 0;
    for (;;) {
      const asked = performance.now();
      const state = await client.call<BackupState>("GET", "/api/backups/progress");
      slowest = Math.max(slowest, performance.now() - asked);
      if (state.phase !== "running") {
        expect(state.phase).toBe("done");
        break;
      }
      if (state.stage === "copying") seen.push(state.done);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(seen.length).toBeGreaterThan(2);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.every((done) => done >= 0 && done <= 1)).toBe(true);
    expect(seen.some((done) => done > 0 && done < 1)).toBe(true);
    expect(slowest).toBeLessThan(1000);
  });

  it("copies a database that is written to all the time, and does not start over at each write", async () => {
    const live = new Database(daemonPaths(home).db);
    live.exec("CREATE TABLE busy (words TEXT)");
    const add = live.prepare("INSERT INTO busy VALUES (?)");
    live.transaction(() => { for (let index = 0; index < 8000; index++) add.run("x".repeat(3500)); })();
    const writing = setInterval(() => add.run("y"), 2);
    try {
      const made = await Promise.race([
        createBackup(home),
        new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("The copy never ended.")), 8_000)),
      ]);
      const copy = new Database(dbFile(path.join(home, "backups", made.name)), { readonly: true });
      expect(copy.pragma("integrity_check", { simple: true })).toBe("ok");
      expect((copy.prepare("SELECT count(*) AS n FROM busy").get() as { n: number }).n).toBeGreaterThanOrEqual(8000);
      copy.close();
    } finally {
      clearInterval(writing);
      live.close();
    }
  });

  it("makes one backup at a time", async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 1000; index++) files[`many/${index}`] = "x";
    await agentWith(files);
    await Promise.all([client.call("POST", "/api/backups"), client.call("POST", "/api/backups")]);
    await backUp(client);
    expect(await client.call<unknown[]>("GET", "/api/backups")).toHaveLength(1);
  });

  it("stops when the person asks, and leaves nothing behind", async () => {
    const files: Record<string, string> = {};
    for (let index = 0; index < 3000; index++) files[`many/${index}`] = "x";
    await agentWith(files);
    await client.call("POST", "/api/backups");
    expect((await client.call<BackupState>("DELETE", "/api/backups/progress")).phase).toBe("stopped");
    expect(await client.call<unknown[]>("GET", "/api/backups")).toEqual([]);
    expect(fs.readdirSync(path.join(home, "backups"))).toEqual([]);
    // Another one can be made at once.
    expect((await backUp(client)).bytes).toBeGreaterThan(0);
  });

  it("never lists or puts back a backup that was cut off, and clears it away at the next one", async () => {
    // What a computer that went off in the middle leaves: the database is there, and the agents are not.
    const cut = path.join(home, "backups", ".unfinished-20261222-183248-999999999");
    fs.mkdirSync(cut, { recursive: true });
    fs.copyFileSync(daemonPaths(home).db, dbFile(cut));
    expect(listBackups(home)).toEqual([]);
    expect(() => restoreBackup(home, path.basename(cut))).toThrow(/no backup named/);
    const made = await createBackup(home);
    expect(fs.readdirSync(path.join(home, "backups"))).toEqual([made.name]);
  });

  it("lists a backup of an earlier version, whose size was not written down", async () => {
    const old = path.join(home, "backups", "20261101-101010");
    fs.mkdirSync(old, { recursive: true });
    fs.copyFileSync(daemonPaths(home).db, dbFile(old));
    expect(listBackups(home)).toMatchObject([{ name: "20261101-101010", bytes: null }]);
  });

  it("refuses before it copies anything when the disk has too little room, and keeps what is there", async () => {
    await agentWith({ "note.txt": "kept" });
    await expect(createBackup(home, undefined, { free: () => 1000 })).rejects.toThrow(/not enough room on the disk/i);
    expect(fs.readdirSync(path.join(home, "backups"))).toEqual([]);
  });

  it("leaves out a file that goes away while it copies, and says which files it could not read", async () => {
    const id = await agentWith({ "a.txt": "kept", "locked.txt": "closed" });
    const own = agentPaths(id, home).home;
    fs.chmodSync(path.join(own, "locked.txt"), 0o000);
    let removed = false;
    const made = await createBackup(home, undefined, {
      onProgress: (state) => {
        if (removed || state.stage !== "copying") return;
        removed = true;
        fs.rmSync(path.join(own, "a.txt"));
      },
    });
    expect(removed).toBe(true);
    // The administrator can read every file, so there nothing is left out.
    if (process.getuid?.() !== 0) expect(made.unread).toBe(1);
  });

  it("does not touch what Catervas holds when the name leads out of the backups", () => {
    for (const name of ["..", ".", "../..", ""]) expect(() => restoreBackup(home, name)).toThrow(/no backup named/);
    expect(fs.existsSync(daemonPaths(home).db)).toBe(true);
  });
});

describe("the setup check", () => {
  it("says what is fine and what needs attention, in plain words", async () => {
    const broken = await client.createAgent({ name: "fragile" });
    const session = await client.newSession(broken.id);
    await client.prompt(broken.id, session.id, "crash");
    await client.waitForAgent(broken.id, (agent) => agent.state === "error");

    const findings = await client.call<Finding[]>("GET", "/api/doctor");
    const texts = findings.map((finding) => finding.text);
    expect(texts.some((text) => /^Node\.js .* is new enough\.$/.test(text))).toBe(true);
    expect(texts).toContain("The git program is installed.");
    expect(texts).toContain("GitHub sign-in has no app of your own yet. Catervas shows the steps for one the first time you press Connect GitHub.");
    expect(findings).toContainEqual({
      level: "problem",
      text: expect.stringMatching(/^fragile stopped with a problem: /),
    });
    expect(texts).toContain("1 agent, 0 running.");
  });
});
