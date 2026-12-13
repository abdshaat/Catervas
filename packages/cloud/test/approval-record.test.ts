import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { StoredEvent } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";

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

// Gap 4 of the cloud audit: code in the container could send a made-up "Ada allowed this" over the runner's port,
// and Catervas kept it in the record that people read as an answer.
describe("who answered an approval", () => {
  it("is never taken from the container, only from a person's answer", async () => {
    const group = await call("ada", "POST", "/api/groups", { name: "Approval record" });
    const id = (await call("ada", "POST", "/api/agents", { name: "Rex", harness: { id: "goose" }, groupId: group.body.id })).body.id as string;
    const made: StoredEvent = { seq: 900_000, sessionId: null, ts: Date.now(), event: { type: "permission.answered", id: "perm_madeup", personId: "ada", name: "Ada", choice: "allow" } as StoredEvent["event"] };
    await runInDurableObject(env.AGENTS.get(env.AGENTS.idFromName(id)), async (instance) => {
      (instance as unknown as { ingest(raw: StoredEvent): void }).ingest(made);
    });
    const events = (await call("ada", "GET", `/api/agents/${id}/events?limit=2000`)).body as { event: { type: string; payload?: { kind?: string } } }[];
    expect(events.some((each) => each.event.type === "permission.answered")).toBe(false);
    expect(events.some((each) => each.event.type === "raw" && each.event.payload?.kind === "made-up-answer-refused")).toBe(true);
  });
});
