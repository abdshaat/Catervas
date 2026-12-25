/**
 * A first check of a harness's settings file written in TOML (Codex) or YAML,
 * before it is saved. Catervas carries no reader for these formats,
 * and adding one needs the owner's agreement, so this does not prove a file is
 * right. It refuses the mistakes that are easy to make by hand and that would
 * stop the harness from starting: a line that is neither a heading nor a
 * setting, a quotation or bracket left open, and, in YAML, a tab used to
 * indent, which YAML does not allow. Each answer is a sentence that ends the
 * phrase "… was not saved, because".
 */

/** Characters of a TOML or YAML line outside its quotations, with comments taken off. */
function outsideQuotes(line: string, comment: string): { text: string; open: string | null } {
  let text = "";
  let open: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (open !== null) {
      if (c === "\\" && open === '"') {
        i++;
        continue;
      }
      if (c === open) open = null;
      continue;
    }
    if (c === '"' || c === "'") {
      open = c;
      continue;
    }
    if (c === comment) break;
    text += c;
  }
  return { text, open };
}

export function tomlProblem(content: string): string | null {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  let depth = 0;
  let longString: string | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const number = index + 1;
    if (longString !== null) {
      if (line.includes(longString)) longString = null;
      continue;
    }
    const trimmed = line.trim();
    const long = /("""|''')/.exec(trimmed);
    if (long && trimmed.split(long[1]!).length === 2) {
      longString = long[1]!;
      continue;
    }
    if (depth === 0) {
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      if (/^\[\[?[^\]]+\]\]?\s*(#.*)?$/.test(trimmed)) continue;
      if (!/^("[^"]*"|'[^']*'|[A-Za-z0-9_.-]+(?:(?:\s+\.\s*|(?<=\.)\s+)[A-Za-z0-9_-][A-Za-z0-9_.-]*)*)\s*=/.test(trimmed)) {
        return `line ${number} is neither a heading in [brackets] nor a setting written as name = value.`;
      }
      if (/=\s*(#.*)?$/.test(trimmed)) return `the setting on line ${number} has no value after "=".`;
    }
    const { text, open } = outsideQuotes(line, "#");
    if (open !== null) return `a quotation on line ${number} is not closed.`;
    for (const c of text) {
      if (c === "[" || c === "{") depth++;
      if (c === "]" || c === "}") depth--;
    }
    if (depth < 0) return `line ${number} closes a bracket that was never opened.`;
  }
  if (longString !== null) return "a text in triple quotes is never closed.";
  if (depth > 0) return "a bracket is opened and never closed.";
  return null;
}

export function yamlProblem(content: string): string | null {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  let block = false;
  let blockIndent = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const number = index + 1;
    const indent = /^ */.exec(line)![0].length;
    if (block) {
      if (line.trim() === "" || indent > blockIndent) continue;
      block = false;
    }
    if (/^ *\t/.test(line)) return `line ${number} is indented with a tab, which YAML does not allow. Use spaces.`;
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#") || trimmed === "---" || trimmed === "...") continue;
    const { text, open } = outsideQuotes(line, "#");
    if (open !== null) return `a quotation on line ${number} is not closed.`;
    if (/[|>][+-]?\s*$/.test(text)) {
      block = true;
      blockIndent = indent;
    }
  }
  return null;
}
