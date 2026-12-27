import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentSpec } from "@catervas/core";
import { DockerRuntime } from "../src/index.js";

// An open chat asks every few seconds what its agent serves, and the page with the limits asks what the container uses.
// These tests count the docker programs that the answers cost, with a stand-in `docker` and made-up files of the system.
// daemon/test/docker.test.ts compares both ways in a real container.

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-looks-"));
const proc = path.join(scratch, "proc");
const cgroups = path.join(scratch, "cgroup");
const calls = path.join(scratch, "calls");
const state = path.join(scratch, "state");
const bin = path.join(scratch, "bin");
const ID = "a1".repeat(32);
const PID = 4321;
fs.mkdirSync(bin);
fs.writeFileSync(
  path.join(bin, "docker"),
  `#!/bin/sh
echo "$1" >> '${calls}'
. '${state}'
[ -n "$HANGS" ] && exec sleep 30
case "$1 $3" in
  inspect*Pid*) echo "$RUNNING $PID $ID" ;;
  inspect*) echo "$RUNNING" ;;
  exec*) printf 'p7\\nn*:7700\\nn*:21005\\n' ;;
  stats*) echo "12.50%|20MiB / 1GiB" ;;
  ps*) echo "127.0.0.1:21040-21059->21040-21059/tcp" ;;
esac
`,
  { mode: 0o755 },
);
vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(scratch, { recursive: true, force: true });
});

const agent = { id: "ag_looks", ports: { start: 21000, count: 20 }, runtime: { type: "docker", packages: [] } } as unknown as AgentSpec;
const container = (now: { running?: boolean; pid?: number; id?: string; hangs?: boolean } = {}) =>
  fs.writeFileSync(state, `RUNNING=${now.running ?? true}\nPID=${now.pid ?? PID}\nID=${now.id ?? ID}\nHANGS=${now.hangs ? 1 : ""}\n`);
const asked = () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n") : []);

/** One line of the list that Linux keeps of its sockets. */
const socket = (port: number, options: { uid?: number; address?: string; state?: string } = {}) =>
  `   0: ${options.address ?? "00000000"}:${port.toString(16).toUpperCase().padStart(4, "0")} 00000000:0000 ${options.state ?? "0A"} 00000000:00000000 00:00000000 00000000 ${String(options.uid ?? 1000).padStart(5)}        0 12345 1 0000 100 0 0 10 0`;
const HEAD = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";
const RUNNER = socket(7700);
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const program = (sockets: string[], options: { id?: string; pid?: number; tcp6?: string[] } = {}) => {
  const folder = path.join(proc, String(options.pid ?? PID));
  write(path.join(folder, "cgroup"), `0::/system.slice/docker-${options.id ?? ID}.scope\n`);
  write(path.join(folder, "net/tcp"), [HEAD, ...sockets, ""].join("\n"));
  write(path.join(folder, "net/tcp6"), [HEAD, ...(options.tcp6 ?? []), ""].join("\n"));
};
const used = (cpuMicros: number, bytes: number, inactive = 0, id = ID) => {
  const folder = path.join(cgroups, `system.slice/docker-${id}.scope`);
  write(path.join(folder, "cpu.stat"), `usage_usec ${cpuMicros}\nuser_usec 0\n`);
  write(path.join(folder, "memory.current"), `${bytes}\n`);
  write(path.join(folder, "memory.stat"), `anon 5\ninactive_file ${inactive}\nactive_file 7\n`);
};

let runtime: DockerRuntime;
beforeEach(() => {
  for (const each of [proc, cgroups, calls]) fs.rmSync(each, { recursive: true, force: true });
  container();
  runtime = new DockerRuntime({ catervasHome: path.join(scratch, "home"), files: { proc, cgroups } });
});

describe("the ports of an agent in a container", () => {
  it("are read from the system's list, with one question to Docker for many looks", async () => {
    program([RUNNER, socket(21007), socket(21003, { address: "0100007F" }), socket(21004, { state: "01" }), socket(22000)], {
      tcp6: [socket(21007, { address: "0".repeat(32) }), socket(21011, { address: "0".repeat(32) })],
    });
    for (let look = 0; look < 5; look++) expect(await runtime.listeningPorts(agent)).toEqual([21003, 21007, 21011]);
    expect(asked()).toEqual(["inspect"]);
  });

  it("follow a server that starts and one that stops", async () => {
    program([RUNNER]);
    expect(await runtime.listeningPorts(agent)).toEqual([]);
    program([RUNNER, socket(21002)]);
    expect(await runtime.listeningPorts(agent)).toEqual([21002]);
    program([RUNNER]);
    expect(await runtime.listeningPorts(agent)).toEqual([]);
  });

  it("leave out a program of another user, as lsof does, which cannot see whose it is", async () => {
    program([RUNNER, socket(21002, { uid: 0 }), socket(21006)]);
    expect(await runtime.listeningPorts(agent)).toEqual([21006]);
  });

  it("are read from the next container of the agent when its number changes", async () => {
    program([RUNNER, socket(21002)]);
    expect(await runtime.listeningPorts(agent)).toEqual([21002]);
    fs.rmSync(proc, { recursive: true });
    const next = "b2".repeat(32);
    container({ pid: 99, id: next });
    program([RUNNER, socket(21009)], { pid: 99, id: next });
    expect(await runtime.listeningPorts(agent)).toEqual([21009]);
  });

  it("are none when the container is gone", async () => {
    program([RUNNER, socket(21002)]);
    await runtime.listeningPorts(agent);
    fs.rmSync(proc, { recursive: true });
    container({ running: false, pid: 0 });
    expect(await runtime.listeningPorts(agent)).toEqual([]);
  });

  // The stand-in's lsof names 21005, which no list below does.
  it.each([
    ["the container's files are not on this computer, as with Docker Desktop", () => undefined],
    ["the number belongs to another program here", () => program([RUNNER, socket(21002)], { id: "c3".repeat(32) })],
    ["the list does not name the runner itself", () => program([socket(21002)])],
    ["the agent runs as the administrator, as whom Docker listens too", () => program([socket(7700, { uid: 0 }), socket(21002, { uid: 0 })])],
  ])("are asked of lsof in the container when %s", async (_why, files) => {
    files();
    expect(await runtime.listeningPorts(agent)).toEqual([21005]);
    fs.rmSync(calls);
    // The next looks cost what they always did.
    expect(await runtime.listeningPorts(agent)).toEqual([21005]);
    expect(asked()).toEqual(["inspect", "exec"]);
  });
});

describe("what an agent's container uses", () => {
  it("is read from the system's files, with one question to Docker for many looks", async () => {
    program([RUNNER]);
    used(1_000_000, 50_000_000, 10_000_000);
    expect(await runtime.usage(agent)).toEqual({ cpuPercent: 0, memoryBytes: 40_000_000, memoryLimitBytes: null });
    await new Promise((resolve) => setTimeout(resolve, 400));
    used(1_200_000, 60_000_000, 10_000_000);
    const next = (await runtime.usage(agent))!;
    // 200 ms of a processor in a bit more than 400 ms.
    expect(next.cpuPercent).toBeGreaterThan(10);
    expect(next.cpuPercent).toBeLessThanOrEqual(50);
    expect(next.memoryBytes).toBe(50_000_000);
    expect(asked()).toEqual(["inspect"]);
  });

  it("is asked of docker stats when those files are not there", async () => {
    program([RUNNER]);
    const answer = { cpuPercent: 12.5, memoryBytes: 20 * 1024 * 1024, memoryLimitBytes: null };
    expect(await runtime.usage(agent)).toEqual(answer);
    fs.rmSync(calls);
    expect(await runtime.usage(agent)).toEqual(answer);
    expect(asked()).toEqual(["inspect", "stats"]);
  });

  it("is nothing when the container is gone", async () => {
    container({ running: false, pid: 0 });
    expect(await runtime.usage(agent)).toBeNull();
  });
});

describe("the ports that Docker set aside", () => {
  it("are those of its last answer when it does not answer in time", async () => {
    container({ hangs: true });
    expect((await runtime.reservedPorts(300)).size).toBe(0);
    container();
    expect((await runtime.reservedPorts(5_000)).has(21040)).toBe(true);
    container({ hangs: true });
    const began = performance.now();
    expect((await runtime.reservedPorts(300)).has(21059)).toBe(true);
    expect(performance.now() - began).toBeLessThan(5_000);
  });
});
