import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentPaths, daemonPaths } from "@catervas/core";
import { openDaemon, startDaemon, unprovenUpdate, type AgentView, type DaemonOptions, type JobRunView, type OpenedDaemon } from "../src/index.js";
import { Client, isAlive, reply, sleep, tempHome, turnsEnded } from "./helpers.js";

/**
 * Catervas reaches its agents before it answers. When one agent program hangs, or Docker does, it answers after a second
 * without it, so that the dashboard is not kept away. What changes something then waits until the agents are reached.
 */

let home: string;
let client: Client;
let opened: OpenedDaemon | null;
/** Runners that a test holds still, which must run again to be stopped. */
let held: number[];

beforeEach(() => {
  home = tempHome();
  opened = null;
  held = [];
});

afterEach(async () => {
  for (const pid of held) if (isAlive(pid)) process.kill(pid, "SIGCONT");
  await opened?.ready.catch(() => undefined);
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const runnerOf = (agentId: string) => (JSON.parse(fs.readFileSync(agentPaths(agentId, home).pid, "utf8")) as { runnerPid: number }).runnerPid;

/** Make a program that lives but answers nothing, as one does that hangs. */
function hold(agentId: string): number {
  const pid = runnerOf(agentId);
  process.kill(pid, "SIGSTOP");
  held.push(pid);
  return pid;
}

async function open(options: DaemonOptions = {}): Promise<void> {
  opened = await openDaemon({ home, port: 0, ...options });
  client = new Client(opened);
}

/** Two agents that worked before Catervas stopped. */
async function twoAgents(options: DaemonOptions = {}): Promise<{ held: AgentView; well: AgentView }> {
  client = new Client(await startDaemon({ home, port: 0, ...options }));
  return { held: await client.createAgent(), well: await client.createAgent({ approvals: "auto-all" }) };
}

/** Whether nothing of the start was still to come when Catervas answered. */
const complete = () => Promise.race([opened!.ready.then(() => true), new Promise<boolean>((resolve) => setImmediate(() => resolve(false)))]);

const told = (text: string, events: Awaited<ReturnType<Client["events"]>>) =>
  events.filter((stored) => stored.event.type === "message.delta" && stored.event.role === "user" && stored.event.text === text).length;

describe("the start of Catervas when all of it answers", () => {
  it("is complete before Catervas answers, also with an agent that is slow", async () => {
    const agents = await twoAgents();
    await client.daemon.close();
    const pid = hold(agents.held.id);
    setTimeout(() => process.kill(pid, "SIGCONT"), 500);

    await open();
    expect(await complete()).toBe(true);
    expect((await client.call<AgentView[]>("GET", "/api/agents")).map((agent) => agent.state)).toEqual(["running", "running"]);
    expect(runnerOf(agents.held.id)).toBe(pid);
  }, 60_000);

  it("is complete before Catervas answers after a crash, and the agents start again", async () => {
    const agents = await twoAgents();
    await client.daemon.close();
    for (const agent of [agents.held, agents.well]) process.kill(runnerOf(agent.id), "SIGKILL");

    await open();
    expect(await complete()).toBe(true);
    for (const agent of [agents.held, agents.well]) await client.waitForAgent(agent.id, (view) => view.state === "running");
  }, 60_000);
});

describe("the start of Catervas with an agent program that hangs", () => {
  it("answers without it, lets the other agents work, and takes up the late one with nothing lost", async () => {
    const agents = await twoAgents();
    const session = await client.newSession(agents.held.id);
    await client.prompt(agents.held.id, session.id, "tool");
    const asked = await client.waitForAgent(agents.held.id, (view) => view.activity === "awaiting-approval");
    await client.daemon.close();
    const pid = hold(agents.held.id);

    await open();
    // It answers although one agent does not, and says so of that agent.
    const states = new Map((await client.call<AgentView[]>("GET", "/api/agents")).map((agent) => [agent.id, agent.state]));
    expect(states.get(agents.held.id)).toBe("starting");
    // The start command and the desktop app read this file.
    expect(JSON.parse(fs.readFileSync(daemonPaths(home).info, "utf8"))).toMatchObject({ pid: process.pid, port: client.daemon.port });
    // The other agent takes a new thread and a message meanwhile.
    const other = await client.newSession(agents.well.id);
    expect(await client.ask(agents.well.id, other.id, "hello")).toBe("echo: hello");
    expect((await client.agent(agents.well.id)).state).toBe("running");
    expect((await client.agent(agents.held.id)).state).toBe("starting");

    process.kill(pid, "SIGCONT");
    await opened!.ready;
    const back = await client.agent(agents.held.id);
    expect(back).toMatchObject({ state: "running", activity: "awaiting-approval" });
    expect(back.pendingPermissions.map((each) => each.id)).toEqual(asked.pendingPermissions.map((each) => each.id));
    expect(runnerOf(agents.held.id)).toBe(pid);
    await client.call("POST", `/api/agents/${agents.held.id}/permissions/${back.pendingPermissions[0]!.id}`, { optionId: "allow" });
    expect(reply(await client.waitForEvents(agents.held.id, (all) => turnsEnded(all) === 1))).toBe("tool ran");
  }, 60_000);

  it("keeps a message to that agent, and what the person asked, until the agent is reached", async () => {
    const agents = await twoAgents();
    const session = await client.newSession(agents.held.id);
    await client.ask(agents.held.id, session.id, "before");
    await client.daemon.close();
    const pid = hold(agents.held.id);

    await open();
    const sent = client.prompt(agents.held.id, session.id, "meanwhile");
    // A stop that ran before the agent is reached would be undone by what Catervas does with it next.
    const stopped = client.call<AgentView>("POST", `/api/agents/${agents.well.id}/stop`);
    await sleep(300);
    expect((await client.agent(agents.well.id)).state).toBe("running");
    process.kill(pid, "SIGCONT");
    await sent;
    expect((await stopped).state).toBe("stopped");
    const events = await client.waitForEvents(agents.held.id, (all) => turnsEnded(all) === 2);
    expect(told("meanwhile", events)).toBe(1);
  }, 60_000);

  it("starts one again that never answers, gives it the message that waited, and runs a job once", async () => {
    const agents = await twoAgents();
    const session = await client.newSession(agents.held.id);
    await client.ask(agents.held.id, session.id, "before");
    const job = await client.call<{ id: string }>("POST", `/api/agents/${agents.well.id}/jobs`, {
      name: "Count",
      schedule: { days: "every day", time: "12:00" },
      steps: [{ key: "count", kind: "code", title: "count", instructions: "echo ran >> count.txt" }],
    });
    await client.daemon.close();
    const pid = hold(agents.held.id);

    await open();
    const sent = client.prompt(agents.held.id, session.id, "meanwhile");
    // Runs are taken up once the agents are reached. A run that began before that would be begun a second time.
    const run = client.call("POST", `/api/jobs/${job.id}/run`);
    expect((await client.agent(agents.held.id)).state).toBe("starting");
    await sent;
    await run;
    expect(isAlive(pid)).toBe(false);
    expect((await client.agent(agents.held.id)).state).toBe("running");
    expect(told("meanwhile", await client.waitForEvents(agents.held.id, (all) => turnsEnded(all) === 2))).toBe(1);
    for (let tries = 0; tries < 200 && !(await client.call<JobRunView[]>("GET", `/api/jobs/${job.id}/runs`))[0]?.endedAt; tries++) await sleep(50);
    await sleep(300);
    expect(fs.readFileSync(path.join(agentPaths(agents.well.id, home).workspace, "count.txt"), "utf8")).toBe("ran\n");
  }, 60_000);

  it("can be stopped meanwhile, and leaves the agent for the next start", async () => {
    const agents = await twoAgents();
    await client.daemon.close();
    const pid = hold(agents.held.id);

    await open();
    await client.daemon.close();
    expect(isAlive(pid)).toBe(true);
    process.kill(pid, "SIGCONT");
    await open();
    await opened!.ready;
    expect((await client.agent(agents.held.id)).state).toBe("running");
    expect(runnerOf(agents.held.id)).toBe(pid);
  }, 60_000);

  it("does not answer before every agent is reached at the first start of a new version, because an answer lets the update count as good", async () => {
    const agents = await twoAgents({ version: "0.1.0" });
    await client.daemon.close();
    const pid = hold(agents.held.id);
    setTimeout(() => process.kill(pid, "SIGCONT"), 1_500);

    await open({ version: "0.2.0", provenMs: 60_000 });
    expect((await client.agent(agents.held.id)).state).toBe("running");
    expect(unprovenUpdate(home)).toMatchObject({ from: "0.1.0", to: "0.2.0" });
  }, 60_000);
});

describe("the start of Catervas with a Docker that takes the call and does not answer", () => {
  it("waits for a Docker that is only slow", async () => {
    await withDocker(async (go) => {
      setTimeout(() => fs.writeFileSync(go, ""), 500);
      await open();
      expect(fs.existsSync(go)).toBe(true);
      expect(await complete()).toBe(true);
      expect(await client.call<string[]>("GET", "/api/runtimes")).toEqual(["local", "docker"]);
    });
  }, 60_000);

  it("answers without it, and offers containers when Docker answers", async () => {
    await withDocker(async (go) => {
      const starts = open();
      const answered = await Promise.race([starts.then(() => true), sleep(4_000).then(() => false)]);
      expect(answered).toBe(true);
      const agent = await client.createAgent();
      expect(agent.state).toBe("running");
      const places = client.call<string[]>("GET", "/api/runtimes");
      fs.writeFileSync(go, "");
      // The dashboard asks this once, so the answer waits for Docker's.
      expect(await places).toEqual(["local", "docker"]);
      await opened!.ready;
    });
  }, 60_000);

  /** With a Docker that says that it runs once the file `go` is there, and gives the address of its network. */
  async function withDocker(work: (go: string) => Promise<void>): Promise<void> {
    const bin = path.join(home, "bin");
    const go = path.join(home, "go");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "docker"), `#!/bin/sh\nif [ "$1" = info ]; then while [ ! -e "${go}" ]; do sleep 0.05; done; echo 1; exit 0; fi\nif [ "$1" = network ]; then echo 127.0.0.1; exit 0; fi\nexit 1\n`, { mode: 0o755 });
    const before = process.env.PATH;
    process.env.PATH = `${bin}:${before}`;
    try {
      await work(go);
    } finally {
      process.env.PATH = before;
    }
  }
});
