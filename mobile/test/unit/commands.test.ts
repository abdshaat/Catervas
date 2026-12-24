import type { PhoneCommands } from "@catervas/remote";
import { describe, expect, it } from "vitest";
import { actOf, actOfRow, phoneMenu, rowsFor, type PhoneMenu } from "../../src/commands";

const choice = (value: string, ...names: string[]) => ({ value, choices: names.map((name) => ({ value: name.toLowerCase(), name, description: null })) });
const read: PhoneCommands = {
  listed: [
    { name: "compact", description: "Shorten the thread", hint: "[instructions]" },
    { name: "rename", description: "Name the thread", hint: "<name>" },
    { name: "plan", description: "Plan first", hint: null },
    { name: "logout", description: "Sign out", hint: null },
    { name: "deploy", description: "Put the site online", hint: null },
  ],
  model: choice("opus", "Opus", "Haiku"),
  effort: choice("low", "Low", "High"),
};
const threads = [{ sessionId: "ses_1", title: "Opening hours", lastActiveAt: 2 }, { sessionId: "ses_2", title: "Slow search", lastActiveAt: 3 }];
const menu = (change: Partial<Parameters<typeof phoneMenu>[0]> = {}): PhoneMenu => phoneMenu({ read, program: "claude-code", session: "ses_1", threads, ...change });
const names = (text: string, of = menu()) => rowsFor(text, of).rows.map((row) => (row.kind === "command" ? row.command.text : row.value.name));

describe("the / menu of the phone", () => {
  it("offers what the phone may do and what the program lists, and leaves out what is done on the computer", () => {
    const all = names("/");
    for (const each of ["/new", "/clear", "/resume", "/model", "/effort", "/copy", "/status", "/help", "/compact", "/deploy"]) expect(all, each).toContain(each);
    for (const each of ["/permissions", "/plan", "/export", "/logout"]) expect(all, each).not.toContain(each);
  });

  it("says of its own commands only what the phone does", () => {
    const words = Object.fromEntries(menu().commands.map((each) => [each.name, each.description]));
    expect(words.status).toBe("Show the agent, the model and the effort");
    expect(words.help).toBe("Show the commands of Catervas");
  });

  it("finds a command by the start of its name, and says when nothing fits", () => {
    expect(names("/mod")).toEqual(["/model"]);
    expect(rowsFor("/zzz", menu())).toEqual({ rows: [], line: "No command starts with /zzz" });
    expect(rowsFor("Hello", menu())).toEqual({ rows: [], line: null });
  });

  it("shows the values of a command, and the newest thread first without the open one", () => {
    expect(names("/model ")).toEqual(["Opus", "Haiku"]);
    expect(names("/model ha")).toEqual(["Haiku"]);
    expect(names("/resume ")).toEqual(["Slow search"]);
    expect(rowsFor("/resume ", menu({ threads: [] })).line).toBe("There is no other thread to go back to");
  });

  it("offers only what a new thread can take where no thread is open", () => {
    const first = menu({ session: null });
    for (const each of ["/new", "/clear", "/status", "/copy"]) expect(names("/", first), each).not.toContain(each);
    expect(names("/resume ", first)).toEqual(["Slow search", "Opening hours"]);
    expect(actOf("/clear", first)).toEqual({ do: "say", text: "/clear needs an open thread." });
  });
});

describe("a message that is sent from the phone", () => {
  it("goes to the agent as it is when it is no command, a path, or a command of the program", () => {
    for (const text of ["Hello /model", "/home/me is full", "/compact keep the names", "/deploy", "$tidy up"]) expect(actOf(text, menu()), text).toEqual({ do: "send", text });
  });

  it("does what Catervas does itself", () => {
    expect(actOf("/new", menu())).toEqual({ do: "new" });
    expect(actOf("/clear", menu())).toEqual({ do: "new" });
    expect(actOf("/Model haiku", menu())).toEqual({ do: "choose", what: "model", value: "haiku", name: "Haiku" });
    expect(actOf("/effort high", menu())).toEqual({ do: "choose", what: "effort", value: "high", name: "High" });
    expect(actOf("/resume slow", menu())).toEqual({ do: "open", session: "ses_2" });
    expect(actOf("/copy 2", menu())).toEqual({ do: "copy", words: "2" });
    expect(actOf("/status", menu())).toEqual({ do: "status" });
    expect(actOf("/help", menu())).toEqual({ do: "help" });
  });

  it("asks for the value that is missing, and says when none fits", () => {
    expect(actOf("/model", menu())).toEqual({ do: "write", text: "/model " });
    expect(actOf("/effort enormous", menu())).toEqual({ do: "say", text: "No choice fits “enormous”." });
  });

  it("does not go to the model with a name that is no command", () => {
    expect(actOf("/modle opus", menu())).toEqual({ do: "unknown", name: "/modle", text: "/modle opus" });
  });

  it("leads to the computer for what a phone does not do", () => {
    for (const name of ["permissions", "plan", "export", "logout"]) expect(actOf(`/${name}`, menu())).toEqual({ do: "say", text: `Use /${name} in Catervas on your computer.` });
  });

  it("goes as it was typed when the Catervas on the computer is from before the menu", () => {
    const older = menu({ read: null });
    expect(rowsFor("/", older)).toEqual({ rows: [], line: null });
    expect(actOf("/model", older)).toEqual({ do: "send", text: "/model" });
  });
});

describe("a row that is pressed", () => {
  const press = (text: string, name: string) => actOfRow(rowsFor(text, menu()).rows.find((row) => (row.kind === "command" ? row.command.text : row.value.name) === name)!, menu());
  it("runs the command, or asks for the words that it needs", () => {
    expect(press("/", "/compact")).toEqual({ do: "send", text: "/compact" });
    expect(press("/", "/rename")).toEqual({ do: "write", text: "/rename " });
    expect(press("/", "/model")).toEqual({ do: "write", text: "/model " });
    expect(press("/model ", "Haiku")).toEqual({ do: "choose", what: "model", value: "haiku", name: "Haiku" });
    expect(press("/resume ", "Slow search")).toEqual({ do: "open", session: "ses_2" });
  });
});
