import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import { agentPaths } from "@catervas/core";
import type { AgentView, HarnessView } from "../src/index.js";
import { withoutBriefing } from "../src/briefing.js";
import { DEFAULT_INSTRUCTIONS_PATH } from "../src/manager.js";
import { Client, boot, givenToRunner, tempHome } from "./helpers.js";

let home: string;
let hostHome: string;
let client: Client;
const originalPath = process.env.PATH;

beforeAll(async () => {
  home = tempHome();
  hostHome = path.join(home, "users-home");

  // The user's own, existing setup of a harness.
  const setup = path.join(hostHome, ".toy");
  fs.mkdirSync(path.join(setup, "skills", "house-style"), { recursive: true });
  fs.writeFileSync(path.join(setup, "INSTRUCTIONS.md"), "Always answer in British English.");
  fs.writeFileSync(path.join(setup, "skills", "house-style", "SKILL.md"), "# House style");
  fs.writeFileSync(
    path.join(hostHome, ".toy.json"),
    JSON.stringify({
      mcpServers: {
        "My Notion": {
          url: "https://mcp.example.com/mcp",
          headers: { Authorization: "Bearer users-own-key" },
        },
        database: { command: "db-mcp", args: ["--read-only"], env: { DB_PASSWORD: "hunter2" } },
      },
    }),
  );

  const bin = path.join(home, "host-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "toy-harness"),
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "1.0.0"; exit 0; fi\n` +
      `exec "${process.execPath}" "${fakeAgentPath}"\n`,
    { mode: 0o755 },
  );
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  fs.mkdirSync(path.join(home, "manifests"), { recursive: true });
  fs.writeFileSync(
    path.join(home, "manifests", "toy.json"),
    JSON.stringify({
      id: "toy",
      displayName: "Toy Harness",
      binaries: ["toy-harness"],
      launch: { kind: "binary" },
      context: {
        source: "{{home}}/.toy",
        target: "{{profile}}/.toy",
        copy: [
          { path: "INSTRUCTIONS.md", label: "instructions" },
          { path: "skills", label: "skill" },
          { path: "missing.txt", label: "never there" },
        ],
        mcp: { file: "{{home}}/.toy.json", key: "mcpServers" },
      },
    }),
  );
  // The same harness, but with an instructions file Catervas knows about.
  fs.writeFileSync(
    path.join(home, "manifests", "toy-notes.json"),
    JSON.stringify({
      id: "toy-notes",
      displayName: "Toy Harness With Notes",
      binaries: ["toy-harness"],
      launch: { kind: "binary" },
      files: [
        { path: "{{profile}}/.toy/INSTRUCTIONS.md", label: "Instructions", description: "What it is told." },
      ],
      context: {
        source: "{{home}}/.toy",
        target: "{{profile}}/.toy",
        copy: [{ path: "INSTRUCTIONS.md", label: "instructions" }],
      },
    }),
  );
  client = await boot(home, hostHome);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  process.env.PATH = originalPath;
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the user's existing setup of a harness", () => {
  it("keeps the user's own instructions and adds Catervas's way of writing after them", async () => {
    const voice = fs.readFileSync(DEFAULT_INSTRUCTIONS_PATH, "utf8");
    const agent = await client.createAgent({ harness: { id: "toy-notes" }, importContext: true });
    const file = path.join(agentPaths(agent.id, home).home, ".toy", "INSTRUCTIONS.md");
    // Catervas's note that the agent runs under Catervas comes first, and is written again at every start.
    expect(withoutBriefing(fs.readFileSync(file, "utf8")).replace(/^\n+/, "")).toBe(
      `Always answer in British English.\n\n${voice}`,
    );
    // The user's own file is not changed.
    expect(fs.readFileSync(path.join(hostHome, ".toy", "INSTRUCTIONS.md"), "utf8")).toBe(
      "Always answer in British English.",
    );
  });

  it("is described in words, so the question can say what would come over", async () => {
    const harnesses = await client.call<HarnessView[]>("GET", "/api/harnesses");
    expect(harnesses.find((harness) => harness.id === "toy")!.context).toEqual([
      "instructions",
      "1 skill",
      "2 connectors",
    ]);
  });

  it("is copied into a new agent when the user says yes", async () => {
    const agent = await client.createAgent({ harness: { id: "toy" }, importContext: true });
    const profile = path.join(agentPaths(agent.id, home).home, ".toy");
    expect(fs.readFileSync(path.join(profile, "INSTRUCTIONS.md"), "utf8")).toBe(
      "Always answer in British English.",
    );
    expect(fs.existsSync(path.join(profile, "skills", "house-style", "SKILL.md"))).toBe(true);

    // The connectors became the agent's own, and it is given their keys.
    expect(agent.connectors.map((connector) => connector.name)).toEqual(["my-notion", "database"]);
    const session = await client.newSession(agent.id);
    // Every agent also gets Catervas's own jobs connection, tested in jobs-mcp.test.ts.
    const seen = (JSON.parse(await client.ask(agent.id, session.id, "connectors")) as { name: string }[]).filter(
      (server) => server.name !== "catervas-jobs",
    );
    // Since levels of access to connectors, the agent program is pointed at Catervas, which adds the key itself,
    // and a program connector is started through Catervas's go-between program.
    const [notion, served] = seen as any[];
    expect(notion).toMatchObject({ type: "http", name: "my-notion", url: `${client.daemon.url}/mcp/${agent.id}/my-notion` });
    expect(JSON.stringify(notion)).not.toContain("users-own-key");
    const secret = notion.headers.find((each: { name: string }) => each.name === "Authorization").value.replace(/^Bearer /, "");
    const target = await client.daemon.manager.passOnTarget(agent.id, "my-notion", secret);
    expect(target).toMatchObject({ url: "https://mcp.example.com/mcp", headers: { authorization: "Bearer users-own-key" } });
    // The runner starts the program, so the agent program never learns its key.
    expect(served).toMatchObject({ type: "http", name: "database" });
    expect(JSON.stringify(served)).not.toContain("hunter2");
    const database = givenToRunner(client, agent.id).find((each) => each.name === "database")!;
    expect(database.args.slice(1)).toEqual(["db-mcp", "--read-only"]);
    expect(database.env).toEqual(expect.arrayContaining([{ name: "DB_PASSWORD", value: "hunter2" }]));
    // Keys found in the user's setup are kept in the vault, not shown.
    expect(JSON.stringify(await client.call("GET", "/api/agents"))).not.toContain("users-own-key");
  });

  it("is a copy: later changes on either side do not reach the other", async () => {
    const agent = await client.createAgent({
      harness: { id: "toy" },
      importContext: true,
      start: false,
    });
    const copy = path.join(agentPaths(agent.id, home).home, ".toy", "INSTRUCTIONS.md");
    fs.writeFileSync(copy, "The agent learned something new.");
    expect(fs.readFileSync(path.join(hostHome, ".toy", "INSTRUCTIONS.md"), "utf8")).toBe(
      "Always answer in British English.",
    );
    fs.writeFileSync(path.join(hostHome, ".toy", "INSTRUCTIONS.md"), "The user changed their mind.");
    expect(fs.readFileSync(copy, "utf8")).toBe("The agent learned something new.");
    fs.writeFileSync(path.join(hostHome, ".toy", "INSTRUCTIONS.md"), "Always answer in British English.");
  });

  it("is left alone when the user says no", async () => {
    const agent = await client.createAgent({ harness: { id: "toy" }, start: false });
    expect(fs.existsSync(path.join(agentPaths(agent.id, home).home, ".toy"))).toBe(false);
    expect((await client.call<AgentView>("GET", `/api/agents/${agent.id}`)).connectors).toEqual([]);
  });
});
