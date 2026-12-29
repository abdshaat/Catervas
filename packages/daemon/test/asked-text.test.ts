import { describe, expect, it } from "vitest";
import { askedText } from "../src/asked-text.js";
import { askedInput } from "../src/manager-shared.js";

describe("a step as Discord and Slack ask about it", () => {
  it("is one message for a short one", () => {
    expect(askedText({ tool: "run ls" })).toEqual({ before: null, tool: "run ls" });
  });

  it("says in plain words what the agent asks to do", () => {
    expect(askedText({ tool: "git status", toolKind: "execute" }).tool).toBe("run this command: git status");
    expect(askedText({ tool: "catervas-workspace: list_artifacts", toolKind: "other", ...askedInput({ input: { deleted: false } }) }).tool).toBe("look through the workspace");
  });

  it("tells a job in the words of Catervas", () => {
    expect(askedText({ tool: "catervas-workspace: create_job", toolKind: "other", ...askedInput({ input: { name: "Evening check" }, inWords: "Name: Evening check" }) }).tool).toBe("make a job\nName: Evening check");
  });

  it("says that a long command runs outside the limits of its program", () => {
    const command = `echo ${"x".repeat(6_000)}`;
    const said = askedText({ tool: command, toolKind: "execute", ...askedInput({ toolKind: "execute", input: { command, dangerouslyDisableSandbox: true } }) });
    expect(`${said.before}${said.tool}`).toContain("dangerouslyDisableSandbox");
  });

  it("tells what goes to a service", () => {
    expect(askedText({ tool: "mail: send_email", toolKind: "other", ...askedInput({ input: { to: "ann@example.com" } }) })).toEqual({ before: null, tool: "use the service: Mail: send email\nTo: ann@example.com" });
  });

  it("says where the lines of a changed file are", () => {
    expect(askedText({ tool: "Edit notes.md", toolKind: "edit" }).tool).toBe("change the file: notes.md\n(Catervas shows the lines that change.)");
  });

  it("goes whole before the question when it is long", () => {
    const work = `hand work to alpha: ${"check the text. ".repeat(250)}and the end`;
    const { before, tool } = askedText({ tool: work, toolKind: "other" });
    expect(before).toBe(work);
    expect(tool.length).toBeLessThan(300);
    expect(tool).toContain("all of it is in the messages above");
  });

  it("says when only the start can be shown", () => {
    const { before, tool } = askedText({ tool: "mail: send_email", toolKind: "other", ...askedInput({ input: { body: "x".repeat(50_000) } }) });
    expect(before).toContain("Read the rest in Catervas");
    expect(tool).toContain("use the service: Mail: send email");
    expect(tool).toContain("the start of it is in the messages above");
    expect(askedText({ tool: "x".repeat(40_000) }).before!.length).toBeLessThan(12_200);
  });

  it("says the danger beside the answers, for a short step and for a long one", () => {
    const warnings = ["This deletes a branch on GitHub.", "This turns off or restarts the whole computer."];
    expect(askedText({ tool: "git push origin :old && reboot", toolKind: "execute", warnings }).tool).toBe(
      "run this command: git push origin :old && reboot\nWarning: This deletes a branch on GitHub.\nWarning: This turns off or restarts the whole computer.",
    );
    const long = askedText({ tool: `git push origin :old && echo ${"x".repeat(5_000)}`, toolKind: "execute", warnings });
    expect(long.before).not.toBeNull();
    expect(long.tool).toContain("\nWarning: This deletes a branch on GitHub.");
  });
});
