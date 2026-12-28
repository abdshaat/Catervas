import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { StandInPeople } from "../src/sockets.js";
import { workspaceInstructions, workspaceTools } from "../src/workspace-mcp.js";
import { Client, PNG, boot, tempHome } from "./helpers.js";

/*
 * The skills an agent has in its own home folder, the shelf that holds a skill with all its files, the card that shows
 * those files, and the tool add_skill (owner, 23 December 2026).
 */

let home: string;
let client: Client;
const FILE_SKILLS = ["docx", "pdf", "pptx", "xlsx"];
/** Bytes that are no text in any encoding a skill would use. */
const FONT = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0xff, 0xfe, 0x80, 0x00, 0x01]);

interface HomeSkill {
  name: string;
  description: string;
  onShelf: boolean;
  changed: boolean;
  cannot: string | null;
}
interface Contents {
  name: string;
  description: string;
  files: { path: string; bytes: number }[];
  more: boolean;
  file: { path: string; bytes: number; text: string | null; picture: string | null };
}

beforeAll(async () => {
  home = tempHome();
  client = await boot(home, undefined, {
    keyStore: null,
    sockets: { identity: new StandInPeople({ outsider: { email: "outside@example.com", name: "Outside" } }) },
  });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const homeSkillsDir = (agentId: string) => path.join(agentPaths(agentId, home).home, ".fake", "skills");
const shelfDir = (name: string) => path.join(home, "library", "skills", name);

/** Write a skill with folders, a program that can run, a picture and a font, as an agent would. */
function writeSkill(dir: string, name: string, words = "Cut a film."): void {
  fs.mkdirSync(path.join(dir, "references"), { recursive: true });
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${words}\n---\n\n# Steps\n\nRead [the notes](references/notes.md).\n`);
  fs.writeFileSync(path.join(dir, "references", "notes.md"), "# Notes\n");
  fs.writeFileSync(path.join(dir, "render.sh"), "#!/bin/sh\necho ok\n", { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "assets", "dot.png"), PNG);
  fs.writeFileSync(path.join(dir, "assets", "font.woff2"), FONT);
}

const homeSkills = (agentId: string) => client.call<HomeSkill[]>("GET", `/api/agents/${agentId}/skills`);
const put = (agentId: string, name: string, replace?: boolean) =>
  client.call<{ name: string; description: string; by?: { id: string; name: string } }>("POST", "/api/skills/from-agent", { agentId, name, ...(replace && { replace }) });
const shelf = () => client.call<{ name: string; by?: { id: string; name: string } }[]>("GET", "/api/skills");

describe("the skills in an agent's home folder", () => {
  let agent: AgentView;
  beforeAll(async () => {
    agent = await client.createAgent({ start: false });
  });

  it("are listed when the agent put them there, and not the copies that Catervas put there", async () => {
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await homeSkills(agent.id)).toEqual([]);
    writeSkill(path.join(homeSkillsDir(agent.id), "film"), "film");
    fs.mkdirSync(path.join(homeSkillsDir(agent.id), "no-instructions"));
    expect(await homeSkills(agent.id)).toEqual([{ name: "film", description: "Cut a film.", onShelf: false, changed: false, cannot: null }]);
  });

  it("show every file, with the instructions first and the text of one file at a time", async () => {
    const opened = await client.call<Contents>("GET", `/api/agents/${agent.id}/skills/film`);
    expect(opened).toMatchObject({ name: "film", description: "Cut a film.", more: false });
    expect(opened.files.map((file) => file.path)).toEqual(["SKILL.md", "assets/dot.png", "assets/font.woff2", "references/notes.md", "render.sh"]);
    expect(opened.file.path).toBe("SKILL.md");
    expect(opened.file.text).toContain("# Steps");
    const file = async (name: string) => (await client.call<Contents>("GET", `/api/agents/${agent.id}/skills/film?file=${encodeURIComponent(name)}`)).file;
    expect((await file("references/notes.md")).text).toBe("# Notes\n");
    expect(await file("assets/font.woff2")).toEqual({ path: "assets/font.woff2", bytes: FONT.length, text: null, picture: null });
    expect((await file("assets/dot.png")).picture).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
  });

  it("never lead outside the skill: not by a path, by a link, or through a pipe", async () => {
    const secret = path.join(home, "outside.txt");
    fs.writeFileSync(secret, "private");
    const film = path.join(homeSkillsDir(agent.id), "film");
    fs.symlinkSync(secret, path.join(film, "linked.txt"));
    fs.symlinkSync(home, path.join(film, "linked-folder"));
    execFileSync("mkfifo", [path.join(film, "pipe")]);
    const opened = await client.call<Contents>("GET", `/api/agents/${agent.id}/skills/film`);
    expect(opened.files.map((file) => file.path)).not.toContain("linked.txt");
    expect(opened.files).toHaveLength(5);
    for (const name of ["linked.txt", "linked-folder/outside.txt", "../../../../outside.txt", secret, "pipe", "nothing.md", ""]) {
      await expect(client.call("GET", `/api/agents/${agent.id}/skills/film?file=${encodeURIComponent(name)}`), name).rejects.toMatchObject({ status: 404 });
    }
    // A whole skill folder that is a link to a place outside the agent is not one of its skills.
    const elsewhere = path.join(home, "elsewhere");
    writeSkill(elsewhere, "elsewhere");
    fs.symlinkSync(elsewhere, path.join(homeSkillsDir(agent.id), "elsewhere"));
    expect((await homeSkills(agent.id)).map((skill) => skill.name)).toEqual(["film"]);
    await expect(client.call("GET", `/api/agents/${agent.id}/skills/elsewhere`)).rejects.toMatchObject({ status: 404 });
    for (const name of ["linked.txt", "linked-folder", "pipe"]) fs.rmSync(path.join(film, name));
    fs.rmSync(path.join(homeSkillsDir(agent.id), "elsewhere"));
  });

  it("are not shown to a person outside the agent's workspace", async () => {
    await expect(client.as("outsider").call("GET", `/api/agents/${agent.id}/skills`)).rejects.toMatchObject({ status: 403 });
    await expect(client.as("outsider").call("GET", `/api/agents/${agent.id}/skills/film`)).rejects.toMatchObject({ status: 403 });
  });

  it("go on the shelf with all their files, and say which agent made them", async () => {
    // A download or a mark of the system beside a skill is no part of it.
    fs.mkdirSync(path.join(homeSkillsDir(agent.id), "film", "node_modules", "big"), { recursive: true });
    fs.writeFileSync(path.join(homeSkillsDir(agent.id), "film", "node_modules", "big", "index.js"), "x");
    const added = await put(agent.id, "film");
    expect(added).toMatchObject({ name: "film", description: "Cut a film.", by: { id: agent.id, name: agent.name } });
    expect(await shelf()).toContainEqual(added);
    expect(fs.readFileSync(path.join(shelfDir("film"), "assets", "font.woff2"))).toEqual(FONT);
    expect(fs.statSync(path.join(shelfDir("film"), "render.sh")).mode & 0o111).not.toBe(0);
    expect(fs.existsSync(path.join(shelfDir("film"), "node_modules"))).toBe(false);
    expect(await homeSkills(agent.id)).toMatchObject([{ name: "film", onShelf: true, changed: false }]);
    expect((await client.call<Contents>("GET", "/api/skills/film")).files).toHaveLength(5);
  });

  it("replace the shelf's copy only when the person says so, and only the copy of the same agent", async () => {
    fs.writeFileSync(path.join(homeSkillsDir(agent.id), "film", "references", "notes.md"), "# Better notes\n");
    expect(await homeSkills(agent.id)).toMatchObject([{ name: "film", onShelf: true, changed: true, cannot: null }]);
    await expect(put(agent.id, "film")).rejects.toMatchObject({ status: 409 });
    await put(agent.id, "film", true);
    expect(fs.readFileSync(path.join(shelfDir("film"), "references", "notes.md"), "utf8")).toBe("# Better notes\n");
    expect(await homeSkills(agent.id)).toMatchObject([{ onShelf: true, changed: false }]);

    const other = await client.createAgent({ start: false });
    writeSkill(path.join(homeSkillsDir(other.id), "film"), "film", "Another film skill.");
    const [found] = await homeSkills(other.id);
    expect(found).toMatchObject({ name: "film", onShelf: false });
    expect(found!.cannot).toMatch(/already/);
    await expect(put(other.id, "film", true)).rejects.toMatchObject({ status: 409 });
  });

  it("are given to another agent whole", async () => {
    const other = await client.createAgent();
    await client.call("POST", `/api/agents/${other.id}/skills`, { name: "film" });
    await client.call("POST", `/api/agents/${other.id}/restart`);
    expect(fs.readFileSync(path.join(homeSkillsDir(other.id), "film", "assets", "font.woff2"))).toEqual(FONT);
    // This one came from Catervas, so it is not listed as the agent's own.
    expect(await homeSkills(other.id)).toEqual([]);
    expect((await client.call<Contents>("GET", `/api/agents/${other.id}/skills/film`)).files).toHaveLength(5);
  });

  it("stay when a skill of the same name is given by a workspace, and are not given a second time to their own agent", async () => {
    const space = await client.call<GroupView>("POST", "/api/groups", { name: "films" });
    const member = await client.createAgent({ start: false, groupId: space.id });
    writeSkill(path.join(homeSkillsDir(member.id), "film"), "film", "The agent's newer one.");
    await expect(client.call("POST", `/api/agents/${member.id}/skills`, { name: "film" })).rejects.toMatchObject({ status: 409 });
    await client.call("POST", `/api/groups/${space.id}/skills`, { name: "film" });
    expect((await client.call<Contents>("GET", `/api/groups/${space.id}/skills/film`)).description).toBe("Cut a film.");
    await client.call("POST", `/api/agents/${member.id}/start`);
    expect(fs.readFileSync(path.join(homeSkillsDir(member.id), "film", "SKILL.md"), "utf8")).toContain("The agent's newer one.");
    expect((await client.call<Contents>("GET", `/api/agents/${member.id}/skills/film`)).description).toBe("The agent's newer one.");
  });

  it("are deleted from the agent when the person removes them, and stay on the shelf", async () => {
    await client.call("DELETE", `/api/agents/${agent.id}/skills/film`);
    expect(await homeSkills(agent.id)).toEqual([]);
    expect(fs.existsSync(shelfDir("film"))).toBe(true);
    await expect(client.call("DELETE", `/api/agents/${agent.id}/skills/film`)).rejects.toMatchObject({ status: 404 });
  });

  it("lose the name of their maker with the shelf's copy", async () => {
    await client.call("DELETE", "/api/skills/film");
    await client.call("POST", "/api/skills", { name: "film", description: "Written here.", body: "Text." });
    expect((await shelf()).find((skill) => skill.name === "film")).toEqual({ name: "film", description: "Written here." });
    await client.call("DELETE", "/api/skills/film");
  });
});

describe("what the shelf does not take from an agent", () => {
  let agent: AgentView;
  beforeAll(async () => {
    agent = await client.createAgent({ start: false });
  });
  const write = (name: string) => {
    const dir = path.join(homeSkillsDir(agent.id), name);
    writeSkill(dir, name);
    return dir;
  };

  it("is a skill with the name of a ready-made one, which it would replace everywhere", async () => {
    write("test-driven-development");
    expect((await homeSkills(agent.id)).find((skill) => skill.name === "test-driven-development")!.cannot).toMatch(/ready-made/);
    await expect(put(agent.id, "test-driven-development", true)).rejects.toMatchObject({ status: 409 });
  });

  it("is a skill that holds a file of keys, or that is too large", async () => {
    fs.writeFileSync(path.join(write("with-keys"), ".env"), "KEY=1");
    await expect(put(agent.id, "with-keys")).rejects.toThrow(/\.env/);
    const large = write("large");
    fs.truncateSync(path.join(large, "render.sh"), 26 * 1024 * 1024);
    await expect(put(agent.id, "large")).rejects.toMatchObject({ status: 413 });
    expect((await shelf()).map((skill) => skill.name)).not.toContain("large");
    // Nothing half-made is left beside the shelf's skills.
    expect(fs.readdirSync(path.join(home, "library", "skills")).filter((name) => name.startsWith("."))).toEqual([]);
  });

  it("is a skill that the agent does not have", async () => {
    for (const name of ["nothing", "../film", ""]) await expect(put(agent.id, name)).rejects.toThrow();
  });
});

describe("a ready-made skill", () => {
  it("shows its files before anyone has it", async () => {
    const opened = await client.call<Contents>("GET", "/api/skill-catalog/test-driven-development");
    expect(opened.file.path).toBe("SKILL.md");
    expect(opened.files.length).toBeGreaterThan(1);
    await expect(client.call("GET", "/api/skill-catalog/no-such-skill")).rejects.toMatchObject({ status: 404 });
    await expect(client.call("GET", `/api/skill-catalog/${encodeURIComponent("../skills")}`)).rejects.toMatchObject({ status: 404 });
  });
});

describe("add_skill", () => {
  let agent: AgentView;
  let session: { id: string };
  const use = (args: Record<string, unknown>) => client.ask(agent.id, session.id, `workspace-tool add_skill ${JSON.stringify(args)}`);
  beforeAll(async () => {
    const space = await client.call<GroupView>("POST", "/api/groups", { name: "makers" });
    agent = await client.createAgent({ groupId: space.id, approvals: "auto-all" });
    session = await client.newSession(agent.id);
  });

  it("is offered to agents, and their instructions name it", () => {
    expect(workspaceTools().some((tool) => tool.name === "add_skill")).toBe(true);
    expect(workspaceInstructions()).toMatch(/add_skill/);
  });

  it("puts a skill of the agent's home folder on the shelf, and gives it to nobody", async () => {
    writeSkill(path.join(homeSkillsDir(agent.id), "poster"), "poster", "Draw a poster.");
    expect(await use({ skill: "poster" })).toMatch(/poster/);
    expect((await shelf()).find((skill) => skill.name === "poster")).toMatchObject({ by: { id: agent.id } });
    expect([...(await client.agent(agent.id)).skills].sort()).toEqual(FILE_SKILLS);
  });

  it("takes a folder of the project folder, under the name in its instructions", async () => {
    writeSkill(path.join(agentPaths(agent.id, home).workspace, "drafts", "v2"), "banner", "Draw a banner.");
    expect(await use({ skill: "drafts/v2" })).toMatch(/banner/);
    expect(fs.existsSync(path.join(shelfDir("banner"), "references", "notes.md"))).toBe(true);
  });

  it("never replaces what is on the shelf, and says who can", async () => {
    fs.writeFileSync(path.join(homeSkillsDir(agent.id), "poster", "references", "notes.md"), "Changed.");
    expect(await use({ skill: "poster" })).toMatch(/already.*Skills tab/s);
    expect(fs.readFileSync(path.join(shelfDir("poster"), "references", "notes.md"), "utf8")).toBe("# Notes\n");
  });

  it("refuses a folder outside the agent, and one with no instructions or no description", async () => {
    const outside = path.join(home, "elsewhere-2");
    writeSkill(outside, "outside");
    expect(await use({ skill: outside })).toMatch(/not inside/);
    fs.symlinkSync(outside, path.join(agentPaths(agent.id, home).workspace, "sly"));
    expect(await use({ skill: "sly" })).toMatch(/not inside/);
    fs.mkdirSync(path.join(agentPaths(agent.id, home).workspace, "empty"));
    expect(await use({ skill: "empty" })).toMatch(/SKILL\.md/);
    fs.writeFileSync(path.join(agentPaths(agent.id, home).workspace, "empty", "SKILL.md"), "Only words.");
    expect(await use({ skill: "empty" })).toMatch(/description/);
    expect((await shelf()).map((skill) => skill.name)).not.toContain("outside");
  });
});

describe("a saved agent", () => {
  it("keeps a skill's font as it is", async () => {
    const agent = await client.createAgent({ start: false });
    writeSkill(path.join(agentPaths(agent.id, home).workspace, "kept"), "kept");
    writeSkill(path.join(homeSkillsDir(agent.id), "kept"), "kept");
    await put(agent.id, "kept");
    const holder = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${holder.id}/skills`, { name: "kept" });
    const saved = await client.call<Record<string, unknown>>("GET", `/api/agents/${holder.id}/export`);
    const made = await client.call<AgentView>("POST", "/api/agents/import", saved);
    expect(fs.readFileSync(path.join(agentPaths(made.id, home).skills, "kept", "assets", "font.woff2"))).toEqual(FONT);
    expect(fs.readFileSync(path.join(agentPaths(made.id, home).skills, "kept", "SKILL.md"), "utf8")).toContain("# Steps");
  });
});
