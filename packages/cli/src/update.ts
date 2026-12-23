/**
 * `catervas update`: installs the newest release of Catervas, so that nobody has to type a git command. It shows
 * the release note, fetches the release, builds or installs it, and starts Catervas.
 * Agents that are running keep running, as they do whenever Catervas itself stops.
 *
 * The new Catervas copies its data before it opens it (packages/daemon/src/before-update.ts). When it cannot be built,
 * does not start or ends right after, this command puts the old version and that copy back and starts them. It can do
 * that because it still runs the old code.
 *
 * A copy of the repository is moved forward to the release's tag and built with scripts/build.sh. A Catervas
 * installed as a package gets the package attached to the release, through npm. Nothing here runs by itself: only
 * the person starts it, with this command or scripts/update.sh.
 */
import { execFile, spawn } from "node:child_process";
import { compareVersions, ownCommand, type Install, type Release } from "@catervas/daemon";

export interface UpdateSteps {
  /** This copy of Catervas, or null when it could not be found. */
  install: Install | null;
  /** Ask for the newest release. Null means there is none yet. */
  latest: () => Promise<Release | null>;
  /** Whether Catervas runs now. */
  running: () => boolean;
  /** Stop Catervas, and say whether it stopped. */
  stop: () => Promise<boolean>;
  /** Why the copy of the data does not fit on the disk, or null when it does. */
  room: () => string | null;
  /** Wait until the new Catervas worked for a moment. False when it ended before that. */
  proven: () => Promise<boolean>;
  /** End what is left of a Catervas that did not work, without waiting for it. */
  end: () => Promise<void>;
  /** Put the data from before the update back. False when the new Catervas did not touch it. */
  bringBack: () => boolean;
  say: (line: string) => void;
  /** The file this command was started from, to start the new Catervas of a package with. */
  self: string;
  /** Run a program with its output shown to the person, and give its exit code. Tests give a stand-in. */
  run?: (program: string, args: string[], cwd: string) => Promise<number>;
}

function shown(program: string, args: string[], cwd: string): Promise<number> {
  return new Promise((resolve) => {
    spawn(program, args, { cwd, stdio: "inherit" })
      .on("error", () => resolve(127))
      .on("exit", (code) => resolve(code ?? 1));
  });
}

/** Run git in a folder without ever asking the person anything, and give what it printed. */
function git(root: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile("git", ["-C", root, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 120_000 }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: `${stdout}${stderr}`.trim() }),
    );
  });
}

/** Install the newest release. True when Catervas is up to date at the end, false when something stopped it. */
export async function update(steps: UpdateSteps): Promise<boolean> {
  const { install, say } = steps;
  const run = steps.run ?? shown;
  if (!install) {
    say("Catervas could not find its own folder, so it cannot update itself. Install the newest release as the guide says: https://docs.catervas.com/guide/getting-started");
    return false;
  }
  if (install.kind === "ready") {
    say("This Catervas belongs to the desktop app. To update it, install the newest desktop app: https://github.com/abdshaat/Catervas/releases");
    return false;
  }
  let release: Release | null;
  try {
    release = await steps.latest();
  } catch (error) {
    say(`Catervas could not ask GitHub for the newest release: ${(error as Error).message} Check the connection to the internet, then try again.`);
    return false;
  }
  if (!release || compareVersions(release.version, install.version) <= 0) {
    say(`Catervas ${install.version} is the newest release. There is nothing to update.`);
    return true;
  }
  say(`Catervas ${release.version} is available, and you have ${install.version}.`);
  if (release.notes) say(`\nWhat is new in ${release.version}:\n\n${release.notes}\n`);

  const room = steps.room();
  if (room) {
    say(`Catervas copies your data before each update, and there is not enough room for that. ${room} Nothing was changed.`);
    return false;
  }

  /** The commit that the copy of the repository was at before. */
  let before = "";
  if (install.kind === "clone") {
    const tag = `v${release.version}`;
    const changed = await git(install.root, ["status", "--porcelain", "--untracked-files=no"]);
    if (!changed.ok) {
      say(`Catervas could not read its folder with git: ${changed.out || "git was not found."}`);
      return false;
    }
    if (changed.out !== "") {
      say(`Files of Catervas in ${install.root} were changed on this computer, so the update did not start. Put them back with git, or update this copy by hand.`);
      return false;
    }
    const branch = (await git(install.root, ["rev-parse", "--abbrev-ref", "HEAD"])).out;
    if (branch !== "main") {
      say(`This copy of Catervas follows "${branch}" and not the releases, which are on "main". Update it with git, as before.`);
      return false;
    }
    const fetched = await git(install.root, ["fetch", "--quiet", "origin", `refs/tags/${tag}:refs/tags/${tag}`]);
    if (!fetched.ok) {
      say(`Catervas could not fetch release ${release.version}: ${fetched.out}`);
      return false;
    }
    before = (await git(install.root, ["rev-parse", "HEAD"])).out;
    const moved = await git(install.root, ["merge", "--ff-only", "--quiet", tag]);
    if (!moved.ok) {
      say(`This copy of Catervas holds changes that release ${release.version} does not have, so it was left as it is: ${moved.out}`);
      return false;
    }
  } else if (!release.packageUrl) {
    say(`Release ${release.version} has no package to install yet. Try again later.`);
    return false;
  }

  // From here on the files of Catervas change, so a running Catervas stops first. Its agents keep running.
  if (steps.running() && !(await steps.stop())) {
    say(`Catervas did not stop, so the update did not go on. Stop it with: ${ownCommand(install, "stop")}. Then run the update again.`);
    return false;
  }
  const again = install.kind === "clone" ? `cd ${install.root} && scripts/start.sh` : "catervas start";
  const entry = install.kind === "clone" ? "packages/cli/dist/main.js" : steps.self;
  const build = (address: string) =>
    install.kind === "clone" ? run("bash", ["scripts/build.sh"], install.root) : run("npm", ["install", "-g", address], install.root);
  // Catervas is started by the code on the disk, not by this process, which still holds the old code.
  const start = () => run(process.execPath, [entry, "start", "--no-open"], install.root);

  const built = (await build(release.packageUrl ?? "")) === 0;
  if (built) say(`\nCatervas ${release.version} is installed.`);
  // Only a start shows that the new version works with this person's data, so it starts also when it did not run before.
  if (built && (await start()) === 0 && (await steps.proven())) {
    say("Reload the dashboard in your browser to see the new version.");
    return true;
  }

  say(`\nCatervas ${release.version} ${built ? "does not work here" : "could not be installed"}. The lines above say why. Catervas goes back to ${install.version}.`);
  await steps.end();
  steps.bringBack();
  // --keep refuses to touch a file that the person changed meanwhile.
  const back = install.kind === "clone" ? await git(install.root, ["reset", "--keep", "--quiet", before]) : { ok: true, out: "" };
  if (!back.ok) {
    say(`Catervas could not go back to ${install.version}: ${back.out}`);
    return false;
  }
  const old = `https://github.com/abdshaat/Catervas/releases/download/v${install.version}/catervas-${install.version}.tgz`;
  if ((await build(old)) !== 0 || (await start()) !== 0) {
    say(`Catervas went back to ${install.version}, but it did not start. Read the lines above for the reason, then run: ${again}`);
    return false;
  }
  say(`Catervas ${release.version} did not work here, so Catervas ${install.version} runs again, with your work as it was before the update. Try the next release.`);
  return false;
}
