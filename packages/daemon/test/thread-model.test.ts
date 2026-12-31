import { expect, it } from "vitest";
import { openingSettings, startingEffort, startingModel, matchesReply, MODEL_CHECK, modelPause, READY, UNKNOWN } from "../src/thread-model.js";

it("asks nothing in a thread from before the check, and nothing after a deliberate choice", () => {
  expect(modelPause({ model: "opus" }, undefined)).toBeUndefined();
  expect(modelPause({ model: "opus", [MODEL_CHECK]: READY }, undefined)).toBeUndefined();
});

it("pauses when the program reported another model or confirmed none", () => {
  expect(modelPause({ model: "opus", [MODEL_CHECK]: "reported:fable" }, undefined)).toEqual({ option: "model", wanted: "opus", reported: "fable" });
  expect(modelPause({ model: "opus", [MODEL_CHECK]: UNKNOWN }, undefined)).toEqual({ option: "model", wanted: "opus" });
});

it("compares a Claude family only to that family and exact IDs only to the same version", () => {
  expect(matchesReply("opus", "claude-opus-5-6")).toBe(true);
  expect(matchesReply("opus", "claude-fable-5-2")).toBe(false);
  expect(matchesReply("claude-opus-5-6", "claude-opus-5-5")).toBe(false);
  expect(matchesReply("default", "claude-fable-5-2")).toBe(true);
});

it("starts each program on its own version, even when Default comes first", () => {
  const models = [
    { value: "default", name: "Default" },
    { value: "opus", name: "Opus 5.6" },
    { value: "claude-opus-5-6", name: "Opus 5.6" },
    { value: "gpt-6.3-astra", name: "GPT-6.3-Astra" },
  ];
  expect(startingModel("claude-code", models)).toBe("claude-opus-5-6");
  expect(startingModel("codex", models)).toBe("gpt-6.3-astra");
  expect(startingModel("gemini", models)).toBeUndefined();
  expect(startingModel("claude-code", models.slice(0, 2))).toBe("opus");
});

it.each([
  ["codex", "gpt-6.3-astra", "gpt-6.2-sol"],
  ["claude-code", "claude-opus-5-6", "sonnet"],
])("keeps the Home choice ahead of the %s default", (program, preferred, saved) => {
  const models = [preferred, saved, "default"].map(value => ({ value, name: value }));
  expect(startingModel(program, models, saved)).toBe(saved);
  expect(startingModel(program, models, "default")).toBe("default");
  // Keep the request for the model check even if the new list no longer offers it.
  expect(startingModel(program, models.slice(0, 1), saved)).toBe(saved);
});

it("leaves automatic selection alone when the requested version is absent", () => {
  const models = [
    { value: "default", name: "Default (Opus 5.6)" },
    { value: "opus", name: "Opus 5.5" },
    { value: "gpt-6.2-astra", name: "GPT-6.2-Astra" },
  ];
  expect(startingModel("claude-code", models)).toBeUndefined();
  expect(startingModel("codex", models)).toBeUndefined();
});

it("uses Persistent for Astra only when Codex offers it after model selection", () => {
  const levels = [{ value: "medium" }, { value: "persistent" }];
  expect(startingEffort("codex", "gpt-6.3-astra", levels)).toBe("persistent");
  expect(startingEffort("codex", "gpt-6-astra", levels)).toBe("persistent");
  expect(startingEffort("codex", "gpt-6.2-astra", [{ value: "medium" }])).toBeUndefined();
  expect(startingEffort("codex", "gpt-6.2-sol", levels)).toBeUndefined();
  expect(startingEffort("codex", "default", levels)).toBeUndefined();
  expect(startingEffort("claude-code", "claude-opus-5-6", levels)).toBeUndefined();
});

it("keeps an explicit job effort on Astra", () => {
  const levels = [{ value: "low" }, { value: "persistent" }];
  expect(startingEffort("codex", "gpt-6.3-astra", levels, "low")).toBe("low");
  expect(startingEffort("codex", "gpt-6.3-astra", levels, "high")).toBeUndefined();
});

const CLAUDE_LIST = {
  id: "model",
  choices: [
    { value: "default", name: "Default (recommended)", description: "Fable 5.2" },
    { value: "opus", name: "Opus 5.6", description: null },
    { value: "fable", name: "Fable 5.2", description: null },
    { value: "sonnet", name: "Sonnet 5.6", description: null },
  ],
};

it("opens a new Claude Code thread on its start model, whatever the program recommends that day", () => {
  // Nobody chose a model, so Catervas starts the thread on Opus 5.6. The opening already says so.
  expect(openingSettings("claude-code", { mode: "default" }, CLAUDE_LIST)).toEqual({ mode: "default", model: "opus" });
  // A model that the agent's own settings name comes first.
  expect(openingSettings("claude-code", {}, CLAUDE_LIST, "sonnet")).toEqual({ model: "sonnet" });
});

it("leaves the opening as it is when a model is chosen already, or when none is known", () => {
  const chosen = { model: "fable" };
  expect(openingSettings("claude-code", chosen, CLAUDE_LIST)).toBe(chosen);
  expect(openingSettings("claude-code", { model: "default" }, CLAUDE_LIST)).toEqual({ model: "default" });
  // The first thread of an agent: the program did not list its models yet.
  expect(openingSettings("claude-code", {}, undefined)).toEqual({});
  // The list has no Opus 5.6, and a model that the settings name is not in it: the program decides.
  expect(openingSettings("claude-code", {}, { id: "model", choices: CLAUDE_LIST.choices.slice(2) })).toEqual({});
  expect(openingSettings("claude-code", {}, CLAUDE_LIST, "claude-custom-1")).toEqual({});
});

it("leaves the opening as it is for a thread that asks for a model of its own", () => {
  // A job can ask for a model that this agent does not offer. Its run then stays on the program's own model.
  expect(openingSettings("claude-code", {}, CLAUDE_LIST, undefined, "gpt-6.3-astra")).toEqual({});
  expect(openingSettings("claude-code", {}, CLAUDE_LIST, "sonnet", "gpt-6.3-astra")).toEqual({});
});

it("adds no model to the opening of another program, which takes it with a command", () => {
  const astra = { id: "model", choices: [{ value: "gpt-6.3-astra", name: "GPT-6.3-Astra", description: null }] };
  expect(openingSettings("codex", {}, astra)).toEqual({});
  expect(openingSettings("gemini", {}, astra)).toEqual({});
});
