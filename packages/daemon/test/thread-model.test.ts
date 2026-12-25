import { expect, it } from "vitest";
import { matchesReply, MODEL_CHECK, modelPause, READY, UNKNOWN } from "../src/thread-model.js";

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
