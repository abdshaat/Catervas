import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSpec, GroupSpec } from "@catervas/core";
import type { AgentView, GroupView } from "../src/index.js";
import { formerConnectionLines, formerConnections, nativeConnectionGuide } from "../src/former-connections.js";
import { Vault } from "../src/vault.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * Catervas's own connectors left on 25 December 2026 (owner): an agent connects services with its own program, which
 * keeps the sign-in in the agent's own folder. These tests check what each agent is told, and what an update does to
 * an agent that had connectors of Catervas.
 */

const http = (name: string, url: string, more: Record<string, unknown> = {}) => ({ kind: "http", name, url, headers: {}, secrets: [], signIn: true, ...more });
const files = { kind: "stdio", name: "files", command: "npx", args: ["files-mcp", "/data"], env: { FILES_MODE: "read" }, secrets: ["FILES_KEY"] };

describe("how an agent is told to connect a service", () => {
  it("is by the commands of its own program, with a new thread after the sign-in", () => {
    const claude = nativeConnectionGuide("claude-code", false).join("\n");
    expect(claude).toContain("claude mcp add --scope user --transport http NAME ADDRESS");
    expect(claude).toContain("claude mcp login --no-browser NAME");
    expect(claude).not.toContain("codex");
    const codex = nativeConnectionGuide("codex", false).join("\n");
    expect(codex).toContain("codex mcp add");
    expect(codex).not.toContain("claude mcp");
    const other = nativeConnectionGuide("toy", false).join("\n");
    expect(other).toContain("Read the help of your own program first");
    for (const guide of [claude, codex, other]) {
      expect(guide).toContain("Catervas has no connectors of its own.");
      expect(guide).toContain("in a new thread");
      expect(guide).toContain("never ask for a password or a key in the chat");
    }
  });

  it("keeps the sign-ins of Codex in the agent's own folder, where agents of two workspaces do not share them", () => {
    expect(nativeConnectionGuide("codex", false).join("\n")).toContain(`codex mcp add -c 'mcp_oauth_credentials_store="file"' NAME --url ADDRESS`);
  });

  it("says where the page after the sign-in opens", () => {
    expect(nativeConnectionGuide("claude-code", false).join("\n")).toContain("in a browser on this computer");
    expect(nativeConnectionGuide("claude-code", true).join("\n")).toContain("cannot open in the person's browser");
  });
});

describe("what an agent was connected to before", () => {
  const spec = { connectors: [http("notion", "https://mine.example.com/mcp"), files] } as unknown as AgentSpec;
  const group = { connectors: [http("notion", "https://shared.example.com/mcp"), http("calendar", "https://www.googleapis.com/calendar/v3", { google: { scopes: [], service: "calendar" } })] } as unknown as GroupSpec;

  it("is its own connections, then those of its workspace, each name once", () => {
    expect(formerConnections(spec, group)).toEqual([
      { name: "notion", where: "https://mine.example.com/mcp" },
      { name: "files", where: "npx files-mcp /data" },
      // Catervas answered this one itself, so there is no address to connect to.
      { name: "calendar", where: null },
    ]);
    expect(formerConnections({ connectors: [] } as unknown as AgentSpec, null)).toEqual([]);
  });

  it("is told with the address and without any key, and not at all when there was nothing", () => {
    const told = formerConnectionLines(formerConnections(spec, group)).join("\n");
    expect(told).toContain("- notion: `https://mine.example.com/mcp`");
    expect(told).toContain("- files: `npx files-mcp /data`");
    expect(told).toContain("- calendar: Catervas answered these itself");
    expect(told).not.toMatch(/FILES_KEY|FILES_MODE/);
    expect(formerConnectionLines([])).toEqual([]);
  });
});

describe("an update from a Catervas with connectors of its own", () => {
  let client: Client | null = null;
  let home = "";
  afterEach(async () => {
    await client?.destroyAll();
    await client?.daemon.close();
    client = null;
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** How many times this agent was started. */
  const starts = (id: string) => (client!.daemon.manager as unknown as { store: { getAgent(id: string): { epoch: number } } }).store.getAgent(id).epoch;
  const note = async (id: string) => client!.ask(id, (await client!.newSession(id)).id, "system-prompt");

  it("starts each running agent one time more, tells it what it had, and keeps what was saved", async () => {
    home = tempHome();
    client = await boot(home);
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "From before" });
    const had = await client.createAgent({ name: "had-some", groupId: group.id });
    const never = await client.createAgent({ name: "never-had" });
    const talk = await client.newSession(had.id);
    await client.ask(had.id, talk.id, "remember the blue door");
    await client.daemon.close();

    // The data as the earlier Catervas left it: a connector of the workspace, one of the agent, and a sign-in in the vault.
    const db = new Database(path.join(home, "catervas.db"));
    const add = (table: string, id: string, config: object) => {
      const { spec } = db.prepare(`SELECT spec FROM ${table} WHERE id = ?`).get(id) as { spec: string };
      db.prepare(`UPDATE ${table} SET spec = ? WHERE id = ?`).run(JSON.stringify({ ...JSON.parse(spec), connectors: [config] }), id);
    };
    add("groups", group.id, http("notion", "https://mcp.notion.com/mcp"));
    add("agents", had.id, files);
    db.prepare("DELETE FROM host_settings WHERE key = 'connectors-left'").run();
    db.close();
    const vault = () => new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    const saved = [`agent/${group.id}/connector/notion/oauth`, `agent/${had.id}/connector/files/secret/FILES_KEY`];
    const before = vault();
    for (const name of saved) before.set(name, `value of ${name}`);

    client = await boot(home);
    const first = starts(had.id);
    const other = starts(never.id);
    await vi.waitFor(() => expect(starts(had.id)).toBe(first + 1), { timeout: 10_000, interval: 50 });
    await client.waitForAgent(had.id, (view) => view.state === "running");
    const told = await note(had.id);
    expect(told).toContain("- notion: `https://mcp.notion.com/mcp`");
    expect(told).toContain("- files: `npx files-mcp /data`");
    expect(told).not.toContain("value of");
    // Its program is given Catervas's own tools only, and its conversation goes on.
    expect((await client.connectors(had.id)).map((each) => each.name)).toEqual(["catervas-workspace", "catervas-jobs", "catervas-agents"]);
    expect(await client.ask(had.id, talk.id, "recall")).toBe("the blue door");
    // The agent that had none starts again too, because it was told of a page for connectors that is gone.
    await vi.waitFor(() => expect(starts(never.id)).toBe(other + 1), { timeout: 10_000, interval: 50 });
    await client.waitForAgent(never.id, (view) => view.state === "running");
    const toldNever = await note(never.id);
    expect(toldNever).toContain("You connect to outside services yourself");
    expect(toldNever).not.toContain("They no longer work");
    for (const name of saved) expect(vault().get(name)).toBe(`value of ${name}`);

    // The next start of Catervas leaves both as they are.
    const after = [starts(had.id), starts(never.id)];
    await client.daemon.close();
    client = await boot(home);
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect([starts(had.id), starts(never.id)]).toEqual(after);

    // The saved sign-ins go with the agent and the workspace.
    await client.call<AgentView>("DELETE", `/api/agents/${had.id}`);
    expect(vault().has(saved[1]!)).toBe(false);
  }, 60_000);
});
