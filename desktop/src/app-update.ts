import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * The app follows the Catervas that it shows. When the person updates a Catervas of their own, it says its new version
 * here. The app then loads the installer of the same version from the release on GitHub, and starts it when the person
 * does not use the app. Nothing else makes the app load anything.
 *
 * Only for Windows: the Microsoft Store updates its own copy, and a Mac replaces an app only when Apple knows its maker.
 */
export const RELEASES = "https://api.github.com/repos/abdshaat/Catervas/releases";
const DOWNLOADS = "https://github.com/abdshaat/Catervas/releases/download/";
/** After so many tries that changed nothing, only the person starts another one. */
const TRIES = 2;
const LIMIT_MS = 30 * 60_000;
const MINUTE = 60_000;

export interface Installer {
  url: string;
  size: number;
  sha256: string;
}

const numbers = (version: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number) ?? null;

/** Whether `version` is a released version that is later than `than`. A test version is none. */
export function isNewer(version: string, than: string): boolean {
  const one = numbers(version);
  const two = numbers(than);
  if (!one || !two) return false;
  const at = one.findIndex((each, index) => each !== two[index]);
  return at >= 0 && one[at]! > two[at]!;
}

/** The installer in GitHub's answer for one release, or null when there is none that the app can check. */
export function installerIn(answer: unknown, version: string, from: string): Installer | null {
  const assets = (answer as { assets?: unknown } | null)?.assets;
  if (!Array.isArray(assets)) return null;
  const found = (assets as { name?: unknown; size?: unknown; digest?: unknown; browser_download_url?: unknown }[]).find((each) => each?.name === nameOf(version));
  const sha256 = /^sha256:([a-f0-9]{64})$/.exec(String(found?.digest))?.[1];
  if (!found || !sha256 || typeof found.size !== "number" || typeof found.browser_download_url !== "string" || !found.browser_download_url.startsWith(from)) return null;
  return { url: found.browser_download_url, size: found.size, sha256 };
}

const nameOf = (version: string) => `Catervas-Setup-${version}.exe`;

/** Whether the app can go away for some seconds now. A message that is half written would be lost. */
export function atRest(now: { seen: boolean; idleSeconds: number; writing: boolean }): boolean {
  return !now.writing && (!now.seen || now.idleSeconds >= 60);
}

export interface AppUpdateOptions {
  /** The version of this app. */
  current: string;
  /** Where the installer waits. */
  folder: string;
  /** Another address than GitHub's, for a test. */
  releases?: string;
  fetch: (address: string, options: { signal: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;
  atRest: () => Promise<boolean>;
  /** The update that was tried last, also by the app before this start. */
  tried: () => { version: string; tries: number } | null;
  /** Start the installer. It closes the app, so an answer means that it did not work. */
  install: (file: string, what: { version: string; tries: number; asked: boolean }) => Promise<void>;
  note: (text: string) => void;
  /** An installer waits now, or waits no more. */
  onReady?: () => void;
  onFailed?: () => void;
  waits?: { rest: number; again: number[] };
}

export class AppUpdate {
  /** The version whose installer is here and checked. */
  ready: string | null = null;
  private wanted: string | null = null;
  private stopped = false;
  private installing = false;
  private readonly timers = new Set<() => void>();
  private readonly releases: string;
  private readonly waits: { rest: number; again: number[] };

  constructor(private readonly options: AppUpdateOptions) {
    this.releases = options.releases ?? RELEASES;
    this.waits = options.waits ?? { rest: 15_000, again: [MINUTE, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE] };
    // The installer that opened this app can still hold its own file for a moment.
    if (!this.tidy()) void this.wait(this.waits.rest).then(() => this.stopped || this.wanted !== null || this.tidy());
  }

  /** Remove what an update left behind. Only an installer that is later than this app can still be of use. */
  private tidy(): boolean {
    const { folder, current } = this.options;
    if (!fs.existsSync(folder)) return true;
    try {
      for (const name of fs.readdirSync(folder)) {
        const version = /^Catervas-Setup-(.+)\.exe$/.exec(name)?.[1];
        if (!version || !isNewer(version, current)) fs.rmSync(path.join(folder, name), { force: true });
      }
      if (fs.readdirSync(folder).length === 0) fs.rmdirSync(folder);
      return true;
    } catch {
      return false;
    }
  }

  /** Catervas said which version it has. */
  seen(version: string | null): void {
    if (version === null || version === this.wanted || !isNewer(version, this.options.current)) return;
    this.wanted = version;
    this.ready = null;
    void this.follow(version);
  }

  /** The person asked for it now. */
  async now(): Promise<void> {
    if (this.ready) await this.start(this.ready, true);
  }

  stop(): void {
    this.stopped = true;
    for (const end of this.timers) end();
  }

  private over(version: string): boolean {
    return this.stopped || this.wanted !== version;
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const end = () => {
        clearTimeout(timer);
        this.timers.delete(end);
        resolve();
      };
      const timer = setTimeout(end, ms);
      this.timers.add(end);
    });
  }

  private async follow(version: string): Promise<void> {
    const { note } = this.options;
    note(`Catervas has ${version} now, and the app ${this.options.current}`);
    for (let tries = 0; ; tries++) {
      try {
        if (!(await this.load(version))) return note(`the release ${version} holds no app for Windows, so the app stays as it is`);
        break;
      } catch (error) {
        note(`the app ${version} was not loaded: ${(error as Error).message}`);
      }
      await this.wait(this.waits.again[Math.min(tries, this.waits.again.length - 1)]!);
      if (this.over(version)) return;
    }
    if (this.over(version)) return;
    this.ready = version;
    note(`the app ${version} is loaded`);
    this.options.onReady?.();
    while (!this.over(version)) {
      if (this.tries(version) >= TRIES) {
        note(`the update to ${version} did not work ${TRIES} times, so only the person starts it again`);
        return this.options.onFailed?.();
      }
      if (!this.installing && (await this.options.atRest()) && !this.over(version)) await this.start(version, false);
      else await this.wait(this.waits.rest);
    }
  }

  private tries(version: string): number {
    const last = this.options.tried();
    return last?.version === version ? last.tries : 0;
  }

  private async start(version: string, asked: boolean): Promise<void> {
    if (this.installing) return;
    this.installing = true;
    this.options.note(`the installer of ${version} starts`);
    try {
      await this.options.install(path.join(this.options.folder, nameOf(version)), { version, tries: this.tries(version) + 1, asked });
    } finally {
      this.installing = false;
    }
  }

  /** Load the installer, unless it is here from before. False when the release has none. */
  private async load(version: string): Promise<boolean> {
    const { folder, fetch } = this.options;
    const answer = await fetch(`${this.releases}/tags/v${version}`, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/vnd.github+json" } });
    if (answer.status !== 404 && !answer.ok) throw new Error(`GitHub answered ${answer.status}.`);
    const installer = answer.ok ? installerIn(await answer.json(), version, this.options.releases ?? DOWNLOADS) : null;
    if (!installer) return false;
    const file = path.join(folder, nameOf(version));
    if (fs.existsSync(file) && (await sumOf(file)) === installer.sha256) return true;
    fs.mkdirSync(folder, { recursive: true });
    const { bavail, bsize } = fs.statfsSync(folder);
    // The installer itself, and the new app beside what is left of the old one.
    if (bavail * bsize < installer.size * 6) throw new Error("The disk is almost full.");
    const fresh = `${file}.new`;
    try {
      const download = await fetch(installer.url, { signal: AbortSignal.timeout(LIMIT_MS) });
      if (!download.ok || !download.body) throw new Error(`The download answered ${download.status}.`);
      await pipeline(Readable.fromWeb(download.body as Parameters<typeof Readable.fromWeb>[0]), fs.createWriteStream(fresh));
      if ((await sumOf(fresh)) !== installer.sha256) throw new Error("The file is not the one of the release.");
      fs.renameSync(fresh, file);
    } finally {
      fs.rmSync(fresh, { force: true });
    }
    return true;
  }
}

async function sumOf(file: string): Promise<string> {
  const sum = createHash("sha256");
  for await (const part of fs.createReadStream(file)) sum.update(part as Buffer);
  return sum.digest("hex");
}
