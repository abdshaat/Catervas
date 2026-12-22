import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_WORKFLOWS, WORKFLOW_NAMES, agentPaths, baseBranchOf, type ContextFile } from "@catervas/core";
import type { ContextList } from "../src/context/context-center.js";
import { CONTEXT_FOLDER, codemapNotePath, workflowFilePath, workflowFileText, writeContextFolder } from "../src/context/delivery.js";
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
 * Delivery of the Context center's files to an agent: the note on the first message of a conversation holds the text,
 * and Catervas writes only the files that the note names, under `~/.catervas/context/`.
 */

describe("the paths of the delivery", () => {
  it("puts a note under its repository and area, and no name leads out of the folder", () => {
    expect(codemapNotePath("ashaat-catervas/Catervas", "daemon")).toBe(".catervas/context/codemap/ashaat-catervas/Catervas/daemon.md");
    expect(codemapNotePath("../../x", "../etc/passwd")).toBe(".catervas/context/codemap/-/-/x/-etc-passwd.md");
    expect(codemapNotePath("", "a b")).toBe(".catervas/context/codemap/-/a-b.md");
  });

  it("writes only what changed, removes what has no text, and keeps the folder to the list", () => {
    const home = tempHome();
    try {
      const at = (file: string) => path.join(home, file);
      const [web, left] = [`${CONTEXT_FOLDER.notes}/o/r/web.md`, `${CONTEXT_FOLDER.notes}/o/r/left.md`];
      for (const file of [left, workflowFilePath("new-app")]) {
        fs.mkdirSync(path.dirname(at(file)), { recursive: true });
        fs.writeFileSync(at(file), "text that left the store\n");
      }
      const wanted = { write: [{ path: web, content: "web\n" }], remove: [workflowFilePath("new-app")], owned: CONTEXT_FOLDER.root };
      expect(writeContextFolder(home, wanted).sort()).toEqual([left, web, workflowFilePath("new-app")].sort());
      expect(fs.readFileSync(at(web), "utf8")).toBe("web\n");
      expect(fs.existsSync(at(left))).toBe(false);
      expect(fs.existsSync(at(workflowFilePath("new-app")))).toBe(false);
      // The second time nothing changed, so nothing is written.
      expect(writeContextFolder(home, wanted)).toEqual([]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("the context folder of an agent", () => {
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
  });
});

describe("the base branch of the workflows", () => {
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
});

describe("the context files in an agent's home folder", () => {
  let home: string;
  let client: Client;

  beforeAll(async () => {
    home = tempHome();
    client = await boot(home);
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("follow a saved change at once for a running agent, and at its next start for a stopped one", async () => {
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Live" });
    const running = await client.createAgent({ groupId: group.id });
    const stopped = await client.createAgent({ groupId: group.id });
    await client.call("POST", `/api/agents/${stopped.id}/stop`);
    await client.waitForAgent(stopped.id, (each) => each.state === "stopped");
    const fixBug = (agentId: string) => fs.readFileSync(path.join(agentPaths(agentId, home).home, workflowFilePath("fix-bug")), "utf8");
    const list = await client.call<ContextList>("GET", `/api/workspaces/${group.id}/context`);
    const id = (kind: string, name: string) => list.files.find((file) => file.kind === kind && file.name === name)!.id;
    const url = (fileId: string) => `/api/workspaces/${group.id}/context/files/${fileId}`;

    await client.call("PUT", url(id("workflow", "fix-bug")), { text: "1. Eat a plum." });
    expect(fixBug(running.id)).toBe(workflowFileText("fix-bug", "1. Eat a plum.", "main"));
    expect(fixBug(stopped.id)).not.toContain("plum");
    // The base branch that the project description names reaches each workflow too.
    await client.call("PUT", url(id("project", "project")), { text: "# Shop\n\n## Base branch\n\n`development`" });
    expect(fixBug(running.id)).toContain("The base branch of this project is `development`.");
    await client.call("POST", `/api/agents/${stopped.id}/start`);
    expect(fixBug(stopped.id)).toBe(workflowFileText("fix-bug", "1. Eat a plum.", "development"));

    // A workflow over its limit is refused, and the file keeps the saved text.
    await expect(client.call("PUT", url(id("workflow", "fix-bug")), { text: "w".repeat(6001) })).rejects.toMatchObject({
      status: 413,
      message: "A workflow can hold at most 6,000 characters, and this text has 6,001. Make it shorter and save again.",
    });
    expect(fixBug(running.id)).toContain("plum");

    // Another workspace's change never reaches this agent.
    const other = await client.call<{ id: string }>("POST", "/api/groups", { name: "Elsewhere" });
    const otherList = await client.call<ContextList>("GET", `/api/workspaces/${other.id}/context`);
    const otherFixBug = otherList.files.find((file) => file.kind === "workflow" && file.name === "fix-bug")!;
    await client.call("PUT", `/api/workspaces/${other.id}/context/files/${otherFixBug.id}`, { text: "1. A step of elsewhere." });
    expect(fixBug(running.id)).not.toContain("elsewhere");
  });

  it("are only its context folder, which the note names, with nothing in its program's own folders", async () => {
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
    expect(filesIn(profile).filter((file) => /SKILL\.md$/.test(file) && /fix-bug|new-feature|new-app/.test(file))).toEqual([]);

    // The note on the first message names the code map and the workflows, with the home folder that "~" stands for.
    expect(note).toContain("- The code map of the Context center:");
    expect(note).toContain("- web: packages/web, note ~/.catervas/context/codemap/catervas/shop/web.md");
    expect(note).toContain(`"~" is ${profile}.`);
    expect(note).toContain(`- ${DEFAULT_WORKFLOWS["fix-bug"].title}: ${path.join(profile, workflowFilePath("fix-bug"))}`);

    // An emptied workflow leaves the folder at the next conversation.
    const fixBug = list.files.find((file) => file.kind === "workflow" && file.name === "fix-bug")!;
    await client.call("PUT", `/api/workspaces/${group.id}/context/files/${fixBug.id}`, { text: "" });
    await client.newSession(agent.id);
    expect(fs.existsSync(path.join(profile, workflowFilePath("fix-bug")))).toBe(false);
  });
});
