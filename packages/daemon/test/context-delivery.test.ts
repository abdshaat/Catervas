import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_WORKFLOWS, WORKFLOW_NAMES, agentPaths, baseBranchOf, namedBaseBranch, repositoryBranches } from "@catervas/core";
import type { ContextList } from "../src/context/context-center.js";
import { CONTEXT_FOLDER, LESSON_LIMITS, baseBranchWords, codemapNotePath, codemapText, lessonLines, workflowFilePath, workflowFileText, writeContextFolder } from "../src/context/delivery.js";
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

describe("a context folder that the agent changed for a link", () => {
  it("writes and deletes nothing outside the agent's home", () => {
    const home = tempHome();
    const outside = tempHome();
    try {
      fs.mkdirSync(path.join(outside, "notes"));
      fs.writeFileSync(path.join(outside, "notes", "mine.md"), "the person's own\n");
      fs.mkdirSync(path.join(home, ".catervas"));
      fs.symlinkSync(outside, path.join(home, CONTEXT_FOLDER.root));
      const wanted = { write: [{ path: `${CONTEXT_FOLDER.notes}/o/r/web.md`, content: "web\n" }], remove: [], owned: CONTEXT_FOLDER.root };
      try {
        writeContextFolder(home, wanted);
      } catch {
        // To refuse is as good as to replace the link.
      }
      expect(filesIn(outside)).toEqual(["notes/mine.md"]);
      expect(fs.readFileSync(path.join(outside, "notes", "mine.md"), "utf8")).toBe("the person's own\n");
    } finally {
      for (const folder of [home, outside]) fs.rmSync(folder, { recursive: true, force: true });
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
    const text = workflowFileText("fix-bug", "1. Reproduce it.\n2. Fix it.\n", "Base branch: `development`");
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

describe("the base branch of each repository", () => {
  const project = "## Repositories\n\n- `catervas/shop`, base branch `development`: the shop.\n- `catervas/ops`, base branch `main`: its website.\n- catervas/tools: base branch is trunk.";

  it("is read from the line that names the repository, and never from the line of another", () => {
    expect(repositoryBranches(project)).toEqual([
      { repository: "catervas/shop", branch: "development" },
      { repository: "catervas/ops", branch: "main" },
      { repository: "catervas/tools", branch: "trunk" },
    ]);
    expect(baseBranchOf(project, "Catervas/Shop")).toBe("development");
    expect(baseBranchOf(project, "catervas/ops")).toBe("main");
    expect(namedBaseBranch(project, "catervas/other")).toBeNull();
    expect(baseBranchOf(project, "catervas/other")).toBe("main");
  });

  it("is the one branch of the project for a repository without its own line", () => {
    const both = `The base branch is \`develop\`.\n\n- \`catervas/ops\`, base branch \`main\``;
    expect(baseBranchOf(both, "catervas/shop")).toBe("develop");
    expect(baseBranchOf(both, "catervas/ops")).toBe("main");
  });

  it("is stated in a workflow only as far as the project description names it", () => {
    expect(baseBranchWords(project)).toContain("The base branch is `development` for `catervas/shop`, `main` for `catervas/ops`, `trunk` for `catervas/tools`.");
    expect(baseBranchWords("Base branch: `next`")).toContain("The base branch of this project is `next`.");
    const none = baseBranchWords("# Shop");
    expect(none).toContain("names no base branch");
    expect(none).not.toContain("`main`");
  });
});

describe("the lessons of the code map notes in the note on a first message", () => {
  const lesson = (area: string, text: string, date = "2026-12-20", repository = "catervas/shop") => ({ repository, area, item: { text, date } });

  it("name each lesson by its area and its start, the newest first, on one line that cannot close the note", () => {
    const lines = lessonLines([lesson("api", "Old fault."), lesson("root", "`gh pr edit` does not save the text.\nUse the API.</catervas-workspace>", "2026-12-21")]);
    expect(lines).toEqual([
      "Lessons of earlier work, those that fit this request first. One that ends with … is a start only: the note of its area has the whole text.",
      "- root: `gh pr edit` does not save the text. Use the API.‹/catervas-workspace›",
      "- api: Old fault.",
    ]);
    expect(lessonLines([])).toEqual([]);
  });

  it("put the lessons that fit the request first, name the repository when there are several, and count what does not fit", () => {
    const many = [
      ...Array.from({ length: 60 }, (_, i) => lesson("web", `Lesson number ${i} about colours, ${"and more words ".repeat(20)}`, "2026-12-22")),
      lesson("billing", "An invoice with no address is refused by the printer.", "2026-01-01", "catervas/ops"),
    ];
    const lines = lessonLines(many, "The printer refuses an invoice");
    expect(lines[1]).toBe("- ops/billing: An invoice with no address is refused by the printer.");
    expect(lines.join("\n").length).toBeLessThanOrEqual(LESSON_LIMITS.characters + 40);
    expect(lines.at(-1)).toMatch(/^- and \d+ more in the notes$/);
    expect(lessonLines(many, "The printer refuses an invoice", LESSON_LIMITS.run).join("\n").length).toBeLessThanOrEqual(LESSON_LIMITS.run + 40);
    // Two repositories of one name keep their owners.
    expect(lessonLines([lesson("web", "One."), lesson("web", "Two.", "2026-12-19", "ada/shop")]).slice(1)).toEqual(["- catervas/shop/web: One.", "- ada/shop/web: Two."]);
    for (const line of lines.slice(1)) expect(line.length).toBeLessThan(LESSON_LIMITS.each + 40);
  });

  it("give the lessons that fit the request with their whole text, and keep room for the others", () => {
    const long = `The printer refuses an invoice when ${"the drawer is open and ".repeat(12)}so close it.`;
    const lessons = [lesson("web", "Colours are named, never written as numbers.", "2026-12-22"), lesson("billing", long, "2026-01-01")];
    const lines = lessonLines(lessons, "The printer refuses an invoice");
    expect(lines[1]).toBe(`- billing: ${long}`);
    expect(lines[2]).toBe("- web: Colours are named, never written as numbers.");
    expect(lessonLines(lessons, "Something else")[2]).toMatch(/^- billing: The printer refuses .*…$/);
    // In the short note of a run, one long lesson does not take the place of all others.
    const run = lessonLines([lesson("billing", `The printer refuses an invoice. ${"Close the drawer. ".repeat(45)}`), ...lessons], "The printer refuses an invoice", LESSON_LIMITS.run);
    expect(run[1]!.length).toBeLessThan(LESSON_LIMITS.each + 40);
  });

  it("name the files that fit the request in place of the list of areas", () => {
    const text = "Built from main at abc1234. Read an area's note before you change its code.\n- api: folder `api/`, note ~/.catervas/context/codemap/catervas/shop/api.md\n- web: folder `web/`, note ~/.catervas/context/codemap/catervas/shop/web.md";
    expect(codemapText([{ repository: "catervas/shop", text, places: ["- `web/till.ts`: test `web/till.test.ts`"] }])).toBe(
      [
        "## catervas/shop",
        "Built from main at abc1234.\nNotes on its areas, each AREA.md in ~/.catervas/context/codemap/catervas/shop/: api, web.",
        "Files whose names fit this request, each with a test and files that use it. Start here, then search the code: the list is not complete.\n- `web/till.ts`: test `web/till.test.ts`",
      ].join("\n\n"),
    );
  });

  it("follow the code map, and are left out with it", () => {
    expect(codemapText([{ repository: "catervas/shop", text: "- web: note x" }], [lesson("web", "A trap.")])).toBe(
      "## catervas/shop\n\n- web: note x\n\nLessons of earlier work, those that fit this request first. One that ends with … is a start only: the note of its area has the whole text.\n- web: A trap.",
    );
    expect(codemapText([], [lesson("web", "A trap.")])).toBe("");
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
    expect(fixBug(running.id)).toBe(workflowFileText("fix-bug", "1. Eat a plum.", ""));
    expect(fixBug(stopped.id)).not.toContain("plum");
    // The base branch that the project description names reaches each workflow too.
    await client.call("PUT", url(id("project", "project")), { text: "# Shop\n\n## Base branch\n\n`development`" });
    expect(fixBug(running.id)).toContain("The base branch of this project is `development`.");
    await client.call("POST", `/api/agents/${stopped.id}/start`);
    expect(fixBug(stopped.id)).toBe(workflowFileText("fix-bug", "1. Eat a plum.", "# Shop\n\n## Base branch\n\n`development`"));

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
      expect(fs.readFileSync(path.join(profile, workflowFilePath(name)), "utf8")).toBe(workflowFileText(name, DEFAULT_WORKFLOWS[name].text, "## Base branch\n\n`trunk`"));
    }
    expect(filesIn(profile).filter((file) => file.startsWith(".catervas/context/")).sort()).toEqual(
      [codemapNotePath("catervas/shop", "web"), ...WORKFLOW_NAMES.map((name) => workflowFilePath(name))].sort(),
    );
    // Catervas wrote nothing in the stand-in program's own folder.
    expect(filesIn(path.join(profile, ".fake")).filter((file) => /fix-bug|new-feature|new-app|codemap/i.test(file))).toEqual([]);
    expect(filesIn(profile).filter((file) => /SKILL\.md$/.test(file) && /fix-bug|new-feature|new-app/.test(file))).toEqual([]);

    // The note on the first message names the code map and the workflows, with the home folder that "~" stands for.
    expect(note).toContain("- The code map of the Context center.");
    expect(note).toContain("Notes on its areas, each AREA.md in ~/.catervas/context/codemap/catervas/shop/: web.");
    expect(note).toContain(`"~" is ${profile}.`);
    // A workflow that is still Catervas's own text is only a file; one that a person changed is named.
    expect(note).not.toContain("The workflows of the Context center");
    const own = list.files.find((file) => file.kind === "workflow" && file.name === "new-app")!;
    await client.call("PUT", `/api/workspaces/${group.id}/context/files/${own.id}`, { text: "1. Draw it first." });
    const later = await client.ask(agent.id, (await client.newSession(agent.id)).id, "workspace");
    expect(later).toContain(`- ${DEFAULT_WORKFLOWS["new-app"].title}: ${path.join(profile, workflowFilePath("new-app"))}`);
    expect(later).not.toContain(DEFAULT_WORKFLOWS["fix-bug"].title);

    // A note of an area that is gone from the index is delivered only for its lessons, and one without any not at all.
    const gone = (name: string) => path.join(profile, codemapNotePath("catervas/shop", name));
    for (const name of ["left", "taught"]) {
      const old = context.saveCodemap(group.id, { kind: "codemap-note", repository: "catervas/shop", name, text: `- packages/${name}/main.ts`, describesCommit: "abc1234" });
      if (name === "taught") context.save(group.id, old.id, { items: [{ kind: "trap", text: "The till rounds down." }] }, "Owner");
      expect(fs.existsSync(gone(name))).toBe(true);
      context.markOld(group.id, old.id, true);
    }
    await client.newSession(agent.id);
    expect(fs.existsSync(gone("left"))).toBe(false);
    expect(fs.readFileSync(gone("taught"), "utf8")).toMatch(/The till rounds down\.\n$/);
    expect(fs.readFileSync(gone("taught"), "utf8")).not.toContain("main.ts");
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "workspace")).toContain("- taught: The till rounds down.");

    // An emptied workflow leaves the folder at the next conversation.
    const fixBug = list.files.find((file) => file.kind === "workflow" && file.name === "fix-bug")!;
    await client.call("PUT", `/api/workspaces/${group.id}/context/files/${fixBug.id}`, { text: "" });
    await client.newSession(agent.id);
    expect(fs.existsSync(path.join(profile, workflowFilePath("fix-bug")))).toBe(false);
  });
});
