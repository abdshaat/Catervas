import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import type { HarnessFileView } from "../src/index.js";
import { DEFAULT_INSTRUCTIONS_PATH } from "../src/manager.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * What the pages of an agent show of its program's own files (user test of 29 December 2026): the permissions that
 * the person gave for good (F128), the services that the agent connected (F131), and the text that Catervas put in its
 * instructions apart from the person's own (F44). The agent here is on Claude Code and never started.
 */
let home: string;
let client: Client;
const originalPath = process.env.PATH;

const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};

beforeAll(async () => {
  home = tempHome();
  const bin = path.join(home, "host-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "claude"), '#!/bin/sh\necho "2.1.354 (Claude Code)"\n', { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  process.env.PATH = originalPath;
  fs.rmSync(home, { recursive: true, force: true });
});

const make = async () => {
  const agent = await client.createAgent({ harness: { id: "claude-code" }, start: false });
  return { url: `/api/agents/${agent.id}`, paths: agentPaths(agent.id, home) };
};

describe("the permissions that an agent keeps", () => {
  it("are shown, and each can be taken away without touching the rest of the file", async () => {
    const { url, paths } = await make();
    expect(await client.call("GET", `${url}/allowed`)).toEqual([]);
    const file = path.join(paths.workspace, ".claude", "settings.local.json");
    write(file, { permissions: { allow: ["Bash(npm test:*)", "WebSearch"], deny: ["Read(.env)"] }, own: true });
    expect(await client.call("GET", `${url}/allowed`)).toEqual(["Bash(npm test:*)", "WebSearch"]);
    expect(await client.call("POST", `${url}/allowed/remove`, { rule: "Bash(npm test:*)" })).toEqual(["WebSearch"]);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ permissions: { allow: ["WebSearch"], deny: ["Read(.env)"] }, own: true });
    await expect(client.call("POST", `${url}/allowed/remove`, { rule: "Bash(rm:*)" })).rejects.toMatchObject({ status: 404 });
  });

  it("are never read or changed through a link that leads out of the agent's own folder", async () => {
    const { url, paths } = await make();
    const outside = path.join(home, "outside");
    write(path.join(outside, "settings.local.json"), { permissions: { allow: ["Bash(ls)"] } });
    fs.mkdirSync(paths.workspace, { recursive: true });
    fs.symlinkSync(outside, path.join(paths.workspace, ".claude"));
    expect(await client.call("GET", `${url}/allowed`)).toEqual([]);
    await expect(client.call("POST", `${url}/allowed/remove`, { rule: "Bash(ls)" })).rejects.toMatchObject({ status: 404 });
    expect(JSON.parse(fs.readFileSync(path.join(outside, "settings.local.json"), "utf8")).permissions.allow).toEqual(["Bash(ls)"]);
  });
});

describe("the services that an agent connected", () => {
  it("are shown by name and place, without any key", async () => {
    const { url, paths } = await make();
    expect(await client.call("GET", `${url}/services`)).toEqual([]);
    write(path.join(paths.home, ".claude", ".claude.json"), { mcpServers: { grep: { type: "http", url: "https://mcp.grep.app/?key=secret" } } });
    write(path.join(paths.workspace, ".mcp.json"), { mcpServers: { tool: { command: "npx", args: ["secret"] } } });
    expect(await client.call("GET", `${url}/services`)).toEqual([{ name: "grep", at: "mcp.grep.app" }, { name: "tool", at: null }]);
  });
});

describe("the instructions of a new agent", () => {
  const instructions = async (url: string) => (await client.call<HarnessFileView[]>("GET", `${url}/files`)).find((file) => file.id === "instructions")!;
  it("name the text of Catervas in them, as long as nobody changed it", async () => {
    const { url } = await make();
    const catervas = fs.readFileSync(DEFAULT_INSTRUCTIONS_PATH, "utf8");
    expect((await instructions(url)).builtIn).toBe(catervas);
    await client.call("PUT", `${url}/files/instructions`, { content: `You bake.\n\n${catervas}` });
    expect((await instructions(url)).builtIn).toBe(catervas);
    await client.call("PUT", `${url}/files/instructions`, { content: catervas.replace("the", "a") });
    expect((await instructions(url)).builtIn).toBeUndefined();
  });
});
