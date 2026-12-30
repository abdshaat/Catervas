import type { Block, Inline } from "./markdownLogic";

/** The pure rules of how a phone shows the tables, the code and the commands of a reply. */

const wordsOf = (content: readonly Inline[]): string => content.map((part) => ("children" in part ? wordsOf(part.children) : part.text)).join("");

/** The most letters that a column gets for a text of several words, by how many columns share the screen. A table of many
 * columns moves sideways in any case. Its texts get a long line, because a high row looks empty where its text is out of view. */
const mostLetters = (columns: number) => (columns <= 2 ? 13 : columns === 3 ? 11 : columns === 4 ? 13 : 30);
/** A word that is longer than this goes on in the next line. */
const LONGEST_WORD = 24;

/**
 * How many letters fit at least in one line of each column. A browser makes the columns of a wide table as narrow as it
 * can before it lets the table move sideways, and cuts words in the middle for it. With these, each word stays whole.
 */
export function columnLetters({ header, rows }: Extract<Block, { kind: "table" }>): number[] {
  return header.map((_, at) => {
    const texts = [header, ...rows].flatMap((row) => wordsOf(row[at] ?? []).split("\n"));
    const line = Math.max(1, ...texts.map((text) => text.trim().length));
    const word = Math.max(1, ...texts.flatMap((text) => text.split(/\s+/)).map((each) => each.length));
    return Math.max(Math.min(line, mostLetters(header.length)), Math.min(word, LONGEST_WORD));
  });
}

const NAMES: Record<string, string> = {
  "": "Code", text: "Text", txt: "Text", sh: "Shell", bash: "Shell", zsh: "Shell", shell: "Shell", console: "Shell", ts: "TypeScript", typescript: "TypeScript", tsx: "TypeScript", js: "JavaScript", javascript: "JavaScript", mjs: "JavaScript", jsx: "JavaScript",
  json: "JSON", jsonc: "JSON", css: "CSS", html: "HTML", xml: "XML", sql: "SQL", py: "Python", python: "Python", yaml: "YAML", yml: "YAML", md: "Markdown", toml: "TOML", rs: "Rust", go: "Go", php: "PHP", rb: "Ruby", diff: "Changes",
};
export const languageName = (language: string): string => NAMES[language.toLowerCase()] ?? language.charAt(0).toUpperCase() + language.slice(1);

/** Whether a block of code holds commands. Their long lines go on in the next line, so that a phone shows each one whole. */
export const isCommands = (language: string): boolean => languageName(language) === "Shell";

export interface CodePart {
  kind: "plain" | "comment" | "string" | "word";
  text: string;
}

const STRINGS = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/.source;
const SLASHES = /(?<![:\w])\/\/[^\n]*|\/\*[^]*?\*\//.source;
const NUMBER_SIGN = /(?<!\S)#[^\n]*/.source;
const words = (list: string) => `(?<![\\w$.-])(?:${list.split(" ").join("|")})(?![\\w$-])`;
const SCRIPT = words("import export from default const let var function return if else for while do switch case break continue new class extends implements interface type enum async await try catch finally throw typeof instanceof in of as null undefined true false this super yield void readonly public private static");
const GENERAL = words("import from def class return if elif else for while in not and or is None True False try except finally raise with as lambda pass yield async await fn let mut pub struct impl enum match use mod func package var const type interface map range go defer nil true false self end do then module require public private static void new null");
/** What each language marks: its comments, its texts between quotes and its own words. */
const RULES: Record<string, { comment: string; string: string; word: string; anyCase?: boolean }> = {
  TypeScript: { comment: SLASHES, string: `${STRINGS}|\`(?:[^\`\\\\]|\\\\.)*\``, word: SCRIPT },
  Shell: { comment: NUMBER_SIGN, string: STRINGS, word: words("if then else elif fi for in do done while case esac function export") },
  JSON: { comment: "(?!)", string: STRINGS, word: words("true false null") },
  CSS: { comment: "/\\*[^]*?\\*/", string: STRINGS, word: "@[\\w-]+" },
  SQL: { comment: "--[^\n]*", string: STRINGS, word: words("select from where and or not null insert into values update set delete create table alter drop index join left right inner outer on group by order limit as distinct primary key references default"), anyCase: true },
  Python: { comment: NUMBER_SIGN, string: `"""[^]*?"""|${STRINGS}`, word: GENERAL },
  Go: { comment: SLASHES, string: `${STRINGS}|\`[^\`]*\``, word: GENERAL },
};
RULES.JavaScript = RULES.TypeScript!;
RULES.YAML = RULES.TOML = { comment: NUMBER_SIGN, string: STRINGS, word: words("true false null") };
RULES.Ruby = RULES.Python!;
RULES.Rust = RULES.PHP = RULES.Go!;

/** From how many letters on code stays in one colour, because its parts cost a phone memory. */
const MOST_COLOURED = 20_000;

/** The parts of a piece of code that get a colour of their own. Together they are the whole text again. */
export function codeParts(text: string, language: string): CodePart[] {
  const rule = RULES[languageName(language)];
  if (!rule || text.length > MOST_COLOURED) return [{ kind: "plain", text }];
  const parts: CodePart[] = [];
  let last = 0;
  for (const match of text.matchAll(new RegExp(`(${rule.comment})|(${rule.string})|(${rule.word})`, rule.anyCase ? "gi" : "g"))) {
    if (match[0] === "") continue;
    if (match.index > last) parts.push({ kind: "plain", text: text.slice(last, match.index) });
    parts.push({ kind: match[1] !== undefined ? "comment" : match[2] !== undefined ? "string" : "word", text: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "plain", text: text.slice(last) });
  return parts;
}

/** The folder that an agent's program goes to before each command. */
const GOES_TO = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/;

/** A command for one line of a list, from the part that does the work on. Its sheet shows it whole. */
export function shortCommand(command: string): string {
  const line = command.trim().replace(/^`([^`]*)`$/, "$1").replace(/\s+/g, " ");
  return line.replace(GOES_TO, "") || line;
}
