import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startProblem } from "../src/start-problem.js";

/**
 * What `catervas start` says when Catervas does not start (launch check, 23 December 2026). It named only a log file,
 * and the log held the program's own error, such as "listen EADDRINUSE", which tells a newcomer nothing.
 */
const at = { home: "/home/sam/.catervas", log: "/home/sam/.catervas/logs/daemon.log", port: 4777, start: "cd /home/sam/Catervas && scripts/start.sh", catervas: (args: string) => `cd /home/sam/Catervas && scripts/catervas.sh ${args}` };
const said = (output: string) => startProblem(output, at).join("\n");

describe("why Catervas did not start", () => {
  it("names the port that another program uses, and a free way on", () => {
    const words = said("Error: listen EADDRINUSE: address already in use 127.0.0.1:4777\n  code: 'EADDRINUSE',");
    expect(words).toContain("another program on this computer already uses port 4777");
    expect(words).toContain("cd /home/sam/Catervas && CATERVAS_PORT=4778 scripts/start.sh");
  });

  it("puts the port in front of the command of an installed package", () => {
    expect(startProblem("code: 'EADDRINUSE'", { ...at, start: "catervas start" }).join("\n")).toContain("  CATERVAS_PORT=4778 catervas start");
  });

  it("says which folder Catervas may not write in, and the command that gives it back", () => {
    const words = said("Error: EACCES: permission denied, mkdir '/home/sam/.catervas/logs'");
    expect(words).toContain("may not write in its folder /home/sam/.catervas");
    expect(words).toContain('sudo chown -R "$(id -un)" /home/sam/.catervas');
  });

  it("says that the disk is full", () => {
    expect(said("Error: ENOSPC: no space left on device, write")).toContain("The disk is full");
    expect(said("SqliteError: database or disk is full\n  code: 'SQLITE_FULL'")).toContain("The disk is full");
  });

  it("says that the disk is full when there was no room for the error either", () => {
    expect(startProblem("", at, 0).join("\n")).toContain("The disk is full");
    expect(startProblem("", at, 50_000_000_000).join("\n")).not.toContain("The disk is full");
  });

  it("sends a person with a damaged data file to the backups", () => {
    const words = said("SqliteError: file is not a database\n  code: 'SQLITE_NOTADB'");
    expect(words).toContain("/home/sam/.catervas/catervas.db is damaged");
    expect(words).toContain("scripts/catervas.sh backups");
    expect(words).toContain("scripts/catervas.sh restore <name>");
  });

  it("asks for a new installation when a part does not fit this Node.js", () => {
    expect(said("Error: The module was compiled against a different Node.js version using NODE_MODULE_VERSION 127.")).toContain("Remove the folder node_modules");
  });

  it("refuses a port that is not a port", () => {
    expect(said("RangeError [ERR_SOCKET_BAD_PORT]: options.port should be >= 0 and < 65536. Received type number (NaN).")).toContain("CATERVAS_PORT must be a number from 1024 to 65535");
  });

  it("shows the reason it does not know, the log and where to ask", () => {
    const words = said("node:internal\n\nTypeError: something new\n    at start");
    expect(words).toContain("TypeError: something new");
    expect(words).toContain(at.log);
    expect(words).toContain("https://github.com/abdshaat/Catervas/issues");
  });
});

describe("the command itself", () => {
  const main = fileURLToPath(new URL("../dist/main.js", import.meta.url));
  let home: string;
  beforeEach(() => (home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-start-problem-"))));
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it("says that the port is taken, and does not repeat an older error from the log", async () => {
    const server = net.createServer().listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const port = (server.address() as net.AddressInfo).port;
    fs.mkdirSync(path.join(home, "logs"));
    fs.writeFileSync(path.join(home, "logs", "daemon.log"), "Error: ENOSPC: no space left on device\n");
    try {
      const result = spawnSync(process.execPath, [main, "start", "--no-open"], { env: { ...process.env, CATERVAS_HOME: home, CATERVAS_PORT: String(port) }, encoding: "utf8", timeout: 60_000 });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`already uses port ${port}`);
      expect(result.stderr).not.toContain("disk is full");
    } finally {
      server.close();
    }
  }, 70_000);

  it.runIf(process.platform !== "win32" && process.getuid?.() !== 0)("says that it may not write in its folder", () => {
    fs.chmodSync(home, 0o500);
    const result = spawnSync(process.execPath, [main, "start", "--no-open"], { env: { ...process.env, CATERVAS_HOME: home }, encoding: "utf8", timeout: 60_000 });
    fs.chmodSync(home, 0o700);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`may not write in its folder ${home}`);
    expect(result.stderr).not.toContain("node:fs");
  }, 70_000);
});
