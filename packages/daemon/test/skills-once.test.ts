import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { syncSkills } from "../src/library.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * An agent gets its skills at each start. Only what is not as Catervas left it is copied again, because the copying holds
 * up the whole service. The tests count the files that are written, by the time at which each last changed.
 */

let top: string;
let shelf: string;
let home: string;
let given: string;
let record: string;

beforeEach(() => {
  top = tempHome();
  [shelf, home] = [path.join(top, "shelf"), path.join(top, "home")];
  given = path.join(home, ".fake", "skills");
  record = path.join(top, "kept", "skills.json");
  for (const name of ["one", "two"]) {
    fs.mkdirSync(path.join(shelf, name, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(shelf, name, "SKILL.md"), `---\nname: ${name}\ndescription: First.\n---\n`);
    fs.writeFileSync(path.join(shelf, name, "scripts", "run.sh"), "echo first\n", { mode: 0o755 });
  }
});

afterEach(() => fs.rmSync(top, { recursive: true, force: true }));

const sync = (names = ["one", "two"]) => syncSkills(names.map((name) => ({ name, dir: shelf })), given, home, record);

/** When each file in the agent's folder last changed. No program can set this time. */
const written = () =>
  new Map(
    (fs.readdirSync(given, { recursive: true, withFileTypes: true }) as fs.Dirent[])
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [path.relative(given, file), fs.statSync(file, { bigint: true }).ctimeNs] as const),
  );

/** The files that `work` wrote. */
function writes(work: () => void): string[] {
  const before = written();
  // The clock of a file system goes in steps of some milliseconds.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
  work();
  return [...written()].filter(([file, at]) => before.get(file) !== at).map(([file]) => file).sort();
}
const whole = (name: string) => [`${name}/.catervas-skill`, `${name}/SKILL.md`, `${name}/scripts/run.sh`];
const text = (...place: string[]) => fs.readFileSync(path.join(given, ...place), "utf8");

describe("the skills of an agent at its next start", () => {
  it("writes no file when nothing changed", () => {
    sync();
    expect([...written().keys()].sort()).toEqual([...whole("one"), ...whole("two")]);
    expect(writes(sync)).toEqual([]);
  });

  it("brings a changed skill, and only that one", () => {
    sync();
    fs.writeFileSync(path.join(shelf, "two", "scripts", "run.sh"), "echo other\n");
    expect(writes(sync)).toEqual(whole("two"));
    expect(text("two", "scripts", "run.sh")).toBe("echo other\n");
    // A change of the same size, with the old time put back, as some programs that unpack files do.
    const file = path.join(shelf, "one", "SKILL.md");
    const { atime, mtime } = fs.statSync(file);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("First", "Later"));
    fs.utimesSync(file, atime, mtime);
    expect(writes(sync)).toEqual(whole("one"));
    expect(text("one", "SKILL.md")).toContain("Later");
  });

  it("takes a skill away, and a file that left a skill", () => {
    sync();
    fs.rmSync(path.join(shelf, "one", "scripts"), { recursive: true });
    sync(["one"]);
    expect([...written().keys()].sort()).toEqual(["one/.catervas-skill", "one/SKILL.md"]);
    // It comes back when the agent has it again.
    sync();
    expect(text("two", "SKILL.md")).toContain("name: two");
  });

  it("puts back what the agent changed, removed or added in its copy", () => {
    sync();
    const file = path.join(given, "one", "SKILL.md");
    const { atime, mtime } = fs.statSync(file);
    const before = text("one", "SKILL.md");
    fs.writeFileSync(file, before.replace("First", "Wrong"));
    fs.utimesSync(file, atime, mtime);
    sync();
    expect(text("one", "SKILL.md")).toBe(before);

    fs.rmSync(path.join(given, "one", "scripts"), { recursive: true });
    fs.writeFileSync(path.join(given, "two", "scripts", "more.sh"), "echo more\n");
    fs.chmodSync(path.join(given, "two", "scripts", "run.sh"), 0o600);
    sync();
    expect([...written().keys()].sort()).toEqual([...whole("one"), ...whole("two")]);
    expect(fs.statSync(path.join(given, "two", "scripts", "run.sh")).mode & 0o777).toBe(0o755);
  });

  it("copies all of it again when an earlier version of Catervas copied it meanwhile, or when its own record is broken", () => {
    sync();
    // An earlier version writes the same files and knows no record.
    const earlier = () => syncSkills(["one", "two"].map((name) => ({ name, dir: shelf })), given, home);
    expect(writes(earlier)).toEqual([...whole("one"), ...whole("two")]);
    expect(writes(sync)).toEqual([...whole("one"), ...whole("two")]);
    expect(writes(sync)).toEqual([]);
    for (const broken of ["", "null", "[1]", '{"one":7}']) {
      fs.writeFileSync(record, broken);
      expect(writes(sync)).toEqual([...whole("one"), ...whole("two")]);
    }
  });

  it("finishes a copy that was cut off in the middle", () => {
    // The copying ends with an error at a file that cannot be read, as it ends when Catervas is stopped.
    const file = path.join(shelf, "one", "scripts", "run.sh");
    fs.chmodSync(file, 0o000);
    expect(() => sync()).toThrow(/EACCES/);
    expect(fs.existsSync(path.join(given, "one", "scripts", "run.sh"))).toBe(false);
    fs.chmodSync(file, 0o755);
    sync();
    expect([...written().keys()].sort()).toEqual([...whole("one"), ...whole("two")]);
  });

  it("leaves a skill of the agent's own name alone, and one that is a link on the shelf comes with its files", () => {
    fs.mkdirSync(path.join(given, "one"), { recursive: true });
    fs.writeFileSync(path.join(given, "one", "SKILL.md"), "the agent's own");
    const elsewhere = path.join(top, "elsewhere");
    fs.renameSync(path.join(shelf, "two"), elsewhere);
    fs.symlinkSync(elsewhere, path.join(shelf, "two"));
    sync();
    expect(text("one", "SKILL.md")).toBe("the agent's own");
    expect(writes(sync)).toEqual([]);
    fs.writeFileSync(path.join(elsewhere, "SKILL.md"), "changed");
    sync();
    expect(text("two", "SKILL.md")).toBe("changed");
    expect(text("one", "SKILL.md")).toBe("the agent's own");
  });
});

describe("a real agent", () => {
  it("starts again with the skills that it has, and gets a changed one back", async () => {
    const root = path.join(top, "catervas");
    const client: Client = await boot(root);
    try {
      const agent = await client.createAgent({ skills: ["docx"] });
      given = path.join(agentPaths(agent.id, root).home, ".fake", "skills");
      expect(written().size).toBeGreaterThan(4);
      await client.call("POST", `/api/agents/${agent.id}/stop`);
      const before = written();
      await client.call("POST", `/api/agents/${agent.id}/start`);
      expect(written()).toEqual(before);
      const file = path.join(given, "docx", "SKILL.md");
      const was = fs.readFileSync(file, "utf8");
      fs.writeFileSync(file, "changed by the agent");
      await client.call("POST", `/api/agents/${agent.id}/restart`);
      expect(fs.readFileSync(file, "utf8")).toBe(was);
    } finally {
      await client.destroyAll();
      await client.daemon.close();
    }
  });
});
