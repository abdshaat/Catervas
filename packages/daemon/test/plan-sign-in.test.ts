import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelCenterView } from "@catervas/core";
import type { GroupView, HarnessView } from "../src/index.js";
import { boot, sleep, tempHome, type Client } from "./helpers.js";

/**
 * The start page connects a new agent to the person's own plan with one press: the workspace's agent is made without
 * a start, and the installed Claude Code or Codex runs the sign-in. Stand-ins play both programs.
 */
let home: string;
let client: Client;
const originalPath = process.env.PATH;
const TOKEN = `sk-ant-oat01-${"plan".repeat(20)}`;

const CLAUDE = `#!${process.execPath}
const { execFileSync } = require("node:child_process"), http = require("node:http"), fs = require("node:fs");
const old = __dirname + "/old";
if (process.argv[2] === "--version") { console.log((fs.existsSync(old) ? "2.0.1" : "2.1.354") + " (Claude Code)"); process.exit(0); }
if (process.argv[2] === "auth") process.exit(0);
if (process.argv[2] === "update") { fs.rmSync(old); process.exit(0); }
const server = http.createServer((q, a) => { a.end(); console.log("${TOKEN}"); setTimeout(() => process.exit(0), 50); });
server.listen(0, "127.0.0.1", () => execFileSync(process.env.BROWSER, ["https://claude.com/cai/oauth/authorize?redirect_uri=" + encodeURIComponent("http://127.0.0.1:" + server.address().port + "/callback")]));
`;
const jwt = (body: object) => `x.${Buffer.from(JSON.stringify(body)).toString("base64url")}.x`;
const CODEX = `#!${process.execPath}
const http = require("node:http"), fs = require("node:fs");
if (process.argv[2] === "--version") { console.log("codex-cli 0.177.4"); process.exit(0); }
if (process.argv[3] === "status") process.exit(1);
const server = http.createServer((q, a) => { a.end(); fs.writeFileSync(process.env.CODEX_HOME + "/auth.json", ${JSON.stringify(
  JSON.stringify({ tokens: { access_token: jwt({ exp: 4_000_000_000 }), refresh_token: "r", id_token: jwt({ email: "ada@example.com" }), account_id: "one" } }),
)}); process.exit(0); });
server.listen(0, "127.0.0.1", () => console.error("https://auth.openai.com/oauth/authorize?redirect_uri=" + encodeURIComponent("http://127.0.0.1:" + server.address().port + "/auth/callback") + " \\n"));
`;

beforeAll(async () => {
  home = tempHome();
  const bin = path.join(home, "host-bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "claude"), CLAUDE, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "codex"), CODEX, { mode: 0o755 });
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  client = await boot(home);
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  process.env.PATH = originalPath;
  fs.rmSync(home, { recursive: true, force: true });
});

const center = (agentId: string) => client.call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`);
async function page(agentId: string): Promise<string> {
  for (let tries = 0; tries < 200; tries++) {
    const { signingIn } = await center(agentId);
    if (signingIn?.page) return signingIn.page;
    await sleep(50);
  }
  throw new Error("No sign-in page came.");
}
const approve = (address: string) => http.get(new URL(address).searchParams.get("redirect_uri")!, (answer) => answer.resume());

let groups = 0;
async function agentOn(program: string): Promise<string> {
  const group = await client.call<GroupView>("POST", "/api/groups", { name: `Bakery ${++groups}`, firstAgent: true, agentHarness: program, startAgent: false });
  return group.members[0]!;
}

describe("connecting a new agent to the person's plan", () => {
  it("makes the agent without a start, signs in to Claude in the browser, and keeps the plan for that agent", async () => {
    const agentId = await agentOn("claude-code");
    expect((await client.agent(agentId)).state).toBe("stopped");
    const signIn = client.call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/claude`, {});
    const address = await page(agentId);
    expect((await center(agentId)).signingIn).toMatchObject({ kind: "claude", page: address });
    await expect(client.call("POST", `/api/agents/${agentId}/model-center/claude`, {})).rejects.toMatchObject({ status: 409 });
    approve(address);
    const view = await signIn;
    expect(view.sources).toMatchObject([{ kind: "claude", end: TOKEN.slice(-4) }]);
    expect(view.agent.sourceId).toBe(view.sources[0]!.id);
    expect(view.signingIn).toBeNull();
    expect(JSON.stringify(view)).not.toContain(TOKEN);
  });

  it("signs in to ChatGPT in the browser without a code", async () => {
    const agentId = await agentOn("codex");
    const signIn = client.call<ModelCenterView>("POST", `/api/agents/${agentId}/model-center/chatgpt`, { way: "browser" });
    const address = await page(agentId);
    expect((await center(agentId)).signingIn?.code).toBeUndefined();
    approve(address);
    expect((await signIn).sources).toMatchObject([{ kind: "chatgpt" }]);
    await expect(client.call("POST", `/api/agents/${agentId}/model-center/claude`, {})).rejects.toMatchObject({ status: 400 });
  });

  it("stops a sign-in that the person no longer wants, and can begin again", async () => {
    const agentId = await agentOn("claude-code");
    const signIn = client.call("POST", `/api/agents/${agentId}/model-center/claude`, {}).then(
      () => "signed in",
      (error: Error) => error.message,
    );
    await page(agentId);
    await client.call("POST", `/api/agents/${agentId}/model-center/sign-in/stop`);
    expect(await signIn).toBe("The sign-in was stopped.");
    // The stop answers once the old sign-in is over, so the next one can begin at once, and be stopped at once too.
    expect((await center(agentId)).signingIn).toBeNull();
    const next = client.call("POST", `/api/agents/${agentId}/model-center/claude`, {}).then(
      () => "signed in",
      (error: Error) => error.message,
    );
    await sleep(5);
    await client.call("POST", `/api/agents/${agentId}/model-center/sign-in/stop`);
    expect(await next).toBe("The sign-in was stopped.");
    await expect(client.call("POST", `/api/agents/${agentId}/model-center/sign-in/code`, { code: "abcd#efgh" })).rejects.toMatchObject({ status: 409 });
    await expect(client.call("POST", `/api/agents/${agentId}/model-center/sign-in/code`, { code: "ab\u0003cd" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("the programs on this computer", () => {
  it("says which one the person is signed in to, and nothing about whose account it is", async () => {
    expect(await client.call("GET", "/api/harnesses/signed-in")).toEqual({ "claude-code": true, codex: false });
  });

  it("brings one that is too old for Catervas up to date with its own command", async () => {
    fs.writeFileSync(path.join(home, "host-bin", "old"), "");
    const claude = (list: HarnessView[]) => list.find((each) => each.id === "claude-code")!;
    expect(claude(await client.call("GET", "/api/harnesses?refresh=true"))).toMatchObject({ installed: true, version: "2.0.1", update: "claude update" });
    expect(await client.call("POST", "/api/harnesses/claude-code/install")).toMatchObject({ version: "2.1.354" });
    expect(claude(await client.call("GET", "/api/harnesses"))).not.toHaveProperty("update");
  });
});
