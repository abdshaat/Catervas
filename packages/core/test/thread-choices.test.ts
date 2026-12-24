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

  it("takes the models of the Model center for an agent that signs in with its keys and plans", () => {
    const picks = { value: "key1 opus", choices: [{ value: "key1 opus", name: "Opus" }, { value: "key1 haiku", name: "Haiku" }] };
    const found = threadChoices(agent({ options: [mode, effort], modelPicks: picks }), session());
    expect(found.model!.route).toEqual({ kind: "pick" });
    expect(found.model!.choices.map((each) => each.name)).toEqual(["Opus", "Haiku"]);
    // A thread's own pick of the key in use is the one shown.
    expect(threadChoices(agent({ options: [mode], modelPicks: picks }), session({ choices: { "catervas.model": "key1 haiku" } })).model!.value).toBe("key1 haiku");
  });

  it("offers nothing that the program does not", () => {
    expect(threadChoices(agent({ options: [] }), session())).toEqual({ mode: null, model: null, effort: null });
  });
});
