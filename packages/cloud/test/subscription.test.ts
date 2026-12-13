import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { SUBSCRIPTION_WORDS } from "../src/agent-object.js";
import { makeOldClaudeCodeAgent } from "./old-agent.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

/**
 * An agent on a person's own Claude subscription, signed in to Claude Code inside the agent's container. Since
 * 12 December 2026 the cloud holds Cato agents only (owner), so this sign-in is offered to nobody, and an old Claude
 * Code agent on it moves to Cato on the workspace's model access. Until then five tests here covered the sign-in
 * itself: choosing it, keeping it out of saves, a sign-in not finished, who may choose it, and going back to the key.
 */

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function until<T>(check: () => Promise<T> | T, ms = 8_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;

let made = 0;
async function agent() {
  const group = await call("ada", "POST", "/api/groups", { name: `Subscription ${++made}` });
  const created = await call("ada", "POST", "/api/agents", { name: "Sol", harness: { id: "goose" }, groupId: group.body.id });
  expect(created.status).toBe(201);
  return { id: created.body.id as string, groupId: group.body.id as string };
}

const view = async (id: string) => (await call("ada", "GET", `/api/agents/${id}`)).body;

afterEach(() => {
  agentSettings.subscriptions = true;
});

describe("an agent on a person's own Claude subscription", () => {
  it("is offered to nobody, even where the deployment would allow it, with words that point to the workspace's model key", async () => {
    const { id } = await agent();
    expect(agentSettings.subscriptions).toBe(true);
    expect((await view(id)).modelAccount.subscriptionsOffered).toBe(false);
    const refused = await call("ada", "PUT", `/api/agents/${id}/model-account`, { uses: "subscription" });
    expect(refused).toMatchObject({ status: 403, body: { error: SUBSCRIPTION_WORDS.notOffered } });
    // The workspace's key stays a choice.
    expect((await call("ada", "PUT", `/api/agents/${id}/model-account`, { uses: "workspace-key" })).status).toBe(200);
  });

  it("moves an old Claude Code agent on a person's subscription to Cato at its next start, on the workspace's model key", async () => {
    const { id } = await agent();
    await makeOldClaudeCodeAgent(id, (object) => object.kv("agent.model-account", { uses: "subscription", personId: "ada", name: "Ada", since: 1 }));
    const before = await view(id);
    expect(before.harness.id).toBe("claude-code");
    expect(before.modelAccount.uses).toBe("subscription");

    expect((await call("ada", "POST", `/api/agents/${id}/start`)).status).toBeLessThan(300);
    const after = await view(id);
    expect(after.harness.id).toBe("goose");
    expect(after.modelAccount.uses).toBe("workspace-key");
    expect(boxOf(id).launches.at(-1)!.launch.command).toBe("/usr/local/bin/goose-acp");
    const started = boxOf(id).starts.at(-1)!.env;
    expect(started.GOOSE_PROVIDER).toBe("anthropic");
    expect(started.ANTHROPIC_API_KEY).toBe("stand-in");
  });
});
