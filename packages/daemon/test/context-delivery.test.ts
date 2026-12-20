import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import { DEFAULT_WORKFLOWS, WORKFLOW_NAMES, agentPaths, baseBranchOf, workflowSkill, type ContextFile } from "@catervas/core";
import type { ContextList } from "../src/context/context-center.js";
import {
  CONTEXT_FOLDER,
  CONTEXT_HOME,
  CONTEXT_TITLES,
  COMPACTION_SUMMARY,
  codemapNotePath,
  withGooseMemoryOff,
  workflowFilePath,
  workflowFileText,
  workflowSkillPath,
  writeContextFolder,
  writeContextHome,
} from "../src/context/delivery.js";
import { Client, boot, tempHome } from "./helpers.js";

/** Every file under a folder, as paths from it with "/" between parts. */
function filesIn(root: string, from = root): string[] {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(root, entry.name);
    return entry.isDirectory() ? filesIn(full, from) : [path.relative(from, full).split(path.sep).join("/")];
  });
}

/*
 * Delivery of the Context center's files to Cato (card kcard_82613e87d2): before each conversation of a Cato agent,
 * Catervas writes PROJECT.md, MEMORY.md and CODEMAP.md into Goose's settings folder, the code map notes and the layout
 * of Goose's summary, and turns Goose's memory extension off.
 */

describe("turning Goose's memory extension off in its settings file", () => {
  it("adds the extensions block to a file that has none", () => {
    expect(withGooseMemoryOff("GOOSE_PROVIDER: openrouter\n")).toBe(
      "GOOSE_PROVIDER: openrouter\nextensions:\n  memory:\n    enabled: false\n    type: builtin\n    name: memory\n",
    );
  });

  it("sets enabled: false on a memory entry that is on, and leaves the other extensions as they are", () => {
    const before = [
      "extensions:",
      "  developer:",
      "    enabled: true",
      "    type: platform",
      "  memory:",
      "    bundled: true",
      "    enabled: true",
      "    name: memory",
      "    type: builtin",
      "GOOSE_MODE: approve",
      "",
    ].join("\n");
    expect(withGooseMemoryOff(before)).toBe(before.replace("    enabled: true\n    name: memory", "    enabled: false\n    name: memory"));
  });

  it("adds a memory entry, in the indent the file uses, when the extensions block has none", () => {
    const before = "extensions:\n    developer:\n        enabled: true\nGOOSE_MODE: auto\n";
    expect(withGooseMemoryOff(before)).toBe(
      "extensions:\n    memory:\n      enabled: false\n      type: builtin\n      name: memory\n    developer:\n        enabled: true\nGOOSE_MODE: auto\n",
    );
  });

  it("adds enabled: false to a memory entry that does not say", () => {
    expect(withGooseMemoryOff("extensions:\n  memory:\n    type: builtin\n")).toBe("extensions:\n  memory:\n    enabled: false\n    type: builtin\n");
  });

  it("gives null when memory is already off, so that the file is not written again", () => {
    expect(withGooseMemoryOff("extensions:\n  memory:\n    enabled: false # off\n    type: builtin\n")).toBeNull();
  });

  it("replaces an empty extensions written on one line, and leaves any other one-line form alone", () => {
    expect(withGooseMemoryOff("extensions: {}\n")).toBe("extensions:\n  memory:\n    enabled: false\n    type: builtin\n    name: memory\n");
    expect(withGooseMemoryOff("extensions: { memory: { enabled: true } }\n")).toBeNull();
    expect(withGooseMemoryOff("extensions:\n  memory: { enabled: true, type: builtin }\n")).toBeNull();
  });

  it("does not take a key of another extension, or a deeper one, for the memory entry", () => {
    const before = "extensions:\n  developer:\n    memory:\n      enabled: true\n";
    expect(withGooseMemoryOff(before)).toBe("extensions:\n  memory:\n    enabled: false\n    type: builtin\n    name: memory\n  developer:\n    memory:\n      enabled: true\n");
  });
});

describe("the paths of the delivery", () => {
  it("puts a note under its repository and area, and no name leads out of the folder", () => {
    expect(codemapNotePath("ashaat-catervas/Catervas", "daemon")).toBe(".catervas/context/codemap/ashaat-catervas/Catervas/daemon.md");
    expect(codemapNotePath("../../x", "../etc/passwd")).toBe(".catervas/context/codemap/-/-/x/-etc-passwd.md");
    expect(codemapNotePath("", "a b")).toBe(".catervas/context/codemap/-/a-b.md");
  });

  it("writes only what changed, removes what has no text, and keeps the notes folder to the list", () => {
    const home = tempHome();
    try {
      const settings = path.join(home, CONTEXT_HOME.gooseSettings);
      fs.mkdirSync(path.dirname(settings), { recursive: true });
      fs.writeFileSync(settings, "extensions:\n  memory:\n    enabled: true\n");
      fs.writeFileSync(path.join(home, CONTEXT_HOME.memory), "an old memory\n");
      const old = path.join(home, CONTEXT_HOME.notes, "o", "r", "left.md");
      fs.mkdirSync(path.dirname(old), { recursive: true });
      fs.writeFileSync(old, "a note that left the store\n");
      const wanted = { write: [{ path: CONTEXT_HOME.project, content: "# Shop\n" }, { path: `${CONTEXT_HOME.notes}/o/r/web.md`, content: "web\n" }], remove: [CONTEXT_HOME.memory], owned: CONTEXT_HOME.notes };
      expect(writeContextHome(home, wanted).sort()).toEqual([CONTEXT_HOME.gooseSettings, CONTEXT_HOME.memory, CONTEXT_HOME.project, `${CONTEXT_HOME.notes}/o/r/left.md`, `${CONTEXT_HOME.notes}/o/r/web.md`].sort());
      expect(fs.readFileSync(path.join(home, CONTEXT_HOME.project), "utf8")).toBe("# Shop\n");
      expect(fs.existsSync(path.join(home, CONTEXT_HOME.memory))).toBe(false);
      expect(fs.existsSync(old)).toBe(false);
      expect(fs.readFileSync(settings, "utf8")).toContain("enabled: false");
      // The second time nothing changed, so nothing is written.
      expect(writeContextHome(home, wanted)).toEqual([]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("writes no Goose settings file where there is none, because Goose then starts no memory extension", () => {
    const home = tempHome();
    try {
      writeContextHome(home, { write: [], remove: [], owned: CONTEXT_HOME.notes });
      expect(fs.existsSync(path.join(home, CONTEXT_HOME.gooseSettings))).toBe(false);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("the context folder of an agent that is not on Cato", () => {
  it("names each workflow file in lower case under ~/.catervas/context/workflows", () => {
    expect(CONTEXT_FOLDER.root).toBe(".catervas/context");
    expect(workflowFilePath("fix-bug")).toBe(".catervas/context/workflows/fix-bug.md");
    expect(workflowFilePath("new-app")).toBe(".catervas/context/workflows/new-app.md");
  });

  it("writes a workflow as plain Markdown: its title, when to use it, the base branch and the steps, with no skill header", () => {
    const text = workflowFileText("fix-bug", "1. Reproduce it.\n2. Fix it.\n", "development");
    expect(text).toBe(
      `# ${DEFAULT_WORKFLOWS["fix-bug"].title}\n\n${DEFAULT_WORKFLOWS["fix-bug"].description}\n\nThe base branch of this project is \`development\`. In the steps below, "the base branch" means this branch.\n\n1. Reproduce it.\n2. Fix it.\n`,
    );
    expect(text).not.toMatch(/^---/);
    expect(text.toLowerCase()).not.toContain("goose");
  });

  it("never edits Goose's settings file, even where one exists", () => {
    const home = tempHome();
    try {
      const settings = path.join(home, CONTEXT_HOME.gooseSettings);
      fs.mkdirSync(path.dirname(settings), { recursive: true });
      fs.writeFileSync(settings, "extensions:\n  memory:\n    enabled: true\n");
      const wanted = { write: [{ path: workflowFilePath("fix-bug"), content: "# Fix a bug\n" }], remove: [], owned: CONTEXT_FOLDER.root };
      expect(writeContextFolder(home, wanted)).toEqual([workflowFilePath("fix-bug")]);
      expect(fs.readFileSync(settings, "utf8")).toContain("enabled: true");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("the workflows as skills", () => {
  it("reads the base branch from the project description, with main when it names none or an unsafe one", () => {
    expect(baseBranchOf("")).toBe("main");
    expect(baseBranchOf("# Shop\n\nA small shop.")).toBe("main");
    expect(baseBranchOf("# Shop\n\n## Base branch\n\nWe merge into `development` only.")).toBe("development");
    expect(baseBranchOf("## Repositories and base branch\n\n- trunk, for every repository")).toBe("trunk");
    expect(baseBranchOf("- Base branch: `release/2027`")).toBe("release/2027");
    expect(baseBranchOf("The base branch is develop.")).toBe("develop");
    expect(baseBranchOf("Base branch: `$(rm -rf ~)`")).toBe("main");
    expect(baseBranchOf("Base branch: ../../etc")).toBe("main");
  });

  it("writes each skill with a name and a description that Goose's YAML reader takes, and the steps unchanged", () => {
    const skill = workflowSkill("fix-bug", "# Fix a bug\n\n1. Reproduce it.\n\n---\n\n2. Fix it.\n", "development");
    const [, front, ...body] = skill.split("---");
    expect(front!.trim().split("\n")).toEqual(["name: catervas-fix-bug", `description: '${DEFAULT_WORKFLOWS["fix-bug"].description.replace(/'/g, "''")}'`]);
    // The description holds ": ", which YAML reads only in quotes.
    expect(DEFAULT_WORKFLOWS["fix-bug"].description).toContain(": ");
    expect(body.join("---")).toBe("\n\nThe base branch of this project is `development`. In the steps below, \"the base branch\" means this branch.\n\n# Fix a bug\n\n1. Reproduce it.\n\n---\n\n2. Fix it.\n");
    expect(workflowSkillPath("new-app")).toBe(".agents/skills/catervas-new-app/SKILL.md");
  });
});

describe("the context files in a Cato agent's home folder on the installed version", () => {
  let home: string;
  let client: Client;
  const originalPath = process.env.PATH;

  beforeAll(async () => {
    home = tempHome();
    const bin = path.join(home, "host-bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(
      path.join(bin, "cato-standin"),
      `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "cato-standin 1.0.0"; exit 0; fi\nexec "${process.execPath}" "${fakeAgentPath}"\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
    fs.mkdirSync(path.join(home, "manifests"), { recursive: true });
    fs.writeFileSync(
      path.join(home, "manifests", "cato-standin.json"),
      JSON.stringify({ id: "cato-standin", displayName: "Cato stand-in", binaries: ["cato-standin"], launch: { kind: "binary", args: [] }, cato: true }),
    );
    client = await boot(home);
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    process.env.PATH = originalPath;
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("writes no empty file with an empty store, opens the conversation, and writes the new memory before the next one", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Shop" });
    const agent = await client.createAgent({ harness: { id: "cato-standin" }, groupId: group.id });
    const profile = agentPaths(agent.id, home).home;
    const inHome = (file: string) => path.join(profile, file);

    const first = await client.newSession(agent.id);
    expect(await client.ask(agent.id, first.id, "hello")).toBeTruthy();
    expect(fs.existsSync(inHome(CONTEXT_HOME.project))).toBe(false);
    expect(fs.existsSync(inHome(CONTEXT_HOME.memory))).toBe(false);
    expect(fs.existsSync(inHome(CONTEXT_HOME.codemap))).toBe(false);
    expect(fs.readFileSync(inHome(CONTEXT_HOME.compaction), "utf8")).toBe(COMPACTION_SUMMARY);

    const list = await client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`);
    const memory = list.files.find((file) => file.kind === "memory")!;
    const saved = await client.call<ContextFile>("PUT", `/api/workspaces/${group.id}/context/files/${memory.id}`, { items: [{ text: "Always answer in French.", kind: "person-rule" }] });
    await client.newSession(agent.id);
    expect(fs.readFileSync(inHome(CONTEXT_HOME.memory), "utf8")).toBe(`# ${CONTEXT_TITLES.memory}\n\n${saved.text}\n`);
    expect(saved.text).toContain("Always answer in French.");

    // Emptied again, the memory leaves the home folder at the next conversation.
    await client.call("PUT", `/api/workspaces/${group.id}/context/files/${memory.id}`, { items: [] });
    await client.newSession(agent.id);
    expect(fs.existsSync(inHome(CONTEXT_HOME.memory))).toBe(false);
  });

  it("writes a saved or approved change into a running Cato's home folder at once, and leaves a stopped one for its next start", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Live" });
    const running = await client.createAgent({ harness: { id: "cato-standin" }, groupId: group.id });
    const stopped = await client.createAgent({ harness: { id: "cato-standin" }, groupId: group.id });
    await client.call("POST", `/api/agents/${stopped.id}/stop`);
    await client.waitForAgent(stopped.id, (each) => each.state === "stopped");
    const session = await client.newSession(running.id);
    expect(await client.ask(running.id, session.id, "hello")).toBeTruthy();
    const memoryOf = (agentId: string) => path.join(agentPaths(agentId, home).home, CONTEXT_HOME.memory);

    // A save while the conversation stays open: Goose reads the file again before its next call to the model.
    const list = await client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`);
    const memory = list.files.find((file) => file.kind === "memory")!;
    const saved = await client.call<ContextFile>("PUT", `/api/workspaces/${group.id}/context/files/${memory.id}`, { items: [{ text: "Start every reply with KUMQUAT.", kind: "person-rule" }] });
    expect(fs.readFileSync(memoryOf(running.id), "utf8")).toBe(`# ${CONTEXT_TITLES.memory}\n\n${saved.text}\n`);
    expect(fs.existsSync(memoryOf(stopped.id))).toBe(false);

    // The project description too, and a removal leaves the file.
    const project = list.files.find((file) => file.kind === "project")!;
    await client.call("PUT", `/api/workspaces/${group.id}/context/files/${project.id}`, { text: "# Live\n\nA shop for plums." });
    expect(fs.readFileSync(path.join(agentPaths(running.id, home).home, CONTEXT_HOME.project), "utf8")).toContain("A shop for plums.");
    await client.call("PUT", `/api/workspaces/${group.id}/context/files/${memory.id}`, { items: [] });
    expect(fs.existsSync(memoryOf(running.id))).toBe(false);

    // Another workspace's change never reaches this agent.
    const other = await client.call<{ id: string }>("POST", "/api/groups", { name: "Elsewhere" });
    const otherMemory = (await client.call<ContextList>("GET", `/api/workspaces/${other.id}/context`)).files.find((file) => file.kind === "memory")!;
    await client.call("PUT", `/api/workspaces/${other.id}/context/files/${otherMemory.id}`, { items: [{ text: "A rule of elsewhere.", kind: "person-rule" }] });
    expect(fs.existsSync(memoryOf(running.id))).toBe(false);
  });

  it("turns Goose's memory extension off in the agent's settings file when the agent starts again", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Garden" });
    const agent = await client.createAgent({ harness: { id: "cato-standin" }, groupId: group.id });
    const settings = path.join(agentPaths(agent.id, home).home, CONTEXT_HOME.gooseSettings);
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, "extensions:\n  memory:\n    enabled: true\n    type: builtin\n    name: memory\n");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await client.waitForAgent(agent.id, (each) => each.state === "running");
    expect(fs.readFileSync(settings, "utf8")).toBe("extensions:\n  memory:\n    enabled: false\n    type: builtin\n    name: memory\n");
  });

  it("gives an agent that is not on Cato only its context folder and the note: no Goose file, nothing in its program's folders", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Plain" });
    const list = await client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`);
    const project = list.files.find((file) => file.kind === "project")!;
    await client.call("PUT", `/api/workspaces/${group.id}/context/files/${project.id}`, { text: "# Plain\n\nA shop.\n\n## Base branch\n\n`trunk`" });
    const context = client.daemon.manager.context;
    context.saveCodemap(group.id, { kind: "codemap-index", repository: "catervas/shop", name: "index", text: "- web: packages/web, note ~/.catervas/context/codemap/catervas/shop/web.md", describesCommit: "abc1234" });
    const saved = context.saveCodemap(group.id, { kind: "codemap-note", repository: "catervas/shop", name: "web", text: "- packages/web/main.ts", describesCommit: "abc1234" });
    const agent = await client.createAgent({ groupId: group.id });
    const profile = agentPaths(agent.id, home).home;
    const session = await client.newSession(agent.id);
    const note = await client.ask(agent.id, session.id, "workspace");

    // What Catervas wrote for the context, and only there.
    expect(fs.readFileSync(path.join(profile, codemapNotePath("catervas/shop", "web")), "utf8")).toBe(`${saved.text.trimEnd()}\n`);
    for (const name of WORKFLOW_NAMES) {
      expect(fs.readFileSync(path.join(profile, workflowFilePath(name)), "utf8")).toBe(workflowFileText(name, DEFAULT_WORKFLOWS[name].text, "trunk"));
    }
    expect(filesIn(profile).filter((file) => file.startsWith(".catervas/context/")).sort()).toEqual(
      [codemapNotePath("catervas/shop", "web"), ...WORKFLOW_NAMES.map((name) => workflowFilePath(name))].sort(),
    );
    // Catervas wrote nothing in the stand-in program's own folder.
    expect(filesIn(path.join(profile, ".fake")).filter((file) => /fix-bug|new-feature|new-app|codemap/i.test(file))).toEqual([]);
    for (const file of filesIn(profile).filter((each) => each.startsWith(".catervas/context/"))) {
      expect(file.toLowerCase()).not.toContain("goose");
      expect(fs.readFileSync(path.join(profile, file), "utf8").toLowerCase()).not.toContain("goose");
    }
    expect(fs.existsSync(path.join(profile, CONTEXT_HOME.project))).toBe(false);
    expect(fs.existsSync(path.join(profile, ".goose"))).toBe(false);
    expect(fs.existsSync(path.join(profile, workflowSkillPath("fix-bug")))).toBe(false);

    // The note on the first message names the code map and the workflows, with the home folder that "~" stands for.
    expect(note).toContain("- The code map of the Context center:");
    expect(note).toContain("- web: packages/web, note ~/.catervas/context/codemap/catervas/shop/web.md");
    expect(note).toContain(`"~" is ${profile}.`);
    expect(note).toContain(`- ${DEFAULT_WORKFLOWS["fix-bug"].title}: ${path.join(profile, workflowFilePath("fix-bug"))}`);
    expect(note.toLowerCase()).not.toContain("goose");

    // An emptied workflow leaves the folder at the next conversation.
    const fixBug = list.files.find((file) => file.kind === "workflow" && file.name === "fix-bug")!;
    await client.call("PUT", `/api/workspaces/${group.id}/context/files/${fixBug.id}`, { text: "" });
    await client.newSession(agent.id);
    expect(fs.existsSync(path.join(profile, workflowFilePath("fix-bug")))).toBe(false);
  });

  it("writes the three workflows as skills, and a changed workflow or base branch reaches the next conversation", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Workflows" });
    const agent = await client.createAgent({ harness: { id: "cato-standin" }, groupId: group.id });
    const profile = agentPaths(agent.id, home).home;
    const skill = (name: (typeof WORKFLOW_NAMES)[number]) => fs.readFileSync(path.join(profile, workflowSkillPath(name)), "utf8");
    const other = path.join(profile, ".agents", "skills", "own-skill", "SKILL.md");
    fs.mkdirSync(path.dirname(other), { recursive: true });
    fs.writeFileSync(other, "---\nname: own-skill\ndescription: x\n---\nmine\n");

    await client.newSession(agent.id);
    for (const name of WORKFLOW_NAMES) expect(skill(name)).toBe(workflowSkill(name, DEFAULT_WORKFLOWS[name].text, "main"));

    const list = await client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`);
    expect(list.files.filter((file) => file.kind === "workflow").map((file) => file.name).sort()).toEqual(["fix-bug", "new-app", "new-feature"]);
    const id = (kind: string, name: string) => list.files.find((file) => file.kind === kind && file.name === name)!.id;
    const url = (fileId: string) => `/api/workspaces/${group.id}/context/files/${fileId}`;
    await client.call("PUT", url(id("workflow", "new-feature")), { text: "# Build a feature\n\n1. Draw it first." });
    await client.call("PUT", url(id("project", "project")), { text: "# Shop\n\n## Base branch\n\n`development`" });
    await client.newSession(agent.id);
    expect(skill("new-feature")).toBe(workflowSkill("new-feature", "# Build a feature\n\n1. Draw it first.", "development"));
    expect(skill("fix-bug")).toContain("The base branch of this project is `development`.");

    // A workflow over its limit is refused, and the skill keeps the saved text.
    const refused = await client.call("PUT", url(id("workflow", "new-feature")), { text: "w".repeat(6001) }).then(
      () => null,
      (error: Error & { status?: number }) => ({ status: error.status, message: error.message }),
    );
    expect(refused).toEqual({ status: 413, message: "A workflow can hold at most 6,000 characters, and this text has 6,001. Make it shorter and save again." });
    // An emptied workflow leaves the skills folder, and the agent's own skill stays.
    await client.call("PUT", url(id("workflow", "new-app")), { text: "" });
    await client.newSession(agent.id);
    expect(skill("new-feature")).toContain("1. Draw it first.");
    expect(fs.existsSync(path.join(profile, workflowSkillPath("new-app")))).toBe(false);
    expect(fs.readFileSync(other, "utf8")).toContain("mine");
  });
});
