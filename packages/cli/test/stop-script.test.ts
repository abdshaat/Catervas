import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bootId } from "@catervas/daemon/command-parts";

/**
 * After a crash, `daemon.json` stays, and any program of the computer can have the port that it names. The script sent
 * the secret of the dashboard there. The programs here are stand-ins, and no Docker is found, so nothing real stops.
 */
const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
let home: string;
let bin: string;
let program: ChildProcess | undefined;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "stop-script-"));
  bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  for (const name of ["dirname", "bash"]) fs.symlinkSync(["/usr/bin", "/bin"].map((each) => path.join(each, name)).find((each) => fs.existsSync(each))!, path.join(bin, name));
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ token: "made-up-secret" }));
});
afterEach(() => {
  program?.kill("SIGKILL");
  fs.rmSync(home, { recursive: true, force: true });
});

/** A program that answers as Catervas does and writes down each call. Its file name says whether it is Catervas. */
async function listen(file: string): Promise<{ pid: number; port: number; heard: () => string }> {
  const log = path.join(home, "heard");
  fs.writeFileSync(log, "");
  fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
  fs.writeFileSync(
    path.join(home, file),
    `const fs = require("node:fs");
const server = require("node:http").createServer((request, response) => {
  fs.appendFileSync(${JSON.stringify(log)}, request.method + " " + request.url + " " + request.headers.authorization + "\\n");
  response.end(JSON.stringify([{ id: "ag_1", name: "Shop agent", state: "running" }, { id: "ag_2", name: "Idle", state: "stopped" }]));
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));`,
  );
  program = spawn(process.execPath, [file], { cwd: home, stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise<number>((resolve) => program!.stdout!.once("data", (part: Buffer) => resolve(Number(part.toString()))));
  return { pid: program.pid!, port, heard: () => fs.readFileSync(log, "utf8") };
}

function stop(info: { pid: number; port: number; boot?: string | null }): string {
  fs.writeFileSync(path.join(home, "daemon.json"), JSON.stringify({ boot: bootId(), startedAt: Date.now(), ...info }));
  const { stdout, stderr } = spawnSync("/bin/bash", [path.join(REPOSITORY, "scripts", "stop.sh")], { env: { PATH: bin, HOME: home, CATERVAS_HOME: home }, encoding: "utf8" });
  return stdout + stderr;
}

it("gives the secret to no other program that has the port after a crash", async () => {
  const other = await listen("./other.js");
  const ended = spawnSync(process.execPath, ["-e", ""]).pid;
  // The process of the crashed Catervas is gone, or its number belongs to a program that is not Catervas.
  for (const pid of [ended, other.pid]) {
    const said = stop({ pid, port: other.port });
    expect(said).toContain("Catervas is not running.");
    expect(other.heard()).toBe("");
  }
  expect(program!.exitCode).toBeNull();
});

it("still stops each agent that runs, and then Catervas", async () => {
  const catervas = await listen("./daemon/dist/main.js");
  const said = stop({ pid: catervas.pid, port: catervas.port });
  expect(said).toContain("  stopped Shop agent");
  expect(said).not.toContain("Idle");
  expect(said).toContain("Waiting on you");
  expect(catervas.heard()).toContain("POST /api/agents/ag_1/stop Bearer made-up-secret");
  expect(catervas.heard()).not.toContain("ag_2");
});
