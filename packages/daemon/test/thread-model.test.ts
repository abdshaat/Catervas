import { expect, it } from "vitest";
import { matchesReply, MODEL_CHECK, modelPause, READY } from "../src/thread-model.js";

it("asks once for an ambiguous old saved model and accepts a deliberate choice", () => {
  expect(modelPause({ model: "opus" }, undefined)).toMatchObject({ wanted: "opus", legacy: true });
  expect(modelPause({ model: "opus", [MODEL_CHECK]: READY }, undefined)).toBeUndefined();
});

it("compares a Claude family only to that family and exact IDs only to the same version", () => {
  expect(matchesReply("opus", "claude-opus-5-6")).toBe(true);
  expect(matchesReply("opus", "claude-fable-5-2")).toBe(false);
  expect(matchesReply("claude-opus-5-6", "claude-opus-5-5")).toBe(false);
  expect(matchesReply("default", "claude-fable-5-2")).toBe(true);
});
