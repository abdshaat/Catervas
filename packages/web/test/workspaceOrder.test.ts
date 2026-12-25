import { describe, expect, it } from "vitest";
import { moveWorkspace, stepWorkspace } from "../src/workspaceOrder";

const ids = ["a", "b", "c"];

describe("moving a workspace in the sidebar", () => {
  it("puts the dragged workspace just above or just below the one it is dropped on", () => {
    expect(moveWorkspace(ids, "c", "a", "before")).toEqual(["c", "a", "b"]);
    expect(moveWorkspace(ids, "c", "a", "after")).toEqual(["a", "c", "b"]);
    expect(moveWorkspace(ids, "a", "c", "after")).toEqual(["b", "c", "a"]);
    expect(moveWorkspace(ids, "a", "c", "before")).toEqual(["b", "a", "c"]);
    expect(moveWorkspace(ids, "b", "a", "before")).toEqual(["b", "a", "c"]);
  });

  it("changes nothing when dropped on itself or when a workspace is unknown", () => {
    expect(moveWorkspace(ids, "b", "b", "after")).toEqual(ids);
    expect(moveWorkspace(ids, "x", "a", "before")).toEqual(ids);
    expect(moveWorkspace(ids, "a", "x", "before")).toEqual(ids);
  });

  it("moves a step up or down, and not past either end", () => {
    expect(stepWorkspace(ids, "b", -1)).toEqual(["b", "a", "c"]);
    expect(stepWorkspace(ids, "b", 1)).toEqual(["a", "c", "b"]);
    expect(stepWorkspace(ids, "a", -1)).toEqual(ids);
    expect(stepWorkspace(ids, "c", 1)).toEqual(ids);
  });
});
