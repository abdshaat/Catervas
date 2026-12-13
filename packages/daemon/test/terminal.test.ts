import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { agentPaths } from "@catervas/core";
import type { AgentView } from "../src/index.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

let home: string;
let client: Client;

/** Open an agent's terminal and collect what it prints. */
async function terminal(agentId: string, token = client.daemon.token, signIn = "") {
  const socket = new WebSocket(
    `ws://127.0.0.1:${client.daemon.port}/api/agents/${agentId}/terminal?cols=100&rows=30${signIn && `&signIn=${signIn}`}`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  let output = "";
  let exited = false;
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.type === "output") output += message.data;
    if (message.type === "exit") exited = true;
    if (message.type === "error") output += `error: ${message.error}`;
  });
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return {
    type: (text: string) => socket.send(JSON.stringify({ type: "input", data: text })),
    async waitFor(wanted: string) {
      for (let tries = 0; tries < 200 && !output.includes(wanted); tries++) await sleep(25);
      return output;
    },
    async waitForExit() {
      for (let tries = 0; tries < 200 && !exited; tries++) await sleep(25);
      return exited;
    },
    close: () => socket.close(),
  };
}

beforeAll(async () => {
  process.env.CATERVAS_TEST_HOST_SECRET = "do-not-leak";
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("an agent's terminal", () => {
  it("runs the setup of a harness that is set up in a terminal, as Hermes is", async () => {
    const agent = await client.createAgent({ name: "Needs Setup", start: false });
    const marker = path.join(agentPaths(agent.id, home).home, ".fake", "needs-setup");
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, "");
    const started = await client.call<AgentView>("POST", `/api/agents/${agent.id}/start`);
    expect(started.setup).toContainEqual(
      expect.objectContaining({ id: "setup", terminal: ["--setup"] }),
    );

    // Before the setup the harness refuses to open a conversation without saying
    // why. Catervas points to the setup, with the status the dashboard offers a button for.
    const refused = await fetch(`${client.daemon.url}/api/agents/${agent.id}/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${client.daemon.token}` },
    });
    expect(refused.status).toBe(401);
    const body = await refused.json();
    expect(body.error).toContain("has not been set up yet");
    expect(body.error).toContain("Internal error: storage_unavailable");
    expect(body.signedOut).toBeUndefined();

    // The setup is the harness's own program, not a command line.
    const setup = await terminal(agent.id, client.daemon.token, "setup");
    expect(await setup.waitFor("Press Enter to finish")).toContain("Fake setup");
    setup.type("\r");
    expect(await setup.waitForExit()).toBe(true);
    expect(fs.existsSync(marker)).toBe(false);
    await client.newSession(agent.id);

    // A way of signing in that is not a setup in a terminal cannot be run as one.
    const wrong = await terminal(agent.id, client.daemon.token, "account");
    expect(await wrong.waitFor("error:")).toContain("not offering that setup");
  });

  it("is a command line inside the agent's own environment", async () => {
    const agent = await client.createAgent({ start: false });
    const paths = agentPaths(agent.id, home);
    const shell = await terminal(agent.id);

    shell.type("echo home=$HOME\r");
    expect(await shell.waitFor(`home=${paths.home}`)).toContain(`home=${paths.home}`);

    shell.type("pwd\r");
    expect(await shell.waitFor(paths.workspace)).toContain(paths.workspace);

    // Nothing from the user's own environment that the agent was not given.
    shell.type('echo "secret=[$CATERVAS_TEST_HOST_SECRET]"\r');
    expect(await shell.waitFor("secret=[]")).toContain("secret=[]");

    shell.type("exit\r");
    expect(await shell.waitForExit()).toBe(true);
  });

  it("belongs to one agent: files made in it land in that agent's workspace", async () => {
    const first = await client.createAgent({ start: false });
    const second = await client.createAgent({ start: false });
    const shell = await terminal(first.id);
    shell.type("echo made-here > proof.txt && echo done-writing\r");
    await shell.waitFor("done-writing\r\n");
    shell.close();
    expect(fs.existsSync(`${agentPaths(first.id, home).workspace}/proof.txt`)).toBe(true);
    expect(fs.existsSync(`${agentPaths(second.id, home).workspace}/proof.txt`)).toBe(false);
  });

  it("is not opened for someone without the secret", async () => {
    const agent = await client.createAgent({ start: false });
    await expect(terminal(agent.id, "wrong")).rejects.toThrow();
  });
});
