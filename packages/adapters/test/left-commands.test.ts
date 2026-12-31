import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AcpConnection } from "../src/acp.js";

/**
 * A program whose turn ends when the test says so, and that says what the test tells it to say. The updates below
 * are the ones that codex-acp 2.6.0 and Antigravity CLI 1.6.5 sent for a command that outlived its turn.
 */
function program(harnessId: string) {
  const [from, to] = [new PassThrough(), new PassThrough()];
  const asked: string[] = [];
  const waits: unknown[] = [];
  let prompt: number | null = null;
  const say = (message: object) => void from.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const configOptions = [{ type: "select", id: "model", name: "model", category: "model", currentValue: "gemini-3-flash", options: [{ value: "gemini-3-flash", name: "Gemini 3 Flash" }] }];
  let rest = "";
  to.on("data", (chunk) => {
    const lines = (rest + String(chunk)).split("\n");
    rest = lines.pop()!;
    for (const { id, method } of lines.map((line) => JSON.parse(line))) {
      asked.push(method);
      if (method === "initialize") say({ id, result: { protocolVersion: 1, authMethods: [{ id: "gemini-api-key" }], agentCapabilities: { loadSession: true, sessionCapabilities: { close: {}, resume: {} } } } });
      else if (method === "session/new") say({ id, result: { sessionId: "s1", configOptions } });
      else if (method === "session/prompt") prompt = id;
      else if (id !== undefined) say({ id, result: { configOptions } });
    }
  });
  const connection = new AcpConnection(from, to, (_, event) => void (event.type === "waiting.update" && waits.push(event.items)), harnessId);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const update = async (body: object) => {
    say({ method: "session/update", params: { sessionId: "s1", update: body } });
    await tick();
  };
  return {
    connection,
    asked,
    waits,
    update,
    /** A command starts, as the program reports it. */
    starts: (toolCallId: string) => update({ sessionUpdate: "tool_call", toolCallId, kind: "execute", status: "in_progress", title: "sleep 600" }),
    /** A command ends, as the program reports it, inside a turn or outside one. */
    ends: (toolCallId: string, status = "completed") => update({ sessionUpdate: "tool_call_update", toolCallId, status }),
    /** The turn ends. */
    async answer(stopReason = "end_turn") {
      say({ id: prompt, result: { stopReason } });
      prompt = null;
      await tick();
    },
    async open() {
      await connection.start();
      await connection.newSession("/tmp", {});
    },
    async ask() {
      const turn = connection.prompt("s1", "run it");
      await tick();
      return turn;
    },
  };
}

afterEach(() => void vi.useRealTimers());

describe.each(["codex", "gemini"])("a command that %s left running after its turn", (harnessId) => {
  it("keeps its conversation open, and the conversation waits on it until the program says that it ended", async () => {
    const { connection, asked, waits, starts, ends, answer, open, ask } = program(harnessId);
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    expect(waits).toEqual([[{ kind: "command", id: "c_1", until: null }]]);
    expect(await connection.rest("s1")).toBe("busy");
    expect(asked).not.toContain("session/close");
    await ends("c_1");
    expect(waits.at(-1)).toEqual([]);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("holds nothing when the command ended inside its turn", async () => {
    const { connection, waits, starts, ends, answer, open, ask } = program(harnessId);
    await open();
    const turn = ask();
    await starts("c_1");
    await ends("c_1");
    await answer();
    await turn;
    expect(waits).toEqual([]);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("holds nothing when the command failed", async () => {
    const { connection, starts, ends, answer, open, ask } = program(harnessId);
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    await ends("c_1", "failed");
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("is not ended by a report of its output", async () => {
    const { connection, update, starts, answer, open, ask } = program(harnessId);
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    await update({ sessionUpdate: "tool_call_update", toolCallId: "c_1", _meta: { terminal_output_delta: { data: "bGluZQo=", terminal_id: "c_1" } } });
    expect(await connection.rest("s1")).toBe("busy");
  });
});

describe("a command that Codex goes on with after the person stopped the reply", () => {
  it("is not shown as something the conversation waits on, and still keeps the conversation open", async () => {
    const { connection, waits, starts, ends, answer, open, ask } = program("codex");
    await open();
    const turn = ask();
    await starts("c_1");
    connection.cancel("s1");
    await answer("cancelled");
    await turn;
    expect(waits.flat()).toEqual([]);
    expect(await connection.rest("s1")).toBe("busy");
    await ends("c_1");
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("does not keep the conversation open for ever when its end is never told", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { connection, starts, answer, open, ask } = program("codex");
    await open();
    const turn = ask();
    await starts("c_1");
    connection.cancel("s1");
    await answer("cancelled");
    await turn;
    vi.setSystemTime(Date.now() + 6 * 60 * 60_000 - 60_000);
    expect(await connection.rest("s1")).toBe("busy");
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect(await connection.rest("s1")).toBe("rested");
  });
});

describe("a tool call of Claude Code that never got a final status", () => {
  it("does not keep its conversation open, because Claude Code names what it left running in another way", async () => {
    const { connection, waits, starts, answer, open, ask } = program("claude-code");
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    expect(waits).toEqual([]);
    expect(await connection.rest("s1")).toBe("rested");
  });
});

describe("words that Antigravity CLI writes by itself after a command of an earlier turn ended", () => {
  it("count as a turn of its own, which is over when the program wrote nothing more for a while", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { connection, waits, update, starts, ends, answer, open, ask } = program("gemini");
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    await ends("c_1");
    await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "\n\nDone." }, messageId: "step-5" });
    expect(waits.at(-1)).toEqual([{ kind: "own-turn", id: "own-turn", until: null }]);
    expect(await connection.rest("s1")).toBe("busy");
    await vi.advanceTimersByTimeAsync(9_000);
    await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: " More." }, messageId: "step-5" });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await connection.rest("s1")).toBe("busy");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(waits.at(-1)).toEqual([]);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("stay a turn of its own for Claude Code until Claude Code says what the turn cost", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { connection, waits, update, open } = program("claude-code");
    await open();
    await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "The build ended." } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(waits.at(-1)).toEqual([{ kind: "own-turn", id: "own-turn", until: null }]);
    expect(await connection.rest("s1")).toBe("busy");
  });
});
