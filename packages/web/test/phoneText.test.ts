import { describe, expect, it } from "vitest";
import { parseBlocks } from "../src/markdownLogic";
import { codeParts, columnLetters, isCommands, languageName, shortCommand } from "../src/phoneText";

const table = (source: string) => {
  const [block] = parseBlocks(source);
  if (block?.kind !== "table") throw new Error("not a table");
  return columnLetters(block);
};

describe("the columns of a table on a phone", () => {
  it("get room for their words, so that no word is cut in the middle", () => {
    // "customers.csv" has 13 letters, and nothing in it lets a line end.
    expect(table("| Source | Rows |\n|---|---:|\n| `customers.csv` | 18,204 |")).toEqual([13, 6]);
  });

  it("leave a long text to several lines, narrower where the table has few columns", () => {
    const words = "The phone number of this customer is empty";
    expect(table(`| A | B |\n|---|---|\n| ${words} | x |`)).toEqual([13, 1]);
    expect(table(`| A | B | C | D | E |\n|---|---|---|---|---|\n| ${words} | x | x | x | x |`)[0]).toBe(30);
  });

  it("take a very long word in pieces", () => {
    expect(table(`| A | B |\n|---|---|\n| ${"x".repeat(90)} | x |`)[0]).toBe(24);
  });
});

describe("code in a reply", () => {
  it("says its language as people write it", () => {
    expect(["ts", "sh", "bash", "json", "elixir", ""].map(languageName)).toEqual(["TypeScript", "Shell", "Shell", "JSON", "Elixir", "Code"]);
    expect([isCommands("sh"), isCommands("console"), isCommands("ts"), isCommands("")]).toEqual([true, true, false, false]);
  });

  it("keeps each letter, and marks comments, words between quotes and the words of the language", () => {
    const text = 'const a = "one"; // two\nreturn `x${1}`;';
    const parts = codeParts(text, "ts");
    expect(parts.map((each) => each.text).join("")).toBe(text);
    expect(parts.filter((each) => each.kind !== "plain")).toEqual([
      { kind: "word", text: "const" },
      { kind: "string", text: '"one"' },
      { kind: "comment", text: "// two" },
      { kind: "word", text: "return" },
      { kind: "string", text: "`x${1}`" },
    ]);
  });

  it("does not take an address or a number sign inside a word for a comment", () => {
    expect(codeParts("curl https://catervas.com/#top # open it", "sh").filter((each) => each.kind === "comment")).toEqual([{ kind: "comment", text: "# open it" }]);
    expect(codeParts('{"a": "https://x"}', "json").some((each) => each.kind === "comment")).toBe(false);
  });

  it("marks the words of SQL in small and in large letters", () => {
    expect(codeParts("SELECT name from users", "sql").filter((each) => each.kind === "word").map((each) => each.text)).toEqual(["SELECT", "from"]);
  });

  it("leaves a language that it does not know, and a very long text, as they are", () => {
    expect(codeParts("const a", "")).toEqual([{ kind: "plain", text: "const a" }]);
    expect(codeParts("const a;\n".repeat(5_000), "ts")).toHaveLength(1);
  });
});

describe("a command in one line", () => {
  it("begins with what runs, not with the folder that it runs in", () => {
    expect(shortCommand("cd /home/sam/site && pnpm test --run")).toBe("pnpm test --run");
    expect(shortCommand("cd '/home/sam/my site' ; ls")).toBe("ls");
    expect(shortCommand("  git status\n  git log")).toBe("git status git log");
    expect(shortCommand("`git status`")).toBe("git status");
    expect(shortCommand("cd /home/sam/site")).toBe("cd /home/sam/site");
  });
});
