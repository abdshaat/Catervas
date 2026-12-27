import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import type { RunnerAddress, RunnerLaunch, StoredEvent } from "@catervas/core";
import { RunnerClient } from "../src/runner-client.js";
import { tempHome } from "./helpers.js";

// The one-file runner a container is given, so that it is proven to carry what a WebSocket needs.
const bundle = fileURLToPath(new URL("../../runner/dist/runner.bundle.cjs", import.meta.url));

const started: { runner: ChildProcess; home: string }[] = [];

afterEach(() => {
  for (const { runner, home } of started.splice(0)) {
    runner.kill("SIGKILL");
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/** A port no one listens on now. */
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** Start a runner with the stand-in harness, listening where it is told. */
function startRunner(listen: RunnerAddress, nodeArgs: string[] = []): string {
  const home = tempHome();
  const launch: RunnerLaunch = {
    agentId: "ag_ws",
    harnessId: "fake",
    protocol: "acp",
    command: process.execPath,
    args: [fakeAgentPath],
    env: { PATH: process.env.PATH ?? "", HOME: home },
    cwd: home,
    listen,
    journal: path.join(home, "journal.ndjson"),
    pidFile: path.join(home, "runner.pid"),
    logDir: path.join(home, "logs"),
    startSeq: 0,
    approvals: "auto",
    mcpServers: [],
  };
  const file = path.join(home, "launch.json");
  fs.writeFileSync(file, JSON.stringify(launch));
  const runner = spawn(process.execPath, [...nodeArgs, bundle, "--launch", file], { stdio: "ignore" });
  started.push({ runner, home });
  return home;
}

async function connectWhenListening(address: RunnerAddress, onEvent: (event: StoredEvent) => void = () => {}): Promise<RunnerClient> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      return await RunnerClient.connect(address, 0, (client) => client.on("event", onEvent));
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/** A path for a socket, short enough for every system. */
const socketIn = (home: string) => path.join(home, "r.sock");

describe.skipIf(process.platform === "win32")("a runner reached over a socket on this computer", () => {
  it("answers only who presents the secret, and its launch file is gone before anybody can read it there", async () => {
    const place = tempHome();
    const address: RunnerAddress = { kind: "unix", path: socketIn(place), token: "secret-4" };
    const home = startRunner(address);
    const client = await connectWhenListening(address);
    expect(await client.request("status", {})).toMatchObject({ ready: true });
    expect(fs.existsSync(path.join(home, "launch.json"))).toBe(false);
    await expect(RunnerClient.connect({ ...address, token: "wrong" }, 0, () => {})).rejects.toThrow();
    await expect(RunnerClient.connect({ kind: "unix", path: address.path }, 0, () => {})).rejects.toThrow();
    await expect(RunnerClient.connect(address, 0, () => {}, undefined, "ag_other")).rejects.toThrow(/belongs to another agent/);
    (await RunnerClient.connect(address, 0, () => {}, undefined, "ag_ws")).close();
    await client.request("shutdown", {});
    fs.rmSync(place, { recursive: true, force: true });
  }, 30_000);

  it("is still reached when an older Catervas started it without a secret", async () => {
    const place = tempHome();
    const address: RunnerAddress = { kind: "unix", path: socketIn(place) };
    startRunner(address);
    const client = await connectWhenListening(address);
    expect(await client.request("status", {})).toMatchObject({ ready: true });
    await client.request("shutdown", {});
    fs.rmSync(place, { recursive: true, force: true });
  });
});

describe("a runner reached over a WebSocket", () => {
  it("speaks the same protocol as over a socket: a conversation, a reply and its events", async () => {
    const port = await freePort();
    const address: RunnerAddress = { kind: "ws", host: "127.0.0.1", port, token: "secret-1" };
    startRunner(address);
    const events: StoredEvent[] = [];
    const client = await connectWhenListening(address, (event) => events.push(event));
    const status = await client.request("status", {});
    expect(status).toMatchObject({ ready: true, lastSeq: expect.any(Number) });
    const { sessionId } = (await client.request("session.new", {})) as { sessionId: string };
    await client.request("session.prompt", { sessionId, text: "hello over the web" });
    const deadline = Date.now() + 10_000;
    while (!events.some((stored) => stored.sessionId === sessionId && stored.event.type === "turn.end")) {
      if (Date.now() > deadline) throw new Error(`no end of the reply; events: ${JSON.stringify(events)}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    client.close();

    // A second connection is given the events it missed, from the number it names, as over a socket.
    const again: StoredEvent[] = [];
    const later = await connectWhenListening(address, (event) => again.push(event));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(again.map((stored) => stored.seq)).toEqual(events.map((stored) => stored.seq));
    await later.request("shutdown", {});
  });

  it("answers nothing to whoever does not present the secret", async () => {
    const port = await freePort();
    startRunner({ kind: "ws", host: "127.0.0.1", port, token: "secret-2" });
    // Wait until the runner listens, by connecting with the right secret once.
    (await connectWhenListening({ kind: "ws", host: "127.0.0.1", port, token: "secret-2" })).close();
    await expect(RunnerClient.connect({ kind: "ws", host: "127.0.0.1", port, token: "wrong" }, 0, () => {})).rejects.toThrow();
  });

  it("sends each small message at once at both ends of a network port, not together with the next one", async () => {
    const place = tempHome();
    const told = path.join(place, "told");
    // Writes down in the runner's process that a connection was told to wait for nothing.
    const watch = path.join(place, "watch.cjs");
    fs.writeFileSync(watch, `const { Socket } = require("node:net"); const real = Socket.prototype.setNoDelay; Socket.prototype.setNoDelay = function (on) { require("node:fs").appendFileSync(${JSON.stringify(told)}, on + " "); return real.call(this, on); };`);
    const address: RunnerAddress = { kind: "tcp", host: "127.0.0.1", port: await freePort(), token: "secret-5" };
    startRunner(address, ["--require", watch]);
    const here = vi.spyOn(net.Socket.prototype, "setNoDelay");
    try {
      const client = await connectWhenListening(address);
      expect(here).toHaveBeenCalledWith(true);
      expect(fs.readFileSync(told, "utf8")).toMatch(/^true /);
      await client.request("shutdown", {});
    } finally {
      here.mockRestore();
      fs.rmSync(place, { recursive: true, force: true });
    }
  });

  it("still serves a network port as before", async () => {
    const port = await freePort();
    const address: RunnerAddress = { kind: "tcp", host: "127.0.0.1", port, token: "secret-3" };
    startRunner(address);
    const client = await connectWhenListening(address);
    expect(await client.request("status", {})).toMatchObject({ ready: true });
    await client.request("shutdown", {});
  });
});
