import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentSpec, ModelCenterView } from "@catervas/core";
import type { AgentView, GroupView, HarnessAccount } from "../src/index.js";
import { fakeAgentPath } from "@catervas/adapters";
import { Client, boot, tempHome } from "./helpers.js";

// An agent has no key, saved account or sign-in outside the Model center, and since 20 December 2026 (owner) each
// agent has a Model center of its own. These tests hold that rule, the move of an agent's old keys into its own
// Model center when Catervas starts, and the one-time split of a workspace's shared Model center among its agents.

let home: string;
let client: Client;
const ensureHelper = async (catervasHome: string) => path.join(catervasHome, "bridges", "stand-in", "program");

const ask = async (agentId: string, text: string) => client.ask(agentId, (await client.newSession(agentId)).id, text);
const center = (agentId: string) => client.call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`);
const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });

/** The parts of the daemon the tests reach into to give an agent an account of its own, as before 13 December 2026. */
interface Inside {
  vault: { set(name: string, value: string): void; get(name: string): string | undefined; has(name: string): boolean };
  store: {
    saveHarnessAccount(account: HarnessAccount): void;
    getAgent(id: string): { spec: AgentSpec } | undefined;
    updateSpec(spec: AgentSpec): void;
    setHostSetting(key: string, value: string): void;
    hostSetting(key: string): string | null;
  };
}
const inside = () => client.daemon.manager as unknown as Inside;

/** Catervas starts again on the same data, as after the owner pulls a new version. */
async function restartCatervas(): Promise<void> {
  await client.daemon.close();
  client = await boot(home, undefined, { ensureHelper });
}

const originalPath = process.env.PATH;

beforeAll(async () => {
  home = tempHome();
  // Two more programs, added with manifests, for the split of a shared Model center: one that takes only what Claude
  // Code takes (an Anthropic key and a Claude subscription), and one that also takes a ChatGPT plan, as Cato does.
  const bin = path.join(home, "host-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "kinds-harness"),
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "kinds-harness 1.0.0"; exit 0; fi\nexec "${process.execPath}" "${fakeAgentPath}"\n`,
    { mode: 0o755 },
  );
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  fs.mkdirSync(path.join(home, "manifests"), { recursive: true });
  const manifest = (id: string, displayName: string, modelKinds: object, more: object = {}) =>
    fs.writeFileSync(
      path.join(home, "manifests", `${id}.json`),
      JSON.stringify({ id, displayName, binaries: ["kinds-harness"], launch: { kind: "binary", args: ["acp"] }, modelKinds, ...more }),
    );
  manifest("claude-like", "Claude-like", { anthropic: { env: "FAKE_ANTHROPIC_KEY" }, claude: { env: "FAKE_LONG_SIGN_IN" } });
  // Like Goose, it keeps the service in each conversation, so it needs a plan's sign-in file to open an old one.
  manifest("plan-like", "Plan-like", { anthropic: { env: "FAKE_ANTHROPIC_KEY" }, chatgpt: { signIn: "chatgpt" } }, { reopenOptions: { provider: "FAKE_PROVIDER" } });
  client = await boot(home, undefined, { ensureHelper });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  process.env.PATH = originalPath;
  fs.rmSync(home, { recursive: true, force: true });
});

describe("an agent's own model access", () => {
  it("has no place in the agent's view", async () => {
    const agent = await client.createAgent();
    expect((agent as AgentView & { account?: unknown }).account).toBeUndefined();
  });

  it("can no longer be given: the routes for a key, an account or a sign-in of the agent's own are gone", async () => {
    const agent = await client.createAgent({ start: false });
    for (const [method, route, body] of [
      ["PUT", `/api/agents/${agent.id}/harness/key`, { key: "its-own-key" }],
      ["POST", `/api/agents/${agent.id}/harness/sign-in`, { methodId: "account" }],
      ["DELETE", `/api/agents/${agent.id}/harness/sign-in/account`, undefined],
      ["POST", `/api/agents/${agent.id}/harness/openrouter`, {}],
      ["GET", "/api/harness-accounts", undefined],
      ["POST", "/api/harness-accounts", { harnessId: "fake", key: "a-saved-key" }],
      ["DELETE", "/api/harness-accounts/acct_1", undefined],
      ["GET", "/api/openrouter/callback?code=x&state=y", undefined],
    ] as const) {
      await expect(client.call(method, route, body), `${method} ${route}`).rejects.toMatchObject({ status: 404 });
    }
  });

  it("is refused when a new agent or a change names a saved account", async () => {
    await expect(client.call("POST", "/api/agents", { harness: { id: "fake" }, harnessAccountId: "acct_1" })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Model center"),
    });
    const agent = await client.createAgent({ start: false });
    await expect(client.call("PATCH", `/api/agents/${agent.id}`, { harnessAccountId: "acct_1" })).rejects.toMatchObject({ status: 400 });
    // Taking nothing away is no change, and is not refused.
    await client.call("PATCH", `/api/agents/${agent.id}`, { harnessAccountId: null });
  });

  it("is never used, even when an old key is still in the vault: the Model center's key is", async () => {
    const group = await newGroup("Leftover");
    const agent = await client.createAgent({ groupId: group.id, start: false });
    await client.call("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-proj-agent-openai-WKEY" });
    // A key planted as an agent's own key was kept, after Catervas's start, so that the move at the start misses it.
    inside().vault.set(`agent/${agent.id}/harness-key`, "its-own-leftover-key");
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toMatch(/^sk-catervas-standin-[0-9a-f]+$/);
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("openai");
  });
});

describe("the move of old keys into the agent's own Model center", () => {
  it("moves an agent's own key and a saved account it used into its own Model center when Catervas starts", async () => {
    const group = await newGroup("Move");
    const own = await client.createAgent({ groupId: group.id, start: false });
    const saved = await client.createAgent({ groupId: group.id, start: false });
    inside().vault.set(`agent/${own.id}/harness-key`, "sk-ant-api03-own-anthropic-OWNA");
    const account: HarnessAccount = { id: "acct_moved", harnessId: "fake", label: "Saved", createdAt: 1 };
    inside().store.saveHarnessAccount(account);
    inside().vault.set("account/acct_moved/key", "sk-or-v1-saved-openrouter-SAVD");
    const spec = inside().store.getAgent(saved.id)!.spec;
    inside().store.updateSpec({ ...spec, harnessAccount: { accountId: account.id } });

    await restartCatervas();

    expect((await center(own.id)).sources.map((source) => [source.kind, source.end])).toEqual([["anthropic", "OWNA"]]);
    expect((await center(saved.id)).sources.map((source) => [source.kind, source.end])).toEqual([["openrouter", "SAVD"]]);
    expect(inside().vault.has(`agent/${own.id}/harness-key`)).toBe(false);
    expect(inside().store.getAgent(saved.id)!.spec.harnessAccount).toBeNull();
    // Both agents now think with the Model center, and neither holds a real key.
    await client.call("POST", `/api/agents/${own.id}/start`);
    expect(await ask(own.id, "env FAKE_API_KEY")).toBe("(unset)");
    expect(await ask(own.id, "env FAKE_ANTHROPIC_KEY")).toMatch(/^sk-ant-api03-catervas-standin-/);
  });

  it("gives each agent that held a key its own copy, and leaves a key of an unknown kind where it was", async () => {
    const group = await newGroup("Twice");
    const one = await client.createAgent({ groupId: group.id, start: false });
    const two = await client.createAgent({ groupId: group.id, start: false });
    const odd = await client.createAgent({ groupId: group.id, start: false });
    inside().vault.set(`agent/${one.id}/harness-key`, "xai-the-same-key-SAME");
    inside().vault.set(`agent/${two.id}/harness-key`, "xai-the-same-key-SAME");
    inside().vault.set(`agent/${odd.id}/harness-key`, "a-key-of-no-known-kind");

    await restartCatervas();

    expect((await center(one.id)).sources.map((source) => source.end)).toEqual(["SAME"]);
    expect((await center(two.id)).sources.map((source) => source.end)).toEqual(["SAME"]);
    expect((await center(odd.id)).sources).toEqual([]);
    expect(inside().vault.has(`agent/${one.id}/harness-key`)).toBe(false);
    expect(inside().vault.has(`agent/${two.id}/harness-key`)).toBe(false);
    // Kept, so that nothing is lost, but never used.
    expect(inside().vault.get(`agent/${odd.id}/harness-key`)).toBe("a-key-of-no-known-kind");
  });

  it("still knows which key a running agent uses after Catervas starts again", async () => {
    const group = await newGroup("Kept running");
    const agent = await client.createAgent({ groupId: group.id, start: false });
    await client.call("POST", `/api/agents/${agent.id}/model-center/keys`, { key: "sk-proj-kept-running-openai-KEPT" });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    const source = (await center(agent.id)).sources[0]!.id;
    expect((await center(agent.id)).agent).toMatchObject({ id: agent.id, sourceId: source, why: null });
    await restartCatervas();
    // The agent's runner kept going, and the Model center still names its key, so the chat does not ask for a model.
    expect((await client.agent(agent.id)).state).toBe("running");
    expect((await center(agent.id)).agent).toMatchObject({ id: agent.id, sourceId: source, why: null });
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toMatch(/^sk-catervas-standin-/);
  });

  it("leaves the key of an agent in no workspace where it was, because there is no Model center to take it", async () => {
    const loose = await client.createAgent({ start: false });
    inside().vault.set(`agent/${loose.id}/harness-key`, "sk-ant-api03-loose-key-LOOS");
    await restartCatervas();
    expect(inside().vault.get(`agent/${loose.id}/harness-key`)).toBe("sk-ant-api03-loose-key-LOOS");
    await client.call("POST", `/api/agents/${loose.id}/start`);
    expect(await ask(loose.id, "env FAKE_API_KEY")).toBe("(unset)");
  });

describe("the split of a workspace's shared Model center, from before 20 December 2026", () => {
  /** A source as the shared Model center kept it. */
  const source = (id: string, kind: string, label: string) => ({ id, kind, label, end: null, addedAt: 1, limitedUntil: null, lastProblem: null });
  /** Write a shared Model center under the workspace's id, as an install of before 20 December 2026 kept it. */
  const plantShared = (groupId: string, sources: { id: string; kind: string; label: string; secret: string }[]) => {
    inside().store.setHostSetting(
      `model-center/${groupId}`,
      JSON.stringify({ sources: sources.map((each) => source(each.id, each.kind, each.label)), order: sources.map((each) => each.id), atLimit: "stop", continueAfterLimit: false }),
    );
    for (const each of sources) inside().vault.set(`model-center/${groupId}/${each.id}`, each.secret);
  };

  it("gives each agent the keys its program can use, a ChatGPT plan to one agent only, and runs once", async () => {
    const group = await newGroup("Split");
    const stand = await client.createAgent({ groupId: group.id, start: false });
    const claude = await client.createAgent({ groupId: group.id, harness: { id: "claude-like" }, start: false });
    const firstPlan = await client.createAgent({ groupId: group.id, harness: { id: "plan-like" }, start: false });
    const runsOnPlan = await client.createAgent({ groupId: group.id, harness: { id: "plan-like" }, start: false });
    const plan = JSON.stringify({ tokens: { access_token: "a", refresh_token: "r" } });
    plantShared(group.id, [
      { id: "msrc_split_ant", kind: "anthropic", label: "Team key", secret: "sk-ant-api03-split-anthropic-ANTH" },
      { id: "msrc_split_oai", kind: "openai", label: "OpenAI key", secret: "sk-proj-split-openai-OPEN" },
      { id: "msrc_split_plan", kind: "chatgpt", label: "Team plan", secret: plan },
    ]);
    // The second plan-taking agent ran on the plan when Catervas stopped, so the plan goes to it, not to the first.
    const run = path.join(home, "agents", runsOnPlan.id, "run");
    fs.mkdirSync(run, { recursive: true });
    fs.writeFileSync(path.join(run, "model-in-use.json"), JSON.stringify({ groupId: group.id, sourceId: "msrc_split_plan", kind: "chatgpt", label: "Team plan" }));

    await restartCatervas();

    const ids = async (agentId: string) => (await center(agentId)).sources.map((each) => each.id);
    expect(await ids(stand.id)).toEqual(["msrc_split_ant", "msrc_split_oai"]);
    expect(await ids(claude.id)).toEqual(["msrc_split_ant"]);
    expect(await ids(firstPlan.id)).toEqual(["msrc_split_ant"]);
    expect(await ids(runsOnPlan.id)).toEqual(["msrc_split_ant", "msrc_split_plan"]);
    // Each copy keeps its secret, the order and what the workspace did at a limit.
    expect(inside().vault.get(`model-center/${claude.id}/msrc_split_ant`)).toBe("sk-ant-api03-split-anthropic-ANTH");
    expect(inside().vault.get(`model-center/${runsOnPlan.id}/msrc_split_plan`)).toBe(plan);
    expect(await center(stand.id)).toMatchObject({ order: ["msrc_split_ant", "msrc_split_oai"], atLimit: "stop", continueAfterLimit: false });
    expect((await center(claude.id)).agent).toMatchObject({ program: "Claude-like", kinds: ["anthropic", "claude"] });
    // Every key went to some agent, so nothing stays under the workspace's id.
    expect(client.daemon.manager.modelCenter.read(group.id).sources).toEqual([]);
    expect(inside().vault.get(`model-center/${group.id}/msrc_split_ant`)).toBeUndefined();
    expect(inside().store.hostSetting(`model-center-split/${group.id}`)).not.toBeNull();
    // The other plan-taking agent keeps only a note of the plan, to open conversations that began on it, and no pass.
    expect(JSON.parse(inside().store.hostSetting(`model-center-reopen/${firstPlan.id}`) ?? "[]")).toHaveLength(1);
    expect(inside().store.hostSetting(`model-center-reopen/${runsOnPlan.id}`)).toBeNull();
    expect(inside().store.hostSetting(`model-center-reopen/${claude.id}`)).toBeNull();

    // A key a person removes from one agent afterwards does not come back at the next start.
    await client.call("DELETE", `/api/agents/${stand.id}/model-center/sources/msrc_split_oai`);
    await restartCatervas();
    expect(await ids(stand.id)).toEqual(["msrc_split_ant"]);
  });

  it("keeps a key that no agent's program can use under the workspace's id, unused", async () => {
    const group = await newGroup("Split leftover");
    const claude = await client.createAgent({ groupId: group.id, harness: { id: "claude-like" }, start: false });
    plantShared(group.id, [
      { id: "msrc_left_ant", kind: "anthropic", label: "Team key", secret: "sk-ant-api03-left-anthropic-ANTH" },
      { id: "msrc_left_oai", kind: "openai", label: "OpenAI key", secret: "sk-proj-left-openai-OPEN" },
    ]);

    await restartCatervas();

    expect((await center(claude.id)).sources.map((each) => each.id)).toEqual(["msrc_left_ant"]);
    expect(client.daemon.manager.modelCenter.read(group.id).sources.map((each) => each.id)).toEqual(["msrc_left_oai"]);
    expect(inside().vault.get(`model-center/${group.id}/msrc_left_oai`)).toBe("sk-proj-left-openai-OPEN");
    expect(inside().vault.get(`model-center/${group.id}/msrc_left_ant`)).toBeUndefined();
  });

  it("refuses a key of a kind that the agent's program cannot use, and names what it can use", async () => {
    const group = await newGroup("Claude-like refusal");
    const claude = await client.createAgent({ groupId: group.id, harness: { id: "claude-like" }, start: false });
    await expect(client.call("POST", `/api/agents/${claude.id}/model-center/keys`, { key: "sk-proj-refused-openai-NOPE" })).rejects.toMatchObject({
      status: 400,
      message: "Claude-like cannot use an OpenAI key. It can use an Anthropic key and a Claude subscription.",
    });
    expect((await center(claude.id)).sources).toEqual([]);
    expect((await client.call<ModelCenterView>("POST", `/api/agents/${claude.id}/model-center/keys`, { key: "sk-ant-oat01-taken-claude-plan-OKAY" })).sources.map((each) => each.kind)).toEqual(["claude"]);
  });
});
});
