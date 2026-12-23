import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Install, UpdateNews } from "../src/index.js";
import { beginUpdate, readUpdateRun, updateUnderWay, writeUpdateRun } from "../src/update-run.js";
import { boot, sleep, tempHome } from "./helpers.js";

let home: string;
let root: string;
beforeEach(() => {
  home = tempHome();
  root = tempHome();
});
afterEach(() => {
  for (const folder of [home, root]) fs.rmSync(folder, { recursive: true, force: true });
});

/** A copy of the repository whose updater is a small program of the test. */
function copyWith(program: string): Install {
  fs.mkdirSync(path.join(root, "packages", "cli", "dist"), { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
  fs.writeFileSync(path.join(root, "packages", "cli", "dist", "main.js"), program);
  return { root, version: "0.1.2", kind: "clone" };
}

const REPORT = `import fs from "node:fs";
fs.writeFileSync("report.json", JSON.stringify({ args: process.argv.slice(2), home: process.env.CATERVAS_HOME, port: process.env.CATERVAS_PORT, cwd: process.cwd(), group: process.pid }));
setTimeout(() => {}, 3000);`;

async function report(): Promise<Record<string, unknown>> {
  const file = path.join(root, "report.json");
  for (let waited = 0; waited < 10_000 && !(fs.existsSync(file) && fs.readFileSync(file, "utf8").endsWith("}")); waited += 50) await sleep(50);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

const latest = { version: "0.1.3", notes: "", url: null, publishedAt: null, packageUrl: null };

describe("what is kept of an update", () => {
  const run = { version: "0.1.3", from: "0.1.2", pid: process.pid, startedAt: Date.now(), phase: "installing" as const };

  it("counts as under way while its program lives, and as failed when that ended in the middle", () => {
    expect(readUpdateRun(home)).toBeNull();
    writeUpdateRun(home, run);
    expect(updateUnderWay(home)).toMatchObject({ phase: "installing", version: "0.1.3" });
    writeUpdateRun(home, { ...run, pid: 2 ** 30 });
    expect(updateUnderWay(home)).toBeNull();
    expect(readUpdateRun(home)).toMatchObject({ phase: "failed", words: "The update stopped before it was finished." });
  });

  it("does not take another program with the same number for the update an hour later", () => {
    writeUpdateRun(home, { ...run, startedAt: Date.now() - 2 * 3_600_000 });
    expect(updateUnderWay(home)).toBeNull();
  });

  it("does not outlive a restart of the computer, where its number belongs to another program", () => {
    writeUpdateRun(home, { ...run, boot: "another start" });
    expect(updateUnderWay(home)).toBeNull();
    expect(readUpdateRun(home)?.phase).toBe("failed");
  });

  it("is not under way after its end", () => {
    writeUpdateRun(home, { ...run, phase: "done" });
    expect(updateUnderWay(home)).toBeNull();
    expect(readUpdateRun(home)?.phase).toBe("done");
  });
});

describe("the start of an update from the dashboard", () => {
  it("runs the update of the copy for this Catervas and no other, and a second press changes nothing", async () => {
    const install = copyWith(REPORT);
    const first = beginUpdate({ home, port: 21_234, install, version: "0.1.3" });
    expect(first).toMatchObject({ phase: "checking", version: "0.1.3", from: "0.1.2" });
    expect(beginUpdate({ home, port: 21_234, install, version: "0.1.3" }).pid).toBe(first.pid);
    expect(await report()).toMatchObject({ args: ["update"], home, port: "21234", cwd: fs.realpathSync(root), group: first.pid });
    process.kill(first.pid);
  });

  it("is refused for a Catervas that did not come from the repository", () => {
    expect(() => beginUpdate({ home, port: 1, install: { root, version: "0.1.2", kind: "ready" }, version: "0.1.3" })).toThrow(/desktop app/);
    expect(() => beginUpdate({ home, port: 1, install: null, version: "0.1.3" })).toThrow();
    expect(readUpdateRun(home)).toBeNull();
  });
});

describe("a running Catervas", () => {
  const saved = () => fs.writeFileSync(path.join(home, "update-check.json"), JSON.stringify({ triedAt: Date.now(), checkedAt: Date.now(), latest }));

  it("offers the button to a copy of the repository, starts the update and tells how far it is", async () => {
    const install = copyWith(REPORT);
    saved();
    const client = await boot(home, undefined, { updates: { install, off: false } });
    try {
      expect(await client.call<UpdateNews>("GET", "/api/update")).toMatchObject({ button: true, run: null });
      const news = await client.call<UpdateNews>("POST", "/api/update");
      expect(news.run).toMatchObject({ phase: "checking", version: "0.1.3" });
      expect(await report()).toMatchObject({ home, port: String(client.daemon.port) });
      expect((await client.call<UpdateNews>("GET", "/api/update")).run?.phase).toBe("checking");
      process.kill((await report()).group as number);
    } finally {
      await client.daemon.close();
    }
  });

  it("starts nothing when there is no newer release", async () => {
    const client = await boot(home, undefined, { updates: { install: copyWith(REPORT), off: false } });
    try {
      await expect(client.call("POST", "/api/update")).rejects.toThrow(/newest/);
      expect(readUpdateRun(home)).toBeNull();
    } finally {
      await client.daemon.close();
    }
  });

  it("has no button for the Catervas of the desktop app", async () => {
    saved();
    const client = await boot(home, undefined, { updates: { install: { root, version: "0.1.2", kind: "ready" }, off: false } });
    try {
      expect((await client.call<UpdateNews>("GET", "/api/update")).button).toBe(false);
      await expect(client.call("POST", "/api/update")).rejects.toThrow(/desktop app/);
    } finally {
      await client.daemon.close();
    }
  });

  it("tells of a failed update to a release that came out after the last question to GitHub", async () => {
    saved();
    const client = await boot(home, undefined, { updates: { install: copyWith(REPORT), off: false } });
    try {
      writeUpdateRun(home, { version: "0.1.4", from: "0.1.2", pid: 1, startedAt: 5, phase: "failed", words: "No." });
      expect((await client.call<UpdateNews>("GET", "/api/update")).run).toMatchObject({ version: "0.1.4", words: "No." });
    } finally {
      await client.daemon.close();
    }
  });

  it("forgets a failed update when that version runs by now", async () => {
    saved();
    const failed = { from: "0.1.2", pid: 1, startedAt: 5, phase: "failed" as const, words: "No." };
    const client = await boot(home, undefined, { updates: { install: copyWith(REPORT), off: false } });
    try {
      writeUpdateRun(home, { ...failed, version: "0.1.3" });
      expect((await client.call<UpdateNews>("GET", "/api/update")).run).toMatchObject({ phase: "failed", words: "No." });
      writeUpdateRun(home, { ...failed, version: "0.1.2" });
      expect((await client.call<UpdateNews>("GET", "/api/update")).run).toBeNull();
    } finally {
      await client.daemon.close();
    }
  });
});
