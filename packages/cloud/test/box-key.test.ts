import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { BOX_KEY_ENV } from "../src/agent-box.js";
import { StandInBox } from "./stand-in-box.js";

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;
const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;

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

// Gap 12 of the cloud audit: the program that holds each agent's container took commands from anyone who reached
// its port, with no key, so another agent's container that could reach it could run anything there.
describe("the key of the program that holds an agent's container", () => {
  it("is new at each start, carried by every call of the object, and missing from a call that does not come from it", async () => {
    const group = await call("ada", "POST", "/api/groups", { name: "Box key" });
    const made = await call("ada", "POST", "/api/agents", { name: "Kit", harness: { id: "goose" }, groupId: group.body.id });
    const id = made.body.id as string;
    const session = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${session}/prompt`, { text: "hello" })).status).toBe(202);
    const box = boxOf(id);
    await until(() => box.running && box.starts.length > 0);
    const first = box.starts.at(-1)!.env[BOX_KEY_ENV]!;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    // The object's own calls carry it, so the agent answers and none of its calls is refused.
    await until(async () => ((await call("ada", "GET", `/api/agents/${id}/events?session=${session}&limit=2000`)).body as unknown[]).length > 2);
    expect(box.refusedForKey).toBe(0);
    // The object keeps the key, so that it can command the same container after it restarts itself.
    const kept = await runInDurableObject(env.AGENTS.get(env.AGENTS.idFromName(id)), (_, state) => state.storage.kv.get<string>("agent.box-key"));
    expect(kept).toBe(first);
    // A call without the key, as from another container, is refused.
    box.useKey(null);
    expect((await box.call("/ports")).status).toBe(403);
    expect((await box.call("/health")).status).not.toBe(403);
    box.useKey(first);
    // A new start gets a new key.
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBeLessThan(300);
    await until(() => !box.running);
    expect((await call("ada", "POST", `/api/agents/${id}/start`)).status).toBeLessThan(300);
    await until(() => box.running && box.starts.length > 1);
    expect(box.starts.at(-1)!.env[BOX_KEY_ENV]).not.toBe(first);
  });
});
