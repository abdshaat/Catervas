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
  let forgot = false;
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
      else if (method === "session/prompt" && forgot) {
        forgot = false;
        say({ id, error: { code: -32002, message: "Session not found: s1" } });
      } else if (method === "session/prompt") prompt = id;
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
    /** The program loses the conversation, as it does when it starts again: its next message is refused one time. */
    forget: () => void (forgot = true),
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

const SIX_HOURS = 6 * 60 * 60_000;

describe.each(["codex", "gemini"])("a command that %s left running after its turn", (harnessId) => {
  it("keeps its conversation open", async () => {
    const { connection, asked, starts, answer, open, ask } = program(harnessId);
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    expect(await connection.rest("s1")).toBe("busy");
    expect(asked).not.toContain("session/close");
  });

  it("is not shown as something that the conversation waits on, because Catervas reads that as a promise of a new turn", async () => {
    const { waits, starts, answer, open, ask } = program(harnessId);
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    expect(waits).toEqual([]);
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

  it("does not keep the conversation open for ever when its end is never told, also after later turns", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { connection, starts, answer, open, ask } = program(harnessId);
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    vi.setSystemTime(Date.now() + SIX_HOURS - 60_000);
    const later = ask();
    await answer();
    await later;
    expect(await connection.rest("s1")).toBe("busy");
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("is forgotten when the program lost the conversation, because the command went with it", async () => {
    const { connection, asked, starts, answer, open, ask, forget } = program(harnessId);
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    forget();
    const again = ask();
    await vi.waitFor(() => expect(asked.filter((method) => method === "session/prompt")).toHaveLength(3));
    await answer();
    await again;
    expect(await connection.rest("s1")).toBe("rested");
  });
});

describe("a command that Codex left running", () => {
  it("lets its conversation rest once Codex says that it ended, with no turn open", async () => {
    const { connection, waits, starts, ends, answer, open, ask } = program("codex");
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    await ends("c_1");
    expect(waits).toEqual([]);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("lets its conversation rest once it failed", async () => {
    const { connection, starts, ends, answer, open, ask } = program("codex");
    await open();
    const turn = ask();
    await starts("c_1");
    await answer();
    await turn;
    await ends("c_1", "failed");
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("still keeps the conversation open after the person stopped the reply, because Codex goes on with it", async () => {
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

describe("the turn that Antigravity CLI starts by itself when a command of an earlier turn ended", () => {
  const OWN_TURN = [{ kind: "own-turn", id: "own-turn", until: null }];
  const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  /** A conversation whose turn ended while the command "c_1" still ran. */
  async function left() {
    const all = program("gemini");
    await all.open();
    const turn = all.ask();
    await all.starts("c_1");
    await all.answer();
    await turn;
    return all;
  }

  it("begins when the command ends, before the first words, so that the conversation is not closed under it", async () => {
    fakeTimers();
    const { connection, waits, ends } = await left();
    await ends("c_1");
    expect(waits.at(-1)).toEqual(OWN_TURN);
    expect(await connection.rest("s1")).toBe("busy");
  });

  it("waits half a minute for the first words, and is over ten seconds after the last thing that the program did", async () => {
    fakeTimers();
    const { connection, waits, update, ends } = await left();
    await ends("c_1");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(await connection.rest("s1")).toBe("busy");
    await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "\n\nDone." }, messageId: "step-5" });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await connection.rest("s1")).toBe("busy");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(waits.at(-1)).toEqual([]);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("is over when no words follow the end of the command", async () => {
    fakeTimers();
    const { connection, waits, ends } = await left();
    await ends("c_1");
    await vi.advanceTimersByTimeAsync(31_000);
    expect(waits.at(-1)).toEqual([]);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("goes on while a tool of that turn reports", async () => {
    fakeTimers();
    const { connection, update, ends } = await left();
    await ends("c_1");
    await update({ sessionUpdate: "tool_call", toolCallId: "t_2", kind: "read", status: "in_progress", title: "Read a file" });
    await vi.advanceTimersByTimeAsync(9_000);
    await update({ sessionUpdate: "tool_call_update", toolCallId: "t_2", status: "completed" });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(await connection.rest("s1")).toBe("busy");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("is not kept going by a report of another command that still runs", async () => {
    fakeTimers();
    const all = program("gemini");
    await all.open();
    const turn = all.ask();
    await all.starts("c_1");
    await all.starts("c_2");
    await all.answer();
    await turn;
    await all.ends("c_1");
    await all.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "\n\nDone." }, messageId: "step-5" });
    for (let report = 0; report < 4; report++) {
      await vi.advanceTimersByTimeAsync(5_000);
      await all.update({ sessionUpdate: "tool_call_update", toolCallId: "c_2", kind: "execute", status: "in_progress" });
    }
    expect(all.waits.at(-1)).toEqual([]);
    // The other command still keeps the conversation open.
    expect(await all.connection.rest("s1")).toBe("busy");
  });

  it("does not begin when the person's stop ended the command, inside a turn or after it", async () => {
    fakeTimers();
    const { connection, waits, starts, ends, answer, open, ask } = program("gemini");
    await open();
    const turn = ask();
    await starts("c_1");
    await starts("c_2");
    connection.cancel("s1");
    await ends("c_1", "failed");
    await answer("cancelled");
    await turn;
    // Antigravity CLI ends a command at a stop also when no turn is open.
    connection.cancel("s1");
    await ends("c_2", "failed");
    expect(waits.flat()).toEqual([]);
    expect(await connection.rest("s1")).toBe("rested");
  });

  it("stays a turn of its own for Claude Code until Claude Code says what the turn cost", async () => {
    fakeTimers();
    const { connection, waits, update, open } = program("claude-code");
    await open();
    await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "The build ended." } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(waits.at(-1)).toEqual(OWN_TURN);
    expect(await connection.rest("s1")).toBe("busy");
  });
});
