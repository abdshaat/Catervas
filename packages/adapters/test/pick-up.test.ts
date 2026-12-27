import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { AcpConnection } from "../src/acp.js";

const OPTIONS = [{ type: "select", id: "effort", name: "Effort", currentValue: "low", options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] }];

interface Program {
  /** Whether the program announces `session/resume`. */
  resume?: boolean;
  /** What it answers to `session/resume`: its options, an answer without them, or a refusal. */
  resumes?: "options" | "nothing" | "refusal";
  loads?: "options" | "refusal";
  /** What it plays back before it answers `session/load`. */
  history?: unknown[];
  /** What it says before it answers a message. */
  replies?: unknown[];
}

/** A program that holds one conversation, "s1", and writes down the requests by which it is opened. */
function program(harnessId: string, { resume = true, resumes = "options", loads = "options", history = [], replies = [] }: Program = {}) {
  const [from, to] = [new PassThrough(), new PassThrough()];
  const asked: { method: string; params: any }[] = [];
  const events: { type: string; own?: boolean }[] = [];
  const say = (message: unknown) => void from.write(JSON.stringify({ jsonrpc: "2.0", ...(message as object) }) + "\n");
  const update = (each: unknown) => say({ method: "session/update", params: { sessionId: "s1", update: each } });
  let rest = "";
  to.on("data", (chunk) => {
    const lines = (rest + String(chunk)).split("\n");
    rest = lines.pop()!;
    for (const { id, method, params } of lines.map((line) => JSON.parse(line))) {
      const answer = (result: unknown) => say({ id, result });
      const refuse = () => say({ id, error: { code: -32002, message: `Resource not found: ${method}` } });
      if (method === "initialize") {
        answer({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {}, ...(resume && { resume: {} }) } } });
        continue;
      }
      if (method === "session/new") answer({ sessionId: "s1", configOptions: OPTIONS });
      else if (method === "session/close") answer({});
      else if (method === "session/prompt") {
        replies.forEach(update);
        answer({ stopReason: "end_turn" });
      }
      else if (method === "session/set_config_option") answer({ configOptions: [{ ...OPTIONS[0], currentValue: params.value }] });
      else {
        asked.push({ method, params });
        if (method === "session/load") history.forEach(update);
        const way = method === "session/load" ? loads : resumes;
        if (way === "refusal") refuse();
        else answer(way === "options" ? { configOptions: OPTIONS } : {});
      }
    }
  });
  const connection = new AcpConnection(from, to, (_, event) => void events.push(event), harnessId, []);
  const ways = () => asked.map(({ method }) => method.slice("session/".length));
  /** Let the conversation rest, and pick it up again. */
  const again = async () => {
    expect(await connection.rest("s1")).toBe("rested");
    asked.length = 0;
    return connection.loadSession("s1", "/tmp", {});
  };
  return { connection, asked, ways, events, update, again };
}

const PLAN = { sessionUpdate: "plan", entries: [{ content: "Write the page", status: "pending", priority: "medium" }] };
const TITLE = (title: string) => ({ sessionUpdate: "session_info_update", title });
const ASKED = (text: string) => ({ sessionUpdate: "user_message_chunk", content: { type: "text", text } });
const SAID = { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "It is done." } };

describe("picking up a conversation of Codex", () => {
  it("asks for no playback, with the same request and the same options as a load", async () => {
    const [resumed, loaded] = [program("codex"), program("codex", { resume: false })];
    const opened = await Promise.all([resumed, loaded].map(async ({ connection }) => {
      await connection.start();
      return connection.loadSession("s1", "/tmp", { effort: "high" }, "conv1", [], true);
    }));
    expect(resumed.ways()).toEqual(["resume"]);
    expect(loaded.ways()).toEqual(["load"]);
    expect(resumed.asked[0]!.params).toEqual(loaded.asked[0]!.params);
    expect(opened[0]).toEqual(opened[1]);
    expect(opened[0]!.options[0]!.value).toBe("high");
  });

  it.each(["refusal", "nothing"] as const)("loads as before when the answer is a %s", async (resumes) => {
    const { connection, ways, events } = program("codex", { resumes, history: [SAID] });
    await connection.start();
    expect((await connection.loadSession("s1", "/tmp", {}, undefined, [], true)).options).toHaveLength(1);
    expect(ways()).toEqual(["resume", "load"]);
    expect(events).toEqual([]);
  });

  it("gives the load's own words for a conversation that the program does not know", async () => {
    const { connection } = program("codex", { resumes: "refusal", loads: "refusal" });
    await connection.start();
    await expect(connection.loadSession("s1", "/tmp", {}, undefined, [], true)).rejects.toThrow("Resource not found: session/load");
  });
});

// codex-acp 2.6.0 makes the title of a conversation after its next whole reply, but not in one that was resumed: there it
// takes the title as unknown and never makes one. Until it made one, it repeats the first message as the title.
describe("the title of a conversation of Codex", () => {
  const LONG = "Build me the page on which our customers can book a table, with a calendar and a form. ".repeat(5);

  it("is still to come after a cut-off or a repeated first message, so the conversation is loaded, and resumed once it came", async () => {
    for (const replies of [[], [TITLE("Build me the booking page")]]) {
      const { connection, ways, events, update, again } = program("codex", { replies });
      await connection.start();
      await connection.newSession("/tmp", {});
      await connection.prompt("s1", "Build me\nthe booking page");
      await again();
      expect(ways()).toEqual(["load"]);
      await connection.prompt("s1", "Build me\nthe booking page");
      expect(events.filter((event) => event.own)).toEqual([]);
      update(TITLE("Booking page for the shop"));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(events.at(-1)).toEqual({ type: "title.update", title: "Booking page for the shop", own: true });
      await again();
      expect(ways()).toEqual(["resume"]);
    }
  });

  it.each([
    ["its own title", [TITLE("Booking page"), ASKED("Build me the page")], "resume"],
    ["the first message as the title", [TITLE("Build me the page"), ASKED("Build me\n  the page")], "load"],
    ["the first message, cut, as the title", [TITLE(`${LONG.slice(0, 255).trimEnd()}…`), ASKED(LONG)], "load"],
    ["the first of several parts of the first message", [TITLE("Look at plan.md please"), ASKED("Look at ")], "load"],
    ["no message to compare the title with", [TITLE("Booking page"), SAID], "load"],
    ["no title", [ASKED("Build me the page")], "load"],
  ] as const)("is learned from a load that plays back %s", async (_, history, then) => {
    const { connection, ways, events, again } = program("codex", { history: [...history] });
    await connection.start();
    const { ownTitle } = await connection.loadSession("s1", "/tmp", {});
    expect(ways()).toEqual(["load"]);
    // Catervas learns it from the answer. An event of a load comes before Catervas knows which thread it is about.
    expect(ownTitle).toBe(then === "resume" ? true : undefined);
    expect(events.filter((event) => event.own)).toEqual([]);
    await again();
    expect(ways()).toEqual([then]);
  });
});

// Its helper builds the task list of a conversation from the playback. Without it, the next change of one task would
// send a list without the others.
describe("picking up a conversation of Claude Code", () => {
  it("asks for no playback after a rest when the conversation never had a task list", async () => {
    const { connection, ways, again } = program("claude-code");
    await connection.start();
    await connection.newSession("/tmp", {});
    await again();
    expect(ways()).toEqual(["resume"]);
    await again();
    expect(ways()).toEqual(["resume"]);
  });

  it("loads a conversation that had a task list, each time", async () => {
    const { connection, ways, update, again } = program("claude-code", { history: [PLAN] });
    await connection.start();
    await connection.newSession("/tmp", {});
    update(PLAN);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await again();
    expect(ways()).toEqual(["load"]);
    await again();
    expect(ways()).toEqual(["load"]);
  });

  it("loads a conversation from before the program started, and learns from the playback whether it has a task list", async () => {
    for (const [history, then] of [[[SAID], "resume"], [[PLAN, SAID], "load"]] as const) {
      const { connection, ways, again } = program("claude-code", { history: [...history] });
      await connection.start();
      await connection.loadSession("s1", "/tmp", {});
      expect(ways()).toEqual(["load"]);
      await again();
      expect(ways()).toEqual([then]);
    }
  });
});

it("loads as before for every other program, also one that offers it", async () => {
  const { connection, ways } = program("gemini-like");
  await connection.start();
  await connection.loadSession("s1", "/tmp", {});
  expect(ways()).toEqual(["load"]);
});
