import type { ToolKind } from "./events.js";

/*
 * Plain warnings on a step that waits for the person's yes. The question for `git push --force` looked the same as the
 * one for `git status`, and a file outside the project looked like one inside it (user test of 29 December 2026). A
 * person who does not know the commands cannot tell them apart, so Catervas names the common dangers. It knows only
 * these: a step without a warning is not shown to be safe, and no screen says so.
 */

/** Where the agent works, as its program sees the places. */
export interface AskedPlaces {
  /** The agent's project folder. */
  folder: string;
  /** The agent's own home folder, which holds its settings and sign-ins. */
  home: string;
  /** Its folders by other names, such as where a link leads. What lies in one of them is not outside. */
  also?: readonly string[];
  /** The agent runs in a container, so that it does not reach the other programs of the computer. */
  contained?: boolean;
}

const SAYS = {
  force: "This replaces the history of a branch on GitHub. Work of other people on that branch can be lost.",
  branch: "This deletes a branch on GitHub.",
  discard: "This throws away changes that are not saved in a commit. They do not come back.",
  programs: "This stops every program on this computer that has these words in its name, also your own and those of other agents.",
  project: "This deletes everything in the project folder. It does not come back.",
  history: "This deletes the history of the project on this computer, with all work that is not on GitHub.",
  home: "This deletes the agent's own home folder, with its settings and sign-ins.",
  outside: "This deletes files outside the project folder of the agent. They do not come back.",
  admin: "This runs with the rights of the administrator, so it can change the whole computer.",
  download: "This runs a program straight from the internet. Nobody read it first.",
  repository: "This deletes a whole repository on GitHub.",
  open: "This makes a repository public: everybody can read its code and its history.",
  publish: "This publishes a package for everybody.",
  database: "This deletes data from a database.",
  disk: "This writes over a whole disk.",
  power: "This turns off or restarts the whole computer.",
  search: "This looks in a folder outside the project folder of the agent. Check the place before you say yes.",
  file: "This file is outside the project folder of the agent. Check the path before you say yes.",
} as const;

/* ---------- Reading a command ---------- */

interface Command {
  words: string[];
  /** The programs before it in its pipeline, such as "curl" in `curl … | sh`. */
  before: string[];
}

interface Frame {
  words: string[];
  word: string | null;
  before: string[];
  /** Inside double quotes. */
  quoted: boolean;
  /** What ends the frame: a bracket, or the second of two backticks. */
  end: ")" | "`" | "";
  /** The marks before the bracket, such as "$" or "<". */
  mark: string;
}

const SHELL = /^(?:ba|z|da|k|fi)?sh$/;
const nameOf = (word: string | undefined) => (word ?? "").split("/").at(-1)!;

/** The commands in a line of shell, also those inside others. It reads each sign one time, so a long text takes no longer than its length. */
function commandsIn(text: string, depth = 0): Command[] {
  const out: Command[] = [];
  const frame = (end: Frame["end"], mark = ""): Frame => ({ words: [], word: null, before: [], quoted: false, end, mark });
  const stack = [frame("")];
  let documents: string[] = [];
  let shellReads = false;
  const top = () => stack[stack.length - 1]!;
  const add = (part: string) => void (top().word = (top().word ?? "") + part);
  const endWord = () => {
    const now = top();
    if (now.word !== null) now.words.push(now.word);
    now.word = null;
  };
  const endCommand = (piped = false) => {
    endWord();
    const now = top();
    if (now.words.length > 0) out.push({ words: now.words, before: now.before });
    now.before = piped && now.words.length > 0 ? [...now.before.slice(-8), nameOf(now.words[0])] : [];
    now.words = [];
  };
  const close = () => {
    // Cut short, because each level of a deep nest holds the name of the one inside it.
    const first = nameOf((top().words[0] ?? top().word ?? "").slice(-40));
    endCommand();
    const { mark } = stack.pop()!;
    if (mark !== "") add(`${mark}(${first})`);
  };
  let i = 0;
  while (i < text.length) {
    const sign = text[i]!;
    const now = top();
    if (sign === "\\") {
      if (text[i + 1] !== "\n") add(text[i + 1] ?? "");
      i += 2;
    } else if (sign === '"') {
      now.quoted = !now.quoted;
      add("");
      i++;
    } else if (sign === "`") {
      if (now.end === "`") close();
      else stack.push(frame("`", "$"));
      i++;
    } else if (sign === "$" && text[i + 1] === "(") {
      stack.push(frame(")", "$"));
      i += 2;
    } else if (now.quoted) {
      add(sign);
      i++;
    } else if (sign === "'") {
      const end = text.indexOf("'", i + 1);
      add(text.slice(i + 1, end === -1 ? undefined : end));
      i = end === -1 ? text.length : end + 1;
    } else if ((sign === "<" || sign === ">") && text[i + 1] === "(") {
      stack.push(frame(")", sign));
      i += 2;
    } else if (sign === "(") {
      stack.push(frame(")"));
      i++;
    } else if (sign === ")") {
      if (now.end === ")") close();
      else endCommand();
      i++;
    } else if (sign === "<" && text[i + 1] === "<" && text[i + 2] !== "<") {
      const found = /^<<-?\s{0,8}(?:'([^'\n]{1,80})'|"([^"\n]{1,80})"|\\?([\w.-]{1,80}))/.exec(text.slice(i, i + 100));
      endWord();
      if (found) {
        documents.push(found[1] ?? found[2] ?? found[3]!);
        shellReads ||= now.words.some((word) => SHELL.test(nameOf(word)));
      }
      i += found ? found[0].length : 2;
    } else if (sign === "\n") {
      endCommand();
      i++;
      // The lines of a text given to the command are not commands, unless a shell reads them.
      for (const end of documents) {
        const from = i;
        for (;;) {
          const stop = text.indexOf("\n", i);
          const line = text.slice(i, stop === -1 ? undefined : stop);
          const last = i;
          i = stop === -1 ? text.length : stop + 1;
          if (line.trim() === end || stop === -1) {
            if (shellReads && depth < 3) out.push(...commandsIn(text.slice(from, last), depth + 1));
            break;
          }
        }
      }
      documents = [];
      shellReads = false;
    } else if (sign === "&" && (text[i - 1] === ">" || text[i + 1] === ">")) {
      i++;
    } else if (sign === ";" || sign === "&" || sign === "|") {
      const twice = text[i + 1] === sign;
      endCommand(sign === "|" && !twice);
      i += twice ? 2 : 1;
    } else if (/\s/.test(sign)) {
      endWord();
      i++;
    } else if (sign === "#" && now.word === null) {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
    } else {
      add(sign);
      i++;
    }
  }
  while (stack.length > 1) close();
  endCommand();
  return out;
}

const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "time"]);
const RUNNERS = new Set(["sudo", "doas", "env", "nohup", "command", "exec", "nice", "ionice", "timeout", "xargs", "stdbuf", "setsid"]);
/** The options of those that take the next word with them. */
const WITH_VALUE = new Set(["-u", "-g", "-I", "-n", "-P", "-L", "-c", "-k", "-s", "-C"]);

/** The program that a command runs in the end, without the ones that only start it, such as `sudo` and `env`. */
function started(command: Command): { name: string; args: string[]; by: string[] } {
  const words = [...command.words];
  const by: string[] = [];
  while (words.length > 0) {
    const first = words[0]!;
    if (KEYWORDS.has(first) || /^\w+=/.test(first)) {
      words.shift();
      continue;
    }
    if (!RUNNERS.has(nameOf(first))) break;
    by.push(nameOf(words.shift()));
    while (words.length > 0 && (words[0]!.startsWith("-") || /^\d+(?:\.\d+)?[smhd]?$/.test(words[0]!))) if (WITH_VALUE.has(words.shift()!)) words.shift();
  }
  return { name: nameOf(words[0]), args: words.slice(1), by };
}

/* ---------- Places ---------- */

/** A path without "." and "..". */
function flatPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "" && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

const within = (path: string, folder: string) => path === folder || path.startsWith(folder === "/" ? "/" : `${folder}/`);
/** Places for things that nobody keeps. */
const TEMPORARY = ["/tmp", "/var/tmp", "/private/tmp", "/var/folders", "/private/var/folders", "/dev/null"];

/** Where a path leads, or null when it holds something that only the shell knows. */
function placeOf(path: string, from: string | null, home: string): string | null {
  const whole = path.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  if (/[$`]/.test(whole)) return null;
  if (whole.startsWith("/")) return flatPath(whole);
  return from === null || whole.startsWith("~") ? null : flatPath(`${from}/${whole}`);
}

/* ---------- The dangers ---------- */

const has = (args: readonly string[], short: string, ...long: string[]) => args.some((arg) => long.some((each) => arg === each || arg.startsWith(`${each}=`)) || (short !== "" && /^-[a-zA-Z]+$/.test(arg) && [...short].some((letter) => arg.includes(letter))));
const DATABASES = new Set(["psql", "mysql", "mariadb", "sqlite3", "sqlcmd", "duckdb", "mongosh", "wrangler", "supabase", "npx", "pnpm", "bunx"]);
const DELETES_DATA = /\b(?:drop\s+(?:table|database|schema)|truncate\s+table)\b/i;

function gitDangers(all: readonly string[], say: (danger: keyof typeof SAYS) => void): void {
  let at = 0;
  while (all[at]?.startsWith("-")) at += all[at] === "-C" || all[at] === "-c" ? 2 : 1;
  const [name, ...args] = all.slice(at);
  if (name === "push" && !has(args, "n", "--dry-run")) {
    if (has(args, "f", "--force", "--force-with-lease", "--mirror") || args.some((arg) => /^\+./.test(arg))) say("force");
    if (has(args, "d", "--delete") || args.some((arg) => /^:./.test(arg))) say("branch");
  }
  if (name === "reset" && has(args, "", "--hard")) say("discard");
  if (name === "clean" && has(args, "f", "--force") && !has(args, "n", "--dry-run")) say("discard");
  if (name === "checkout" && (args.includes("--") || args.includes(".") || has(args, "f", "--force"))) say("discard");
  if (name === "switch" && has(args, "f", "--force", "--discard-changes")) say("discard");
  if (name === "restore" && (!has(args, "S", "--staged") || has(args, "W", "--worktree"))) say("discard");
  if (name === "stash" && (args[0] === "drop" || args[0] === "clear")) say("discard");
}

function commandDangers(commands: readonly Command[], places: AskedPlaces, say: (danger: keyof typeof SAYS) => void, depth = 0): void {
  const [folder, home] = [flatPath(places.folder), flatPath(places.home)];
  const known = [folder, home, ...(places.also ?? []).map(flatPath), ...TEMPORARY];
  let from: string | null = folder;
  for (const command of commands) {
    const { name, args, by } = started(command);
    if (by.includes("sudo") || by.includes("doas")) say("admin");
    const downloads = (word: string) => /^[$<]\((?:curl|wget)\)/.test(word);
    if (SHELL.test(name) || name === "eval" || name === "source" || name === ".") {
      if (args.some(downloads) || (SHELL.test(name) && command.before.some((each) => each === "curl" || each === "wget"))) say("download");
      const at = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/.test(arg));
      const inner = name === "eval" ? args.join(" ") : SHELL.test(name) && at !== -1 ? args[at + 1] : undefined;
      if (inner !== undefined && depth < 3) commandDangers(commandsIn(inner, depth + 1), places, say, depth + 1);
      continue;
    }
    switch (name) {
      case "cd":
        from = args.length === 0 ? home : placeOf(args[0]!, from, home);
        break;
      case "git":
        gitDangers(args, say);
        break;
      case "gh":
        if (args[0] === "repo" && args[1] === "delete") say("repository");
        if (args[0] === "repo" && (args.includes("--public") || args.includes("--visibility=public") || args[args.indexOf("--visibility") + 1] === "public")) say("open");
        break;
      case "npm":
      case "pnpm":
      case "yarn":
        if (args.find((arg) => !arg.startsWith("-")) === "publish" && !args.includes("--dry-run")) say("publish");
        break;
      case "pkill":
      case "killall":
        if (!places.contained) say("programs");
        break;
      case "kill":
        if (!places.contained && (args.some((arg) => /^\$\((?:pgrep|pidof|ps)\)/.test(arg)) || (by.includes("xargs") && command.before.some((each) => each === "pgrep" || each === "pidof" || each === "ps")))) say("programs");
        break;
      case "rm": {
        const deep = has(args, "rR", "--recursive");
        for (const target of args.filter((arg) => !arg.startsWith("-"))) {
          // `folder/*` is all that the folder holds.
          const base = target.replace(/(^|\/)(?:\.?\*|\{,\.\}\*)$/, "$1");
          const all = base !== target;
          const place = placeOf(base === "" ? "." : base, from, home);
          if (place === null) continue;
          if (place === home && (deep || all)) say("home");
          else if (within(folder, place) && (deep || all)) say("project");
          else if (deep && place.endsWith("/.git")) say("history");
          else if (!known.some((each) => within(place, each))) say("outside");
        }
        break;
      }
      case "dropdb":
        say("database");
        break;
      case "dd":
        if (args.some((arg) => arg.startsWith("of=/dev/") && arg !== "of=/dev/null")) say("disk");
        break;
      case "shutdown":
      case "reboot":
      case "poweroff":
      case "halt":
        if (!places.contained) say("power");
        break;
      default:
        if (/^mkfs(?:\.|$)/.test(name)) say("disk");
    }
    if (DATABASES.has(name) && args.some((arg) => DELETES_DATA.test(arg))) say("database");
  }
}

/** The files that a step is about, where its program names them. */
function filesOf(tool: string, input: unknown): string[] {
  if (input !== null && typeof input === "object") {
    const fields = input as Record<string, unknown>;
    const named = ["file_path", "filePath", "path", "notebook_path", "abs_path", "destination"].map((name) => fields[name]).filter((each): each is string => typeof each === "string" && each !== "");
    if (named.length > 0) return named;
    // Codex gives a change of several files by their paths.
    if (fields.changes !== null && typeof fields.changes === "object" && !Array.isArray(fields.changes)) return Object.keys(fields.changes);
  }
  const found = /^\S+ (\/.+)$/.exec(tool.trim());
  return found ? [found[1]!] : [];
}

/** What a person must know before they allow a step, in plain sentences, each once. Empty when Catervas knows of no danger. */
export function dangersOf(asked: { tool: string; toolKind?: ToolKind | undefined; input?: unknown; /** The files that the program names beside its question. */ files?: readonly string[] | undefined }, places: AskedPlaces): string[] {
  const found = new Set<string>();
  const say = (danger: keyof typeof SAYS) => void found.add(SAYS[danger]);
  if (asked.toolKind === "execute") {
    const given = (asked.input as { command?: unknown } | null | undefined)?.command ?? asked.tool;
    if (typeof given === "string") commandDangers(commandsIn(given), places, say);
    // A command as a list of words was already divided, so nothing in one word is a second command.
    else if (Array.isArray(given) && given.every((each) => typeof each === "string")) commandDangers([{ words: given, before: [] }], places, say);
  } else if (asked.toolKind === "edit" || asked.toolKind === "read" || asked.toolKind === "delete" || asked.toolKind === "move" || asked.toolKind === "search") {
    const [folder, home] = [flatPath(places.folder), flatPath(places.home)];
    for (const file of [...filesOf(asked.tool, asked.input), ...(asked.files ?? [])]) {
      const place = placeOf(file, folder, home);
      if (place !== null && ![folder, home, ...(places.also ?? []).map(flatPath), ...TEMPORARY].some((each) => within(place, each))) say(asked.toolKind === "search" ? "search" : "file");
    }
  }
  return [...found];
}
