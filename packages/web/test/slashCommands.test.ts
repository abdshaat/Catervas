import { describe, expect, it } from "vitest";
import type { SlashCommand } from "@catervas/core";
import { choiceFor, commandQuery, matchChoices, matchCommands, menuCommands, needsWords, readCommand, startMenu, unknownCommand, type MenuCommand } from "../src/slashCommands.js";

const command = (name: string, description = "", hint: string | null = null): SlashCommand => ({ name, description, hint });

// As claude-agent-acp 0.116.0 and codex-acp 2.6.0 list them (checked 24 December 2026).
const claude = [
  command("compact", "Free up context", "<optional custom summarization instructions>"),
  command("context", "Show current context usage"),
  command("code-review", "Review the current diff", "[low|medium|high]"),
  command("model", "Set the AI model", "<model>"),
  command("effort", "Set the effort", "<low|medium|high>"),
  command("rename", "Rename the thread", "[name]"),
  command("my-plugin:deploy-app", "Deploy"),
  command("mcp:notes:summary", "A prompt of the connector notes"),
];
const codex = [command("plan", "Turn plan mode on."), command("status", "Display session configuration"), command("review-branch", "Review", "branch name"), command("logout", "Sign out of Codex."), command("$imagegen", "Make a picture")];
const everything = { model: true, effort: true, mode: true, plan: true, thread: true };
const names = (commands: MenuCommand[]) => commands.map((each) => each.name);
const one = (commands: MenuCommand[], name: string) => commands.find((each) => each.name === name)!;

describe("the commands on offer", () => {
  it("adds what Claude Code does not list, and leaves what it lists to it", () => {
    const offered = menuCommands(claude, everything);
    for (const name of ["new", "clear", "resume", "permissions", "plan", "status", "help", "copy", "export"]) expect(one(offered, name).own, name).toBe(name);
    expect(one(offered, "compact").own).toBeNull();
    expect(one(offered, "rename").own).toBeNull();
    // Each name shows once.
    expect(new Set(names(offered)).size).toBe(offered.length);
  });

  it("says that a plan is for this thread only, and not so of a mode, which new threads get too", () => {
    const offered = menuCommands(claude, everything);
    expect(one(offered, "plan").description).toMatch(/in this thread/);
    expect(one(offered, "permissions").description).not.toMatch(/thread/);
  });

  it("leaves /status and /plan to Codex, which lists them", () => {
    const offered = menuCommands(codex, everything);
    expect(one(offered, "status").own).toBeNull();
    expect(one(offered, "plan").own).toBeNull();
    expect(one(offered, "model").own).toBe("model");
  });

  it("runs /model and /effort itself, also where the program lists them, because the program's own change is not reported", () => {
    const offered = menuCommands(claude, everything);
    expect(one(offered, "model").own).toBe("model");
    expect(one(offered, "effort").own).toBe("effort");
    expect(one(offered, "model").listed).toBe(true);
  });

  it("leaves the model to the program where Catervas has no list of models", () => {
    const offered = menuCommands(claude, { ...everything, model: false, mode: false, plan: false });
    expect(one(offered, "model").own).toBeNull();
    expect(names(offered)).not.toContain("permissions");
    expect(names(offered)).not.toContain("plan");
  });

  it("leaves out what needs a thread where there is none, as on Home", () => {
    const offered = names(menuCommands(claude, { ...everything, thread: false }));
    for (const name of ["copy", "export", "clear", "new", "status"]) expect(offered).not.toContain(name);
    expect(offered).toContain("resume");
  });

  it("sets the commands of Catervas, those of the program, skills and connectors apart", () => {
    const offered = menuCommands([...claude, command("$imagegen")], everything);
    expect(one(offered, "new").group).toBe("Catervas");
    expect(one(offered, "model").group).toBe("Catervas");
    expect(one(offered, "compact").group).toBe("Program");
    expect(one(offered, "code-review").group).toBe("Skills");
    expect(one(offered, "$imagegen").group).toBe("Skills");
    expect(one(offered, "$imagegen").text).toBe("$imagegen");
    expect(one(offered, "mcp:notes:summary").group).toBe("Connectors");
  });
});

describe("the words beside a command of the program", () => {
  // As Claude Code 2.1 gives them, in the words of its makers.
  const own = [
    command("mcp", "Manage MCP servers", "[enable|disable|reconnect] [server]"),
    command("reload-skills", "Rescan skill directories and pick up new or changed SKILL.md files without restarting"),
    command("remote-control", "Connect this terminal session to claude.ai/code"),
    command("plugin", "Manage Claude Code plugins"),
    command("autocompact", "Configure the auto-compact window size"),
    command("something-new", "What its maker wrote"),
  ];

  it("are plain for the commands that Catervas knows, and its maker's for the others", () => {
    const offered = menuCommands(own, everything);
    for (const { name, description } of own.slice(0, 5)) {
      const said = one(offered, name).description;
      expect(said, name).not.toBe(description);
      expect(said, name).not.toMatch(/MCP|SKILL\.md|terminal session|window size/);
      // It fits on one line of the menu.
      expect(said.length, name).toBeLessThanOrEqual(80);
    }
    expect(one(offered, "something-new").description).toBe("What its maker wrote");
  });
});

describe("finding a command", () => {
  const offered = menuCommands([...claude, ...codex.slice(2)], everything);

  it("opens while a slash and the start of a name are typed, and not for a path", () => {
    expect(commandQuery("/")).toBe("");
    expect(commandQuery("/com")).toBe("com");
    expect(commandQuery("$ima")).toBe("$ima");
    expect(commandQuery("/compact ")).toBeNull();
    expect(commandQuery("/home/notes")).toBeNull();
    expect(commandQuery("hello /com")).toBeNull();
    expect(commandQuery("")).toBeNull();
  });

  it("matches the start of a name before the start of a word in it, and nothing else", () => {
    expect(names(matchCommands(offered, "re", {}))).toEqual(["resume", "rename", "review-branch", "code-review"]);
    // Neither the middle of a word nor the description counts.
    expect(names(matchCommands(offered, "text", {}))).toEqual([]);
    expect(names(matchCommands(offered, "context", {}))).toEqual(["context"]);
  });

  it("puts the exact name first, whatever is used most", () => {
    const list = menuCommands([command("review-branch"), command("review")], everything);
    expect(names(matchCommands(list, "review", { "review-branch": 9 }))[0]).toBe("review");
  });

  it("ignores the marks between words, and finds Codex skills with or without the dollar sign", () => {
    expect(names(matchCommands(offered, "codereview", {}))).toEqual(["code-review"]);
    expect(names(matchCommands(offered, "deploy", {}))).toEqual(["my-plugin:deploy-app"]);
    expect(names(matchCommands(offered, "ima", {}))).toEqual(["$imagegen"]);
    expect(names(matchCommands(offered, "$ima", {}))).toEqual(["$imagegen"]);
    // A price is not a skill.
    expect(names(matchCommands(offered, "$comp", {}))).toEqual([]);
  });

  it("shows every command for a bare slash, in groups, with the most used first in each", () => {
    const shown = matchCommands(offered, "", { context: 3, "code-review": 1 });
    expect(shown).toHaveLength(offered.length);
    // What Catervas runs itself stands first, then the program's own, the most used of them first.
    expect(shown[0]!.group).toBe("Catervas");
    expect(shown.find((each) => each.group === "Program")!.name).toBe("context");
    const groups = shown.map((each) => each.group);
    expect(groups).toEqual([...groups].sort((a, b) => ["Catervas", "Program", "Skills", "Connectors"].indexOf(a) - ["Catervas", "Program", "Skills", "Connectors"].indexOf(b)));
    expect(shown.find((each) => each.group === "Skills")!.name).toBe("code-review");
  });
});

describe("running a command", () => {
  const offered = menuCommands([...claude, ...codex.slice(2)], everything);

  it("knows which commands must have words after them", () => {
    // In these the words are optional, although one hint has the brackets of a required one.
    for (const name of ["compact", "code-review", "rename", "context", "new"]) expect(needsWords(one(offered, name)), name).toBe(false);
    expect(needsWords(one(offered, "review-branch"))).toBe(true);
    expect(needsWords(one(menuCommands(claude, { ...everything, model: false }), "model"))).toBe(true);
  });

  it("reads a typed command and the words after it", () => {
    expect(readCommand("/compact keep the plan", offered)).toMatchObject({ command: { name: "compact" }, words: "keep the plan" });
    expect(readCommand("/COMPACT", offered)?.command.name).toBe("compact");
    expect(readCommand("/deploy-app now", offered)?.command.name).toBe("my-plugin:deploy-app");
    expect(readCommand("$imagegen a cat", offered)?.command.name).toBe("$imagegen");
    expect(readCommand("/modle", offered)).toBeNull();
    expect(readCommand("hello", offered)).toBeNull();
  });

  it("names an unknown command, so that it is not sent to the model", () => {
    expect(unknownCommand("/modle opus", offered, claude)).toBe("/modle");
    expect(unknownCommand("/compact", offered, claude)).toBeNull();
    expect(unknownCommand("/home/notes.md says no", offered, claude)).toBeNull();
    expect(unknownCommand("hello", offered, claude)).toBeNull();
  });

  it("lets the names through that Claude Code answers but does not list", () => {
    for (const name of ["/cost", "/settings", "/doctor", "/review", "/color", "/reload-plugins"]) expect(unknownCommand(name, offered, claude, "claude-code"), name).toBeNull();
    // Codex has none of these names, and would hand the word to its model.
    expect(unknownCommand("/doctor", menuCommands(codex, everything), codex, "codex")).toBe("/doctor");
  });

  it("calls nothing unknown before the program has said what it knows", () => {
    expect(unknownCommand("/modle", menuCommands([], everything), [])).toBeNull();
  });
});

describe("the values of a command", () => {
  const choices = [
    { value: "claude-opus-5-6", name: "Opus 5.6" },
    { value: "claude-sonnet-5-6", name: "Sonnet 5.6" },
    { value: "max", name: "Max" },
  ];
  it("are found by the start of a word in the name or the value", () => {
    expect(matchChoices(choices, "").length).toBe(3);
    expect(matchChoices(choices, "son").map((each) => each.name)).toEqual(["Sonnet 5.6"]);
    expect(matchChoices(choices, "zzz")).toEqual([]);
  });
  it("take typed words only when they name one value", () => {
    expect(choiceFor(choices, "opus")?.value).toBe("claude-opus-5-6");
    expect(choiceFor(choices, "MAX")?.value).toBe("max");
    // "claude" fits two.
    expect(choiceFor(choices, "claude")).toBeNull();
    expect(choiceFor(choices, "")).toBeNull();
  });
});

describe("the / button of the phone app", () => {
  it("opens the menu in an empty box and keeps what is written in another", () => {
    expect(startMenu("")).toBe("/");
    expect(startMenu("  ")).toBe("/");
    expect(startMenu("hello")).toBe("hello");
  });
});
