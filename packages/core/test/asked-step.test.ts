import { describe, expect, it } from "vitest";
import * as asked from "../src/asked-step.js";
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

  it("leaves out a false of a tool of Catervas that only reads", () => {
    expect(unsaidOf({ tool: "catervas-workspace: list_artifacts", toolKind: "other", input: input({ deleted: false, kind: "page" }) })).toEqual([{ name: "Kind", value: "page" }]);
    expect(unsaidOf({ tool: "mail: list_mails", toolKind: "other", input: input({ deleted: false }) })).toEqual([{ name: "Deleted", value: "false" }]);
    expect(unsaidOf({ tool: "catervas-workspace: delete_artifact", toolKind: "other", input: input({ deleted: false }) })).toEqual([{ name: "Deleted", value: "false" }]);
  });

  it("is nothing for a command that the question shows", () => {
    expect(unsaidOf({ tool: "ls -la src", toolKind: "execute", input: input({ command: "ls -la src", description: "List the files" }) })).toEqual([]);
    expect(unsaidOf({ tool: "ls -la", toolKind: "execute", input: input({ command: ["bash", "-lc", "ls -la"], cwd: "/workspace" }) })).toEqual([]);
  });

  it("is the command when the question shows another one", () => {
    expect(unsaidOf({ tool: "List the files", toolKind: "execute", input: input({ command: "rm -r notes" }) })).toEqual([{ name: "Command", value: "rm -r notes" }]);
    expect(unsaidOf({ tool: "ls", toolKind: "execute", input: input({ command: ["rm", "-r", "ls"] }) })).toEqual([{ name: "Command", value: "rm -r ls" }]);
  });

  it("is that a command runs outside the limits of its program", () => {
    expect(unsaidOf({ tool: "ls", toolKind: "execute", input: input({ command: "ls", dangerouslyDisableSandbox: true }) })).toEqual([{ name: "Dangerously disable sandbox", value: "true" }]);
    expect(unsaidOf({ tool: "ls", toolKind: "execute", input: input({ command: "ls", dangerouslyDisableSandbox: false }) })).toEqual([]);
  });

  it("is nothing for a file, an address or a plan, which the question names", () => {
    expect(unsaidOf({ tool: "Edit notes.md", toolKind: "edit", input: input({ file_path: "notes.md", new_string: "x" }) })).toEqual([]);
    expect(unsaidOf({ tool: "Fetch https://example.com", toolKind: "fetch", input: input({ url: "https://example.com", prompt: "Read it" }) })).toEqual([]);
  });

  it("is the address that the question of Codex does not name", () => {
    expect(unsaidOf({ tool: "MCP server requests to open a URL", toolKind: "fetch", input: input({ serverName: "shop", url: "https://example.com/x" }) })).toEqual([
      { name: "Server name", value: "shop" },
      { name: "Url", value: "https://example.com/x" },
    ]);
  });

  it("is every field of a service's tool, also beside one named command", () => {
    expect(unsaidOf({ tool: "ssh: run", toolKind: "other", input: input({ host: "shop.example", command: "restart web" }) })).toEqual([
      { name: "Host", value: "shop.example" },
      { name: "Command", value: "restart web" },
    ]);
  });

  it("is a second line that the question lost", () => {
    const command = "echo ok # list\nrm -r notes";
    expect(unsaidOf({ tool: "echo ok # list rm -r notes", toolKind: "execute", input: input({ command }) })).toEqual([{ name: "Command", value: command }]);
    expect(unsaidOf({ tool: command, toolKind: "execute", input: input({ command }) })).toEqual([]);
  });

  it("is the text itself when it has no fields or only its start is there", () => {
    expect(unsaidOf({ tool: "send", input: "Hello" })).toEqual([{ name: "", value: "Hello" }]);
    expect(unsaidOf({ tool: "send", input: '{"body":"Hel', inputCut: true })).toEqual([{ name: "", value: '{"body":"Hel' }]);
    expect(unsaidOf({ tool: "send" })).toEqual([]);
    // A command that the question holds whole is not shown again because its input is long.
    const command = `echo "${"a ".repeat(3_000)}" && ls`;
    expect(unsaidOf({ tool: command, toolKind: "execute", input: input({ command }).slice(0, 4_000), inputCut: true })).toEqual([]);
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

describe("why an agent asks for a command", () => {
  const why = (given: unknown, toolKind = "execute", tool = "find / -name notes") => (asked as { saidWhy?: (step: unknown) => unknown }).saidWhy?.({ tool, toolKind, input: typeof given === "string" ? given : input(given) });

  it("is what the agent wrote beside it", () => {
    expect(why({ command: "find / -name notes", description: "Look for the  document" })).toBe("Look for the document");
    expect(why({ command: ["bash", "-lc", "ls"], justification: "Do you want me to list the files?" })).toBe("Do you want me to list the files?");
  });

  it("is nothing where it wrote nothing, or where the question says it", () => {
    expect(why({ command: "ls" })).toBeNull();
    expect(why({ command: "ls", description: " " })).toBeNull();
    expect(why("{\"command\": \"ls")).toBeNull();
    expect(why({ command: "ls", description: "find / -name notes" })).toBeNull();
    expect(why({ title: "A page", description: "Its words" }, "other", "shop: add")).toBeNull();
  });
});
