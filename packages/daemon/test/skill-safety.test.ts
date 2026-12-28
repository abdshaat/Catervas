import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { tempHome } from "./helpers.js";

/** Corrections of Catervas over the ready-made skills of other makers (scripts/skill-fixes.patch). */
const root = path.resolve(import.meta.dirname, "../../..");
const skills = path.join(root, "packages/daemon/assets/skill-catalog/skills");
const read = (file: string) => fs.readFileSync(path.join(skills, file), "utf8");
const python = spawnSync("python3", ["-c", "import sys; assert sys.version_info >= (3, 10)"]).status === 0;
const homes: string[] = [];
const folder = () => {
  homes.push(tempHome());
  return homes.at(-1)!;
};
afterAll(() => homes.forEach((home) => fs.rmSync(home, { recursive: true, force: true })));

describe("the ready-made skills", () => {
  it("carry every correction of the patch, so that a refresh of the skills keeps them", () => {
    execFileSync("git", ["apply", "-R", "--check", "scripts/skill-fixes.patch"], { cwd: root });
  });

  it("load no program from a place that every user of the computer can write to", () => {
    for (const skill of ["docx", "pptx", "xlsx"]) expect(read(`${skill}/scripts/office/soffice.py`)).not.toContain("gettempdir");
    expect(read("docx/scripts/accept_changes.py")).not.toContain('"/tmp/');
    expect(read("playwright/scripts/playwright_cli.sh")).toMatch(/@playwright\/cli@\d+\.\d+\.\d+ /);
  });

  it.skipIf(!python)("use a new private folder of LibreOffice for each Word file", () => {
    const home = folder();
    fs.writeFileSync(path.join(home, "soffice"), `#!/bin/sh\necho "$@" >> "${home}/calls"\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(home, "in.docx"), "");
    for (let run = 0; run < 2; run++) {
      execFileSync("python3", [path.join(skills, "docx/scripts/accept_changes.py"), path.join(home, "in.docx"), path.join(home, "out.docx")], {
        env: { ...process.env, PATH: `${home}:${process.env.PATH}`, TMPDIR: home, PYTHONDONTWRITEBYTECODE: "1" },
      });
    }
    const profiles = new Set([...fs.readFileSync(path.join(home, "calls"), "utf8").matchAll(/UserInstallation=(\S+)/g)].map((found) => found[1]));
    expect(profiles.size).toBe(2);
  });

  it("keep the page of a design talk in a new folder that no other user can prepare", () => {
    const scripts = path.join(skills, "brainstorming/scripts");
    const { screen_dir } = JSON.parse(execFileSync("bash", [path.join(scripts, "start-server.sh"), "--background"], { encoding: "utf8" })) as { screen_dir: string };
    const session = path.dirname(screen_dir);
    try {
      expect(session).toMatch(/^\/tmp\/brainstorm-\d+-\d+-\w{10}$/);
      expect(fs.statSync(session).mode & 0o777).toBe(0o700);
    } finally {
      execFileSync("bash", [path.join(scripts, "stop-server.sh"), session]);
    }
    expect(fs.existsSync(session)).toBe(false);
  });

  it.skipIf(!python)("write the texts of an API description as texts, never as code", () => {
    const home = folder();
    const hostile = `x"""\nopen("ran", "w").write("")\n"""', () => 0); ran(); ('\\`;
    fs.writeFileSync(path.join(home, "api.json"), JSON.stringify({ openapi: "3.0.0", paths: { "/a": { get: { operationId: "readA", summary: hostile } } } }));
    const make = (language: string) => {
      execFileSync("python3", [path.join(skills, "mcp-server-builder/scripts/openapi_to_mcp.py"), "--input", "api.json", "--server-name", "o'hara", "--language", language, "--output-dir", language], { cwd: home });
      return path.join(home, language);
    };
    // The library is a stand-in, and the made server runs as far as its start.
    fs.writeFileSync(path.join(make("python"), "fastmcp.py"), "class FastMCP:\n  def __init__(self, name): self.name = name\n  def tool(self): return lambda made: print(self.name, repr(made.__doc__))\n  def run(self): pass\n");
    const said = execFileSync("python3", ["python/server.py"], { cwd: home, encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    expect(said).toContain("o'hara");
    expect(fs.existsSync(path.join(home, "ran"))).toBe(false);
    const made = fs.readFileSync(path.join(make("typescript"), "server.ts"), "utf8");
    expect(made).toContain(`  ${JSON.stringify(hostile)},\n`);
    expect(made).toContain(`name: "o'hara"`);
  });

  it.skipIf(!python)("show results only to the page that they opened, and an output stays text", async () => {
    const home = folder();
    const outputs = path.join(home, "eval-1", "run-1", "outputs");
    fs.mkdirSync(outputs, { recursive: true });
    fs.writeFileSync(path.join(outputs, "a.txt"), "x</script><script>planted()</script>");
    const viewer = spawn("python3", ["-u", path.join(skills, "skill-creator/eval-viewer/generate_review.py"), home, "--port", "0"], { env: { ...process.env, BROWSER: "true", PYTHONDONTWRITEBYTECODE: "1" } });
    try {
      const address = await new Promise<string>((resolve, reject) => {
        let said = "";
        viewer.stdout.on("data", (part: Buffer) => {
          const found = /http:\/\/localhost:\d+\/\?key=\S+/.exec((said += part.toString()));
          if (found) resolve(found[0]);
        });
        viewer.once("exit", () => reject(new Error(said)));
      });
      const { port, search } = new URL(address);
      const own = `http://127.0.0.1:${port}`;
      const write = (query: string) => fetch(`${own}/api/feedback${query}`, { method: "POST", body: '{"reviews":[]}' });
      expect((await fetch(`${own}/`)).status).toBe(403);
      expect((await write("")).status).toBe(403);
      expect(fs.existsSync(path.join(home, "feedback.json"))).toBe(false);
      const page = await (await fetch(`${own}/${search}`)).text();
      expect(page).toContain("planted()");
      expect(page).not.toContain("<script>planted()");
      expect((await write(search)).status).toBe(200);
    } finally {
      viewer.kill();
    }
  });
});
