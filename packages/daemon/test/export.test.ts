import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, type AgentExport } from "@catervas/core";
import type { AgentView, LibraryConnector } from "../src/index.js";
import { Client, boot, givenToRunner, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let original: AgentView;
let exported: AgentExport;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  const database = await client.call<LibraryConnector>("POST", "/api/connectors", {
    kind: "stdio",
    name: "database",
    command: "db-mcp",
    env: { DB_HOST: "staging.internal" },
    secrets: ["DB_PASSWORD"],
  });
  await client.call("POST", "/api/skills", {
    name: "code-review",
    description: "How to review a change.",
    body: "Read the whole change first.",
  });
  original = await client.createAgent({ name: "billing", approvals: "auto-read", start: false });
  await client.call("POST", `/api/agents/${original.id}/connectors`, {
    connectorId: database.id,
    secrets: { DB_PASSWORD: "hunter2" },
  });
  await client.call("POST", `/api/agents/${original.id}/skills`, { name: "code-review" });
  await client.call("PATCH", `/api/agents/${original.id}`, { settings: { model: "large" } });
  exported = await client.call("GET", `/api/agents/${original.id}/export`);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("writing an agent out as a file", () => {
  it("describes the agent completely, including the text of its skills", () => {
    expect(exported).toMatchObject({
      format: "catervas-agent",
      version: 1,
      name: "billing",
      harness: { id: "fake" },
      approvals: "auto-read",
      settings: { model: "large" },
    });
    expect(exported.connectors).toMatchObject([{ name: "database", secrets: ["DB_PASSWORD"] }]);
    const review = exported.skills.find((skill) => skill.name === "code-review");
    expect(review!.files["SKILL.md"]).toContain("Read the whole change first.");
    // The four skills every agent is given for attached files are left out while they are as the catalogue has them.
    expect(exported.skills.map((skill) => skill.name)).toEqual(["code-review"]);
  });

  it("never contains a key", () => {
    expect(JSON.stringify(exported)).not.toContain("hunter2");
  });
});

describe("making an agent from a file", () => {
  it("makes the same setup again under a free name, without the keys", async () => {
    const copy = await client.call<AgentView>("POST", "/api/agents/import", exported);
    expect(copy.name).toBe("billing-2");
    expect(copy.approvals).toBe("auto-read");
    expect([...copy.skills].sort()).toEqual(["code-review", "docx", "pdf", "pptx", "xlsx"]);
    expect(copy.connectors[0]).toMatchObject({ name: "database", missing: ["DB_PASSWORD"] });
    expect(
      fs.readFileSync(
        path.join(agentPaths(copy.id, home).skills, "code-review", "SKILL.md"),
        "utf8",
      ),
    ).toContain("Read the whole change first.");

    // Once it is given its key, the connector is complete and the agent receives it.
    const withKey = await client.call<AgentView>(
      "PUT",
      `/api/agents/${copy.id}/connectors/database/keys`,
      { secrets: { DB_PASSWORD: "a-new-password" } },
    );
    expect(withKey.connectors[0]!.missing).toEqual([]);
    await client.call("POST", `/api/agents/${copy.id}/start`);
    const session = await client.newSession(copy.id);
    expect(givenToRunner(client, copy.id)[0]!.env).toContainEqual({ name: "DB_PASSWORD", value: "a-new-password" });
    expect(await client.ask(copy.id, session.id, "skills")).toBe("code-review,docx,pdf,pptx,xlsx");
    expect(await client.ask(copy.id, session.id, "model")).toBe("large");
  });

  it("refuses a file whose skill reaches outside its own folder", async () => {
    const hostile = {
      ...exported,
      skills: [{ name: "code-review", files: { "../../../escaped.txt": "x" } }],
    };
    await expect(client.call("POST", "/api/agents/import", hostile)).rejects.toMatchObject({
      status: 400,
    });
    expect(fs.existsSync(path.join(home, "agents", "escaped.txt"))).toBe(false);
  });

  it("refuses something that is not an exported agent", async () => {
    await expect(client.call("POST", "/api/agents/import", { hello: "world" })).rejects.toMatchObject({
      status: 400,
    });
  });
});
