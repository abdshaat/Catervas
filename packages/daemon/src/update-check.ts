/**
 * Whether a newer release of Catervas exists. Catervas on a person's own computer asks GitHub for the newest
 * release of its public repository at most once a day, keeps the answer in `update-check.json` in its folder, and
 * the dashboard and the `catervas` command read it from there. Nothing is ever installed by itself: the person
 * installs a release with the Update button (`update-run.ts`) or with `catervas update` (`packages/cli/src/update.ts`).
 *
 * The call carries nothing about the person or their work: it is one unsigned GET to GitHub's public address.
 * The setting CATERVAS_UPDATE_CHECK=off stops it.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setting } from "@catervas/core/paths";
import { beginUpdate, readUpdateRun, type UpdateRun } from "./update-run.js";
import { CatervasError } from "./errors.js";

/** GitHub's answer for the newest release that is neither a draft nor a pre-release. */
export const RELEASES_URL = "https://api.github.com/repos/abdshaat/Catervas/releases/latest";
const RELEASES_PAGE = "https://github.com/abdshaat/Catervas/releases";
/** Where a release's files are downloaded from. A package from anywhere else is never installed. */
const DOWNLOADS = "https://github.com/abdshaat/Catervas/releases/download/";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A release note longer than this is cut, so that a broken answer cannot fill the dashboard. */
const NOTES_LIMIT = 20_000;

/** One release, as the dashboard and the command show it. */
export interface Release {
  /** Such as "0.1.3", without the "v" of its tag. */
  version: string;
  /** The release note, as Markdown. Empty when the release has none. */
  notes: string;
  /** The release's page on GitHub, or null when the answer named none there. */
  url: string | null;
  publishedAt: string | null;
  /** The built package attached to the release, for a Catervas installed as a package. */
  packageUrl: string | null;
}

/** How this copy of Catervas was installed, which decides how it is updated. */
export interface Install {
  /** The folder that holds Catervas: the copy of the repository, or the installed package. */
  root: string;
  version: string;
  /**
   * "clone" is a copy of the repository started with scripts/start.sh; "package" was installed with npm; "ready" is
   * the ready-made Catervas (scripts/runtime/build.mjs) that the desktop app carries.
   */
  kind: "clone" | "package" | "ready";
}

/** What a person is told about updates. */
export interface UpdateNews {
  /** The version that runs, or null when it could not be read. */
  current: string | null;
  /** False when the check is switched off. */
  checks: boolean;
  /** When GitHub last answered, in milliseconds, or null when it never did. */
  checkedAt: number | null;
  /** The newest release, when it is newer than the version that runs. */
  latest: Release | null;
  /** What the person types to install it. */
  command: string;
  /** Where the person downloads it instead, for a Catervas that belongs to the desktop app. */
  download?: string;
  /** Whether the dashboard can install it with one press, as it can for a copy of the repository. */
  button?: boolean;
  /** The update that runs, or the last one, unless it failed and its version runs by now. */
  run?: Omit<UpdateRun, "pid" | "boot"> | null;
}

/** What is said where nothing is known about updates, such as a host that does not check. */
export const NO_UPDATE_NEWS: UpdateNews = { current: null, checks: false, checkedAt: null, latest: null, command: "catervas update" };

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/**
 * Below zero when version `a` is older than `b`, above zero when it is newer, zero when they are the same or one
 * of them is not a version. A test version such as 0.1.3-next.4 is older than 0.1.3.
 */
export function compareVersions(a: string, b: string): number {
  const one = VERSION.exec(a);
  const two = VERSION.exec(b);
  if (!one || !two) return 0;
  for (const index of [1, 2, 3]) {
    const gap = Number(one[index]) - Number(two[index]);
    if (gap !== 0) return gap;
  }
  if (one[4] === two[4]) return 0;
  if (one[4] === undefined) return 1;
  if (two[4] === undefined) return -1;
  return one[4].localeCompare(two[4], "en", { numeric: true });
}

/** The release in GitHub's answer, or null when the answer is not a release Catervas can name. */
export function parseRelease(answer: unknown): Release | null {
  if (typeof answer !== "object" || answer === null) return null;
  const given = answer as { tag_name?: unknown; body?: unknown; html_url?: unknown; published_at?: unknown; assets?: unknown };
  if (typeof given.tag_name !== "string" || !VERSION.test(given.tag_name)) return null;
  const version = given.tag_name.replace(/^v/, "");
  const assets = Array.isArray(given.assets) ? (given.assets as { name?: unknown; browser_download_url?: unknown }[]) : [];
  const built = assets.find((asset) => asset?.name === `catervas-${version}.tgz`)?.browser_download_url;
  return {
    version,
    notes: typeof given.body === "string" ? given.body.trim().slice(0, NOTES_LIMIT) : "",
    url: typeof given.html_url === "string" && given.html_url.startsWith("https://github.com/") ? given.html_url : null,
    publishedAt: typeof given.published_at === "string" ? given.published_at : null,
    packageUrl: typeof built === "string" && built.startsWith(DOWNLOADS) ? built : null,
  };
}

/**
 * Ask for the newest release. Null means there is no release yet. Throws when the address cannot be reached or
 * answers with something else than a release.
 */
export async function fetchLatestRelease(url: string = releasesUrl(), ask: typeof fetch = fetch): Promise<Release | null> {
  const response = await ask(url, {
    headers: { accept: "application/vnd.github+json", "user-agent": "catervas" },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
  const release = parseRelease(await response.json());
  if (!release) throw new Error("GitHub's answer names no release.");
  return release;
}

/** The address that is asked: GitHub's, unless the setting CATERVAS_RELEASES_URL names another, as tests do. */
export function releasesUrl(): string {
  return setting("RELEASES_URL") ?? RELEASES_URL;
}

/**
 * This copy of Catervas: the nearest folder above this file whose package.json is named "catervas". That is the
 * top of the repository in a copy of it, and the package itself when installed with npm. Null when neither is found.
 */
export function ownInstall(from: string = fileURLToPath(import.meta.url)): Install | null {
  let folder = path.dirname(from);
  for (;;) {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8")) as { name?: string; version?: string; ready?: boolean };
      if (manifest.name === "catervas" && typeof manifest.version === "string") {
        const clone = fs.existsSync(path.join(folder, ".git")) && fs.existsSync(path.join(folder, "scripts", "build.sh"));
        return { root: folder, version: manifest.version, kind: clone ? "clone" : manifest.ready === true ? "ready" : "package" };
      }
    } catch {
      // No package.json here, or not one that can be read. Look one folder up.
    }
    const up = path.dirname(folder);
    if (up === folder) return null;
    folder = up;
  }
}

/**
 * A command of Catervas as the person types it on this computer, such as "catervas open". A copy of the repository has
 * no `catervas` command of its own: it has scripts, and `scripts/catervas.sh` for each command without one.
 */
export function ownCommand(install: Install | null, args: string): string {
  if (install?.kind !== "clone") return `catervas ${args}`;
  const folder = /^[\w./-]+$/.test(install.root) ? install.root : `'${install.root.replaceAll("'", `'\\''`)}'`;
  return `cd ${folder} && ${args === "start" || args === "update" ? `scripts/${args}.sh` : `scripts/catervas.sh ${args}`}`;
}

/** What the person types to install the newest release. */
export function updateCommand(install: Install | null): string {
  return ownCommand(install, "update");
}

/** One line that says a newer release exists and how to install it, or null when there is none. */
export function updateLine(news: UpdateNews): string | null {
  if (!news.latest) return null;
  const how = news.download ? `To install it, download the desktop app: ${news.download}` : `To install it, run: ${news.command}`;
  return `Catervas ${news.latest.version} is available${news.current ? `, and you have ${news.current}` : ""}. ${how}`;
}

interface Saved {
  /** When GitHub was last asked, whether or not it answered. */
  triedAt?: number;
  checkedAt?: number;
  latest?: Release | null;
}

export interface UpdateCheckOptions {
  /** Catervas's own folder, where the last answer is kept. */
  home: string;
  /** This copy of Catervas. Left out, found from where this file is. */
  install?: Install | null;
  /** True to never ask. Left out, the setting CATERVAS_UPDATE_CHECK=off decides. */
  off?: boolean;
  url?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

/** Asks GitHub for the newest release at most once a day, and says what it last learned. */
export class UpdateCheck {
  private readonly file: string;
  private readonly home: string;
  private readonly install: Install | null;
  private readonly off: boolean;
  private readonly url: string;
  private readonly ask: typeof fetch;
  private readonly now: () => number;
  private timers: NodeJS.Timeout[] = [];
  private underWay: Promise<UpdateNews> | null = null;

  constructor(options: UpdateCheckOptions) {
    this.home = options.home;
    this.file = path.join(options.home, "update-check.json");
    this.install = options.install === undefined ? ownInstall() : options.install;
    this.off = options.off ?? setting("UPDATE_CHECK") === "off";
    this.url = options.url ?? releasesUrl();
    this.ask = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private saved(): Saved {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8")) as Saved;
      return typeof saved === "object" && saved !== null ? saved : {};
    } catch {
      return {};
    }
  }

  /** What was last learned, without asking anyone. */
  news(): UpdateNews {
    const saved = this.off ? {} : this.saved();
    const current = this.install?.version ?? null;
    const latest = saved.latest && current !== null && compareVersions(saved.latest.version, current) > 0 ? saved.latest : null;
    return { current, checks: !this.off, checkedAt: saved.checkedAt ?? null, latest, command: updateCommand(this.install), button: this.install?.kind === "clone", run: this.run(current), ...(this.install?.kind === "ready" && { download: latest?.url ?? RELEASES_PAGE }) };
  }

  /** The update that runs. A failed one is forgotten once its version, or a newer one, runs. */
  private run(current: string | null): UpdateNews["run"] {
    const run = readUpdateRun(this.home);
    if (!run || (run.phase === "failed" && (current === null || compareVersions(run.version, current) <= 0))) return null;
    const { pid: _pid, boot: _boot, ...told } = run;
    return told;
  }

  /** The person pressed Update: install the newest release that is known. `port` is where Catervas listens. */
  begin(port: number): UpdateNews {
    const { latest } = this.news();
    if (!latest) throw new CatervasError(409, "This is the newest Catervas. There is nothing to update.");
    beginUpdate({ home: this.home, port, install: this.install, version: latest.version });
    return this.news();
  }

  /**
   * Ask GitHub, unless it answered within the last day or was asked within the last hour. A failed call changes
   * nothing but the time of the try, so what was learned before stays.
   */
  check(): Promise<UpdateNews> {
    if (this.off) return Promise.resolve(this.news());
    this.underWay ??= this.checkNow().finally(() => {
      this.underWay = null;
    });
    return this.underWay;
  }

  private async checkNow(): Promise<UpdateNews> {
    const saved = this.saved();
    const now = this.now();
    if (saved.checkedAt !== undefined && now - saved.checkedAt < DAY && now >= saved.checkedAt) return this.news();
    if (saved.triedAt !== undefined && now - saved.triedAt < HOUR && now >= saved.triedAt) return this.news();
    let next: Saved = { ...saved, triedAt: now };
    try {
      next = { triedAt: now, checkedAt: now, latest: await fetchLatestRelease(this.url, this.ask) };
    } catch (error) {
      console.log(`Catervas could not ask for the newest release: ${(error as Error).message}`);
    }
    try {
      fs.writeFileSync(this.file, JSON.stringify(next));
    } catch {
      // The folder cannot be written to. The next start asks again.
    }
    return this.news();
  }

  /** Ask shortly after Catervas started, and look once an hour whether a day went by. */
  start(): void {
    if (this.off || this.timers.length > 0) return;
    const look = () => void this.check().catch(() => undefined);
    this.timers = [setTimeout(look, 10_000), setInterval(look, HOUR)];
    for (const timer of this.timers) timer.unref();
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
  }
}
