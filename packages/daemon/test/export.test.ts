import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, type AgentExport } from "@catervas/core";
import type { AgentView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let original: AgentView;
let exported: AgentExport;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  await client.call("POST", "/api/skills", {
    name: "code-review",
    description: "How to review a change.",
    body: "Read the whole change first.",
  });
  const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Exports" });
  original = await client.createAgent({ name: "billing", approvals: "auto-read", groupId: group.id, start: false });
  await client.call("POST", `/api/agents/${original.id}/model-center/keys`, { key: "sk-proj-never-in-the-file-HUNT" });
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
    const review = exported.skills.find((skill) => skill.name === "code-review");
    expect(review!.files["SKILL.md"]).toContain("Read the whole change first.");
    // The four skills every agent is given for attached files are left out while they are as the catalogue has them.
    expect(exported.skills.map((skill) => skill.name)).toEqual(["code-review"]);
  });

  it("never contains a key", () => {
    expect(JSON.stringify(exported)).not.toContain("never-in-the-file");
  });
});

describe("making an agent from a file", () => {
  it("makes the same setup again under a free name", async () => {
    const copy = await client.call<AgentView>("POST", "/api/agents/import", exported);
    expect(copy.name).toBe("billing-2");
    expect(copy.approvals).toBe("auto-read");
    expect([...copy.skills].sort()).toEqual(["code-review", "docx", "pdf", "pptx", "xlsx"]);
    expect(
      fs.readFileSync(
        path.join(agentPaths(copy.id, home).skills, "code-review", "SKILL.md"),
        "utf8",
      ),
    ).toContain("Read the whole change first.");

    await client.call("POST", `/api/agents/${copy.id}/start`);
    const session = await client.newSession(copy.id);
    expect(await client.ask(copy.id, session.id, "skills")).toBe("code-review,docx,pdf,pptx,xlsx");
    expect(await client.ask(copy.id, session.id, "model")).toBe("large");
  });

  it("takes a file from an older Catervas, and leaves its connectors out", async () => {
    const older = { ...exported, name: "older", connectors: [{ kind: "http", name: "notion", url: "https://mcp.notion.com/mcp", signIn: true }] };
    const copy = await client.call<AgentView>("POST", "/api/agents/import", older);
    expect(copy.name).toBe("older");
    await client.call("POST", `/api/agents/${copy.id}/start`);
    const session = await client.newSession(copy.id);
    const seen = JSON.parse(await client.ask(copy.id, session.id, "connectors")) as { name: string }[];
    expect(seen.map((server) => server.name)).toEqual(["catervas-jobs"]);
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
