import { describe, expect, it } from "vitest";
import { threadChoices } from "../src/thread-choices.js";

const option = (id: string, category: string, value: string, values: string[]) => ({ id, name: id, description: null, category, value, choices: values.map((each) => ({ value: each, name: each, description: null })) });
const mode = option("mode", "mode", "default", ["default", "plan", "bypassPermissions"]);
const model = option("model", "model", "opus", ["opus", "haiku"]);
const effort = option("reasoning_effort", "thought_level", "low", ["low", "high"]);
const agent = (extra: object = {}) => ({ id: "a", options: [mode, model, effort], ...extra }) as never;
const session = (extra: object = {}) => ({ id: "s", ...extra }) as never;

describe("the mode, the model and the effort of a thread", () => {
  it("changes the model and the effort of the thread alone, and the mode of the whole agent", () => {
    const found = threadChoices(agent(), session({ choices: { model: "haiku" } }));
    expect(found.model).toMatchObject({ value: "haiku", route: { kind: "thread", option: "model" } });
    expect(found.effort).toMatchObject({ value: "low", route: { kind: "thread", option: "reasoning_effort" } });
    expect(found.mode).toMatchObject({ value: "default", route: { kind: "agent", option: "mode" } });
  });

  it("changes the agent's own choice where no thread is open", () => {
    expect(threadChoices(agent(), null).model!.route).toEqual({ kind: "agent", option: "model" });
  });

  it("offers nothing that the program does not", () => {
    expect(threadChoices(agent({ options: [] }), session())).toEqual({ mode: null, model: null, effort: null });
  });
});
