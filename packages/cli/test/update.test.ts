import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Install, Release } from "@catervas/daemon";
import { update, type UpdateSteps } from "../src/update.js";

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

  it("stops a running Catervas first and starts the new one afterwards", async () => {
    const { given, said, ran, start } = steps();
    start();
    expect(await update(given)).toBe(true);
    expect(ran).toEqual(["stop", "bash scripts/build.sh", "node packages/cli/dist/main.js start --no-open --or-stop"]);
    expect(said.at(-1)).toBe("Reload the dashboard in your browser to see the new version.");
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
    const { given, said, ran } = steps();
    expect(await update(given)).toBe(false);
    expect(said.at(-1)).toMatch(/holds changes that release 0\.1\.3 does not have/);
    expect(ran).toEqual([]);
    expect(versionOf(copy)).toBe("0.1.2");
  });

  it("goes back to the version from before when the build fails, and starts that again", async () => {
    const ran: string[] = [];
    let builds = 0;
    const { given, said, start } = steps({
      run: async (_program, args) => {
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

  it("goes back with the data from before when the new version does not start", async () => {
    const did: string[] = [];
    let starts = 0;
    const { given, said, start } = steps({
      keepData: async () => void did.push("keep"),
      returnData: async () => void did.push("return"),
      dropData: async () => void did.push("drop"),
      run: async (_program, args) => {
        did.push(`${args.join(" ")} (${versionOf(copy)})`);
        return args[1] === "start" && ++starts === 1 ? 1 : 0;
      },
    });
    start();
    expect(await update(given)).toBe(false);
    expect(did).toEqual([
      "scripts/build.sh (0.1.3)",
      "keep",
      "packages/cli/dist/main.js start --no-open --or-stop (0.1.3)",
      "return",
      "scripts/build.sh (0.1.2)",
      "packages/cli/dist/main.js start --no-open (0.1.2)",
    ]);
    expect(said.at(-1)).toBe("Catervas 0.1.3 did not start on this computer. Catervas 0.1.2 runs again, and your work is as it was.");
  });

  it("does not start the new version when the data could not be copied first", async () => {
    const { given, said, ran, start } = steps({
      keepData: async () => {
        throw new Error("The disk is full.");
      },
    });
    start();
    expect(await update(given)).toBe(false);
    expect(ran).toEqual(["stop", "bash scripts/build.sh", "bash scripts/build.sh", "node packages/cli/dist/main.js start --no-open"]);
    expect(versionOf(copy)).toBe("0.1.2");
    expect(said.at(-1)).toBe("Catervas could not copy your data before the update: The disk is full. Catervas 0.1.2 runs again, and your work is as it was.");
  });

  it("removes the copy of the data when the new version runs", async () => {
    const did: string[] = [];
    const { given, start } = steps({ keepData: async () => void did.push("keep"), returnData: async () => void did.push("return"), dropData: async () => void did.push("drop") });
    start();
    expect(await update(given)).toBe(true);
    expect(did).toEqual(["keep", "drop"]);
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
