import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * What a new person reads while scripts/start.sh installs Catervas. Until 27 December 2026 it printed 846 lines, named
 * no step and no time, and Enter alone ended it. The repository here is empty and the programs are stand-ins, so
 * nothing is downloaded or built.
 */
const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const LINUX = process.platform === "linux";

let dir: string;
let bin: string;
const LOG = () => path.join(dir, ".catervas", "logs", "install.log");

function program(name: string, text = "#!/bin/sh\nexit 0\n"): void {
  fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
}
function real(...names: string[]): void {
  for (const name of names) fs.symlinkSync(["/usr/bin", "/bin"].map((each) => path.join(each, name)).find((each) => fs.existsSync(each))!, path.join(bin, name));
}
function start(input: string): { code: number | null; said: string; pnpm: string[] } {
  const result = spawnSync("/bin/bash", [path.join(dir, "scripts", "start.sh"), "--no-open"], { env: { PATH: bin, HOME: dir }, encoding: "utf8", input });
  const log = path.join(dir, "pnpm.log");
  return { code: result.status, said: `${result.stdout}${result.stderr}`, pnpm: fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [] };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-start-"));
  bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.cpSync(path.join(REPOSITORY, "scripts"), path.join(dir, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "scripts", "build-key.mjs"), "console.log('key');");
  fs.mkdirSync(path.join(dir, "packages", "cli", "dist"), { recursive: true });
  // `pnpm clean` is a stand-in, so this "built" command stays.
  fs.writeFileSync(path.join(dir, "packages", "cli", "dist", "main.js"), 'console.log("Catervas is running.");');
  real("bash", "dirname", "uname", "rm", "id", "cat", "cmp", "mkdir", "tail", "sleep", "sed");
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  program(
    "pnpm",
    `#!/bin/sh
echo "$1" >> "${path.join(dir, "pnpm.log")}"
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do echo "$1 line $i"; done
[ "$1" != install ] || /bin/mkdir -p node_modules
[ ! -e "${path.join(dir, "refuse")}" ]
`,
  );
  // Installs the three tools into the made-up computer.
  program("apt-get", `#!/bin/sh\necho "apt $1"\nfor each in python3 make g++; do printf '#!/bin/sh\\n' > "${bin}/$each"; /bin/chmod +x "${bin}/$each"; done\n`);
  program("sudo", '#!/bin/sh\nexec "$@"\n');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const withTools = () => ["python3", "make", "g++"].forEach((name) => program(name));

describe.runIf(LINUX)("the installation as a new person reads it", () => {
  it("names each step with its number and its time, and keeps the long output in a file", () => {
    const { code, said, pnpm } = start("y\n");
    expect(code).toBe(0);
    expect(pnpm).toEqual(["install", "clean", "build"]);
    expect(said).toContain("about 3 minutes");
    expect(said).toMatch(/Step 1 of 4: install python3, make and g\+\+/);
    expect(said).toMatch(/Step 2 of 4: download the packages/);
    expect(said).toMatch(/Step 3 of 4: build Catervas/);
    expect(said).toMatch(/Step 4 of 4: start Catervas/);
    expect(said).toMatch(/took \d+ s/);
    expect(said).toContain("Catervas is running.");
    expect(said).not.toContain("install line");
    // Another program reads this output here, so nothing in it moves.
    expect(said).not.toMatch(/[\r\u001b]/);
    expect(fs.readFileSync(LOG(), "utf8")).toMatch(/apt update[\s\S]*install line 30[\s\S]*build line 30/);
  });

  it("goes on with Enter alone where everything goes into the person's own account", () => {
    withTools();
    const { code, said } = start("\n");
    expect(said).toContain("[Y/n]");
    expect(said).toMatch(/Step 1 of 3: download the packages/);
    expect(code).toBe(0);
  });

  it.each([
    ["Enter alone", "\n"],
    ["a refusal", "n\n"],
    ["a closed input", ""],
  ])("does not take %s as a yes to a step for an administrator", (_what, input) => {
    const { code, said, pnpm } = start(input);
    expect(said).toContain("[y/N]");
    expect(said).toContain("Type y");
    expect(code).toBe(1);
    expect(pnpm).toEqual([]);
    expect(fs.existsSync(path.join(bin, "make"))).toBe(false);
  });

  it.each([
    ["a refusal", "n\n"],
    ["a closed input", ""],
    ["another word", "later\n"],
  ])("does not go on by itself with %s", (_what, input) => {
    withTools();
    const { code, pnpm } = start(input);
    expect(code).toBe(1);
    expect(pnpm).toEqual([]);
  });

  it("shows the last lines of a step that failed, and says where all of them are", () => {
    withTools();
    program("pnpm", `#!/bin/sh\n[ "$1" = --version ] && exit 0\nfor i in $(/usr/bin/seq 1 90); do echo "fault $i"; done\nexit 1\n`);
    const { code, said } = start("y\n");
    expect(code).toBe(1);
    expect(said).toContain("fault 90");
    expect(said).not.toContain("fault 20\n");
    expect(said).toContain("could not install its parts");
    expect(said).toContain(LOG());
    expect(said).not.toContain("Step 2 of");
  });
});
