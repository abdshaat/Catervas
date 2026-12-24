import { describe, expect, it } from "vitest";
import { commandNameOf, isCommandText, takesWorkspaceNote } from "../src/index.js";

describe("a message that is a command to the agent's program", () => {
  it("starts with a slash and a name", () => {
    expect(isCommandText("/compact")).toBe(true);
    expect(isCommandText("  /model opus")).toBe(true);
    expect(isCommandText("/my-plugin:review the login")).toBe(true);
    expect(commandNameOf("/Model opus")).toBe("model");
  });

  it("is not a path, a bare slash or a slash later in the message", () => {
    for (const text of ["/home/notes.md says no", "/", "/ hello", "run /compact", "hello", ""]) {
      expect(isCommandText(text), text).toBe(false);
      expect(commandNameOf(text), text).toBeNull();
    }
  });

  it("takes no workspace note, and a message that starts with a path does", () => {
    expect(takesWorkspaceNote("/compact")).toBe(false);
    expect(takesWorkspaceNote("/home/notes.md says no")).toBe(true);
  });
});
