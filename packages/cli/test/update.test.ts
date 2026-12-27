import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Install, Release } from "@catervas/daemon";
import { secondBuild, secondFolder, update, type UpdateSteps } from "../src/update.js";

/** Git as a person with no settings of their own would run it, so the owner's settings change nothing here. */
function git(folder: string, ...args: string[]): string {
  return execFileSync("git", ["-C", folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
  }).trim();
}

function release(version: string, more: Partial<Release> = {}): Release {
  return { version, notes: "- Pages open faster.", url: null, publishedAt: null, packageUrl: null, ...more };
}

let temp: string;
let origin: string;
let copy: string;

/** Write a version of "Catervas" into the origin and commit it. */
function publish(version: string, tag: boolean): void {
  fs.writeFileSync(path.join(origin, "package.json"), JSON.stringify({ name: "catervas", version }));
  git(origin, "add", "package.json");
  git(origin, "commit", "-q", "-m", `Version ${version}`);
  if (tag) git(origin, "tag", `v${version}`);
}

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-update-"));
  origin = path.join(temp, "origin");
  copy = path.join(temp, "copy");
  fs.mkdirSync(path.join(origin, "scripts"), { recursive: true });
  git(origin, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(origin, "scripts", "build.sh"), "#!/usr/bin/env bash\n");
  git(origin, "add", "scripts/build.sh");
  publish("0.1.2", true);
  execFileSync("git", ["clone", "-q", origin, copy]);
  // The release, and work after it that is not released yet.
  publish("0.1.3", true);
  publish("0.1.4", false);
});

afterEach(() => {
  fs.rmSync(temp, { recursive: true, force: true });
});

/** The steps of an update, with stand-ins that record what was said and what was run. */
function steps(more: Partial<UpdateSteps> = {}) {
  const said: string[] = [];
  const ran: string[] = [];
  let running = false;
  const install: Install = { root: copy, version: "0.1.2", kind: "clone" };
  const given: UpdateSteps = {
    install,
    latest: async () => release("0.1.3"),
    running: () => running,
    stop: async () => {
      ran.push("stop");
      running = false;
      return true;
    },
    say: (line) => said.push(line),
    self: "/usr/lib/node_modules/catervas/bin/catervas.mjs",
    run: async (program, args) => {
      ran.push([path.basename(program) === path.basename(process.execPath) ? "node" : program, ...args].join(" "));
      return 0;
    },
    ...more,
  };
  return { given, said, ran, start: () => (running = true) };
}

const versionOf = (folder: string) => JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")).version as string;

describe("catervas update, in a copy of the repository", () => {
  it("moves the copy to the release, not past it, builds it and says what is new", async () => {
    const { given, said, ran } = steps();
    expect(await update(given)).toBe(true);
    expect(versionOf(copy)).toBe("0.1.3");
    expect(git(copy, "rev-parse", "HEAD")).toBe(git(origin, "rev-parse", "v0.1.3^{commit}"));
    expect(git(copy, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    expect(ran).toEqual(["bash scripts/build.sh"]);
    expect(said[0]).toBe("Catervas 0.1.3 is available, and you have 0.1.2.");
    expect(said[1]).toContain("- Pages open faster.");
    expect(said.at(-1)).toBe(`Start it with: cd ${copy} && scripts/start.sh`);
  });

  it("builds the release in a second folder while Catervas runs, then stops it, moves the build and starts the new one", async () => {
    const second = secondFolder(copy);
    const did: string[] = [];
    const { given, said, start } = steps({
      stop: async () => (did.push(`stop (${versionOf(copy)})`), true),
      run: async (program, args, cwd) => {
        did.push(`${[program === process.execPath ? "node" : program, ...args].join(" ")} in ${path.basename(cwd)} (${versionOf(cwd)}, Catervas has ${versionOf(copy)})`);
        return 0;
      },
    });
    start();
    expect(await update(given)).toBe(true);
    expect(did).toEqual([
      "nice -n 10 bash scripts/build.sh --beside in build (0.1.3, Catervas has 0.1.2)",
      "stop (0.1.3)",
      `bash scripts/build.sh --prepared ${secondBuild(copy)} in copy (0.1.3, Catervas has 0.1.3)`,
      "node packages/cli/dist/main.js start --no-open --or-stop in copy (0.1.3, Catervas has 0.1.3)",
    ]);
    expect(said.at(-1)).toBe("Reload the dashboard in your browser to see the new version.");
    expect(fs.existsSync(second)).toBe(false);
    expect(git(copy, "worktree", "list").split("\n")).toHaveLength(1);
  });

  it("does not start a Catervas that the person stopped while the release was built", async () => {
    const { given, said, ran, start } = steps({ run: async (program, args) => (ran.push([program, ...args].join(" ")), (on = false), 0) });
    let on = true;
    start();
    expect(await update({ ...given, running: () => on })).toBe(true);
    expect(ran).toEqual(["nice -n 10 bash scripts/build.sh --beside", `bash scripts/build.sh --prepared ${secondBuild(copy)}`]);
    expect(said.at(-1)).toBe(`Start it with: cd ${copy} && scripts/start.sh`);
  });

  it("builds in its own folder, as before, when the second folder does not work", async () => {
    const own = ["stop", "bash scripts/build.sh", "node packages/cli/dist/main.js start --no-open --or-stop"];
    const failing = steps();
    failing.start();
    const run = failing.given.run!;
    expect(await update({ ...failing.given, run: async (program, args, cwd) => ((await run(program, args, cwd)), program === "nice" ? 1 : 0) })).toBe(true);
    expect(failing.ran).toEqual(["nice -n 10 bash scripts/build.sh --beside", ...own]);
    expect(fs.existsSync(secondFolder(copy))).toBe(false);
    expect(versionOf(copy)).toBe("0.1.3");
  });

  it("never touches a folder of the person with the name of the second folder", async () => {
    fs.mkdirSync(secondFolder(copy));
    fs.writeFileSync(path.join(secondFolder(copy), "mine.txt"), "mine");
    const { given, ran, start } = steps();
    start();
    expect(await update(given)).toBe(true);
    expect(ran).toEqual(["stop", "bash scripts/build.sh", "node packages/cli/dist/main.js start --no-open --or-stop"]);
    expect(fs.readFileSync(path.join(secondFolder(copy), "mine.txt"), "utf8")).toBe("mine");
  });

  /** The second folder as an update leaves it that was ended while it built. */
  const leftover = async () => {
    const kept = path.join(temp, "kept");
    const ended = steps({ run: async () => (fs.cpSync(secondFolder(copy), kept, { recursive: true }), Promise.reject(new Error("ended"))) });
    ended.start();
    await expect(update(ended.given)).rejects.toThrow("ended");
    fs.renameSync(kept, secondFolder(copy));
    fs.rmSync(secondBuild(copy), { recursive: true });
    git(copy, "worktree", "add", "-q", "--detach", secondBuild(copy), "HEAD");
  };

  it.each([
    ["while it was built", () => undefined],
    ["while git made it", () => git(copy, "worktree", "lock", "--reason", "initializing", secondBuild(copy))],
    ["while it was deleted", () => fs.rmSync(path.join(secondBuild(copy), ".git"))],
    ["when only the mark was left", () => fs.rmSync(secondBuild(copy), { recursive: true })],
  ])("takes the second folder away that an update left when it was ended %s", async (_moment, change) => {
    await leftover();
    change();
    const { given, ran, start } = steps();
    start();
    expect(await update(given)).toBe(true);
    expect(ran[0]).toBe("nice -n 10 bash scripts/build.sh --beside");
    expect(fs.existsSync(secondFolder(copy))).toBe(false);
    expect(git(copy, "worktree", "list")).not.toContain("copy-update");
  });

  it("takes it away also when there is nothing to update", async () => {
    await leftover();
    expect(await update({ ...steps().given, latest: async () => release("0.1.2") })).toBe(true);
    expect(fs.existsSync(secondFolder(copy))).toBe(false);
  });

  it("does not take an empty folder of the person for its own", async () => {
    fs.mkdirSync(secondFolder(copy));
    const { given, ran, start } = steps();
    start();
    expect(await update(given)).toBe(true);
    expect(ran[0]).toBe("stop");
    expect(fs.readdirSync(secondFolder(copy))).toEqual([]);
  });

  it("never deletes a git work tree of the person, nor what the person put beside the build", async () => {
    git(copy, "worktree", "add", "-q", "--detach", secondFolder(copy), "HEAD");
    fs.writeFileSync(path.join(secondFolder(copy), "mine.txt"), "mine");
    const one = steps();
    one.start();
    expect(await update(one.given)).toBe(true);
    expect(one.ran[0]).toBe("stop");
    expect(fs.readFileSync(path.join(secondFolder(copy), "mine.txt"), "utf8")).toBe("mine");
    git(copy, "worktree", "remove", "--force", secondFolder(copy));
    git(copy, "reset", "-q", "--hard", "v0.1.2");
    const two = steps({ run: async (program) => (program === "nice" && fs.writeFileSync(path.join(secondFolder(copy), "mine.txt"), "mine"), 0) });
    two.start();
    expect(await update(two.given)).toBe(true);
    expect(fs.readdirSync(secondFolder(copy))).toContain("mine.txt");
  });

  it("leaves the other git work trees alone, also one whose disk is not connected", async () => {
    const other = path.join(temp, "disk", "other");
    git(copy, "worktree", "add", "-q", "--detach", other, "HEAD");
    fs.renameSync(path.join(temp, "disk"), path.join(temp, "away"));
    const { given, start } = steps();
    start();
    expect(await update(given)).toBe(true);
    fs.renameSync(path.join(temp, "away"), path.join(temp, "disk"));
    expect(git(other, "status", "--porcelain")).toBe("");
  });

  describe("on a disk that is almost full", () => {
    /** Room for the copy of the data only when `takes` says so. */
    const noRoom = (when: () => boolean) => ({ room: () => (when() ? "The copy needs 1.1 GB, and 1.0 GB is free." : null) });

    it("builds in its own folder when the second folder takes the room of the copy of the data", async () => {
      const { given, ran, start } = steps(noRoom(() => fs.existsSync(secondBuild(copy))));
      start();
      expect(await update(given)).toBe(true);
      expect(ran).toEqual(["nice -n 10 bash scripts/build.sh --beside", "stop", "bash scripts/build.sh", "node packages/cli/dist/main.js start --no-open --or-stop"]);
    });

    it("deletes the second folder before the new version starts when the room went while it was installed", async () => {
      let installed = false;
      const there: boolean[] = [];
      const { given, start } = steps({
        ...noRoom(() => installed && fs.existsSync(secondBuild(copy))),
        run: async (_program, args) => {
          if (args.includes("--prepared")) installed = true;
          if (args.includes("start")) there.push(fs.existsSync(secondBuild(copy)));
          return 0;
        },
      });
      start();
      expect(await update(given)).toBe(true);
      expect(there).toEqual([false]);
    });

    it.each([true, false])("goes back when there is no room for the copy at the end either (Catervas ran: %s)", async (ran) => {
      let builds = 0;
      const did: string[] = [];
      const { given, said, start } = steps({
        ...noRoom(() => builds > 0),
        run: async (program, args) => {
          if (program !== "nice") did.push(`${args.join(" ")} (${versionOf(copy)})`);
          if (program !== "nice" && args[0] === "scripts/build.sh") builds += 1;
          return 0;
        },
      });
      if (ran) start();
      expect(await update(given)).toBe(false);
      expect(did.slice(1)).toEqual(["scripts/build.sh (0.1.2)", ...(ran ? ["packages/cli/dist/main.js start --no-open (0.1.2)"] : [])]);
      expect(said.at(-1)).toMatch(/not enough room on the disk for the copy of your data.*0\.1\.2/);
      expect(fs.existsSync(secondFolder(copy))).toBe(false);
    });
  });

  it("does nothing when the newest release already runs, or when there is no release yet", async () => {
    for (const latest of [async () => release("0.1.2"), async () => null]) {
      const { given, said, ran } = steps({ latest });
      expect(await update(given)).toBe(true);
      expect(said).toEqual(["Catervas 0.1.2 is the newest release. There is nothing to update."]);
      expect(ran).toEqual([]);
    }
    expect(versionOf(copy)).toBe("0.1.2");
  });

  it("leaves a copy with the person's own changes as it is", async () => {
    fs.writeFileSync(path.join(copy, "package.json"), JSON.stringify({ name: "catervas", version: "0.1.2", mine: true }));
    const { given, said, ran, start } = steps();
    start();
    expect(await update(given)).toBe(false);
    expect(said.at(-1)).toMatch(/were changed on this computer, so the update did not start/);
    expect(ran).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(copy, "package.json"), "utf8")).mine).toBe(true);
  });

  it("leaves a copy that follows another branch as it is", async () => {
    git(copy, "checkout", "-q", "-b", "development");
    const { given, said, ran } = steps();
    expect(await update(given)).toBe(false);
    expect(said.at(-1)).toBe('This copy of Catervas follows "development" and not the releases, which are on "main". Update it with git, as before.');
    expect(ran).toEqual([]);
    expect(versionOf(copy)).toBe("0.1.2");
  });

  it("leaves a copy with commits of its own as it is", async () => {
    fs.writeFileSync(path.join(copy, "mine.txt"), "mine");
    git(copy, "add", "mine.txt");
    git(copy, "commit", "-q", "-m", "Mine");
    const { given, said, ran, start } = steps();
    start();
    expect(await update(given)).toBe(false);
    expect(said.at(-1)).toMatch(/holds changes that release 0\.1\.3 does not have/);
    expect(ran).toEqual([]);
    expect(versionOf(copy)).toBe("0.1.2");
  });

  it("goes back to the version from before when the build fails, and starts that again", async () => {
    const ran: string[] = [];
    let builds = 0;
    const { given, said, start } = steps({
      run: async (program, args) => {
        if (program === "nice") return 1;
        ran.push(`${args.join(" ")} (${versionOf(copy)})`);
        return args[0] === "scripts/build.sh" && ++builds === 1 ? 1 : 0;
      },
    });
    start();
    expect(await update(given)).toBe(false);
    expect(ran).toEqual(["scripts/build.sh (0.1.3)", "scripts/build.sh (0.1.2)", "packages/cli/dist/main.js start --no-open (0.1.2)"]);
    expect(git(copy, "rev-parse", "HEAD")).toBe(git(origin, "rev-parse", "v0.1.2^{commit}"));
    expect(git(copy, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    expect(said.at(-1)).toBe("Catervas could not install 0.1.3 on this computer. Catervas 0.1.2 runs again, and your work is as it was.");
  });

  it.each([
    ["does not start", 1, true],
    ["starts and ends again right after", 0, false],
  ])("goes back with the data from before when the new version %s", async (_what, code, works) => {
    const did: string[] = [];
    let starts = 0;
    const { given, said, start } = steps({
      proven: async () => works,
      returnData: async () => void did.push("return"),
      run: async (program, args) => {
        if (program !== "nice") did.push(`${args.join(" ")} (${versionOf(copy)})`);
        return args[1] === "start" && ++starts === 1 ? code : 0;
      },
    });
    start();
    expect(await update(given)).toBe(false);
    expect(did).toEqual([
      `scripts/build.sh --prepared ${secondBuild(copy)} (0.1.3)`,
      "packages/cli/dist/main.js start --no-open --or-stop (0.1.3)",
      "return",
      "scripts/build.sh (0.1.2)",
      "packages/cli/dist/main.js start --no-open (0.1.2)",
    ]);
    expect(said.at(-1)).toBe("Catervas 0.1.3 did not start on this computer. Catervas 0.1.2 runs again, and your work is as it was.");
  });

  it("changes nothing when the disk has no room for the copy of the data", async () => {
    const { given, said, ran, start } = steps({ room: () => "The copy needs 2.0 GB, and 1.1 GB is free." });
    start();
    expect(await update(given)).toBe(false);
    expect(ran).toEqual([]);
    expect(versionOf(copy)).toBe("0.1.2");
    expect(said.at(-1)).toBe("Catervas copies your data before an update, and there is not enough room on the disk. The copy needs 2.0 GB, and 1.1 GB is free. Nothing was changed.");
  });

  it("does not bring data back when the new version works", async () => {
    const did: string[] = [];
    const { given, start } = steps({ proven: async () => true, returnData: async () => void did.push("return") });
    start();
    expect(await update(given)).toBe(true);
    expect(did).toEqual([]);
  });

  it("says how to go on when the version from before cannot be built either", async () => {
    const { given, said, start } = steps({ run: async () => 1 });
    start();
    expect(await update(given)).toBe(false);
    expect(said.at(-1)).toBe(`Catervas could not install 0.1.3 on this computer. Catervas is stopped, and your work is safe. To start it, run: cd ${copy} && scripts/start.sh`);
  });

  it("tells each moment of the update", async () => {
    const moments: string[] = [];
    const { given, start } = steps({ onPhase: (phase, version) => void moments.push(`${phase} ${version}`) });
    start();
    await update(given);
    expect(moments).toEqual(["installing 0.1.3", "starting 0.1.3"]);
  });

  it("says so when GitHub cannot be reached, and changes nothing", async () => {
    const { given, said, ran } = steps({
      latest: async () => {
        throw new Error("GitHub answered 503.");
      },
    });
    expect(await update(given)).toBe(false);
    expect(said).toEqual(["Catervas could not ask GitHub for the newest release: GitHub answered 503. Check the connection to the internet, then try again."]);
    expect(ran).toEqual([]);
  });
});

describe("catervas update, for an installed package", () => {
  const install: Install = { root: "/usr/lib/node_modules/catervas", version: "0.1.2", kind: "package" };
  const packageUrl = "https://github.com/abdshaat/Catervas/releases/download/v0.1.3/catervas-0.1.3.tgz";

  it("installs the release's package with npm and starts the new Catervas with its own command", async () => {
    const { given, said, ran, start } = steps({ install, latest: async () => release("0.1.3", { packageUrl }) });
    start();
    expect(await update(given)).toBe(true);
    expect(ran).toEqual(["stop", `npm install -g ${packageUrl}`, "node /usr/lib/node_modules/catervas/bin/catervas.mjs start --no-open --or-stop"]);
    expect(said).toContain("\nCatervas 0.1.3 is installed.");
  });

  it("waits for a release that has no package yet", async () => {
    const { given, said, ran } = steps({ install, latest: async () => release("0.1.3") });
    expect(await update(given)).toBe(false);
    expect(said.at(-1)).toBe("Release 0.1.3 has no package to install yet. Try again later.");
    expect(ran).toEqual([]);
  });
});
