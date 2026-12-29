import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentView } from "@catervas/daemon";
import { Markdown } from "../src/Markdown.js";
import { parseBlocks, parseInline } from "../src/markdownLogic.js";
import { SkillsPage } from "../src/Skills.js";
import { directoryItems } from "../src/directoryLogic.js";
import { fileRows, fileWords, linkedFile, skillText } from "../src/skillCardLogic.js";
import { MADE_BY_AGENT, skillLibrary } from "../src/skillLibrary.js";

const files = ["SKILL.md", "references/story.md", "references/deep/more.md", "scripts/new.mjs", "README.md"].map((path) => ({ path, bytes: 10 }));

describe("the text of a skill on its card", () => {
  it("leaves out the header that only the agent's program reads, and keeps its other facts apart", () => {
    expect(skillText("---\nname: film\ndescription: >-\n  Cut a\n  film.\nlicense: MIT\n---\n\n# Film\n\nWords.\n")).toBe("# Film\n\nWords.\n");
    expect(skillText("# No header\n\n---\n\nWords.")).toBe("# No header\n\n---\n\nWords.");
    // A header that never closes is text, so that nothing is hidden.
    expect(skillText("---\nname: film\n")).toBe("---\nname: film\n");
  });
});

describe("the files of a skill in the card's list", () => {
  it("shows the instructions first, then folders with what is in them, then the other files", () => {
    expect(fileRows(files, new Set(["references"])).map((row) => [row.kind, row.path, row.depth])).toEqual([
      ["file", "SKILL.md", 0],
      ["folder", "references", 0],
      ["folder", "references/deep", 1],
      ["file", "references/story.md", 1],
      ["folder", "scripts", 0],
      ["file", "README.md", 0],
    ]);
  });

  it("says what a file is that cannot be shown", () => {
    expect(fileWords("assets/geist.woff2", 28_400)).toBe("Font, 28 KB");
    expect(fileWords("sfx/click.mp3", 900)).toBe("Sound, 900 bytes");
    expect(fileWords("data.bin", 3_400_000)).toBe("File, 3.2 MB");
  });
});

describe("links between the files of a skill", () => {
  it("lead to the file, from the folder of the file that is open", () => {
    expect(linkedFile("SKILL.md", "references/story.md", files)).toBe("references/story.md");
    expect(linkedFile("SKILL.md", "./references/story.md#tone", files)).toBe("references/story.md");
    expect(linkedFile("references/story.md", "../scripts/new.mjs", files)).toBe("scripts/new.mjs");
    expect(linkedFile("references/story.md", "deep/more.md", files)).toBe("references/deep/more.md");
    // Many skills name a file from the skill's own folder wherever they are.
    expect(linkedFile("references/story.md", "scripts/new.mjs", files)).toBe("scripts/new.mjs");
  });

  it("lead nowhere when the skill holds no such file", () => {
    for (const target of ["missing.md", "../../etc/passwd", "/SKILL.md", "https://example.com/SKILL.md", "references", ""]) {
      expect(linkedFile("SKILL.md", target, files), target).toBeNull();
    }
  });

  it("are read from links and from names in code, only where a card asks for them", () => {
    const known = (target: string) => linkedFile("SKILL.md", target, files);
    expect(parseInline("Read [the story](references/story.md) and `scripts/new.mjs`, not `npm test`.", known)).toEqual([
      { kind: "text", text: "Read " },
      { kind: "link", href: "references/story.md", file: true, children: [{ kind: "text", text: "the story" }] },
      { kind: "text", text: " and " },
      { kind: "link", href: "scripts/new.mjs", file: true, children: [{ kind: "code", text: "scripts/new.mjs" }] },
      { kind: "text", text: ", not " },
      { kind: "code", text: "npm test" },
      { kind: "text", text: "." },
    ]);
    expect(parseBlocks("- **See [the story](references/story.md)**", known)).toMatchObject([
      { kind: "list", items: [{ content: [{ kind: "bold", children: [{ kind: "text" }, { kind: "link", file: true }] }] }] },
    ]);
    // A file that the skill does not hold cannot be opened, so only the words show (user test, December 2026).
    expect(parseInline("See [CONNECTORS.md](../../CONNECTORS.md).", known)).toEqual([{ kind: "text", text: "See " }, { kind: "text", text: "CONNECTORS.md" }, { kind: "text", text: "." }]);
    // A chat has no skill open, so the same words stay as they were written.
    expect(parseInline("[the story](references/story.md)")).toEqual([{ kind: "text", text: "[the story](references/story.md)" }]);
    const html = renderToStaticMarkup(createElement(Markdown, { text: "Read [the story](references/story.md).", files: known, onFile: () => undefined }));
    expect(html).toMatch(/<button[^>]*>the story<\/button>/);
  });
});

describe("a skill the agent made", () => {
  const made = [{ name: "film", description: "Cut a film.", onShelf: false, changed: false, cannot: null }];

  it("is in the agent's list as on, under a heading of its own, and only once", () => {
    const shelf = [{ name: "film", description: "The shelf's older words." }];
    const library = skillLibrary({ catalog: [], shelf, own: ["house-style"], inherited: ["film"], made });
    expect(library.map((skill) => [skill.name, skill.category, skill.state])).toEqual([
      ["film", MADE_BY_AGENT, "made"],
      ["house-style", "Made by you", "on"],
    ]);
    expect(library[0]).toMatchObject({ description: "Cut a film.", readyMade: false });
  });
});

describe("deleting a skill the agent made", () => {
  it("throws away the only copy unless the same skill is shared", () => {
    const lastCopy = (onShelf: boolean, changed: boolean) =>
      skillLibrary({ catalog: [], shelf: [], own: [], made: [{ name: "film", description: "", onShelf, changed, cannot: null }] })[0]!.lastCopy;
    expect([lastCopy(false, false), lastCopy(true, true), lastCopy(true, false)]).toEqual([true, true, false]);
  });
});

describe("a skill on the shelf that an agent made", () => {
  it("names that agent in the directory", () => {
    const by = { id: "ada", name: "Ada" };
    const items = directoryItems({ skillCatalog: [], skills: [{ name: "film", description: "Cut a film.", by }, { name: "notes", description: "" }] });
    expect(items.map((item) => item.by)).toEqual([by, undefined]);
  });
});

describe("the Skills tab", () => {
  const agent = { id: "ada", name: "Ada", skills: ["house-style"], inheritedSkills: [], group: null } as unknown as AgentView;

  it("opens each skill from its row", () => {
    const html = renderToStaticMarkup(createElement(SkillsPage, { agent, catalog: [], shelf: [], restartWaiting: false }));
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>(?:(?!<\/button>).)*house-style/);
    expect(html).toContain('aria-label="Switch off house-style"');
  });
});
