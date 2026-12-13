import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { StandInBox } from "./stand-in-box.js";

// The owner's rule of 2026-11-21: every test on the cloud runs on the cheapest model at the lowest effort. A test
// copy sets AGENT_MODEL and AGENT_EFFORT, as the tests' deployment does, so that nobody has to remember it.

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

describe("the deployment's model and effort", () => {
  it("starts every Cato agent on the full name of the deployment's model", async () => {
    const group = (await call("POST", "/api/groups", { name: "Cheapest" })).body.id as string;
    const made = await call("POST", "/api/agents", { name: "Hal", harness: { id: "goose" }, groupId: group });
    expect(made.status).toBe(201);
    expect((await call("POST", `/api/agents/${made.body.id}/start`)).status).toBeLessThan(300);
    const started = boxOf(made.body.id).starts.at(-1)!.env;
    // Since 12 December 2026 the cloud runs Cato (Goose) only. Goose takes the model's full name, and has no effort
    // setting of its own, so AGENT_EFFORT reaches only Claude Code agents, which the cloud no longer makes.
    expect(started.GOOSE_MODEL).toBe("claude-haiku-5-5");
    expect(started.ANTHROPIC_MODEL).toBeUndefined();
  });
});
