import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { CATO_GUIDE_SKILL } from "../src/agent-object.js";
import { STAND_INS } from "../src/proxy.js";
import { MODEL_KEY_WORDS, modelKeyFrom, type WorkspaceObject } from "../src/workspace-object.js";
import { makeOldClaudeCodeAgent } from "./old-agent.js";
import { StandInBox } from "./stand-in-box.js";

// Cato in Catervas Cloud (Cato build 4, card kcard_062775fc1f): an agent on Goose is Cato, with the same name, the
// Catervas guide skill and the four sign-ins as on a person's own computer. The tests' deployment takes pasted Claude
// tokens and sets AGENT_MODEL "haiku" (wrangler.test.jsonc).

const worker = (exports as unknown as { default: Fetcher }).default;
const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: "ada", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

const API_KEY = "sk-ant-api03-a-made-up-api-key-for-the-cato-tests-0000000";
const TOKEN = "sk-ant-oat01-a-made-up-claude-token-for-the-cato-tests-0000";

let made = 0;
async function catoAgent(harness = "goose"): Promise<{ groupId: string; agentId: string }> {
  const groupId = (await call("POST", "/api/groups", { name: `Cato ${++made}` })).body.id as string;
  const created = await call("POST", "/api/agents", { name: "Cleo", harness: { id: harness }, groupId });
  expect(created.status).toBe(201);
  return { groupId, agentId: created.body.id as string };
}

describe("Cato in the cloud", () => {
  it("is the program Goose under the name Cato, built on Goose", async () => {
    const programs = (await call("GET", "/api/harnesses")).body as { id: string; name: string; description?: string }[];
    expect(programs.find((each) => each.id === "goose")).toMatchObject({ name: "Cato", description: "Catervas's own agent, built on Goose." });
  });

  it("gives a new workspace's first agent as Cato, with the Catervas guide in its skills folder and its name in its note", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Cato first", firstAgent: true })).body.id as string;
    const agents = (await call("GET", "/api/agents")).body as { id: string; name: string; harness: { id: string }; skills: string[]; group: { id: string } | null }[];
    const first = agents.find((agent) => agent.group?.id === groupId && agent.name === "Cato first-agent")!;
    expect(first.harness.id).toBe("goose");
    expect(first.skills).toContain(CATO_GUIDE_SKILL);
    expect((await call("POST", `/api/agents/${first.id}/start`)).status).toBeLessThan(300);
    const box = boxOf(first.id);
    // The box program copies each named skill from the image into Goose's skills folder (~/.agents/skills).
    expect(box.launches.at(-1)!.skills).toContain(CATO_GUIDE_SKILL);
    const note = box.disk.home.get(".goose/config/CATERVAS.md")!;
    expect(note).toContain("Your name is Cato.");
    expect(note).toContain('"Cato first-agent" is only the name of this agent in Catervas.');
  });

  it("owes exactly one default Cato to a workspace made with a first agent, and never adds one to the others", async () => {
    const made = (await call("POST", "/api/groups", { name: "Exactly one", firstAgent: true })).body.id as string;
    const bare = (await call("POST", "/api/groups", { name: "Exactly none" })).body.id as string;
    // Listing the workspaces again, as a retry or a reload does, makes no second agent.
    await Promise.all([call("GET", "/api/groups"), call("GET", "/api/groups"), call("GET", "/api/groups")]);
    const agents = (await call("GET", "/api/agents")).body as { harness: { id: string }; group: { id: string } | null }[];
    expect(agents.filter((agent) => agent.group?.id === made && agent.harness.id === "goose")).toHaveLength(1);
    expect(agents.filter((agent) => agent.group?.id === bare)).toHaveLength(0);
  });

  it("keeps the guide away once a person switches it off, and gives it to an old Claude Code agent only when it moves to Cato", async () => {
    const { agentId } = await catoAgent();
    expect((await call("DELETE", `/api/agents/${agentId}/skills/${CATO_GUIDE_SKILL}`)).status).toBeLessThan(300);
    expect((await call("POST", `/api/agents/${agentId}/start`)).status).toBeLessThan(300);
    expect(boxOf(agentId).launches.at(-1)!.skills ?? []).not.toContain(CATO_GUIDE_SKILL);
    expect((await call("GET", `/api/agents/${agentId}`)).body.skills).not.toContain(CATO_GUIDE_SKILL);

    // An agent made on Claude Code before 12 December 2026 has no guide until it starts again as Cato.
    const other = await catoAgent();
    await makeOldClaudeCodeAgent(other.agentId);
    expect((await call("GET", `/api/agents/${other.agentId}`)).body.skills).not.toContain(CATO_GUIDE_SKILL);
    expect((await call("POST", `/api/agents/${other.agentId}/start`)).status).toBeLessThan(300);
    expect(boxOf(other.agentId).launches.at(-1)!.skills ?? []).toContain(CATO_GUIDE_SKILL);
    expect(boxOf(other.agentId).disk.home.get(".goose/config/CATERVAS.md")).toContain("Your name is Cato.");
  });

  it("starts Cato on claude-acp with only a stand-in token when the workspace's key is a Claude token, and on anthropic with an API key", async () => {
    const { groupId, agentId } = await catoAgent();
    expect((await call("PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN })).status).toBe(200);
    expect((await call("POST", `/api/agents/${agentId}/start`)).status).toBeLessThan(300);
    const box = boxOf(agentId);
    const started = box.starts.at(-1)!.env;
    expect(started.GOOSE_PROVIDER).toBe("claude-acp");
    // The deployment's short model name, which claude-agent-acp takes as it is.
    expect(started.GOOSE_MODEL).toBe("haiku");
    expect(started.CLAUDE_CODE_OAUTH_TOKEN).toBe(STAND_INS.token);
    expect(started.CLAUDE_CONFIG_DIR).toBe("/home/agent/.claude");
    expect(started.CLAUDE_CODE_EXECUTABLE).toBe("/usr/local/bin/claude");
    expect(Object.keys(started)).not.toContain("ANTHROPIC_API_KEY");
    expect(JSON.stringify(box.starts)).not.toContain(TOKEN);
    expect(box.launches.at(-1)!.launch.command).toBe("/usr/local/bin/goose-acp");

    await call("POST", `/api/agents/${agentId}/stop`);
    expect((await call("PUT", `/api/groups/${groupId}/model-key`, { key: API_KEY })).status).toBe(200);
    expect((await call("POST", `/api/agents/${agentId}/start`)).status).toBeLessThan(300);
    const again = box.starts.at(-1)!.env;
    expect(again.GOOSE_PROVIDER).toBe("anthropic");
    expect(again.GOOSE_MODEL).toBe("claude-haiku-5-5");
    expect(Object.keys(again)).not.toContain("CLAUDE_CODE_OAUTH_TOKEN");
  });

  // Card kcard_f47c6ac7d5: Cato's note names the models it can give a helper, for the way in it starts on at this very
  // start (the way is settled before the note is written), and only for an Anthropic key, the one way proven.
  it("names the models for a helper in Cato's note on an Anthropic key, from the first start on, and none on a Claude token", async () => {
    const { groupId, agentId } = await catoAgent();
    expect((await call("PUT", `/api/groups/${groupId}/model-key`, { key: API_KEY })).status).toBe(200);
    expect((await call("POST", `/api/agents/${agentId}/start`)).status).toBeLessThan(300);
    const box = boxOf(agentId);
    const note = box.disk.home.get(".goose/config/CATERVAS.md")!;
    expect(note).toContain("## Helpers");
    expect(note).toMatch(/These models work: `claude-[a-z0-9-]+`/);
    expect(note).toContain("A helper keeps your effort.");

    await call("POST", `/api/agents/${agentId}/stop`);
    expect((await call("PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN })).status).toBe(200);
    expect((await call("POST", `/api/agents/${agentId}/start`)).status).toBeLessThan(300);
    const after = box.disk.home.get(".goose/config/CATERVAS.md")!;
    expect(after).toContain("A helper runs on your model.");
    expect(after).not.toContain("These models work");
  });

  it("refuses a Claude token in words that say so where the deployment takes no pasted tokens, and says it offers none", async () => {
    const { groupId } = await catoAgent();
    // The route: the Worker checks the key with the deployment's setting before anything is kept.
    const vars = env as unknown as Record<string, unknown>;
    const before = vars.CLAUDE_SUBSCRIPTION_TOKENS;
    vars.CLAUDE_SUBSCRIPTION_TOKENS = undefined;
    try {
      const refused = await call("PUT", `/api/groups/${groupId}/model-key`, { key: TOKEN });
      expect(refused.status).toBe(400);
      expect(refused.body.error).toBe(MODEL_KEY_WORDS.tokensOff);
    } finally {
      vars.CLAUDE_SUBSCRIPTION_TOKENS = before;
    }
    expect(() => modelKeyFrom(TOKEN, false)).toThrow(MODEL_KEY_WORDS.tokensOff);
    // The workspace's own object refuses it too, and tells the panel that it offers no token.
    await runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: WorkspaceObject) => {
      const self = instance as unknown as { env: Record<string, unknown> };
      self.env = { ...self.env, CLAUDE_SUBSCRIPTION_TOKENS: undefined };
      expect((await instance.modelKeyStatus()).tokensOffered).toBe(false);
      await expect(instance.saveModelKey(TOKEN, "ada")).rejects.toThrow(MODEL_KEY_WORDS.tokensOff);
      expect((await instance.modelKeyStatus()).saved).toBe(false);
      expect((await instance.saveModelKey(API_KEY, "ada")).kind).toBe("api-key");
    });
  });
});
