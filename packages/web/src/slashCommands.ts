import { commandNameOf, isCommandText, type SlashCommand } from "@catervas/core";

/*
 * The rules of the "/" menu (owner, 24 December 2026: it works as in the terminal of Claude Code and Codex). The
 * program answers every command that it lists. The ones that only its terminal can run, such as /resume, Catervas runs
 * itself, and also /model and /effort, because the program does not report the change of a typed /effort.
 */

/** The commands that Catervas runs itself. */
export type OwnCommand = "new" | "clear" | "resume" | "model" | "effort" | "permissions" | "plan" | "status" | "help" | "copy" | "export";

/** What Catervas runs itself comes first, then what the agent's program runs. */
export type CommandGroup = "Catervas" | "Program" | "Skills" | "Connectors";
const GROUPS: CommandGroup[] = ["Catervas", "Program", "Skills", "Connectors"];

export interface MenuCommand extends SlashCommand {
  /** How it is written in a message. */
  text: string;
  group: CommandGroup;
  /** Which of Catervas's own commands it is, or null for one that the program runs. */
  own: OwnCommand | null;
  /** Whether the program lists it too. */
  listed: boolean;
}

/** What can be done from where the box is. */
export interface CommandReach {
  model: boolean;
  effort: boolean;
  /** Whether the agent's mode can be changed. */
  mode: boolean;
  /** Whether the program has a plan mode. */
  plan: boolean;
  /** Whether a thread is open, which some commands are about. */
  thread: boolean;
}

const OWN: { name: OwnCommand; description: string; hint: string | null; when: (reach: CommandReach) => boolean }[] = [
  { name: "new", description: "Open a new thread. This one stays in the list", hint: null, when: (reach) => reach.thread },
  { name: "clear", description: "Start again in a new thread, with nothing remembered. This one stays in the list", hint: null, when: (reach) => reach.thread },
  { name: "resume", description: "Go back to an earlier thread", hint: "[thread]", when: () => true },
  { name: "model", description: "Choose the model", hint: "[model]", when: (reach) => reach.model },
  { name: "effort", description: "Choose how hard it thinks", hint: "[level]", when: (reach) => reach.effort },
  { name: "permissions", description: "Choose what the agent may do without asking, in all its threads", hint: "[mode]", when: (reach) => reach.mode },
  { name: "plan", description: "Plan first and change nothing, in all the agent's threads", hint: "[what to plan]", when: (reach) => reach.plan },
  { name: "status", description: "Show the model, the mode and the account", hint: null, when: (reach) => reach.thread },
  { name: "help", description: "Show the keys and the commands of Catervas", hint: null, when: () => true },
  { name: "copy", description: "Copy the last reply. /copy 2 copies the one before it", hint: "[number]", when: (reach) => reach.thread },
  { name: "export", description: "Save the whole thread as a text file", hint: null, when: (reach) => reach.thread },
];

/** Those that Catervas runs even where the program lists a command of the same name. */
const ALWAYS_OWN = new Set<string>(["model", "effort"]);

/**
 * The built-in commands of Claude Code 2.1 and Codex 0.177, which list them among the skills with no mark of their own.
 * A name that is not here, such as one of a later version, shows under Skills and works the same.
 */
const BUILT_IN = new Set([
  "autocompact", "compact", "config", "context", "effort", "goal", "init", "insights", "list-agents", "logout", "mcp", "model",
  "output-style", "plan", "plugin", "recap", "reload-skills", "remote-control", "rename", "review", "review-branch",
  "review-commit", "skills", "status", "usage",
]);

/** What the program's own commands do, in plain words, where its makers' words are for people who know the program. */
const PLAIN: Record<string, string> = {
  autocompact: "Choose when the program shortens a long thread by itself",
  mcp: "See the connectors of the program and switch them on or off",
  plugin: "Manage the extra packages of Claude Code",
  "reload-skills": "Read the agent's skills again, without a restart",
  "remote-control": "Go on with this work on claude.ai or in the Claude app",
};

/** Names that Claude Code 2.1 answers through its bridge although its list leaves them out (checked 24 December 2026). */
const UNLISTED = new Set([
  "agents", "checkup", "color", "cost", "doctor", "fast", "heapdump", "reload-plugins", "reset", "review", "settings", "skill-doctor", "stats",
]);

/** How a command is written. Codex reads a skill's name with its "$", and takes "/$name" as ordinary text. */
export function commandText(command: Pick<SlashCommand, "name">): string {
  return command.name.startsWith("$") ? command.name : `/${command.name}`;
}

function groupOf(name: string): CommandGroup {
  if (/^mcp(:|__)/.test(name)) return "Connectors";
  return BUILT_IN.has(name) ? "Program" : "Skills";
}

/** Every command on offer, each name once: Catervas's own first, then the program's in its own order. */
export function menuCommands(program: readonly SlashCommand[], reach: CommandReach): MenuCommand[] {
  const names = new Set(program.map((each) => each.name));
  const own = OWN.filter((each) => each.when(reach) && (ALWAYS_OWN.has(each.name) || !names.has(each.name)));
  const taken = new Set<string>(own.map((each) => each.name));
  return [
    ...own.map(({ name, description, hint }) => ({ name, description, hint, text: `/${name}`, group: "Catervas" as const, own: name, listed: names.has(name) })),
    ...program
      .filter((each, index) => !taken.has(each.name) && program.findIndex((other) => other.name === each.name) === index)
      .map((each) => {
        const group = groupOf(each.name);
        return { ...each, description: (group === "Program" ? PLAIN[each.name] : undefined) ?? each.description, text: commandText(each), group, own: null, listed: true };
      }),
  ];
}

/**
 * What has been typed of a command's name, while the box holds a "/" and the start of a name and nothing else, or a
 * "$" for a skill of Codex, which comes with its "$". null when no list of commands can show. A path is no name.
 */
export function commandQuery(text: string): string | null {
  const typed = /^(?:\/([^\s/]*)|(\$[^\s/]*))$/.exec(text);
  return typed ? (typed[1] ?? typed[2]!) : null;
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** A name without its marks, from each of its words on: "code-review" gives "codereview" and "review". */
function starts(name: string): string[] {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
  return words.map((_, index) => plain(words.slice(index).join("")));
}

/**
 * The commands that fit what was typed: the exact name, then names that start with it, then names with a word that
 * does. Neither the middle of a word nor the description counts, as in Codex. Within each, the most used come first,
 * then the order of the list. With nothing typed, all of them show, one group after the other.
 */
export function matchCommands(commands: readonly MenuCommand[], query: string, uses: Readonly<Record<string, number>>): MenuCommand[] {
  const used = (command: MenuCommand) => uses[command.name] ?? 0;
  if (query === "") {
    return [...commands].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || used(b) - used(a));
  }
  const wanted = plain(query);
  const skillsOnly = query.startsWith("$");
  return commands
    .flatMap((command) => {
      if (skillsOnly && !command.name.startsWith("$")) return [];
      if (wanted === "") return [{ command, rank: 1 }];
      const at = starts(command.name).findIndex((from) => from.startsWith(wanted));
      return at === -1 ? [] : [{ command, rank: plain(command.name) === wanted ? 0 : at === 0 ? 1 : 2 }];
    })
    .sort((a, b) => a.rank - b.rank || used(b.command) - used(a.command))
    .map((each) => each.command);
}

/** Whether the program cannot run the command without words after it, so that Enter leaves the person to write them. */
export function needsWords(command: MenuCommand): boolean {
  return command.own === null && command.hint !== null && !command.hint.trim().startsWith("[") && !/optional/i.test(command.hint);
}

/** The command that a message starts with, and the words after it, or null when it starts with none on offer. */
export function readCommand(text: string, commands: readonly MenuCommand[]): { command: MenuCommand; words: string } | null {
  const typed = /^\s*([/$])([^\s/]+)(?:\s+([^]*))?$/.exec(text);
  if (!typed) return null;
  const name = `${typed[1] === "$" ? "$" : ""}${typed[2]!.toLowerCase()}`;
  const command =
    commands.find((each) => each.name.toLowerCase() === name) ??
    // A skill of Codex typed with a slash, and one of a plugin without the plugin's name, as the terminals take them.
    (typed[1] === "/" ? commands.find((each) => each.name.toLowerCase() === `$${name}` || each.name.toLowerCase().endsWith(`:${name}`)) : undefined);
  return command ? { command, words: (typed[3] ?? "").trim() } : null;
}

/**
 * The name a message starts with that is no command, such as "/modle", or null. Sent, it would go to the model as
 * ordinary words. Nothing is called unknown before the program has listed its commands.
 */
export function unknownCommand(text: string, commands: readonly MenuCommand[], listed: readonly SlashCommand[], program?: string): string | null {
  const name = commandNameOf(text);
  if (name === null || listed.length === 0 || readCommand(text, commands)) return null;
  if (program === "claude-code" && UNLISTED.has(name)) return null;
  return `/${name}`;
}

/**
 * Whether the files in the box go with a message. A built-in command reads what follows its name as its own words, so
 * the files stay in the box for the next message. A skill can use them.
 */
export function takesFiles(text: string, commands: readonly MenuCommand[]): boolean {
  if (!isCommandText(text)) return true;
  return readCommand(text, commands)?.command.group === "Skills";
}

export interface CommandChoice {
  value: string;
  name: string;
  description?: string | null;
}

/** The values that fit what was typed after a command, such as the models after "/model ". */
export function matchChoices<T extends CommandChoice>(choices: readonly T[], query: string): T[] {
  const wanted = plain(query);
  if (wanted === "") return [...choices];
  return choices.filter((choice) => plain(choice.value) === wanted || [...starts(choice.name), ...starts(choice.value)].some((from) => from.startsWith(wanted)));
}

/** The one value that the typed words name, or null when they name none or several. */
export function choiceFor<T extends CommandChoice>(choices: readonly T[], words: string): T | null {
  const wanted = plain(words);
  if (wanted === "") return null;
  const exact = choices.find((choice) => plain(choice.value) === wanted || plain(choice.name) === wanted);
  const found = matchChoices(choices, words);
  return exact ?? (found.length === 1 ? found[0]! : null);
}

/** What the / button of the phone app leaves in the box: a "/" in an empty one, which opens the list, and what is written in another. */
export function startMenu(text: string): string {
  return text.trim() === "" ? "/" : text;
}

const USES = "catervas.commands";

/** How often this person ran each command in this browser. */
export function commandUses(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(USES) ?? "{}");
    return typeof saved === "object" && saved !== null && !Array.isArray(saved) ? (saved as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function countUse(name: string): void {
  try {
    const uses = commandUses();
    localStorage.setItem(USES, JSON.stringify({ ...uses, [name]: (uses[name] ?? 0) + 1 }));
  } catch {
    // Without storage the list keeps the program's order.
  }
}
