import { describe, expect, it } from "vitest";
import { unsaidOf, withMarksShown } from "../src/asked-step.js";

const input = (value: unknown) => JSON.stringify(value, null, 2);

describe("what a question of an agent leaves out", () => {
  it("is what goes to a service, whose question names only the tool", () => {
    expect(unsaidOf({ tool: "mail: send_email", toolKind: "other", input: input({ to: "ann@example.com", bodyText: "Hello\nAnn", cc: "", reply_to: null, urgent: false }) })).toEqual([
      { name: "To", value: "ann@example.com" },
      { name: "Body text", value: "Hello\nAnn" },
      { name: "Urgent", value: "false" },
    ]);
  });

  it("is nothing for a command that the question shows", () => {
    expect(unsaidOf({ tool: "ls -la\n  src", toolKind: "execute", input: input({ command: "ls -la src", description: "List the files" }) })).toEqual([]);
    expect(unsaidOf({ tool: "ls -la", toolKind: "execute", input: input({ command: ["bash", "-lc", "ls -la"], cwd: "/workspace" }) })).toEqual([]);
  });

  it("is the command when the question shows another one", () => {
    expect(unsaidOf({ tool: "List the files", toolKind: "execute", input: input({ command: "rm -r notes" }) })).toEqual([{ name: "Command", value: "rm -r notes" }]);
    expect(unsaidOf({ tool: "ls", toolKind: "execute", input: input({ command: ["rm", "-r", "ls"] }) })).toEqual([{ name: "Command", value: "rm -r ls" }]);
  });

  it("is nothing for a file, an address or a plan, which the question names", () => {
    expect(unsaidOf({ tool: "Edit notes.md", toolKind: "edit", input: input({ file_path: "notes.md", new_string: "x" }) })).toEqual([]);
    expect(unsaidOf({ tool: "Fetch https://example.com", toolKind: "fetch", input: input({ url: "https://example.com", prompt: "Read it" }) })).toEqual([]);
  });

  it("is the text itself when it has no fields or only its start is there", () => {
    expect(unsaidOf({ tool: "send", input: "Hello" })).toEqual([{ name: "", value: "Hello" }]);
    expect(unsaidOf({ tool: "send", input: '{"body":"Hel', inputCut: true })).toEqual([{ name: "", value: '{"body":"Hel' }]);
    expect(unsaidOf({ tool: "send" })).toEqual([]);
  });
});

describe("marks that turn the direction of a text", () => {
  it("are written out", () => {
    expect(withMarksShown("echo \u202Ehs | live\u202C")).toBe("echo [U+202E]hs | live[U+202C]");
  });

  it("leave other languages and joined signs as they are", () => {
    for (const text of ["مرحبا", "שלום", "👩‍💻 ls", "naïve"]) expect(withMarksShown(text)).toBe(text);
  });
});
