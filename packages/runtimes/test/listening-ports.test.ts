import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentPaths, type AgentSpec } from "@catervas/core";
import { LocalRuntime } from "../src/index.js";

// The page of an open chat asks every few seconds what its agent serves. These tests count the full looks that the
// questions cost: each one starts `lsof`, so an `lsof` that comes first on the path writes a line and then does its work.

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-ports-"));
const catervasHome = path.join(scratch, "catervas");
const paths = agentPaths("ag_test", catervasHome);
const looks = path.join(scratch, "looks");
const bin = path.join(scratch, "bin");
fs.mkdirSync(bin);
const usualPath = process.env.PATH ?? "";
fs.writeFileSync(path.join(bin, "lsof"), `#!/bin/sh\necho look >> '${looks}'\nPATH='${usualPath}' exec lsof "$@"\n`, { mode: 0o755 });

const programs: ChildProcess[] = [];
const servers: net.Server[] = [];
let block: number;
let runtime: LocalRuntime;

const looked = () => fs.readFileSync(looks, "utf8").split("\n").length - 1;
const agent = (): AgentSpec => ({
  id: "ag_test",
  ownerId: "owner",
  name: "tester",
  harness: { id: "fake" },
  runtime: { type: "local", packages: [] },
  settings: {},
  toolchains: null,
  approvals: "ask",
  autostart: false,
  ports: { start: block, count: 1 },
});
const serving = () => runtime.listeningPorts(agent());

/** A program in a group of its own, as an agent's harness is. */
function program(script: string, args: string[] = [], env: NodeJS.ProcessEnv = {}): ChildProcess {
  const child = spawn(process.execPath, ["-e", script, ...args], { detached: true, stdio: ["ignore", "pipe", "ignore"], env: { PATH: usualPath, ...env } });
  programs.push(child);
  return child;
}
const IDLE = "setTimeout(() => {}, 60000)";

/** A program that serves on the block's port at this address, once it does. */
async function serverProgram(host: string, env: NodeJS.ProcessEnv = {}): Promise<ChildProcess> {
  const child = program(`require("node:net").createServer().listen(${block}, "${host}", () => console.log("up"))`, [], env);
  await new Promise((resolve) => child.stdout!.once("data", resolve));
  return child;
}

async function listen(port: number, host = "127.0.0.1"): Promise<net.Server> {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, host, resolve));
  servers.push(server);
  return server;
}
const close = (server: net.Server) => new Promise((resolve) => server.close(resolve));

/** The two programs that every running agent has. */
function running(harness = program(IDLE)): void {
  fs.mkdirSync(paths.run, { recursive: true });
  fs.writeFileSync(paths.pid, JSON.stringify({ runnerPid: program(IDLE, [paths.launch]).pid, harnessPid: harness.pid }));
}

/** A folder with the computer's lists of sockets, as they stand in /proc/net, naming these ports as listening. */
function tables(...ports: number[]): string {
  const folder = fs.mkdtempSync(path.join(scratch, "net-"));
  const lines = ports.map((port, index) => `   ${index}: 0100007F:${port.toString(16).toUpperCase().padStart(4, "0")} 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 ${1000 + index} 1 0 100 0 0 10 0`);
  fs.writeFileSync(path.join(folder, "tcp"), ["  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode", ...lines, ""].join("\n"));
  return folder;
}

beforeEach(async () => {
  process.env.PATH = `${bin}:${usualPath}`;
  fs.writeFileSync(looks, "");
  runtime = new LocalRuntime({ catervasHome });
  // One more program listens on this computer all the time, as Catervas itself does.
  await listen(0);
  const free = await listen(0);
  block = (free.address() as net.AddressInfo).port;
  await close(free);
});

afterEach(async () => {
  process.env.PATH = usualPath;
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map(close));
  for (const child of programs.splice(0)) {
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
});

afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

describe.runIf(fs.existsSync("/proc/net/tcp"))("what an agent serves, asked again and again", () => {
  it("costs no look at all while nothing listens in the agent's block", async () => {
    running();
    for (let time = 0; time < 5; time++) expect(await serving()).toEqual([]);
    expect(looked()).toBe(0);
  });

  it("costs one look for each server, however many tabs ask", async () => {
    running();
    await listen(block);
    expect(await Promise.all([serving(), serving(), serving()])).toEqual([[block], [block], [block]]);
    for (let time = 0; time < 5; time++) expect(await serving()).toEqual([block]);
    expect(looked()).toBe(1);
  });

  it("follows a server that starts, stops and is replaced by another one on the same port", async () => {
    running();
    expect(await serving()).toEqual([]);
    const first = await listen(block);
    expect(await serving()).toEqual([block]);
    await close(first);
    expect(await serving()).toEqual([]);
    const second = await listen(block);
    expect(await serving()).toEqual([block]);
    // Between two questions, the port goes from one program to another that is not the agent's and that nobody can open.
    await close(second);
    await listen(block, "127.0.0.2");
    expect(await serving()).toEqual([]);
  });

  it("shows a port that listened without an answer as soon as it answers", async () => {
    running();
    runtime = new LocalRuntime({ catervasHome, socketTables: tables(block) });
    expect(await serving()).toEqual([]);
    await listen(block);
    expect(await serving()).toEqual([block]);
  });

  it("shows nothing once the agent does not run, also while its server goes on", async () => {
    running();
    await listen(block);
    expect(await serving()).toEqual([block]);
    fs.rmSync(paths.pid);
    expect(await serving()).toEqual([]);
  });

  it("looks itself where the computer's list names no program at all", async () => {
    running();
    await listen(block);
    runtime = new LocalRuntime({ catervasHome, socketTables: tables() });
    expect(await serving()).toEqual([block]);
  });

  it("knows a server at another address by its program", async () => {
    // Nobody can open it at the usual address, so only the program it belongs to tells whose it is.
    running(await serverProgram("127.0.0.2"));
    expect(await serving()).toEqual([block]);
  });

  it("knows a server at another address by the agent's mark when it left the agent's group", async () => {
    running();
    await serverProgram("127.0.0.2", { CATERVAS_AGENT_ID: "ag_test" });
    expect(await serving()).toEqual([block]);
  });
});

describe("what an agent serves, on a computer without /proc", () => {
  it("is one look for all tabs, made again a few seconds later", async () => {
    running();
    runtime = new LocalRuntime({ catervasHome, socketTables: path.join(scratch, "none") });
    let now = performance.now();
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const server = await listen(block);
    expect(await Promise.all([serving(), serving(), serving()])).toEqual([[block], [block], [block]]);
    now += 1_000;
    expect(await serving()).toEqual([block]);
    expect(looked()).toBe(1);

    await close(server);
    now += 3_000;
    expect(await serving()).toEqual([]);
    expect(looked()).toBe(2);
  });

  it("does not keep a look that failed", async () => {
    running();
    runtime = new LocalRuntime({ catervasHome, socketTables: path.join(scratch, "none") });
    const record = fs.readFileSync(paths.pid, "utf8");
    fs.writeFileSync(paths.pid, JSON.stringify({ runnerPid: 2 ** 30, harnessPid: 2 ** 30 }));
    vi.spyOn(fs, "rmSync").mockImplementationOnce(() => {
      throw new Error("not allowed");
    });
    await expect(serving()).rejects.toThrow("not allowed");
    fs.writeFileSync(paths.pid, record);
    await listen(block);
    expect(await serving()).toEqual([block]);
  });

  it("forgets the look when the agent stops", async () => {
    running();
    runtime = new LocalRuntime({ catervasHome, socketTables: path.join(scratch, "none") });
    await listen(block);
    expect(await serving()).toEqual([block]);
    await runtime.stop(agent());
    expect(await serving()).toEqual([]);
  });
});
