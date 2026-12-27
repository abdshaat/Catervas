import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Tunnel } from "@catervas/core/tunnel";
import { earlierCopy, freePort, joinPath, onPath, removeOldCopies, shellPath, stillCatervas, type DesktopHello } from "../src/desktop.js";

const main = fileURLToPath(new URL("../dist/main.js", import.meta.url));
let home: string;
const open: ChildProcess[] = [];

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-desktop-"));
});
afterEach(async () => {
  for (const child of open.splice(0)) child.kill();
  try {
    const { pid } = JSON.parse(fs.readFileSync(path.join(home, "daemon.json"), "utf8")) as { pid: number };
    process.kill(pid, "SIGTERM");
    for (let tries = 0; tries < 100; tries++) {
      process.kill(pid, 0);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } catch {
    // It never ran, or it stopped.
  }
  fs.rmSync(home, { recursive: true, force: true });
});

/** Start `catervas desktop` as the app does, and wait for what it says first. */
async function connect(port: number) {
  const child = spawn(process.execPath, [main, "desktop"], {
    env: { ...process.env, CATERVAS_HOME: home, CATERVAS_PORT: String(port) },
    stdio: ["pipe", "pipe", "pipe"],
  });
  open.push(child);
  const tunnel = new Tunnel((bytes) => void child.stdin!.write(bytes));
  child.stdout!.on("data", (bytes: Buffer) => tunnel.take(bytes));
  let printed = "";
  child.stderr!.on("data", (bytes: Buffer) => (printed += bytes));
  const next = () => new Promise<DesktopHello>((resolve) => tunnel.once("message", (message) => resolve(message as DesktopHello)));
  return { child, tunnel, next, hello: await next(), printed: () => printed };
}

/** One request to the dashboard through the connection, as the app's window makes it. */
async function ask(tunnel: Tunnel, port: number, route: string, headers = "") {
  const stream = await tunnel.open(port);
  stream.write(`GET ${route} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n${headers}\r\n`);
  let answer = "";
  for await (const part of stream) answer += part;
  return answer;
}

describe("catervas desktop", () => {
  it("starts Catervas, lets the window in, and leaves Catervas running when the app closes", async () => {
    const port = await freePort(28_100);
    const first = await connect(port);
    expect(first.hello).toMatchObject({ type: "ready", port, started: true, newer: null });
    if (first.hello.type !== "ready") return;
    const { token } = first.hello;
    expect(await ask(first.tunnel, port, "/api/agents")).toContain("401");
    expect(await ask(first.tunnel, port, "/api/agents", `Authorization: Bearer ${token}\r\n`)).toContain("200 OK");

    const ended = new Promise((resolve) => first.child.once("exit", resolve));
    first.child.stdin!.end();
    expect(await ended).toBe(0);
    expect((await fetch(`http://127.0.0.1:${port}/api/health`)).ok).toBe(true);

    // The next start of the app finds the Catervas that runs, and starts no second one.
    const pid = () => (JSON.parse(fs.readFileSync(path.join(home, "daemon.json"), "utf8")) as { pid: number }).pid;
    const before = pid();
    const second = await connect(port);
    expect(second.hello).toMatchObject({ type: "ready", port, started: false, token });
    expect(pid()).toBe(before);

    const pong = second.next();
    second.tunnel.send({ type: "ping" });
    expect(await pong).toEqual({ type: "pong" });

    // Asked to, it puts its own Catervas in the place of the one that runs, and says that it is at work. It makes no
    // backup: one holds the folders of all agents, 51 GB on one computer, and the window showed nothing else meanwhile.
    const answers: DesktopHello[] = [];
    const answer = new Promise<DesktopHello>((resolve) =>
      second.tunnel.on("message", (message) => {
        answers.push(message as DesktopHello);
        if ((message as DesktopHello).type !== "working") resolve(message as DesktopHello);
      }),
    );
    second.tunnel.send({ type: "replace" });
    expect(await answer).toMatchObject({ type: "ready", port, started: true, token });
    expect(answers[0]).toEqual({ type: "working", what: "backup" });
    second.tunnel.removeAllListeners("message");
    expect(pid()).not.toBe(before);
    expect(fs.existsSync(path.join(home, "backups")) ? fs.readdirSync(path.join(home, "backups")) : []).toEqual([]);

    // When Catervas ends by itself, it starts again, and the app hears where.
    const again = second.next();
    process.kill(pid(), "SIGKILL");
    expect(await again).toMatchObject({ type: "ready", port, started: true, token });
    expect((await fetch(`http://127.0.0.1:${port}/api/health`)).ok).toBe(true);
    // Told to stop, it stays stopped.
    const stopped = second.next();
    second.tunnel.send({ type: "stop" });
    expect(await stopped).toEqual({ type: "stopped", stopped: true });
    await new Promise((resolve) => setTimeout(resolve, 4_500));
    await expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();

    // The secret stays out of everything that is printed or kept in a log.
    expect(first.printed() + second.printed() + fs.readFileSync(path.join(home, "logs", "daemon.log"), "utf8")).not.toContain(token);
  }, 60_000);

  it("leaves nothing behind when the person quits during an update", async () => {
    const port = await freePort(28_150);
    const app = await connect(port);
    expect(app.hello).toMatchObject({ type: "ready", started: true });
    const at = new Promise((resolve) => app.tunnel.once("message", resolve));
    app.tunnel.send({ type: "replace" });
    // A second press asks for the same update.
    app.tunnel.send({ type: "replace" });
    expect(await at).toMatchObject({ type: "working" });
    const said: DesktopHello["type"][] = [];
    const stopped = new Promise((resolve) =>
      app.tunnel.on("message", (message) => {
        said.push((message as DesktopHello).type);
        if ((message as DesktopHello).type === "stopped") resolve(message);
      }),
    );
    app.tunnel.send({ type: "stop" });
    expect(await stopped).toEqual({ type: "stopped", stopped: true });
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(said).not.toContain("problem");
    await expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();
    expect(fs.existsSync(path.join(home, "daemon.json"))).toBe(false);
  }, 60_000);

  it("starts no second Catervas while an update has the first one stopped", async () => {
    const port = await freePort(28_250);
    const run = { version: "9.9.9", from: "0.1.2", pid: process.pid, startedAt: Date.now(), phase: "installing" };
    fs.writeFileSync(path.join(home, "update-run.json"), JSON.stringify(run));
    const app = await connect(port);
    expect(app.hello).toEqual({ type: "working", what: "update" });
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(fs.existsSync(path.join(home, "daemon.json"))).toBe(false);
    const next = new Promise<DesktopHello>((resolve) => app.tunnel.on("message", (message) => (message as DesktopHello).type !== "working" && resolve(message as DesktopHello)));
    fs.writeFileSync(path.join(home, "update-run.json"), JSON.stringify({ ...run, phase: "done" }));
    expect(await next).toMatchObject({ type: "ready", port, started: true });
  }, 60_000);

  it("tells the app about the Catervas that an update put in the place of the one before", async () => {
    const port = await freePort(28_400);
    const env = { ...process.env, CATERVAS_HOME: home, CATERVAS_PORT: String(port) };
    const start = () => execFileSync(process.execPath, [main, "start", "--no-open"], { env });
    const pid = () => (JSON.parse(fs.readFileSync(path.join(home, "daemon.json"), "utf8")) as { pid: number }).pid;
    start();
    const app = await connect(port);
    expect(app.hello).toMatchObject({ type: "ready", started: false });
    const before = pid();
    const next = app.next();
    execFileSync(process.execPath, [main, "stop"], { env });
    start();
    expect(pid()).not.toBe(before);
    expect(await next).toMatchObject({ type: "ready", port, started: false });
    // It says so once.
    const more = app.next();
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    expect(await Promise.race([more, Promise.resolve("nothing")])).toBe("nothing");
  }, 60_000);

  it("keeps the secret out of the log of an update that the dashboard started", async () => {
    const port = await freePort(28_300);
    const env = { ...process.env, CATERVAS_HOME: home, CATERVAS_PORT: String(port) };
    const start = () => execFileSync(process.execPath, [main, "start", "--no-open"], { env, encoding: "utf8" });
    fs.writeFileSync(path.join(home, "update-run.json"), JSON.stringify({ version: "9.9.9", from: "0.1.2", pid: process.pid, startedAt: Date.now(), phase: "starting" }));
    const during = start();
    expect(during).toContain("Catervas is running.");
    expect(during).not.toMatch(/token|code=/);
    fs.rmSync(path.join(home, "update-run.json"));
    // The link holds a code that works once, and never the secret itself.
    const link = start();
    expect(link).toMatch(/#code=[a-f0-9]{48}\n/);
    expect(link).not.toContain("token");
  }, 60_000);

  it("says why when Catervas cannot start", async () => {
    const taken = net.createServer();
    await new Promise<void>((resolve) => taken.listen(0, "127.0.0.1", resolve));
    const { port } = taken.address() as net.AddressInfo;
    const { hello } = await connect(port);
    taken.close();
    expect(hello).toMatchObject({ type: "problem" });
    expect(hello.type === "problem" && hello.text).toMatch(/EADDRINUSE/);
  });
});

describe("the Catervas that daemon.json names", () => {
  const info = { pid: 412, port: 4777, startedAt: 1_000_000 };
  it("counts only when it started after the computer did and its process is still Catervas", () => {
    expect(stillCatervas(info, "/x/node/bin/node /x/app/node_modules/@catervas/daemon/dist/main.js", 900_000)).toBe(true);
    expect(stillCatervas(info, "node packages/cli/dist/main.js start --foreground", 900_000)).toBe(true);
    // The power went off, and the number belongs to another program now.
    expect(stillCatervas(info, "/lib/systemd/systemd --user", 900_000)).toBe(false);
    expect(stillCatervas(info, "/x/daemon/dist/main.js", 2_000_000)).toBe(false);
    expect(stillCatervas(info, null, 900_000)).toBe(true);
  });

  it("counts after the computer slept, when the time since the start is wrong", () => {
    const slept = { ...info, boot: "boot-a" };
    expect(stillCatervas(slept, "/x/daemon/dist/main.js", 2_000_000, "boot-a")).toBe(true);
    // Another start of the computer, whatever the times say.
    expect(stillCatervas(slept, "/x/daemon/dist/main.js", 900_000, "boot-b")).toBe(false);
    // One that an earlier version started wrote no name down.
    expect(stillCatervas(info, "/x/daemon/dist/main.js", 2_000_000, "boot-b")).toBe(false);
  });
});

describe("the copies that updates leave behind", () => {
  it("go away, but for the one in use, one that an agent runs from, and what is not a copy", () => {
    const top = path.join(home, "catervas-app");
    const names = { own: "0.2.0-aaaaaaaaaaaa", old: "0.1.0-bbbbbbbbbbbb", busy: "0.1.9-cccccccccccc", other: "notes", fresh: ".new-dddddddddddd" };
    for (const name of Object.values(names)) fs.mkdirSync(path.join(top, name, "node", "bin"), { recursive: true });
    const busy = path.join(fs.realpathSync(top), names.busy, "node", "bin", "node");
    expect(removeOldCopies(path.join(top, names.own), [busy])).toEqual([names.old]);
    expect(fs.readdirSync(top).sort()).toEqual([names.fresh, names.busy, names.own, names.other].sort());
    // An unpacking that was cut short is removed an hour later.
    expect(removeOldCopies(path.join(top, names.own), [busy], Date.now() + 2 * 3_600_000)).toEqual([names.fresh]);
    // A Catervas in any other place never removes anything beside itself.
    fs.mkdirSync(path.join(home, "elsewhere", names.old), { recursive: true });
    expect(removeOldCopies(path.join(home, "elsewhere", names.own), [])).toEqual([]);
  });
});

describe("the earlier copy that Catervas goes back to", () => {
  it("is the one of the version that worked last, and else the newest one that is whole", () => {
    const top = path.join(home, "catervas-app");
    const make = (name: string, whole = true, age = 0) => {
      const folder = path.join(top, name);
      fs.mkdirSync(path.join(folder, "bin"), { recursive: true });
      fs.writeFileSync(path.join(folder, "bin", "catervas"), "", { mode: 0o755 });
      if (whole) fs.writeFileSync(path.join(folder, ".whole"), "");
      fs.utimesSync(folder, new Date(Date.now() - age), new Date(Date.now() - age));
      return fs.realpathSync(folder);
    };
    const own = make("0.3.0-aaaaaaaaaaaa");
    expect(earlierCopy(own, null)).toBeNull();
    const second = make("0.2.0-bbbbbbbbbbbb", true, 1_000);
    const first = make("0.1.0-cccccccccccc", true, 9_000);
    make("0.2.5-dddddddddddd", false);
    make("0.4.0-eeeeeeeeeeee");
    expect(earlierCopy(own, null)).toBe(second);
    expect(earlierCopy(own, "0.1.0")).toBe(first);
    expect(earlierCopy(own, "0.0.9")).toBe(second);
    // A Catervas in any other place has no copies beside it.
    expect(earlierCopy(path.join(home, "elsewhere", "0.3.0-aaaaaaaaaaaa"), null)).toBeNull();
  });
});

describe("the PATH that Catervas starts with", () => {
  const shell = (body: string) => {
    const file = path.join(home, "shell");
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  };

  it("is the one of the person's own shell, whatever the shell prints beside it", async () => {
    const file = shell(`echo "Welcome back, Ada"; PATH="/home/ada/.nvm/bin:$PATH"; export PATH; shift; sh -c "$1"; echo bye`);
    expect(await shellPath(file)).toMatch(/^\/home\/ada\/\.nvm\/bin:/);
  });

  it("does not take the npm of Windows for one of Linux", () => {
    fs.writeFileSync(path.join(home, "npm"), "", { mode: 0o755 });
    expect(onPath("npm", `/nowhere:${home}`)).toBe(true);
    expect(onPath("npm", "/mnt/c/Program Files/nodejs:/nowhere")).toBe(false);
  });

  it("does not wait for a shell that never ends", async () => {
    expect(await shellPath(shell("sleep 30"), 300)).toBeNull();
    expect(await shellPath(null)).toBeNull();
  });

  it("has the person's folders first, then the Node.js of Catervas, then the folders of Windows", () => {
    expect(joinPath("/home/ada/bin:/mnt/c/Windows:/usr/bin", "/usr/bin:/mnt/c/Tools", "/app/node/bin")).toBe(
      "/home/ada/bin:/usr/bin:/usr/local/bin:/bin:/app/node/bin:/mnt/c/Windows:/mnt/c/Tools",
    );
  });
});
