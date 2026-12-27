import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentSpec } from "@catervas/core";
import { DockerRuntime } from "../src/index.js";

// Docker answers a stop only after it closed each published port of the container, one after the other, which takes
// seconds after the agent's programs ended. With a stand-in `docker`, these tests hold that part open: a stop is
// answered once the programs ended, and nothing uses the container's name, ports or network before Docker gave them back.
// daemon/test/docker.test.ts does the same with real containers.

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-stop-"));
const bin = path.join(scratch, "bin");
const at = (name: string) => path.join(scratch, name);
const ID = "a1".repeat(32);
const NAME = "catervas-ag_stop";
fs.mkdirSync(bin);
// `stop` ends the program at once, and then takes until the file "closed" is there, as Docker does with the ports.
fs.writeFileSync(
  path.join(bin, "docker"),
  `#!/bin/sh
echo "$*" >> '${at("calls")}'
for last; do :; done
known() { [ -e '${at("container")}' ] && { [ "$last" = ${NAME} ] || grep -q "$last" '${at("container")}'; }; }
case "$1 $3" in
  inspect*Pid*) [ -e '${at("container")}' ] && cat '${at("container")}' ;;
  inspect*) [ -e '${at("container")}' ] && echo true ;;
  stop*) if ! known; then while [ -e '${at("busy")}' ] && [ ! -e '${at("closed")}' ]; do sleep 0.02; done; exit 1; fi; [ -e '${at("stuck")}' ] || kill $(cut -d' ' -f2 '${at("container")}'); while [ ! -e '${at("closed")}' ]; do sleep 0.02; done ;;
  rm*) known || exit 1; rm -f '${at("container")}' ;;
  network*) [ "$2" = rm ] || echo network ;;
esac
`,
  { mode: 0o755 },
);
vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(scratch, { recursive: true, force: true });
});

const agent = { id: "ag_stop", ports: null, runtime: { type: "docker", packages: [] } } as unknown as AgentSpec;
const home = at("home");
const LEAVING = path.join(home, "containers-leaving");
const proc = at("proc");
const calls = () => (fs.existsSync(at("calls")) ? fs.readFileSync(at("calls"), "utf8").trim().split("\n") : []);
const changes = () => calls().filter((line) => !line.startsWith("inspect"));
/** Whether a promise is settled soon. */
const soon = (work: Promise<unknown>, ms = 700) => Promise.race([work.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);
const close = () => fs.writeFileSync(at("closed"), "");

let program: ChildProcess;
let runtime: DockerRuntime;
let ended: Promise<void>;

beforeEach(() => {
  for (const name of ["calls", "container", "closed", "stuck", "busy", "home", "proc"]) fs.rmSync(at(name), { recursive: true, force: true });
  program = spawn("sleep", ["60"], { stdio: "ignore" });
  ended = new Promise((resolve) => program.once("exit", () => resolve()));
  // The container's own first program, in the lists of the system under the container's name until it ends.
  const folder = path.join(proc, String(program.pid));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "cgroup"), `0::/system.slice/docker-${ID}.scope\n`);
  fs.writeFileSync(path.join(folder, "stat"), `${program.pid} (docker-init) S 1 1 1`);
  void ended.then(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.writeFileSync(at("container"), `true ${program.pid} ${ID}\n`);
  runtime = new DockerRuntime({ catervasHome: home, proc });
});
afterEach(async () => {
  close();
  program.kill("SIGKILL");
  await ended;
  // What Docker still takes away must not write into the next test's list of calls.
  await vi.waitFor(() => expect(fs.existsSync(LEAVING) ? fs.readdirSync(LEAVING) : []).toEqual([]), 5_000);
});

describe("the stop of an agent in a container", () => {
  it("is answered once its programs ended, while Docker still closes the ports", async () => {
    expect(await soon(runtime.stop(agent))).toBe(true);
    expect(program.killed || program.signalCode !== null || program.exitCode !== null).toBe(true);
    expect(await runtime.isRunning(agent)).toBe(false);
    expect(changes()).toEqual([`stop -t 10 ${ID}`]);
    close();
    await vi.waitFor(() => expect(changes()).toEqual([`stop -t 10 ${ID}`, `rm -f ${ID}`, `network rm ${NAME}`]));
  });

  it("is not answered while a program of the agent still runs", async () => {
    fs.writeFileSync(at("stuck"), "");
    const stopped = runtime.stop(agent);
    expect(await soon(stopped)).toBe(false);
    program.kill("SIGKILL");
    expect(await soon(stopped)).toBe(true);
  });

  it("does not remove a deleted agent's container a second time, and answers at once", async () => {
    await runtime.stop(agent);
    expect(await soon(runtime.destroy(agent))).toBe(true);
    close();
    await vi.waitFor(() => expect(changes()).toEqual([`stop -t 10 ${ID}`, `rm -f ${ID}`, `network rm ${NAME}`]));
  });

  it("lets a command of the agent wait until the network can be made again", async () => {
    await runtime.stop(agent);
    const ran = runtime.run(agent, "true", [], { cwd: home });
    expect(await soon(ran)).toBe(false);
    expect(changes().some((line) => line.startsWith("run"))).toBe(false);
    close();
    await ran;
    const order = changes().filter((line) => !line.startsWith("image")).map((line) => line.split(" ").slice(0, 2).join(" "));
    expect(order.slice(0, 4)).toEqual(["stop -t", "rm -f", "network rm", "network inspect"]);
  });

  it("is finished by the next Catervas when this one ended in the middle, and leaves a newer container alone", async () => {
    await runtime.stop(agent);
    // As after a kill of Catervas: the next one knows only what is on the disk.
    const before = changes().length;
    const next = new DockerRuntime({ catervasHome: home, proc });
    // It cannot know whether the programs ended before the kill.
    const running = next.isRunning(agent);
    expect(await soon(running)).toBe(false);
    close();
    expect(await running).toBe(false);
    await vi.waitFor(() => expect(changes().slice(before)).toContain(`network rm ${NAME}`));
    // By its number, never by the name that a newer container can have by now.
    expect(changes().filter((line) => /^(stop|rm)/.test(line)).every((line) => line.endsWith(ID))).toBe(true);
    await vi.waitFor(() => expect(fs.readdirSync(LEAVING)).toEqual([]));
    // The first one was not really killed here, and finishes too.
    await vi.waitFor(() => expect(changes().filter((line) => line === `network rm ${NAME}`)).toHaveLength(2));
  });

  it("sees the container that an older Catervas started after that, and stops it too", async () => {
    // The older one does not read the note, so it is still there when this one starts.
    const newer = "b2".repeat(32);
    fs.mkdirSync(LEAVING, { recursive: true });
    fs.writeFileSync(path.join(LEAVING, ID), JSON.stringify({ agentId: agent.id, name: NAME }));
    fs.writeFileSync(path.join(proc, String(program.pid), "cgroup"), `0::/system.slice/docker-${newer}.scope\n`);
    fs.writeFileSync(at("container"), `true ${program.pid} ${newer}\n`);
    expect(await new DockerRuntime({ catervasHome: home, proc }).isRunning(agent)).toBe(true);
    expect(program.exitCode ?? program.signalCode).toBeNull();

    fs.writeFileSync(path.join(LEAVING, ID), JSON.stringify({ agentId: agent.id, name: NAME }));
    await new DockerRuntime({ catervasHome: home, proc }).stop(agent);
    await ended;
    expect(changes()).toContain(`stop -t 10 ${newer}`);
  });

  it("waits for Docker, as before, when it already takes six others away", async () => {
    fs.mkdirSync(LEAVING, { recursive: true });
    // Six notes of other agents, whose containers this stand-in holds until the end.
    fs.writeFileSync(at("busy"), "");
    for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(LEAVING, `c${i}`.repeat(32)), JSON.stringify({ agentId: `ag_${i}`, name: `catervas-ag_${i}` }));
    const stopped = new DockerRuntime({ catervasHome: home, proc }).stop(agent);
    await ended;
    expect(await soon(stopped)).toBe(false);
    close();
    await stopped;
    expect(changes()).toContain(`network rm ${NAME}`);
  });

  it("waits for Docker, as before, where the container's programs are not on this computer", async () => {
    fs.rmSync(proc, { recursive: true, force: true });
    const stopped = runtime.stop(agent);
    expect(await soon(stopped)).toBe(false);
    close();
    await stopped;
    expect(changes()).toEqual([`stop -t 10 ${NAME}`, `rm -f ${NAME}`, `network rm ${NAME}`]);
  });

  it("waits for Docker when the number belongs to another program here", async () => {
    fs.writeFileSync(path.join(proc, String(program.pid), "cgroup"), "0::/user.slice/other\n");
    const stopped = runtime.stop(agent);
    expect(await soon(stopped)).toBe(false);
    close();
    await stopped;
  });
});
