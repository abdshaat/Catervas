import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { cappedNextSize } from "../src/agent-box.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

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

afterEach(() => {
  agentSettings.longestAwakeMs = undefined;
  agentSettings.idleMs = 1_000;
});

// Gap 1 of the cloud audit: a program left running kept an agent awake for ever, and using memory on purpose moved
// it up to the largest size.
describe("how long and how large an agent in the cloud can grow", () => {
  it("sleeps once nobody gave it a message for the longest awake time, even with a program running inside", async () => {
    const group = await call("ada", "POST", "/api/groups", { name: "Awake limits" });
    const id = (await call("ada", "POST", "/api/agents", { name: "Max", harness: { id: "goose" }, groupId: group.body.id })).body.id as string;
    const session = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    agentSettings.idleMs = 60_000;
    agentSettings.longestAwakeMs = 1_500;
    expect((await call("ada", "POST", `/api/agents/${id}/sessions/${session}/prompt`, { text: "hello" })).status).toBe(202);
    const box = boxOf(id);
    await until(() => box.running);
    // A program left running in the background, as a miner would be: the agent is never idle.
    box.commands = [{ pid: 4242, cmd: "nohup ./miner" }];
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.asleep === true, 10_000);
    const events = (await call("ada", "GET", `/api/agents/${id}/events?limit=2000`)).body as { event: { type: string; message?: string } }[];
    expect(events.some((each) => each.event.type === "error" && /nobody gave it a message/.test(each.event.message ?? ""))).toBe(true);
  });

  it("moves itself up only as far as the deployment's cap", () => {
    expect(cappedNextSize("small", undefined)).toBe("standard-1");
    expect(cappedNextSize("standard-1", undefined)).toBe("standard-2");
    expect(cappedNextSize("standard-2", undefined)).toBeNull();
    expect(cappedNextSize("standard-2", "standard-3")).toBe("standard-3");
    expect(cappedNextSize("standard-1", "standard-1")).toBeNull();
    expect(cappedNextSize("standard-2", "not a size")).toBeNull();
  });
});
