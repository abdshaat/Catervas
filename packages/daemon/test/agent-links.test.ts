import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { saveAttachments } from "../src/attachments.js";
import { syncSkills } from "../src/library.js";
import { DiskProjectFolder } from "../src/project-folder.js";
import { skillInstructions } from "../src/skill-files.js";
import { programRecords } from "../src/storage.js";
import { readRecord, recordFiles, subAgentOf } from "../src/usage-records.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * An agent can put a link or a pipe anywhere in its own folders, also an agent in a container, whose folders are on
 * this computer. Catervas works in these folders with the person's own rights. So it follows no link out of them, and
 * no pipe makes it wait (security check of 25 December 2026).
 */

const THREAD = "11111111-2222-4333-8444-555555555555";
let home: string;
let outside: string;
let client: Client;

beforeAll(async () => {
  home = tempHome();
  outside = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  for (const folder of [home, outside]) fs.rmSync(folder, { recursive: true, force: true });
});

/** A folder outside every agent's, with one file, and what checks that it is still like that. */
function personal(name: string, file = "mine.txt"): { dir: string; file: string; same: () => void } {
  const dir = path.join(outside, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), "the person's own");
  return {
    dir,
    file: path.join(dir, file),
    same: () => {
      expect(fs.readdirSync(dir)).toEqual([file]);
      expect(fs.readFileSync(path.join(dir, file), "utf8")).toBe("the person's own");
    },
  };
}
const folder = (name: string) => {
  const dir = path.join(outside, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const pipes = process.platform !== "win32";

describe("a link in the place of a folder that Catervas writes to", () => {
  it("gets no skills, and nothing behind it is deleted", () => {
    const theirs = personal("skills-target");
    const mine = folder("skills-home");
    const shelf = folder("skills-shelf");
    fs.mkdirSync(path.join(shelf, "one"));
    fs.writeFileSync(path.join(shelf, "one", "SKILL.md"), "---\nname: one\ndescription: One.\n---\n");
    fs.symlinkSync(theirs.dir, path.join(mine, "skills"));
    syncSkills([{ name: "one", dir: shelf }], path.join(mine, "skills"), mine);
    theirs.same();
    // Without the link they are written.
    syncSkills([{ name: "one", dir: shelf }], path.join(mine, "real"), mine);
    expect(fs.existsSync(path.join(mine, "real", "one", "SKILL.md"))).toBe(true);
  });

  it("gets no attachments", async () => {
    const theirs = personal("attachments-target");
    const project = folder("attachments-project");
    const given = path.join(folder("attachments-upload"), "a.txt");
    fs.writeFileSync(given, "words");
    fs.symlinkSync(theirs.dir, path.join(project, "attachments"));
    await expect(saveAttachments(project, [{ name: "a.txt", path: given, bytes: 5 } as never])).rejects.toThrow(/leads outside its project folder/);
    theirs.same();
  });

  it("does not stop an agent's start, which leaves the file behind it as it is", async () => {
    const agent = await client.createAgent({ name: "linked", start: false });
    const theirs = personal("git-target");
    const paths = agentPaths(agent.id, home);
    fs.mkdirSync(paths.home, { recursive: true });
    fs.rmSync(path.join(paths.home, ".gitconfig"), { force: true });
    fs.symlinkSync(theirs.file, path.join(paths.home, ".gitconfig"));
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect((await client.agent(agent.id)).state).toBe("running");
    theirs.same();
  });
});

describe("a link in the place of something that Catervas reads", () => {
  it("shows no file and no name from outside in the project folder", async () => {
    const theirs = personal("project-target", "dot.png");
    const project = folder("project");
    fs.symlinkSync(theirs.dir, path.join(project, "art"));
    fs.symlinkSync(theirs.file, path.join(project, "dot.png"));
    const files = new DiskProjectFolder(project);
    const options = { most: 1000, tooLarge: () => new Error("large"), what: "a picture" };
    await expect(files.read("art/dot.png", options)).rejects.toThrow();
    await expect(files.read("dot.png", options)).rejects.toThrow();
    expect(await files.names("art")).toEqual([]);
    theirs.same();
  });

  it("gives no skill from outside", () => {
    const theirs = folder("skill-target");
    fs.writeFileSync(path.join(theirs, "SKILL.md"), "---\nname: x\ndescription: X.\n---\n");
    const mine = folder("skill-home");
    fs.symlinkSync(theirs, path.join(mine, "x"));
    expect(skillInstructions(path.join(mine, "x"))).toContain("name: x");
    expect(skillInstructions({ dir: path.join(mine, "x"), within: mine })).toBeNull();
  });

  it("lists no conversation records from outside, for the usage or for a deletion", async () => {
    const theirs = folder("records-target");
    fs.mkdirSync(path.join(theirs, "-work", THREAD, "subagents"), { recursive: true });
    fs.writeFileSync(path.join(theirs, "-work", `${THREAD}.jsonl`), "");
    fs.writeFileSync(path.join(theirs, "-work", THREAD, "subagents", "agent-a.jsonl"), "");
    const mine = folder("records-home");
    fs.mkdirSync(path.join(mine, ".claude"));
    fs.symlinkSync(theirs, path.join(mine, ".claude", "projects"));
    expect([...(await programRecords(mine)).keys()]).toEqual([]);
    expect(await recordFiles(mine)).toEqual([]);
    const file = path.join(mine, ".claude", "projects", "-work", `${THREAD}.jsonl`);
    await expect(readRecord(file, "thread", 0, { home: mine })).rejects.toThrow();
    expect(await subAgentOf(file, mine)).toEqual({ name: null, model: null });
  });
});

describe.skipIf(!pipes)("the journal of an agent that stopped", () => {
  const journalOf = (agentId: string) => path.join(agentPaths(agentId, home).run, "journal.jsonl");

  it("does not hold up the next start when it is a pipe, a folder or a link", async () => {
    const agent = await client.createAgent({ name: "journal" });
    const theirs = personal("journal-target");
    const change: ((journal: string) => void)[] = [
      (journal) => execFileSync("mkfifo", [journal]),
      (journal) => fs.mkdirSync(journal),
      (journal) => fs.symlinkSync(theirs.file, journal),
    ];
    for (const put of change) {
      await client.call("POST", `/api/agents/${agent.id}/stop`);
      fs.rmSync(journalOf(agent.id), { recursive: true, force: true });
      put(journalOf(agent.id));
      await client.call("POST", `/api/agents/${agent.id}/start`);
      expect((await client.agent(agent.id)).state).toBe("running");
      expect(fs.lstatSync(journalOf(agent.id)).isFile()).toBe(true);
    }
    theirs.same();
  }, 60_000);

  it("is read past the lines that are no events", async () => {
    const agent = await client.createAgent({ name: "lines" });
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "echo hello");
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    fs.writeFileSync(journalOf(agent.id), ["null", "7", "[]", '{"seq":1e300,"sessionId":null,"ts":1,"event":{"type":"error","message":"far"}}', '{"seq":999999}', '{"seq":999999,"event":{"type":"turn.end"}}', "{half"].join("\n"));
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "cwd")).toBe(agentPaths(agent.id, home).workspace);
    expect((await client.events(agent.id)).some((stored) => stored.event.type === "error")).toBe(false);
  }, 60_000);
});
