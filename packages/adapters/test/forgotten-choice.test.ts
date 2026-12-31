import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { AcpConnection } from "../src/acp.js";

/**
 * A program that forgets its conversation when the test says so: the next request for it is refused one time. Each
 * pick-up starts on the program's own defaults, as the real programs do. It writes down the choices that each message
 * was answered with.
 */
function forgetful(harnessId: string) {
  const [from, to] = [new PassThrough(), new PassThrough()];
  const DEFAULTS = { model: "gemini-flash", effort: "low", mode: "auto" };
  const CHOICES = { model: ["gemini-flash", "gemini-pro"], effort: ["low", "high"], mode: ["auto", "ask"] };
  let now = { ...DEFAULTS };
  let forgot = false;
  const prompts: (typeof DEFAULTS)[] = [];
  const loads: string[] = [];
  const say = (message: object) => void from.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const configOptions = () =>
    (Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]).map((id) => ({
      type: "select", id, name: id, category: id === "effort" ? "thought_level" : id, currentValue: now[id], options: CHOICES[id].map((value) => ({ value, name: value })),
    }));
  let rest = "";
  to.on("data", (chunk) => {
    const lines = (rest + String(chunk)).split("\n");
    rest = lines.pop()!;
    for (const { id, method, params } of lines.map((line) => JSON.parse(line))) {
      const forgotten = forgot && (method === "session/prompt" || method === "session/set_config_option");
      if (forgotten) {
        forgot = false;
        say({ id, error: { code: -32002, message: "Session not found: s1" } });
      } else if (method === "initialize") {
        say({ id, result: { protocolVersion: 1, authMethods: [{ id: "gemini-api-key" }], agentCapabilities: { loadSession: true, sessionCapabilities: { close: {}, resume: {} } } } });
      } else if (method === "session/new") say({ id, result: { sessionId: "s1", configOptions: configOptions() } });
      else if (method === "session/load" || method === "session/resume") {
        loads.push(method);
        now = { ...DEFAULTS };
        say({ id, result: { configOptions: configOptions() } });
      } else if (method === "session/set_config_option") {
        now = { ...now, [params.configId]: params.value };
        say({ id, result: { configOptions: configOptions() } });
      } else if (method === "session/prompt") {
        prompts.push({ ...now });
        say({ id, result: { stopReason: "end_turn" } });
      } else say({ id, result: {} });
    }
  });
  const connection = new AcpConnection(from, to, () => undefined, harnessId, []);
  return { connection, prompts, loads, forget: () => void (forgot = true) };
}

// The person chose it in the thread, so it holds for as long as the thread lives, whatever the program forgets.
describe("a choice made in a conversation that its program had forgotten", () => {
  // Antigravity CLI 1.6.5 answers "Session not found: <id>" (code -32002) for a conversation that it closed (measured
  // on 31 December 2026), as the other two do.
  it.each(["claude-code", "codex", "gemini"])("is the choice of the next pick-up too (%s)", async (harnessId) => {
    const { connection, prompts, loads, forget } = forgetful(harnessId);
    await connection.start();
    await connection.newSession("/tmp", {});
    forget();
    const options = await connection.setOption("s1", "effort", "high");
    expect(options.find((option) => option.id === "effort")?.value).toBe("high");
    forget();
    await connection.prompt("s1", "Go on");
    expect(loads).toHaveLength(2);
    expect(prompts.map((each) => each.effort)).toEqual(["high"]);
  });
});

// Each program starts a conversation that is picked up on defaults of its own: Codex its model, effort and mode,
// Claude Code its effort (measured on 30 December 2026). The thread's own choices are sent again, and the answer
// says what the program then holds.
describe("the choices of a thread after a pick-up", () => {
  it.each(["claude-code", "codex", "gemini"])("are sent again and reported as the program confirmed them (%s)", async (harnessId) => {
    const { connection, prompts } = forgetful(harnessId);
    await connection.start();
    await connection.newSession("/tmp", {});
    expect(await connection.rest("s1")).toBe("rested");
    const { options } = await connection.loadSession("s1", "/tmp", { model: "gemini-pro", effort: "high", mode: "ask" });
    expect(Object.fromEntries(options.map((option) => [option.id, option.value]))).toEqual({ model: "gemini-pro", effort: "high", mode: "ask" });
    await connection.prompt("s1", "Go on");
    expect(prompts).toEqual([{ model: "gemini-pro", effort: "high", mode: "ask" }]);
  });
});

// Antigravity CLI plays a whole conversation back with `session/load`, and keeps its history, model and effort with
// `session/resume`, which answers in 3 to 5 ms (measured on 31 December 2026). A change of the agent's connectors makes
// each thread rest and be picked up, so the pick-up must be the cheap one.
describe("a conversation of Antigravity CLI that is picked up", () => {
  it("is not played back", async () => {
    const { connection, loads } = forgetful("gemini");
    await connection.start();
    await connection.newSession("/tmp", {});
    expect(await connection.rest("s1")).toBe("rested");
    await connection.loadSession("s1", "/tmp", {});
    expect(loads).toEqual(["session/resume"]);
  });

  it("gets the message again when the program had forgotten the conversation", async () => {
    const { connection, prompts, loads, forget } = forgetful("gemini");
    await connection.start();
    await connection.newSession("/tmp", { mode: "ask" });
    forget();
    await connection.prompt("s1", "Go on");
    expect(loads).toEqual(["session/resume"]);
    // In the thread's own mode, which the program does not keep over a pick-up.
    expect(prompts).toEqual([{ model: "gemini-flash", effort: "low", mode: "ask" }]);
  });
});
