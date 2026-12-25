import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, LibraryConnector } from "../src/index.js";
import { Client, boot, givenToRunner, tempHome } from "./helpers.js";
import { FILE_SKILLS } from "../src/manager.js";
/** What the agent's program lists: these skills, and the four every agent is given for attached files. */
const withFileSkills = (...names: string[]) => [...names, ...FILE_SKILLS].sort().join(",");


let home: string;
let client: Client;
let notion: LibraryConnector;
let database: LibraryConnector;

/** What the harness says it was given when a conversation opened. */
async function connectorsSeenBy(agentId: string): Promise<any[]> {
  const session = await client.newSession(agentId);
  const servers: any[] = JSON.parse(await client.ask(agentId, session.id, "connectors"));
  // Every agent also gets Catervas's own jobs connection, tested in jobs-mcp.test.ts.
  return servers.filter((server) => server.name !== "catervas-jobs");
}

/**
 * The key Catervas adds when it passes the agent's request on to a connector on the network. Since levels of access
 * to connectors, the agent program is pointed at Catervas and never holds the key itself.
 */
async function keyAddedFor(agentId: string, server: any, header: string): Promise<string | undefined> {
  const secret = server.headers.find((each: { name: string }) => each.name === "Authorization").value.replace(/^Bearer /, "");
  const target = await client.daemon.manager.passOnTarget(agentId, server.name, secret);
  return target.headers[header.toLowerCase()];
}

async function skillsSeenBy(agentId: string): Promise<string> {
  const session = await client.newSession(agentId);
  return client.ask(agentId, session.id, "skills");
}

const start = (id: string) => client.call<AgentView>("POST", `/api/agents/${id}/start`);
const restart = (id: string) => client.call<AgentView>("POST", `/api/agents/${id}/restart`);

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  notion = await client.call("POST", "/api/connectors", {
    kind: "http",
    name: "notion",
    url: "https://mcp.example.com/mcp",
    secrets: ["Authorization"],
  });
  database = await client.call("POST", "/api/connectors", {
    kind: "stdio",
    name: "database",
    command: "db-mcp",
    args: ["--read-only"],
    env: { DB_HOST: "staging.internal" },
    secrets: ["DB_PASSWORD"],
  });
  await client.call("POST", "/api/skills", {
    name: "code-review",
    description: "How to review a change before it is merged.",
    body: "# Code review\n\nRead the whole change before commenting.",
  });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("connectors", () => {
  it("are refused when the address is not a web address, or a key's name is malformed or repeated", async () => {
    for (const url of ["javascript:alert(1)", "ftp://files.example.com/mcp", "file:///etc/passwd"]) {
      await expect(
        client.call("POST", "/api/connectors", { kind: "http", name: "odd-address", url }),
      ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("http://") });
    }
    await expect(
      client.call("POST", "/api/connectors", {
        kind: "stdio",
        name: "twice",
        command: "x",
        secrets: ["API_KEY", "API_KEY"],
      }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("listed twice") });
    await expect(
      client.call("POST", "/api/connectors", { kind: "stdio", name: "malformed", command: "x", secrets: ["my key!"] }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("are separate per agent, each with its own account", async () => {
    const first = await client.createAgent({ start: false });
    const second = await client.createAgent({ start: false });
    const third = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${first.id}/connectors`, {
      connectorId: notion.id,
      secrets: { Authorization: "Bearer first-account" },
    });
    await client.call("POST", `/api/agents/${second.id}/connectors`, {
      connectorId: notion.id,
      secrets: { Authorization: "Bearer second-account" },
    });
    await Promise.all([start(first.id), start(second.id), start(third.id)]);

    const [seenByFirst] = await connectorsSeenBy(first.id);
    expect(seenByFirst).toMatchObject({ type: "http", name: "notion", url: `${client.daemon.url}/mcp/${first.id}/notion` });
    expect(JSON.stringify(seenByFirst)).not.toContain("first-account");
    expect(await keyAddedFor(first.id, seenByFirst, "Authorization")).toBe("Bearer first-account");
    const [seenBySecond] = await connectorsSeenBy(second.id);
    expect(await keyAddedFor(second.id, seenBySecond, "Authorization")).toBe("Bearer second-account");
    expect(await connectorsSeenBy(third.id)).toEqual([]);
  });

  it("pass a local program its settings and its secret", async () => {
    const agent = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${agent.id}/connectors`, {
      connectorId: database.id,
      secrets: { DB_PASSWORD: "hunter2" },
    });
    await start(agent.id);
    // The program is started through Catervas's go-between program or by the runner, which check each tool call first.
    const [server] = givenToRunner(client, agent.id);
    expect(server!.name).toBe("database");
    expect(server!.args[0]).toMatch(/connector-gate\.mjs$/);
    expect(server!.args.slice(1)).toEqual(["db-mcp", "--read-only"]);
    // The agent program learns an address only, and never the secret.
    const [seen] = await connectorsSeenBy(agent.id);
    expect(seen).toMatchObject({ type: "http", name: "database" });
    expect(JSON.stringify(seen)).not.toContain("hunter2");
    expect(server!.env).toEqual(
      expect.arrayContaining([
        { name: "DB_HOST", value: "staging.internal" },
        { name: "DB_PASSWORD", value: "hunter2" },
      ]),
    );
  });

  it("never show a secret value in the dashboard's data or in plain text on disk", async () => {
    const agent = await client.createAgent({ start: false });
    const view = await client.call<AgentView>("POST", `/api/agents/${agent.id}/connectors`, {
      connectorId: notion.id,
      secrets: { Authorization: "Bearer very-secret-value" },
    });
    expect(view.connectors).toEqual([
      {
        kind: "http",
        name: "notion",
        url: "https://mcp.example.com/mcp",
        headers: {},
        secrets: ["Authorization"],
        signIn: false,
        signedIn: null,
        signInLapsed: false,
        // It is the agent's own, and not one it has from a group.
        inherited: false,
        missing: [],
      },
    ]);
    expect(JSON.stringify(await client.call("GET", "/api/agents"))).not.toContain("very-secret");
    expect(fs.readFileSync(path.join(home, "vault.enc")).toString("latin1")).not.toContain(
      "very-secret",
    );
    expect(fs.readFileSync(path.join(home, "catervas.db")).toString("latin1")).not.toContain(
      "very-secret",
    );
  });

  it("are refused without the values they need", async () => {
    const agent = await client.createAgent({ start: false });
    await expect(
      client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: notion.id }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Authorization") });
  });

  it("can be taken away again", async () => {
    const agent = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${agent.id}/connectors`, {
      connectorId: notion.id,
      secrets: { Authorization: "Bearer x" },
    });
    await start(agent.id);
    expect(await connectorsSeenBy(agent.id)).toHaveLength(1);
    await client.call("DELETE", `/api/agents/${agent.id}/connectors/notion`);
    await restart(agent.id);
    expect(await connectorsSeenBy(agent.id)).toEqual([]);
  });
});

describe("skills", () => {
  it("are separate per agent", async () => {
    const withSkill = await client.createAgent({ start: false });
    const without = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${withSkill.id}/skills`, { name: "code-review" });
    await Promise.all([start(withSkill.id), start(without.id)]);
    expect(await skillsSeenBy(withSkill.id)).toBe(withFileSkills("code-review"));
    expect(await skillsSeenBy(without.id)).toBe(withFileSkills());
  });

  it("belong to the agent once attached, whatever happens to the library", async () => {
    const agent = await client.createAgent({ start: false });
    await client.call("POST", "/api/skills", {
      name: "temporary",
      description: "A skill that is about to leave the library.",
      body: "Body.",
    });
    await client.call("POST", `/api/agents/${agent.id}/skills`, { name: "temporary" });
    await client.call("DELETE", "/api/skills/temporary");
    await start(agent.id);
    expect(await skillsSeenBy(agent.id)).toBe(withFileSkills("temporary"));

    await client.call("DELETE", `/api/agents/${agent.id}/skills/temporary`);
    await restart(agent.id);
    expect(await skillsSeenBy(agent.id)).toBe(withFileSkills());
  });

  it("are refused when their description or instructions are only spaces", async () => {
    await expect(
      client.call("POST", "/api/skills", { name: "blank-words", description: "   ", body: "Body." }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      client.call("POST", "/api/skills", { name: "blank-body", description: "A skill.", body: " \n  " }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("are refused when the library has no such skill", async () => {
    const agent = await client.createAgent({ start: false });
    await expect(
      client.call("POST", `/api/agents/${agent.id}/skills`, { name: "does-not-exist" }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("duplicating an agent with connectors and skills", () => {
  it("gives the copy its own set, including secret values", async () => {
    const original = await client.createAgent({ name: "equipped", start: false });
    await client.call("POST", `/api/agents/${original.id}/connectors`, {
      connectorId: notion.id,
      secrets: { Authorization: "Bearer original" },
    });
    await client.call("POST", `/api/agents/${original.id}/skills`, { name: "code-review" });
    const copy = await client.call<AgentView>("POST", `/api/agents/${original.id}/duplicate`);

    const [seenByCopy] = await connectorsSeenBy(copy.id);
    expect(await keyAddedFor(copy.id, seenByCopy, "Authorization")).toBe("Bearer original");
    expect(await skillsSeenBy(copy.id)).toBe(withFileSkills("code-review"));

    // Taking the connector from the original leaves the copy's untouched.
    await client.call("DELETE", `/api/agents/${original.id}/connectors/notion`);
    await restart(copy.id);
    expect(await connectorsSeenBy(copy.id)).toHaveLength(1);
  });
});
