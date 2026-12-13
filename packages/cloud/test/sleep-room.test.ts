import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { saveBeforeSleep } from "../src/sleep-room.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

type Answer = { status: number; body: any };
type Line = { sessionId: string; event: { type: string; message?: string; payload?: any } };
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

const lines = async (id: string) => (await call("ada", "GET", `/api/agents/${id}/events?limit=2000`)).body as Line[];

/** An agent of a new workspace, awake after one message, with its stand-in container. */
async function awakeAgent(name: string) {
  const group = await call("ada", "POST", "/api/groups", { name });
  const id = (await call("ada", "POST", "/api/agents", { name: "Max", harness: { id: "goose" }, groupId: group.body.id })).body.id as string;
  const session = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
  agentSettings.idleMs = 60_000;
  expect((await call("ada", "POST", `/api/agents/${id}/sessions/${session}/prompt`, { text: "hello" })).status).toBe(202);
  const box = boxOf(id);
  await until(() => box.running);
  await until(async () => (await lines(id)).some((each) => each.event.type === "turn.end"));
  return { id, session, box };
}

afterEach(() => {
  agentSettings.idleMs = 1_000;
  agentSettings.backgroundMs = undefined;
  agentSettings.boxSaveMs = 3_000;
  agentSettings.sleepSavesMs = undefined;
});

// Card kcard_20487e4db8: on 10 December 2026 a command filled a container, its saves took longer than their limit,
// Sleep failed, and the container stayed awake for more than 4 hours.
describe("room to save before a sleep", () => {
  it("pauses the commands, saves, ends the commands and stops", async () => {
    const { id, box } = await awakeAgent("Room to save");
    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBe(200);
    await until(() => !box.running);
    expect(box.workCalls).toEqual(["pause", "end"]);
    expect((await box.saves().list()).map((each) => each.kind)).toEqual(expect.arrayContaining(["home", "project-full"]));
  });

  it("counts a save that went on past its limit, after the commands were ended", { timeout: 20_000 }, async () => {
    // Before the agent is made: its object reads the timings when it starts.
    agentSettings.boxSaveMs = 1_000;
    agentSettings.sleepSavesMs = 6_000;
    const { id, box } = await awakeAgent("Slow save");
    box.saveDelayMs = 1_400;
    await call("ada", "POST", `/api/agents/${id}/stop`);
    await until(() => !box.running, 10_000);
    expect(box.workCalls).toEqual(["pause", "end", "end"]);
    // The second try joined the save that was still going: no line says the files were not saved.
    expect((await lines(id)).some((each) => each.event.type === "error" && /could not be saved/.test(each.event.message ?? ""))).toBe(false);
  });

  it("stops the container even when its files cannot be saved, and says so in the chat", async () => {
    const { id, box } = await awakeAgent("Unsavable");
    box.saveFails = 10;
    await call("ada", "POST", `/api/agents/${id}/stop`);
    await until(() => !box.running, 10_000);
    expect((await call("ada", "GET", `/api/agents/${id}`)).body.asleep).toBe(true);
    const said = (await lines(id)).find((each) => each.event.type === "error" && /could not be saved before its container went to sleep/.test(each.event.message ?? ""));
    expect(said?.event.message).toMatch(/stopped the container anyway/);
  });

  it("puts the agent to sleep after a command ran for the background time with no reply, and names the command", async () => {
    const { id, box } = await awakeAgent("Background");
    agentSettings.backgroundMs = 800;
    box.commands = [{ pid: 4242, cmd: "node server.js --port 3000" }];
    await until(async () => (await call("ada", "GET", `/api/agents/${id}`)).body.asleep === true, 10_000);
    const said = (await lines(id)).find((each) => each.event.type === "error" && /no reply and no message/.test(each.event.message ?? ""));
    expect(said?.event.message).toContain("`node server.js --port 3000`");
  });

  it("tells the chat when a command ran out of memory, and does not move the agent up a size", async () => {
    const { id, box } = await awakeAgent("Command memory");
    const before = box.size;
    box.workOomKills = 1;
    await until(async () => (await lines(id)).some((each) => each.event.type === "error" && /A command ran out of memory/.test(each.event.message ?? "")));
    // The commands holding nearly all the memory does not move it up either: only Catervas's own programs count.
    box.programsBytes = 3.9 * 2 ** 30;
    box.catervasBytes = 4e8;
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(box.size).toBe(before);
    expect((await lines(id)).some((each) => each.event.payload?.kind === "memory-full" || each.event.payload?.kind === "ran-out-of-memory")).toBe(false);
  });
});

describe("the saves before a sleep, alone", () => {
  it("gives up at the deadline and still ends the commands", async () => {
    const calls: string[] = [];
    const problem = await saveBeforeSleep({
      call: async (path) => calls.push(path),
      save: async () => {
        throw new Error("storage is down");
      },
      deadline: Date.now() + 2_000,
      eachMs: 500,
      callMs: 100,
    });
    expect(problem).toBe("storage is down");
    expect(calls).toEqual(["/work?do=pause", "/work?do=end", "/work?do=end"]);
  });

  it("only saves for a container whose box program has no /work", async () => {
    const saved: string[] = [];
    const problem = await saveBeforeSleep({
      call: async () => {
        throw new Error("There is nothing at this address.");
      },
      save: async (kind) => saved.push(kind),
      deadline: Date.now() + 2_000,
      eachMs: 500,
      callMs: 100,
    });
    expect(problem).toBeNull();
    expect(saved).toEqual(["home", "project-full"]);
  });
});
