import { commandNameOf } from "@catervas/core";
import type { PhoneCommands } from "@catervas/remote";
import { choiceFor, commandQuery, matchChoices, matchCommands, menuCommands, needsWords, readCommand, unknownCommand, type CommandChoice, type MenuCommand } from "./slashCommands";

/*
 * The "/" menu of a phone, in the phone app (mobile/) and in its browser (dashboard/), by the rules of slashCommands.ts. It has no
 * drawing and does nothing itself: it says which rows show, and what a press or a message comes to.
 */

/** Done at the computer only: what the agent may do without asking, its sign-out, and a file for the computer. */
const AT_THE_COMPUTER = new Set(["permissions", "plan", "export", "logout"]);
/** About the open thread. */
const OF_A_THREAD = new Set(["new", "clear", "status", "copy"]);

/** What the phone does less of than the dashboard. */
const HERE: Record<string, string> = { status: "Show the agent, the model and the effort", help: "Show the commands of Catervas" };

export interface Value extends CommandChoice {
  /** What is given back: the value itself, or the thread's id for /resume. */
  id: string;
  current?: boolean;
}
export interface PhoneMenu {
  read: PhoneCommands | null;
  program: string;
  session: string | null;
  commands: MenuCommand[];
  threads: Value[];
}
export type Row = { kind: "command"; command: MenuCommand } | { kind: "value"; command: MenuCommand; value: Value };
/** What a message or a press comes to. */
export type Act =
  | { do: "send"; text: string }
  /** Leave this in the message box. */
  | { do: "write"; text: string }
  | { do: "say"; text: string }
  | { do: "unknown"; name: string; text: string }
  /** `words` are what the person wrote after the command. They become the beginning of the new message. */
  | { do: "new"; words?: string }
  | { do: "open"; session: string }
  | { do: "choose"; what: "model" | "effort"; value: string; name: string }
  | { do: "copy"; words: string }
  | { do: "status" }
  | { do: "help" };

/** `read` is null while the computer did not say its commands, or cannot. Then every message goes as it was typed. */
export function phoneMenu({ read, program, session, threads }: { read: PhoneCommands | null; program: string; session: string | null; threads: readonly { sessionId: string; title: string | null; lastActiveAt: number }[] }): PhoneMenu {
  const reach = { may: true, model: read?.model != null, effort: read?.effort != null, mode: false, plan: false, thread: session !== null };
  return {
    read,
    program,
    session,
    commands: read
      ? menuCommands(read.listed, reach)
          .filter((each) => !AT_THE_COMPUTER.has(each.name))
          .map((each) => (each.own && HERE[each.own] ? { ...each, description: HERE[each.own]! } : each))
      : [],
    threads: threads
      .filter((each) => each.sessionId !== session)
      .sort((a, b) => b.lastActiveAt - a.lastActiveAt)
      .map((each) => {
        const name = each.title?.trim() || "New thread";
        return { id: each.sessionId, value: name, name };
      }),
  };
}

/** The values of a command of Catervas that takes one, or null for one that takes none. */
function valuesOf(command: MenuCommand, menu: PhoneMenu): Value[] | null {
  if (command.own === "resume") return menu.threads;
  if (command.own !== "model" && command.own !== "effort") return null;
  const choice = menu.read?.[command.own];
  return (choice?.choices ?? []).map((each) => ({ ...each, id: each.value, current: each.value === choice!.value }));
}

/** The rows for what is in the message box, or one line where there is none to press. */
export function rowsFor(text: string, menu: PhoneMenu): { rows: Row[]; line: string | null } {
  const query = commandQuery(text);
  if (query !== null) {
    const rows = matchCommands(menu.commands, query, {}).map((command) => ({ kind: "command" as const, command }));
    return { rows, line: rows.length === 0 && menu.commands.length > 0 && text.startsWith("/") ? `No command starts with ${text}` : null };
  }
  const typed = readCommand(text, menu.commands);
  if (!typed) return { rows: [], line: null };
  const { command, words } = typed;
  const values = valuesOf(command, menu);
  const rows = matchChoices(values ?? [], words).map((value) => ({ kind: "value" as const, command, value }));
  if (rows.length > 0 || words !== "") return { rows, line: null };
  if (command.own === "resume") return { rows, line: "There is no other thread to go back to" };
  return { rows, line: command.hint };
}

function runs(command: MenuCommand, words: string, menu: PhoneMenu): Act {
  switch (command.own) {
    case "new":
    case "clear":
      return words === "" ? { do: "new" } : { do: "new", words };
    case "status":
    case "help":
      return { do: command.own };
    case "copy":
      return { do: "copy", words };
    case "model":
    case "effort":
    case "resume": {
      if (words === "") return { do: "write", text: `${command.text} ` };
      const values = valuesOf(command, menu) ?? [];
      const value = choiceFor(values, words);
      if (value) return chosen(command, value);
      // The program can know a value that Catervas does not offer, such as the full name of a model.
      if (command.listed) return { do: "send", text: `${command.text} ${words}` };
      return { do: "say", text: matchChoices(values, words).length > 1 ? `More than one choice fits “${words}”. Press one in the list.` : `No choice fits “${words}”.` };
    }
    default:
      return { do: "send", text: words === "" ? command.text : `${command.text} ${words}` };
  }
}

function chosen(command: MenuCommand, value: Value): Act {
  return command.own === "resume" ? { do: "open", session: value.id } : { do: "choose", what: command.own as "model" | "effort", value: value.id, name: value.name };
}

/** What a message comes to when the person sends it. */
export function actOf(message: string, menu: PhoneMenu): Act {
  const text = message.trim();
  if (menu.read === null) return { do: "send", text };
  // Codex reads "$name" anywhere in a message, so such a message goes as it was typed.
  const typed = text.startsWith("$") ? null : readCommand(text, menu.commands);
  if (typed) return runs(typed.command, typed.words, menu);
  const name = commandNameOf(text)?.toLowerCase();
  if (name && AT_THE_COMPUTER.has(name)) return { do: "say", text: `Use /${name} in Catervas on your computer.` };
  if (name && menu.session === null && OF_A_THREAD.has(name)) return { do: "say", text: `/${name} needs an open thread.` };
  const unknown = unknownCommand(text, menu.commands, menu.read.listed, menu.program);
  return unknown === null ? { do: "send", text } : { do: "unknown", name: unknown, text };
}

/** What a press on a row comes to. */
export function actOfRow(row: Row, menu: PhoneMenu): Act {
  if (row.kind === "value") return chosen(row.command, row.value);
  return needsWords(row.command) ? { do: "write", text: `${row.command.text} ` } : runs(row.command, "", menu);
}
