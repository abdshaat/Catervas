import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { agentPaths, type AgentSpec } from "@catervas/core";
import { DockerRuntime } from "@catervas/runtimes";
import {
  startDaemon,
  type AgentUsage,
  type AgentView,
  type GroupView,
  type SignInAttempt,
} from "../src/index.js";
import { Vault } from "../src/vault.js";
import { FakeGitHub } from "./fakes.js";
import { Client, boot, reply, sleep, tempHome, turnsEnded } from "./helpers.js";

// These tests run real containers. They are left out where Docker is not installed.
const hasDocker = await DockerRuntime.available();
// The automatic run on GitHub sets CATERVAS_REQUIRE_DOCKER, so that these tests
// cannot be left out there without a word: they are the proof that agents in
// containers are kept apart, which runs on every change.
if (!hasDocker && process.env.CATERVAS_REQUIRE_DOCKER) {
  throw new Error("Docker is required for this run (CATERVAS_REQUIRE_DOCKER is set), but it cannot be reached, so the container tests would be left out.");
}

let home: string;
let client: Client;

const inContainer = (input: Record<string, unknown> = {}) =>
  client.createAgent({ runtime: { type: "docker" }, ...input });

async function ask(agentId: string, text: string): Promise<string> {
  return client.ask(agentId, (await client.newSession(agentId)).id, text);
}

function containers(): string[] {
  return execFileSync("docker", ["ps", "-a", "--format", "{{.Names}}"]).toString().split("\n");
}

/** A stop is answered once the agent's programs ended. Docker takes the container and its network away a moment later. */
async function gone(agentId: string): Promise<void> {
  const left = () =>
    [["ps", "-a", "--format", "{{.Names}}"], ["network", "ls", "--format", "{{.Name}}"]].flatMap((args) => execFileSync("docker", args).toString().split("\n"));
  await vi.waitFor(() => expect(left()).not.toContain(`catervas-${agentId}`), { timeout: 60_000, interval: 200 });
}

describe.skipIf(!hasDocker)("agents in containers", () => {
  beforeAll(async () => {
    home = tempHome();
    client = await boot(home);
  }, 600_000);

  // Each agent in a container has a Docker network of its own, and Docker on a computer can make only a few dozen
  // (here 14 more than the person's own agents already use, measured on 23 November 2026). The agents of every
  // test used to be kept until the whole file ended, so two full runs side by side ran out of networks at the
  // eighth test: "network catervas-ag_… not found". So each test's agents are deleted as soon as it ends.
  afterEach(async () => {
    const made = await client.call<AgentView[]>("GET", "/api/agents");
    await client.destroyAll();
    for (const agent of made) if (agent.runtime.type === "docker") await gone(agent.id);
  }, 120_000);

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  }, 120_000);

  it("are offered where Docker is running", async () => {
    expect(await client.call("GET", "/api/runtimes")).toEqual(["local", "docker"]);
  });

  it("run with their own home and workspace, which live on this machine", async () => {
    const agent = await inContainer();
    expect(agent.state).toBe("running");
    expect(agent.runtime.type).toBe("docker");
    expect(await ask(agent.id, "home")).toBe("/home/agent");
    expect(await ask(agent.id, "cwd")).toBe("/workspace");

    expect(await ask(agent.id, "write note.txt kept-on-this-machine")).toBe("written");
    expect(fs.readFileSync(path.join(agentPaths(agent.id, home).home, "note.txt"), "utf8")).toBe(
      "kept-on-this-machine",
    );
  }, 600_000);

  it("cannot see the host files, the vault or another agent's files or secrets", async () => {
    const first = await inContainer();
    const second = await inContainer();
    await ask(first.id, "write private.txt for-first-only");
    const firstFile = path.join(agentPaths(first.id, home).home, "private.txt");
    expect(fs.existsSync(firstFile)).toBe(true);

    // From inside the second agent, neither the first agent's folder nor
    // anything else on this machine exists.
    expect(await ask(second.id, `exists ${firstFile}`)).toBe("no");
    expect(await ask(second.id, `exists ${home}`)).toBe("no");
    expect(await ask(second.id, "read private.txt")).toBe("(missing)");

    const vault = new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    const firstSecret = vault.get(`agent/${first.id}/proxy-secret`)!;
    const secondSecret = vault.get(`agent/${second.id}/proxy-secret`)!;
    expect(firstSecret).toBeTruthy();

    // The agent does have its own secret, so the search below is able to find one.
    expect(await ask(first.id, "env CATERVAS_AGENT_SECRET")).toBe(firstSecret);
    const searchFor = (secret: string) =>
      ask(second.id, `sh cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n' | grep -c ${secret} || true`);
    expect(Number(await searchFor(secondSecret))).toBeGreaterThan(0);
    expect(Number(await searchFor(firstSecret))).toBe(0);

    for (const file of ["vault.enc", "vault.key"]) {
      expect(await ask(second.id, `exists ${path.join(home, file)}`)).toBe("no");
    }
    expect(await ask(second.id, `exists ${agentPaths(first.id, home).root}`)).toBe("no");
    expect(await ask(second.id, "env HOME")).toBe("/home/agent");

    // A local agent, by contrast, could have seen it.
    const local = await client.createAgent();
    expect(await ask(local.id, `exists ${firstFile}`)).toBe("yes");
  }, 600_000);

  it("keep working while the daemon restarts", async () => {
    const agent = await inContainer();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "stream 30 40");
    await client.waitForEvents(agent.id, (all) => reply(all).includes("chunk 3 "));

    await client.daemon.close();
    await sleep(500);
    client = await boot(home);

    expect((await client.agent(agent.id)).state).toBe("running");
    const events = await client.waitForEvents(agent.id, (all) => turnsEnded(all) === 1);
    expect(reply(events)).toBe(
      Array.from({ length: 30 }, (_, index) => `chunk ${index + 1} `).join(""),
    );
  }, 600_000);

  it("are removed when stopped, and start again with their files intact", async () => {
    const agent = await inContainer();
    await ask(agent.id, "write keep.txt still-here");
    expect(containers()).toContain(`catervas-${agent.id}`);

    await client.call("POST", `/api/agents/${agent.id}/stop`);
    // None of its programs is left, though Docker can still take the container away.
    expect(spawnSync("docker", ["top", `catervas-${agent.id}`], { encoding: "utf8" }).stdout).not.toContain("runner.cjs");

    // A start at once waits until its ports and its network are free.
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await ask(agent.id, "read keep.txt")).toBe("still-here");
  }, 600_000);

  it("cannot read the secret that answers their own questions, and have no special rights", async () => {
    const agent = await inContainer();
    const name = `catervas-${agent.id}`;
    const inside = (script: string) => execFileSync("docker", ["exec", name, "sh", "-c", script]).toString();
    expect(inside("ls /catervas/run")).not.toMatch(/launch|address/);
    const { token } = JSON.parse(fs.readFileSync(path.join(agentPaths(agent.id, home).kept, "address.json"), "utf8")) as { token: string };
    expect(token).toMatch(/^[0-9a-f]{48}$/);
    // The first process is the one that Docker adds, and its child is Catervas's own program.
    expect(inside("cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline 2>/dev/null; cat /catervas/run/* 2>/dev/null; true")).not.toContain(token);
    const status = inside("cat /proc/1/status");
    expect(status).toMatch(/CapBnd:\s+0+\n/);
    expect(status).toMatch(/NoNewPrivs:\s+1/);
    expect(execFileSync("docker", ["inspect", "-f", "{{.HostConfig.PidsLimit}}", name]).toString().trim()).toBe("4096");
  }, 600_000);

  it("can be given a limit on memory", async () => {
    const agent = await inContainer({ runtime: { type: "docker", memory: "256m" } });
    const limit = execFileSync("docker", [
      "inspect",
      "-f",
      "{{.HostConfig.Memory}}",
      `catervas-${agent.id}`,
    ]).toString();
    expect(Number(limit)).toBe(256 * 1024 * 1024);
  }, 600_000);

  it("take their model from their own Model center, like any other agent", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: `Container models ${Date.now()}` });
    // Each agent has a Model center of its own (owner, 20 December 2026): its key goes in before its first start.
    const agent = await inContainer({ groupId: group.id, start: false });
    await client.call("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-proj-into-the-container-CONT" });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    // The agent holds only a stand-in. The real key stays with Catervas and is not written into the agent's folder.
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toMatch(/^sk-catervas-standin-[0-9a-f]+$/);
    const search = spawnSync(
      "grep",
      ["-rl", "sk-proj-into-the-container-CONT", agentPaths(agent.id, home).home],
      { encoding: "utf8" },
    );
    // grep answers 1 when it finds nothing.
    expect(search.status).toBe(1);
    expect(search.stdout.trim()).toBe("");
  }, 600_000);

  it("carry a conversation on after a restart", async () => {
    const agent = await inContainer();
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "remember the container keeps its files");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, session.id, "recall")).toBe("the container keeps its files");
  }, 600_000);

  it("say how much of the machine they are using", async () => {
    const agent = await inContainer({ runtime: { type: "docker", memory: "256m" } });
    const { usage } = await client.call<{ usage: AgentUsage | null }>(
      "GET",
      `/api/agents/${agent.id}/usage`,
    );
    expect(usage!.memoryBytes).toBeGreaterThan(1024 * 1024);
    expect(usage!.memoryBytes).toBeLessThan(256 * 1024 * 1024);
    expect(usage!.memoryLimitBytes).toBe(256 * 1024 * 1024);
    expect(usage!.cpuPercent).toBeGreaterThanOrEqual(0);
  }, 600_000);

  it("can have their limits changed, from the next start on", async () => {
    const agent = await inContainer();
    const limits = () =>
      execFileSync("docker", [
        "inspect",
        "-f",
        "{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}",
        `catervas-${agent.id}`,
      ])
        .toString()
        .trim();
    expect(limits()).toBe("0 0");

    const changed = await client.call<AgentView>("PATCH", `/api/agents/${agent.id}`, {
      limits: { memory: "128m", cpus: 1 },
    });
    expect(changed.runtime).toMatchObject({ memory: "128m", cpus: 1 });
    // The running container is left as it is.
    expect(limits()).toBe("0 0");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(limits()).toBe(`${128 * 1024 * 1024} 1000000000`);

    // A limit can be taken away again.
    const freed = await client.call<AgentView>("PATCH", `/api/agents/${agent.id}`, {
      limits: { memory: null, cpus: null },
    });
    expect(freed.runtime.memory).toBeUndefined();
    expect(freed.runtime.cpus).toBeUndefined();
  }, 600_000);

  it("show what they are serving, reachable from this machine", async () => {
    const agent = await inContainer({ name: "container-web" });
    const port = Number(await ask(agent.id, "listen"));
    expect(await client.call("GET", `/api/agents/${agent.id}/previews`)).toEqual([
      { port, url: `http://localhost:${port}` },
    ]);
    const page = await fetch(`http://127.0.0.1:${port}/`);
    expect(await page.text()).toBe("served by container-web");
  }, 600_000);

  it("show the same ports as a look with lsof in the container", async () => {
    const agent = await inContainer();
    const name = `catervas-${agent.id}`;
    const published = execFileSync("docker", ["port", name]).toString().split("\n").map((line) => Number.parseInt(line, 10)).filter((port) => port > 0 && port !== 7700);
    const start = Math.min(...published);
    const spec = { ...agent, ports: { start, count: published.length } } as unknown as AgentSpec;
    const files = new DockerRuntime({ catervasHome: home });
    const lsof = new DockerRuntime({ catervasHome: home, files: { proc: "/nowhere", cgroups: "/nowhere" } });
    const listen = (port: number, address: string, user: string[] = []) =>
      execFileSync("docker", ["exec", "-d", ...user, name, "node", "-e", `require("net").createServer().listen(${port}, "${address}"); setTimeout(() => process.exit(), 4000)`]);
    listen(start + 1, "0.0.0.0");
    listen(start + 2, "127.0.0.1");
    listen(start + 3, "::1");
    listen(start + 4, "0.0.0.0", ["-u", "root"]);
    await sleep(1500);
    const seen = await lsof.listeningPorts(spec);
    expect(seen).toEqual(expect.arrayContaining([start + 1, start + 2]));
    expect(seen).not.toContain(start + 4);
    expect(await files.listeningPorts(spec)).toEqual(seen);
    await sleep(4000);
    expect(await lsof.listeningPorts(spec)).toEqual([]);
    expect(await files.listeningPorts(spec)).toEqual([]);
  }, 600_000);

  it("have a terminal inside the container", async () => {
    const agent = await inContainer();
    const socket = new WebSocket(
      `ws://127.0.0.1:${client.daemon.port}/api/agents/${agent.id}/terminal`,
      { headers: { authorization: `Bearer ${client.daemon.token}` } },
    );
    let output = "";
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === "output") output += message.data;
    });
    await new Promise((resolve) => socket.once("open", resolve));
    await sleep(1500);
    socket.send(JSON.stringify({ type: "input", data: "echo home=$HOME\r" }));
    for (let tries = 0; tries < 200 && !output.includes("home=/home/agent"); tries++) await sleep(50);
    socket.close();
    expect(output).toContain("home=/home/agent");
  }, 600_000);

  it("leave nothing behind when deleted", async () => {
    const agent = await inContainer();
    await client.call("DELETE", `/api/agents/${agent.id}`);
    await gone(agent.id);
    expect(fs.existsSync(agentPaths(agent.id, home).root)).toBe(false);
    expect((await client.call<AgentView[]>("GET", "/api/agents")).some((a) => a.id === agent.id)).toBe(false);
  }, 600_000);
});

describe.skipIf(!hasDocker)("an agent in a container reaching Catervas", () => {
  let reachHome: string;
  let reach: Client;
  let github: FakeGitHub;

  beforeAll(async () => {
    github = new FakeGitHub();
    await github.start();
    reachHome = tempHome();
    reach = new Client(
      await startDaemon({
        home: reachHome,
        port: 0,
        github: {
          clientId: "test-client",
          webUrl: github.origin,
          apiUrl: github.origin,
          cloneUrl: github.origin,
        },
      }),
    );
  }, 600_000);

  afterAll(async () => {
    const made = await reach.call<AgentView[]>("GET", "/api/agents");
    await reach.destroyAll();
    for (const agent of made) await gone(agent.id);
    await reach.daemon.close();
    await github.stop();
    fs.rmSync(reachHome, { recursive: true, force: true });
  }, 120_000);

  const askIn = async (agentId: string, text: string) =>
    reach.ask(agentId, (await reach.newSession(agentId)).id, text);

  it("gets its own GitHub sign-in when git asks for one", async () => {
    const attempt = await reach.call<SignInAttempt>("POST", "/api/github/sign-in");
    github.confirm(attempt.userCode, "container-bot");
    await sleep(200);
    const { account } = await reach.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`);

    const agent = await reach.createAgent({ runtime: { type: "docker" }, start: false });
    await reach.call("PATCH", `/api/agents/${agent.id}`, { githubAccountId: account!.id });
    await reach.call("POST", `/api/agents/${agent.id}/start`);

    expect(await askIn(agent.id, `git-credential ${github.origin}`)).toContain(
      "username=container-bot\npassword=gho_container-bot",
    );
    // An agent in a container with no account gets none.
    const bare = await reach.createAgent({ runtime: { type: "docker" } });
    expect(await askIn(bare.id, `git-credential ${github.origin}`)).not.toContain("password=");
  }, 600_000);

  it("gets the sign-in only for a repository its workspace connected", async () => {
    const attempt = await reach.call<SignInAttempt>("POST", "/api/github/sign-in");
    github.confirm(attempt.userCode, "boxed");
    await sleep(200);
    const { account } = await reach.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`);
    const space = await reach.call<{ id: string }>("POST", "/api/groups", { name: "Boxed" });
    await reach.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account!.id });
    await reach.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["boxed/billing"] });
    const agent = await reach.createAgent({ runtime: { type: "docker" }, groupId: space.id });

    expect(await askIn(agent.id, `git-credential ${github.origin}/boxed/billing.git`)).toContain("username=boxed");
    expect(await askIn(agent.id, `git-credential ${github.origin}/boxed/docs.git`)).not.toContain("password=");
  }, 600_000);

  it("is not shown the dashboard or its data through that door", async () => {
    const agent = await reach.createAgent({ runtime: { type: "docker" } });
    const door = await askIn(agent.id, "env CATERVAS_DAEMON_URL");
    expect(door).toMatch(/^http:\/\/host\.docker\.internal:\d+$/);
    // The same door, as this machine reaches it.
    const gateway = (await DockerRuntime.gateway())!;
    const base = door.replace("host.docker.internal", gateway);
    expect((await fetch(`${base}/api/agents`)).status).toBe(404);
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${base}/agent/${agent.id}/git-credential?host=x`)).status).toBe(401);
  }, 600_000);
});
