import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  UpdateCheck,
  compareVersions,
  ownInstall,
  updateLine,
  type Finding,
  type Install,
  type UpdateNews,
} from "../src/index.js";
import { ownCommand, parseRelease, updateCommand } from "../src/update-check.js";
import { boot, tempHome } from "./helpers.js";

const HOUR = 3_600_000;
const INSTALL: Install = { root: "/home/ada/Catervas", version: "0.1.2", kind: "clone" };

/** GitHub's answer for a release, as far as Catervas reads it. */
function answer(version: string, notes = "Pages open faster.") {
  return {
    tag_name: `v${version}`,
    body: notes,
    html_url: `https://github.com/abdshaat/Catervas/releases/tag/v${version}`,
    published_at: "2026-12-12T23:10:00Z",
    assets: [
      { name: `catervas-${version}.tgz`, browser_download_url: `https://github.com/abdshaat/Catervas/releases/download/v${version}/catervas-${version}.tgz` },
    ],
  };
}

/** A stand-in for GitHub that counts how often it is asked. */
function github(reply: () => Response) {
  const asked: string[] = [];
  const ask = (async (url: string | URL | Request) => {
    asked.push(String(url));
    return reply();
  }) as typeof fetch;
  return { ask, asked };
}

let home: string;
beforeEach(() => {
  home = tempHome();
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe("versions", () => {
  it("tells an older version from a newer one, number by number", () => {
    expect(compareVersions("0.1.3", "0.1.2")).toBeGreaterThan(0);
    expect(compareVersions("0.1.2", "0.1.10")).toBeLessThan(0);
    expect(compareVersions("v1.0.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("0.1.2", "0.1.2")).toBe(0);
  });

  it("counts a test version as older than the release it leads to", () => {
    expect(compareVersions("0.1.3-next.4", "0.1.3")).toBeLessThan(0);
    expect(compareVersions("0.1.3", "0.1.3-next.4")).toBeGreaterThan(0);
    expect(compareVersions("0.1.3-next.10", "0.1.3-next.4")).toBeGreaterThan(0);
  });

  it("never calls something newer that is not a version", () => {
    expect(compareVersions("latest", "0.1.2")).toBe(0);
    expect(compareVersions("0.1.2", "")).toBe(0);
  });
});

describe("reading a release", () => {
  it("keeps the release job and package links on the official repository", () => {
    const root = new URL("../../../", import.meta.url);
    const workflow = fs.readFileSync(new URL(".github/workflows/release.yml", root), "utf8");
    expect(workflow).toContain("if: github.repository == 'abdshaat/Catervas'");
    const project = JSON.parse(fs.readFileSync(new URL("package.json", root), "utf8"));
    expect(project.repository.url).toBe("git+https://github.com/abdshaat/Catervas.git");
    expect(project.bugs.url).toBe("https://github.com/abdshaat/Catervas/issues");
  });

  it("refuses a package from the former owner", () => {
    const release = answer("0.1.3");
    release.assets[0]!.browser_download_url = "https://github.com/ashaat-catervas/Catervas/releases/download/v0.1.3/catervas-0.1.3.tgz";
    expect(parseRelease(release)?.packageUrl).toBeNull();
  });

  it("takes the version, the note, the page and the package from GitHub's answer", () => {
    expect(parseRelease(answer("0.1.3"))).toEqual({
      version: "0.1.3",
      notes: "Pages open faster.",
      url: "https://github.com/abdshaat/Catervas/releases/tag/v0.1.3",
      publishedAt: "2026-12-12T23:10:00Z",
      packageUrl: "https://github.com/abdshaat/Catervas/releases/download/v0.1.3/catervas-0.1.3.tgz",
    });
  });

  it("refuses an answer without a version, and a package that is not from Catervas's own releases", () => {
    expect(parseRelease({ tag_name: "nightly" })).toBeNull();
    expect(parseRelease("no")).toBeNull();
    const elsewhere = { ...answer("0.1.3"), html_url: "https://example.com/x", assets: [{ name: "catervas-0.1.3.tgz", browser_download_url: "https://example.com/catervas-0.1.3.tgz" }] };
    expect(parseRelease(elsewhere)).toMatchObject({ version: "0.1.3", url: null, packageUrl: null });
  });
});

describe("the daily check", () => {
  it("asks GitHub once, tells of the newer release, and does not ask again for a day", async () => {
    let now = 1_000_000;
    const { ask, asked } = github(() => Response.json(answer("0.1.3")));
    const check = new UpdateCheck({ home, install: INSTALL, off: false, fetch: ask, now: () => now });

    expect(check.news()).toMatchObject({ current: "0.1.2", checks: true, checkedAt: null, latest: null });
    const news = await check.check();
    expect(news.latest).toMatchObject({ version: "0.1.3", notes: "Pages open faster." });
    expect(news.checkedAt).toBe(1_000_000);
    expect(asked).toEqual(["https://api.github.com/repos/abdshaat/Catervas/releases/latest"]);

    now += 23 * HOUR;
    await check.check();
    expect(asked).toHaveLength(1);
    now += 2 * HOUR;
    await check.check();
    expect(asked).toHaveLength(2);
  });

  it("remembers the answer for the next start of Catervas", async () => {
    const { ask } = github(() => Response.json(answer("0.1.3")));
    await new UpdateCheck({ home, install: INSTALL, off: false, fetch: ask }).check();
    const later = new UpdateCheck({ home, install: INSTALL, off: false, fetch: github(() => Response.error()).ask });
    expect(later.news().latest?.version).toBe("0.1.3");
  });

  it("says nothing once the newest release is the one that runs", async () => {
    const { ask } = github(() => Response.json(answer("0.1.3")));
    await new UpdateCheck({ home, install: INSTALL, off: false, fetch: ask }).check();
    const updated = new UpdateCheck({ home, install: { ...INSTALL, version: "0.1.3" }, off: false, fetch: ask });
    expect(updated.news()).toMatchObject({ current: "0.1.3", latest: null });
    expect(updateLine(updated.news())).toBeNull();
  });

  it("keeps what it knew when GitHub cannot be reached, and tries again an hour later", async () => {
    let now = 1_000_000;
    let down = false;
    const { ask, asked } = github(() => (down ? new Response("no", { status: 503 }) : Response.json(answer("0.1.3"))));
    const check = new UpdateCheck({ home, install: INSTALL, off: false, fetch: ask, now: () => now });
    await check.check();

    down = true;
    now += 25 * HOUR;
    expect((await check.check()).latest?.version).toBe("0.1.3");
    expect(asked).toHaveLength(2);
    now += HOUR / 2;
    await check.check();
    expect(asked).toHaveLength(2);
    now += HOUR;
    await check.check();
    expect(asked).toHaveLength(3);
  });

  it("takes 'no release yet' as an answer", async () => {
    const { ask } = github(() => new Response("{}", { status: 404 }));
    const check = new UpdateCheck({ home, install: INSTALL, off: false, fetch: ask, now: () => 5 });
    expect(await check.check()).toMatchObject({ latest: null, checkedAt: 5 });
  });

  it("never asks when it is switched off", async () => {
    const { ask, asked } = github(() => Response.json(answer("0.1.3")));
    const check = new UpdateCheck({ home, install: INSTALL, off: true, fetch: ask });
    expect(await check.check()).toMatchObject({ checks: false, latest: null });
    check.start();
    expect(asked).toEqual([]);
    expect(fs.existsSync(path.join(home, "update-check.json"))).toBe(false);
  });
});

describe("what the person is told", () => {
  const news = (kind: Install["kind"], root = "/home/ada/Catervas"): UpdateNews => ({
    current: "0.1.2",
    checks: true,
    checkedAt: 1,
    latest: parseRelease(answer("0.1.3")),
    command: updateCommand({ root, version: "0.1.2", kind }),
  });

  it("names the script for a copy of the repository, and the command for a package", () => {
    expect(updateLine(news("clone"))).toBe("Catervas 0.1.3 is available, and you have 0.1.2. To install it, run: cd /home/ada/Catervas && scripts/update.sh");
    expect(updateLine(news("package"))).toBe("Catervas 0.1.3 is available, and you have 0.1.2. To install it, run: catervas update");
  });

  it("sends a person with the desktop app to the download, not to a terminal", () => {
    const home = tempHome();
    const check = new UpdateCheck({ home, install: { ...INSTALL, kind: "ready" }, off: false });
    fs.writeFileSync(path.join(home, "update-check.json"), JSON.stringify({ checkedAt: Date.now(), latest: parseRelease(answer("0.1.3")) }));
    const told = check.news();
    expect(told.download).toMatch(/^https:\/\/github\.com\//);
    expect(updateLine(told)).toBe(`Catervas 0.1.3 is available, and you have 0.1.2. To install it, download the desktop app: ${told.download}`);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("quotes a folder whose name holds a space", () => {
    expect(updateCommand({ root: "/home/ada/My Catervas", version: "0.1.2", kind: "clone" })).toBe("cd '/home/ada/My Catervas' && scripts/update.sh");
  });

  it("gives a copy of the repository commands of its own, because it has no `catervas` command", () => {
    const clone: Install = { root: "/home/ada/My Catervas", version: "0.1.2", kind: "clone" };
    expect(ownCommand(clone, "start")).toBe("cd '/home/ada/My Catervas' && scripts/start.sh");
    expect(ownCommand(clone, "restore 1")).toBe("cd '/home/ada/My Catervas' && scripts/catervas.sh restore 1");
    expect(ownCommand({ ...clone, kind: "package" }, "start")).toBe("catervas start");
    expect(ownCommand(null, "open")).toBe("catervas open");
    expect(fs.existsSync(path.join(ownInstall()!.root, "scripts", "catervas.sh"))).toBe(true);
  });

  it("finds this copy of Catervas, its version and how it was installed", () => {
    const here = ownInstall();
    expect(here?.kind).toBe("clone");
    expect(here?.version).toBe(JSON.parse(fs.readFileSync(path.join(here!.root, "package.json"), "utf8")).version);
    expect(fs.existsSync(path.join(here!.root, "scripts", "update.sh"))).toBe(true);
  });
});

describe("a running Catervas", () => {
  it("tells the dashboard and the setup check of a newer release, without asking GitHub on the way", async () => {
    const saved = { triedAt: Date.now(), checkedAt: Date.now(), latest: parseRelease(answer("0.1.3", "## New\n\n- Pages open faster.")) };
    fs.writeFileSync(path.join(home, "update-check.json"), JSON.stringify(saved));
    const { ask, asked } = github(() => Response.json(answer("0.1.4")));
    const client = await boot(home, undefined, { updates: { install: INSTALL, off: false, fetch: ask } });
    try {
      const news = await client.call<UpdateNews>("GET", "/api/update");
      expect(news).toMatchObject({ current: "0.1.2", checks: true, command: "cd /home/ada/Catervas && scripts/update.sh" });
      expect(news.latest).toMatchObject({ version: "0.1.3", notes: "## New\n\n- Pages open faster." });
      const findings = await client.call<Finding[]>("GET", "/api/doctor");
      expect(findings).toContainEqual({
        level: "note",
        text: "Catervas 0.1.3 is available, and you have 0.1.2. To install it, run: cd /home/ada/Catervas && scripts/update.sh",
      });
      expect(asked).toEqual([]);
    } finally {
      await client.daemon.close();
    }
  });

  it("says only its own version when the check is switched off", async () => {
    const client = await boot(home, undefined, { updates: { install: INSTALL } });
    try {
      expect(await client.call<UpdateNews>("GET", "/api/update")).toMatchObject({ current: "0.1.2", checks: false, latest: null });
      const findings = await client.call<Finding[]>("GET", "/api/doctor");
      expect(findings).toContainEqual({ level: "ok", text: "This is Catervas 0.1.2." });
    } finally {
      await client.daemon.close();
    }
  });
});
