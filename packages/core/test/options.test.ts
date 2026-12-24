import { describe, expect, it } from "vitest";
import { withoutRecommendedTwin, type HarnessOption } from "../src/index.js";

// The model list as Claude Code reported it to Catervas on 2026-11-14.
const claudeCode: HarnessOption = {
  id: "model",
  name: "Model",
  description: "AI model to use",
  category: "model",
  value: "default",
  choices: [
    { value: "default", name: "Default (recommended)", description: "Sonnet" },
    { value: "sonnet", name: "Sonnet 5.5", description: "Sonnet 5.5 · Efficient for routine tasks" },
    { value: "fable", name: "Fable 5.2", description: "Fable 5.2 · Most capable for your hardest and longest-running tasks" },
    { value: "opus", name: "Opus 5.5", description: "Opus 5.5 · Best for everyday, complex tasks" },
    { value: "haiku", name: "Haiku 5.5", description: "Haiku 5.5 · Fastest for quick answers" },
  ],
};

describe("the recommended model", () => {
  it("stays automatic even when its description names an available model", () => {
    const shown = withoutRecommendedTwin(claudeCode);
    expect(shown.choices.map((choice) => choice.value)).toEqual(["default", "sonnet", "fable", "opus", "haiku"]);
    expect(shown.value).toBe("default");
  });

  it("leaves another chosen model chosen", () => {
    expect(withoutRecommendedTwin({ ...claudeCode, value: "opus" }).value).toBe("opus");
  });

  it("does not select Opus from a full model name in its description", () => {
    const choices = claudeCode.choices.map((choice) =>
      choice.value === "default" ? { ...choice, description: "claude-opus-5-5" } : choice,
    );
    expect(withoutRecommendedTwin({ ...claudeCode, choices }).value).toBe("default");
  });

  it("is kept when the model it stands for is not listed", () => {
    const choices = claudeCode.choices.map((choice) =>
      choice.value === "default" ? { ...choice, description: "Mystery 9" } : choice,
    );
    expect(withoutRecommendedTwin({ ...claudeCode, choices })).toEqual({ ...claudeCode, choices });
  });

  it("is only looked for among models", () => {
    const effort = { ...claudeCode, id: "effort", category: "thought_level" };
    expect(withoutRecommendedTwin(effort)).toEqual(effort);
  });
});
