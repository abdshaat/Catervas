import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import { agentPaths } from "@catervas/core";
import type { AgentView, GroupView, HarnessView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;
const originalPath = process.env.PATH;

beforeAll(async () => {
  home = tempHome();
  // A harness "installed" on this machine: a program on PATH that speaks ACP.
  const bin = path.join(home, "host-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "toy-harness"),
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "toy-harness 1.2.3"; exit 0; fi\n` +
      `exec "${process.execPath}" "${fakeAgentPath}"\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(bin, "agy"), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 1.0.0; else test "$2" = "--help"; fi\n', { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;

  // Support for it is added with a manifest file and no code.
  fs.mkdirSync(path.join(home, "manifests"), { recursive: true });
  fs.writeFileSync(
    path.join(home, "manifests", "toy.json"),
    JSON.stringify({
      id: "toy",
      displayName: "Toy Harness",
      binaries: ["toy-harness"],
      launch: { kind: "binary", args: ["acp"] },
      env: { TOY_HOME: "{{profile}}/.toy" },
    }),
  );
  // A harness whose program no machine has, so "not installed" is the same everywhere.
  fs.writeFileSync(
    path.join(home, "manifests", "absent.json"),
    JSON.stringify({
      id: "absent",
      displayName: "Absent Harness",
      binaries: ["catervas-test-harness-that-is-never-installed"],
      launch: { kind: "binary", args: ["acp"] },
      // Its command would leave a file, which shows that Catervas never runs it without the person's press.
      install: { command: `touch '${path.join(home, "install-ran")}'`, docs: "https://example.com/absent" },
    }),
  );
  fs.writeFileSync(
    path.join(home, "manifests", "waiting.json"),
    JSON.stringify({
      id: "waiting",
      displayName: "Waiting Harness",
      binaries: ["catervas-test-harness-that-is-never-installed"],
      launch: { kind: "binary", args: ["acp"] },
      unsupported: "Waiting Harness needs a connection of its own, which Catervas does not have yet.",
    }),
  );
  fs.writeFileSync(path.join(home, "manifests", "broken.json"), "{ not json");
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  process.env.PATH = originalPath;
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the list of harnesses", () => {
  it("shows which harnesses are installed, with their versions", async () => {
    const harnesses = await client.call<HarnessView[]>("GET", "/api/harnesses");
    const toy = harnesses.find((harness) => harness.id === "toy");
    expect(toy).toEqual({
      id: "toy",
      name: "Toy Harness",
      installed: true,
      version: "1.2.3",
      supported: true,
      reason: null,
      container: false,
      context: [],
      install: null,
      effort: null,
      extraFiles: false,
    });
    // A harness with effort levels for jobs lists them, from least to most.
    expect(harnesses.find((harness) => harness.id === "claude-code")?.effort?.map((level) => level.label)).toEqual(["Low", "Medium", "High", "Extra high"]);
    // The programs that come with Catervas (owner, 21 December 2026), then those of this computer's manifests.
    expect(harnesses.map((harness) => harness.id).slice(0, 2)).toEqual(["claude-code", "codex"]);
    expect(harnesses.map((harness) => harness.id).sort()).toEqual(["absent", "claude-code", "codex", "gemini", "toy", "waiting"]);
  });

  it("keeps new Gemini agents and copies stopped until each has its own Google key", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Gemini" });
    const agent = await client.createAgent({ groupId: group.id, harness: { id: "gemini" } });
    expect(agent.state).toBe("stopped");
    const url = `/api/agents/${agent.id}`;
    await expect(client.call("POST", url + "/start")).rejects.toMatchObject({ status: 409 });
    await expect(client.call("POST", url + "/model-center/keys", { key: "sk-ant-wrong" })).rejects.toMatchObject({ status: 400 });
    await client.call("POST", url + "/model-center/keys", { key: "AQ.sample-google-key" });
    const copy = await client.call<AgentView>("POST", url + "/duplicate");
    expect(copy.state).toBe("stopped");
    expect(client.daemon.manager.modelCenter.read(copy.id).sources).toEqual([]);
    expect(client.daemon.manager.modelCenter.read(agent.id).sources).toHaveLength(1);
  });

  it("says which harnesses can run in a container", async () => {
    const harnesses = await client.call<HarnessView[]>("GET", "/api/harnesses");
    expect(harnesses.find((harness) => harness.id === "claude-code")!.container).toBe(true);
    expect(harnesses.find((harness) => harness.id === "toy")!.container).toBe(false);
  });

  it("does not offer the test harness", async () => {
    const harnesses = await client.call<HarnessView[]>("GET", "/api/harnesses");
    expect(harnesses.some((harness) => harness.id === "fake")).toBe(false);
  });

  it("says why a harness cannot be used yet", async () => {
    const harnesses = await client.call<HarnessView[]>("GET", "/api/harnesses");
    const waiting = harnesses.find((harness) => harness.id === "waiting")!;
    expect(waiting.supported).toBe(false);
    expect(waiting.reason).toMatch(/Waiting Harness/);
  });
});

describe("a harness added by a manifest", () => {
  it("runs as an agent with its state inside the agent's own profile", async () => {
    const agent = await client.createAgent({ harness: { id: "toy" } });
    expect(agent.state).toBe("running");
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "env TOY_HOME")).toBe(
      path.join(agentPaths(agent.id, home).home, ".toy"),
    );
  });

  it("gives two agents on it two separate profiles", async () => {
    const first = await client.createAgent({ harness: { id: "toy" } });
    const second = await client.createAgent({ harness: { id: "toy" } });
    const a = await client.ask(first.id, (await client.newSession(first.id)).id, "env TOY_HOME");
    const b = await client.ask(second.id, (await client.newSession(second.id)).id, "env TOY_HOME");
    expect(a).not.toBe(b);
  });
});

describe("a harness that cannot be used", () => {
  it("is refused with a plain reason when it is not installed", async () => {
    // Catervas also looks in usual install folders such as ~/.local/bin, so emptying
    // PATH cannot hide a real harness; this one is installed on no machine.
    await expect(client.createAgent({ harness: { id: "absent" } })).rejects.toMatchObject({
      status: 400,
      message: "Absent Harness is not installed on this machine.",
    });
    // Catervas offers its install button and never installs a program by itself.
    expect(fs.existsSync(path.join(home, "install-ran"))).toBe(false);
  });

  it("is refused when Catervas has no connection for it yet", async () => {
    await expect(client.createAgent({ harness: { id: "waiting" } })).rejects.toMatchObject({
      status: 400,
    });
  });

  it("is refused when Catervas has never heard of it", async () => {
    await expect(client.createAgent({ harness: { id: "nope" } })).rejects.toMatchObject({
      status: 400,
    });
  });
});
