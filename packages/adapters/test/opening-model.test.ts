import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { AcpConnection } from "../src/acp.js";

/*
 * The model of a conversation is part of its opening. Measured on 30 December 2026 with claude-agent-acp 0.116.0 and
 * Claude Code 2.1.354, against a stand-in for the model service that recorded the model of each request:
 * - a conversation that opens with `settings.model` in its options asks the service for that model from its first
 *   message, and one that opens without it asks for the start model of the program, which can change with the account;
 * - a conversation that is picked up again without it comes back on the start model of the program, not on its own;
 * - a name that the program does not list is taken without a word and goes to the service as it is.
 */

const MODELS = ["default", "opus", "sonnet", "haiku"];

/** A program that opens conversations as Claude Code's bridge does, and writes down each request. */
function program(harnessId: string, programSettings?: Record<string, unknown>, resumes = false) {
  const [from, to] = [new PassThrough(), new PassThrough()];
  const asked: { method: string; params: any }[] = [];
  const runsOn = new Map<string, string>();
  const say = (message: unknown) => void from.write(JSON.stringify({ jsonrpc: "2.0", ...(message as object) }) + "\n");
  const options = (sessionId: string) => {
    const current = runsOn.get(sessionId)!;
    // As the bridge does: a model that it does not list is shown as an entry of its own.
    const values = MODELS.includes(current) ? MODELS : [...MODELS, current];
    return [{ type: "select", id: "model", name: "Model", category: "model", currentValue: current, options: values.map((value) => ({ value, name: value })) }];
  };
  let next = 1;
  let rest = "";
  /** Whether the program lost its conversations, as after a stop: it says so one time, at the next command. */
  let forgot = false;
  to.on("data", (chunk) => {
    const lines = (rest + String(chunk)).split("\n");
    rest = lines.pop()!;
    for (const { id, method, params } of lines.map((line) => JSON.parse(line))) {
      asked.push({ method, params });
      const answer = (result: unknown) => say({ id, result });
      if (method === "initialize") answer({ protocolVersion: 1, agentCapabilities: { loadSession: true, ...(resumes && { sessionCapabilities: { resume: {} } }) } });
      else if (method === "session/new" || method === "session/load" || method === "session/resume") {
        const sessionId = method === "session/new" ? `s${next++}` : params.sessionId;
        // The start model of the program is "opus" here. A model in the settings of the conversation comes before it.
        runsOn.set(sessionId, params._meta?.claudeCode?.options?.settings?.model ?? "opus");
        answer({ sessionId, configOptions: options(sessionId) });
      } else if (method === "session/set_config_option" && forgot) {
        forgot = false;
        say({ id, error: { code: -32002, message: "Resource not found" } });
      } else if (method === "session/set_config_option") {
        runsOn.set(params.sessionId, params.value);
        answer({ configOptions: options(params.sessionId) });
      } else answer({});
    }
  });
  const connection = new AcpConnection(from, to, () => undefined, harnessId, [], undefined, null, programSettings);
  /** The model that the last conversation was opened or picked up with, and the settings beside it. */
  const opening = (method = "session/new") => asked.filter((each) => each.method === method).at(-1)!.params._meta?.claudeCode?.options?.settings;
  const commands = () => asked.filter((each) => each.method === "session/set_config_option" && each.params.configId === "model").map((each) => each.params.value);
  return { connection, asked, opening, commands, runsOn, forget: () => void (forgot = true) };
}

const modelOf = (options: { id: string; value: string }[]) => options.find((option) => option.id === "model")!.value;

describe("the model of a Claude Code conversation", () => {
  it("is part of the opening, once the program listed it", async () => {
    const { connection, opening, runsOn } = program("claude-code", { disableClaudeAiConnectors: true });
    await connection.start();
    // The first conversation of a run teaches the list. It gets its model by a command, as before.
    const first = await connection.newSession("/tmp", { model: "haiku" });
    expect(opening()?.model).toBeUndefined();
    expect(modelOf(first.options)).toBe("haiku");
    // From then on a conversation is born on its model, beside the settings that Catervas gives the program.
    const second = await connection.newSession("/tmp", { model: "sonnet" });
    expect(opening()).toEqual({ disableClaudeAiConnectors: true, model: "sonnet" });
    expect(runsOn.get(second.sessionId)).toBe("sonnet");
    expect(modelOf(second.options)).toBe("sonnet");
  });

  it("is still confirmed by the program after the opening", async () => {
    const { connection, commands } = program("claude-code", {});
    await connection.start();
    await connection.newSession("/tmp", { model: "haiku" });
    await connection.newSession("/tmp", { model: "sonnet" });
    expect(commands()).toEqual(["haiku", "sonnet"]);
  });

  it("is part of the opening when a conversation is picked up again", async () => {
    const { connection, opening, runsOn } = program("claude-code", {});
    await connection.start();
    const { sessionId } = await connection.newSession("/tmp", { model: "haiku" });
    const again = await connection.loadSession(sessionId, "/tmp", { model: "haiku" });
    expect(opening("session/load")?.model).toBe("haiku");
    expect(runsOn.get(sessionId)).toBe("haiku");
    expect(modelOf(again.options)).toBe("haiku");
  });

  it("is part of the opening when a conversation is picked up again without its playback", async () => {
    const { connection, opening, runsOn } = program("claude-code", {}, true);
    await connection.start();
    const { sessionId } = await connection.newSession("/tmp", { model: "haiku" });
    const again = await connection.loadSession(sessionId, "/tmp", { model: "haiku" });
    expect(opening("session/resume")?.model).toBe("haiku");
    expect(runsOn.get(sessionId)).toBe("haiku");
    expect(modelOf(again.options)).toBe("haiku");
  });

  it("is not owed at a pick-up when the program did not offer it at the opening", async () => {
    const { connection, opening, forget } = program("claude-code", {});
    await connection.start();
    // The first conversation of a run, with a start model from an older list of the program, which it lists no more.
    const { sessionId, options } = await connection.newSession("/tmp", { model: "claude-opus-9" });
    expect(modelOf(options)).toBe("opus");
    // The program then forgets the conversation. It is picked up again without that model, and the command goes on.
    forget();
    expect(modelOf(await connection.setOption(sessionId, "model", "haiku"))).toBe("haiku");
    expect(opening("session/load")?.model).toBeUndefined();
  });

  it("is never a name that the program did not list", async () => {
    const { connection, opening, runsOn } = program("claude-code", {});
    await connection.start();
    await connection.newSession("/tmp", { model: "haiku" });
    const { sessionId } = await connection.newSession("/tmp", { model: "claude-opus-9" });
    expect(opening()?.model).toBeUndefined();
    // The conversation stays on the start model of the program, which the check before a message then refuses.
    expect(runsOn.get(sessionId)).toBe("opus");
  });

  it("is left to the program for the automatic choice", async () => {
    const { connection, opening } = program("claude-code", {});
    await connection.start();
    await connection.newSession("/tmp", { model: "haiku" });
    await connection.newSession("/tmp", { model: "default" });
    expect(opening()?.model).toBeUndefined();
    await connection.newSession("/tmp", {});
    expect(opening()?.model).toBeUndefined();
  });
});

describe("the model of a conversation of another program", () => {
  it("is not written into settings that the program does not read", async () => {
    const { connection, asked, commands } = program("codex");
    await connection.start();
    await connection.newSession("/tmp", { model: "haiku" });
    await connection.newSession("/tmp", { model: "sonnet" });
    expect(asked.filter((each) => each.method === "session/new").every((each) => each.params._meta === undefined)).toBe(true);
    expect(commands()).toEqual(["haiku", "sonnet"]);
  });
});
