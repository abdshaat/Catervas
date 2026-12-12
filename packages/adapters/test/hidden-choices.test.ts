import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { AcpConnection, CHATGPT_PLAN_ADDED_MODELS, CHATGPT_PLAN_REFUSED_MODELS, addedChoices, hiddenChoices } from "../src/acp.js";

// On 8 December 2026 OpenAI refused gpt-5.6, gpt-5.5 and gpt-5.4 for the owner's ChatGPT plan in production, though
// Goose 1.62.0 lists them: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account."

const MODELS = ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.6", "gpt-5.5", "gpt-5.4"];

/** A stand-in Goose that answers the handshake and opens conversations on `current`, as goose-acp reports them. */
function standInGoose(current: string) {
  const toHarness = new PassThrough();
  const fromHarness = new PassThrough();
  const asked: { method: string; params: any }[] = [];
  // goose-acp lists its fixed models, with the model in effect put first when the list does not hold it.
  const options = (value: string) => [
    { type: "select", id: "model", name: "Model", category: "model", currentValue: value, options: (MODELS.includes(value) ? MODELS : [value, ...MODELS]).map((model) => ({ value: model, name: model })) },
  ];
  let buffer = "";
  toHarness.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id === undefined || message.method === undefined) continue;
      asked.push({ method: message.method, params: message.params });
      const result =
        message.method === "initialize"
          ? { protocolVersion: 1, agentCapabilities: {}, agentInfo: { name: "goose" } }
          : message.method === "session/new"
            ? { sessionId: "s1", configOptions: options(current) }
            : message.method === "session/set_config_option"
              ? { configOptions: options(message.params.value) }
              : {};
      fromHarness.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n");
    }
  });
  return { toHarness, fromHarness, asked };
}

describe("models a ChatGPT plan refuses", () => {
  it("hides them only for Goose on a ChatGPT plan", () => {
    expect(hiddenChoices("goose", { GOOSE_PROVIDER: "chatgpt_codex" })).toEqual({ model: CHATGPT_PLAN_REFUSED_MODELS });
    expect(hiddenChoices("goose", { GOOSE_PROVIDER: "openrouter" })).toEqual({});
    expect(hiddenChoices("codex", { GOOSE_PROVIDER: "chatgpt_codex" })).toEqual({});
  });

  it("does not offer them, and does not apply a saved choice of one", async () => {
    const goose = standInGoose("gpt-5.6-sol");
    const connection = new AcpConnection(goose.fromHarness, goose.toHarness, () => undefined, "goose", [], undefined, null, hiddenChoices("goose", { GOOSE_PROVIDER: "chatgpt_codex" }));
    await connection.start();
    const opened = await connection.newSession("/tmp", { model: "gpt-5.6" });
    const model = opened.options.find((option) => option.id === "model")!;
    expect(model.value).toBe("gpt-5.6-sol");
    expect(model.choices.map((choice) => choice.value)).toEqual(["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]);
    expect(goose.asked.some((each) => each.method === "session/set_config_option")).toBe(false);

    // A model that works is still applied.
    const again = await connection.newSession("/tmp", { model: "gpt-5.6-luna" });
    expect(again.options.find((option) => option.id === "model")!.value).toBe("gpt-5.6-luna");
  });

  it("keeps the model in effect in the list, so that the option never shows a value it does not list", async () => {
    const goose = standInGoose("gpt-5.5");
    const connection = new AcpConnection(goose.fromHarness, goose.toHarness, () => undefined, "goose", [], undefined, null, hiddenChoices("goose", { GOOSE_PROVIDER: "chatgpt_codex" }));
    await connection.start();
    const opened = await connection.newSession("/tmp", {});
    expect(opened.options.find((option) => option.id === "model")!.choices.map((choice) => choice.value)).toEqual(["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5"]);
  });
});

describe("GPT-6 models on a ChatGPT plan", () => {
  const plan = { GOOSE_PROVIDER: "chatgpt_codex" };
  const added = CHATGPT_PLAN_ADDED_MODELS.map((model) => model.value);

  it("adds them only for Goose on a ChatGPT plan", () => {
    expect(addedChoices("goose", plan)).toEqual({ model: CHATGPT_PLAN_ADDED_MODELS });
    expect(addedChoices("goose", { GOOSE_PROVIDER: "openrouter" })).toEqual({});
    expect(addedChoices("codex", plan)).toEqual({});
    expect(added).toContain("gpt-6.3-astra");
  });

  it("offers them first, with their names, beside the GPT-5.6 models Goose lists", async () => {
    const goose = standInGoose("gpt-5.6-sol");
    const connection = new AcpConnection(goose.fromHarness, goose.toHarness, () => undefined, "goose", [], undefined, null, hiddenChoices("goose", plan), addedChoices("goose", plan));
    await connection.start();
    const opened = await connection.newSession("/tmp", {});
    const model = opened.options.find((option) => option.id === "model")!;
    expect(model.value).toBe("gpt-5.6-sol");
    expect(model.choices.map((choice) => choice.value)).toEqual([...added, "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]);
    expect(model.choices[0].name).toBe("GPT-6.3 Astra");
  });

  it("applies a saved choice of one, and lists it once after Goose reports it as the model in effect", async () => {
    const goose = standInGoose("gpt-5.6-sol");
    const connection = new AcpConnection(goose.fromHarness, goose.toHarness, () => undefined, "goose", [], undefined, null, hiddenChoices("goose", plan), addedChoices("goose", plan));
    await connection.start();
    const opened = await connection.newSession("/tmp", { model: "gpt-6.3-astra" });
    expect(goose.asked.find((each) => each.method === "session/set_config_option")!.params).toMatchObject({ configId: "model", value: "gpt-6.3-astra" });
    const model = opened.options.find((option) => option.id === "model")!;
    expect(model.value).toBe("gpt-6.3-astra");
    expect(model.choices.filter((choice) => choice.value === "gpt-6.3-astra")).toEqual([CHATGPT_PLAN_ADDED_MODELS[0]]);
  });

  it("changes to one in an open conversation", async () => {
    const goose = standInGoose("gpt-5.6-sol");
    const connection = new AcpConnection(goose.fromHarness, goose.toHarness, () => undefined, "goose", [], undefined, null, hiddenChoices("goose", plan), addedChoices("goose", plan));
    await connection.start();
    const opened = await connection.newSession("/tmp", {});
    const options = await connection.setOption(opened.sessionId, "model", "gpt-6-luna");
    const model = options.find((option) => option.id === "model")!;
    expect(model.value).toBe("gpt-6-luna");
    expect(model.choices.map((choice) => choice.value)).toEqual([...added, "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]);
  });
});
