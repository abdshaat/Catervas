/**
 * `catervas update`: installs the newest release of Catervas, so that nobody has to type a git command. It shows
 * the release note, fetches the release, builds or installs it, and starts Catervas again if it was running.
 * Agents that are running keep running, as they do whenever Catervas itself stops. The Update button of the dashboard
 * runs the same command (`packages/daemon/src/update-run.ts`).
 *
 * The release is built in a second folder while Catervas still runs, so that Catervas is away for a moment only. Then
 * the copy of the repository is moved forward to the release's tag, and the build moves into it. When the second folder
 * does not work for any reason, Catervas stops first and scripts/build.sh builds the release in the copy itself. A Catervas
 * installed as a package gets the package attached to the release, through npm. When a copy cannot be built or does
 * not start with the new release, it goes back to the version from before, with the data from before. Nothing here
 * runs by itself: only the person starts it.
 */
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { compareVersions, ownCommand, type Install, type Release } from "@catervas/daemon/command-parts";

export interface UpdateSteps {
  /** This copy of Catervas, or null when it could not be found. */
  install: Install | null;
  /** Ask for the newest release. Null means there is none yet. */
  latest: () => Promise<Release | null>;
  /** Whether Catervas runs now. */
  running: () => boolean;
  /** Stop Catervas, and say whether it stopped. */
  stop: () => Promise<boolean>;
  say: (line: string) => void;
  /** The file this command was started from, to start the new Catervas of a package with. */
  self: string;
  /** Told what the update does now, for the dashboard. */
  onPhase?: (phase: "installing" | "starting" | "returning", version: string) => void;
  /**
   * Why the copy of the data does not fit on the disk, or null when it does. The new version makes the copy itself,
   * before it opens the data (`packages/daemon/src/before-update.ts`).
   */
  room?: () => string | null;
  /** Wait until the new version worked for a moment. False when it ended before that. */
  proven?: () => Promise<boolean>;
  /** End what is left of a version that did not work, and put the copy of the data back for the one from before. */
  returnData?: () => Promise<void>;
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

/** The folder in which a release is built while Catervas runs: beside its own, so that it is on the same disk. */
export const secondFolder = (root: string): string => path.join(path.dirname(root), `.${path.basename(root)}-update`);
/** The release itself is one level deeper, beside the mark that tells that Catervas made the folder. */
export const secondBuild = (root: string): string => path.join(secondFolder(root), "build");
const MARK = "made-by-the-update-of-catervas";

/** Where the second folder gets its mark, and loses it, so that it is never beside Catervas without one. */
async function aside(root: string): Promise<string> {
  const { ok, out } = await git(root, ["rev-parse", "--absolute-git-dir"]);
  if (!ok) throw new Error(out);
  const folder = path.join(out, "catervas-update");
  fs.rmSync(folder, { recursive: true, force: true });
  return folder;
}

/**
 * Take the second folder away, also what is left of one after an update that was ended in the middle. A folder without
 * the mark is the person's own, and stays. What cannot be deleted now is deleted by the next update.
 */
async function removeSecond(root: string): Promise<void> {
  const second = secondFolder(root);
  try {
    if (!fs.lstatSync(second, { throwIfNoEntry: false })?.isDirectory() || !fs.existsSync(path.join(second, MARK))) return;
    await fs.promises.rm(secondBuild(root), { recursive: true, force: true, maxRetries: 3 });
    // Git forgets this one only. Twice, because git locks a work tree while it makes it.
    await git(root, ["worktree", "remove", "--force", "--force", secondBuild(root)]);
    if (fs.readdirSync(second).length > 1) return;
    const folder = await aside(root);
    fs.renameSync(second, folder);
    fs.rmSync(folder, { recursive: true });
  } catch {
    // The mark is still there, so the next update tries again.
  }
}

/** Build a release in the second folder. False when that did not work, and then nothing is left of it. */
async function prepare(root: string, tag: string, run: NonNullable<UpdateSteps["run"]>): Promise<boolean> {
  await removeSecond(root);
  try {
    if (fs.lstatSync(secondFolder(root), { throwIfNoEntry: false })) return false;
    const folder = await aside(root);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, MARK), "Catervas made this folder for an update, and deletes it.\n");
    fs.renameSync(folder, secondFolder(root));
  } catch {
    return false;
  }
  // At a low priority, because the person and the agents work meanwhile.
  const built = (await git(root, ["worktree", "add", "--quiet", "--detach", secondBuild(root), tag])).ok && (await run("nice", ["-n", "10", "bash", "scripts/build.sh", "--beside"], secondBuild(root))) === 0;
  if (!built) await removeSecond(root);
  return built;
}

/** Install the newest release. True when Catervas is up to date at the end, false when something stopped it. */
export async function update(steps: UpdateSteps): Promise<boolean> {
  try {
    return await installNewest(steps);
  } finally {
    // Only now, because it takes a moment in which Catervas could run already. Also what an earlier update left goes.
    if (steps.install?.kind === "clone") await removeSecond(steps.install.root);
  }
}

async function installNewest(steps: UpdateSteps): Promise<boolean> {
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

  const room = steps.room?.();
  if (room) {
    say(`Catervas copies your data before an update, and there is not enough room on the disk. ${room} Nothing was changed.`);
    return false;
  }

  /** The commit to go back to. */
  let before = "";
  /** Whether the dashboard was told that the release is installed now. */
  let told = false;
  /** Whether the second folder holds a build of the release. */
  let prepared = false;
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
    if (steps.running() && (await git(install.root, ["merge-base", "--is-ancestor", "HEAD", tag])).ok) {
      say(`Catervas ${release.version} is built in a second folder first. Catervas runs meanwhile, and you can go on with your work.`);
      steps.onPhase?.("installing", release.version);
      told = true;
      prepared = await prepare(install.root, tag, run);
      if (!prepared) say(`\nThe second folder did not work, so Catervas stops now and is built in its own folder.\n`);
      else if (steps.room?.()) {
        // The copy of the data needs the room that the second folder takes.
        await removeSecond(install.root);
        prepared = false;
        say(`\nThe disk has too little room for the second folder, so Catervas stops now and is built in its own folder.\n`);
      }
    }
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
  const wasRunning = steps.running();
  if (wasRunning && !(await steps.stop())) {
    say(`Catervas did not stop, so the update did not go on. Stop it with: ${ownCommand(install, "stop")}. Then run the update again.`);
    return false;
  }
  const startWords = install.kind === "clone" ? `cd ${install.root} && scripts/start.sh` : "catervas start";
  // The Catervas that is started is the code on the disk, not this process, which still holds the old code.
  const entry = install.kind === "clone" ? "packages/cli/dist/main.js" : steps.self;
  const build = (more: string[] = []) => run("bash", ["scripts/build.sh", ...more], install.root);

  /** Go back to the version from before, and start it if Catervas ran. The files had no changes of the person. */
  const goBack = async (why: string): Promise<false> => {
    steps.onPhase?.("returning", install.version);
    say(`\n${why} Catervas goes back to ${install.version}.\n`);
    await removeSecond(install.root);
    const back = await git(install.root, ["reset", "--hard", "--quiet", before]);
    const ready = back.ok && (await build()) === 0;
    if (ready && !wasRunning) say(`${why} Catervas ${install.version} is here again, and your work is as it was. Start it with: ${startWords}`);
    else if (ready && (await run(process.execPath, [entry, "start", "--no-open"], install.root)) === 0) say(`${why} Catervas ${install.version} runs again, and your work is as it was.`);
    else say(`${why} Catervas is stopped, and your work is safe. To start it, run: ${startWords}`);
    return false;
  };

  if (!told) steps.onPhase?.("installing", release.version);
  const move = prepared ? ["--prepared", secondBuild(install.root)] : [];
  const built = install.kind === "clone" ? await build(move) : await run("npm", ["install", "-g", release.packageUrl!], install.root);
  if (built !== 0) {
    if (install.kind === "clone") return goBack(`Catervas could not install ${release.version} on this computer.`);
    say(`\nThe update to ${release.version} did not finish, and Catervas is stopped. Read the lines above for the reason, then run: catervas update`);
    return false;
  }
  if (install.kind === "clone" && steps.room?.()) {
    // The new version copies the data when it starts, and without room it would start without a copy.
    await removeSecond(install.root);
    const missing = steps.room();
    if (missing) return goBack(`There is not enough room on the disk for the copy of your data. ${missing}`);
  }
  say(`\nCatervas ${release.version} is installed.`);
  if (!wasRunning) {
    say(`Start it with: ${startWords}`);
    return true;
  }
  steps.onPhase?.("starting", release.version);
  const started = await run(process.execPath, [entry, "start", "--no-open", "--or-stop"], install.root);
  if (started !== 0 || (await steps.proven?.()) === false) {
    if (install.kind === "clone") {
      try {
        await steps.returnData?.();
      } catch (error) {
        say(`Catervas ${release.version} did not start on this computer, and the copy of your data could not be put back: ${(error as Error).message} The copy stays in Catervas's folder, in the file "catervas.db.before-update". Start Catervas with: ${startWords}`);
        return false;
      }
      return goBack(`Catervas ${release.version} did not start on this computer.`);
    }
    say(`Catervas ${release.version} did not start. Start it with: ${startWords}`);
    return false;
  }
  say("Reload the dashboard in your browser to see the new version.");
  return true;
}
