import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentSpec, ModelCenterView } from "@catervas/core";
import type { AgentView, GroupView, HarnessAccount } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

// Every model access is the workspace's (owner, 13 December 2026): an agent has no key, saved account or sign-in of
// its own, and thinks only with its workspace's Model center. These tests hold that rule, and the move of the old
// keys of an agent into its workspace's Model center when Catervas starts.

let home: string;
let client: Client;
const ensureHelper = async (catervasHome: string) => path.join(catervasHome, "bridges", "stand-in", "program");

const ask = async (agentId: string, text: string) => client.ask(agentId, (await client.newSession(agentId)).id, text);
const center = (groupId: string) => client.call<ModelCenterView>("GET", `/api/groups/${groupId}/model-center`);
const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });

/** The parts of the daemon the tests reach into to give an agent an account of its own, as before 13 December 2026. */
interface Inside {
  vault: { set(name: string, value: string): void; get(name: string): string | undefined; has(name: string): boolean };
  store: { saveHarnessAccount(account: HarnessAccount): void; getAgent(id: string): { spec: AgentSpec } | undefined; updateSpec(spec: AgentSpec): void };
}
const inside = () => client.daemon.manager as unknown as Inside;

/** Catervas starts again on the same data, as after the owner pulls a new version. */
async function restartCatervas(): Promise<void> {
  await client.daemon.close();
  client = await boot(home, undefined, { ensureHelper });
}

beforeAll(async () => {
  home = tempHome();
  client = await boot(home, undefined, { ensureHelper });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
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
    await client.call("POST", `/api/groups/${group.id}/model-center/keys`, { key: "sk-proj-workspace-openai-WKEY" });
    const agent = await client.createAgent({ groupId: group.id, start: false });
    // A key planted as an agent's own key was kept, after Catervas's start, so that the move at the start misses it.
    inside().vault.set(`agent/${agent.id}/harness-key`, "its-own-leftover-key");
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
    expect(await ask(agent.id, "env FAKE_OPENAI_KEY")).toMatch(/^sk-catervas-standin-[0-9a-f]+$/);
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("openai");
  });
});

describe("the move of old keys into the workspace's Model center", () => {
  it("moves an agent's own key and a saved account it used into its workspace's Model center when Catervas starts", async () => {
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

    const view = await center(group.id);
    expect(view.sources.map((source) => [source.kind, source.end])).toEqual([
      ["anthropic", "OWNA"],
      ["openrouter", "SAVD"],
    ]);
    expect(inside().vault.has(`agent/${own.id}/harness-key`)).toBe(false);
    expect(inside().store.getAgent(saved.id)!.spec.harnessAccount).toBeNull();
    // Both agents now think with the Model center, and neither holds a real key.
    await client.call("POST", `/api/agents/${own.id}/start`);
    expect(await ask(own.id, "env FAKE_API_KEY")).toBe("(unset)");
    expect(await ask(own.id, "env FAKE_ANTHROPIC_KEY")).toMatch(/^sk-ant-api03-catervas-standin-/);
  });

  it("saves a key once when several agents held the same one, and leaves a key of an unknown kind where it was", async () => {
    const group = await newGroup("Twice");
    const one = await client.createAgent({ groupId: group.id, start: false });
    const two = await client.createAgent({ groupId: group.id, start: false });
    const odd = await client.createAgent({ groupId: group.id, start: false });
    inside().vault.set(`agent/${one.id}/harness-key`, "xai-the-same-key-SAME");
    inside().vault.set(`agent/${two.id}/harness-key`, "xai-the-same-key-SAME");
    inside().vault.set(`agent/${odd.id}/harness-key`, "a-key-of-no-known-kind");

    await restartCatervas();

    expect((await center(group.id)).sources.map((source) => source.end)).toEqual(["SAME"]);
    expect(inside().vault.has(`agent/${one.id}/harness-key`)).toBe(false);
    expect(inside().vault.has(`agent/${two.id}/harness-key`)).toBe(false);
    // Kept, so that nothing is lost, but never used.
    expect(inside().vault.get(`agent/${odd.id}/harness-key`)).toBe("a-key-of-no-known-kind");
  });

  it("still knows which key a running agent uses after Catervas starts again", async () => {
    const group = await newGroup("Kept running");
    await client.call("POST", `/api/groups/${group.id}/model-center/keys`, { key: "sk-proj-kept-running-openai-KEPT" });
    const agent = await client.createAgent({ groupId: group.id });
    const source = (await center(group.id)).sources[0]!.id;
    expect((await center(group.id)).agents).toMatchObject([{ id: agent.id, sourceId: source, why: null }]);
    await restartCatervas();
    // The agent's runner kept going, and the Model center still names its key, so the chat does not ask for a model.
    expect((await client.agent(agent.id)).state).toBe("running");
    expect((await center(group.id)).agents).toMatchObject([{ id: agent.id, sourceId: source, why: null }]);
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
});
