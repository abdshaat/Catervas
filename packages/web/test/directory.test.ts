import { describe, expect, it } from "vitest";
import { skillCatalogEntries } from "../../daemon/src/catalog.js";
import {
  DIRECTORY_CATEGORIES,
  NEWEST,
  STARTERS,
  TRENDING,
  directoryCategory,
  directoryItems,
  givenWords,
  holderState,
  mostUsed,
  pick,
  searchDirectory,
  usage,
} from "../src/directoryLogic.js";

const items = directoryItems({ skillCatalog: skillCatalogEntries() });
const keys = new Set(items.map((item) => item.key));

describe("the directory of skills on Home", () => {
  it("names only skills the library has, in every hand-picked row", () => {
    for (const key of [...TRENDING, ...STARTERS, ...NEWEST.map((each) => each.key)]) expect(keys, key).toContain(key);
  });

  it("lists what is new newest first", () => {
    const days = NEWEST.map((each) => each.added);
    expect([...days].sort().reverse()).toEqual(days);
  });

  it("puts every skill under a category the directory shows, and none under More today", () => {
    const known = new Set(DIRECTORY_CATEGORIES.map((each) => each.id));
    for (const item of items) {
      expect(known, item.key).toContain(item.category);
      expect(item.category, `${item.key} has no directory category`).not.toBe("more");
    }
  });

  it("files a heading it does not know under More, and what the person added under Made by you", () => {
    expect(directoryCategory({ name: "x", heading: "A heading from tomorrow" })).toBe("more");
    expect(directoryCategory({ name: "handoff", heading: "Development", yours: true })).toBe("yours");
    expect(directoryCategory({ name: "handoff", heading: "Development" })).toBe("notes");
    expect(directoryCategory({ name: "x", heading: "Development" })).toBe("code");
  });

  it("adds the person's own skills, and leaves out shelf copies of library items", () => {
    const own = directoryItems({
      skillCatalog: skillCatalogEntries(),
      skills: [
        { name: "brainstorming", description: "From the library." },
        { name: "our-style", description: "How we write." },
      ],
    });
    expect(own.filter((item) => item.category === "yours").map((item) => item.key)).toEqual(["skill:our-style"]);
    expect(own.filter((item) => item.key === "skill:brainstorming")).toHaveLength(1);
  });

  it("counts most used from what agents and workspaces here really have, and says when it is only suggestions", () => {
    expect(mostUsed(items, usage([])).counted).toBe(false);
    expect(mostUsed(items, usage([])).items.map((item) => item.key)).toEqual(pick(items, STARTERS).map((item) => item.key));
    const used = mostUsed(items, usage([{ skills: ["write-spec", "copywriting"] }, { skills: ["copywriting", "pdf", "docx"] }]));
    expect(used.counted).toBe(true);
    // Every agent has the file skills, so they are not counted.
    expect(used.items.map((item) => item.key)).toEqual(["skill:copywriting", "skill:write-spec"]);
  });

  it("finds by any word typed, titles that start with it first", () => {
    expect(searchDirectory(items, "copywriting")[0]?.key).toBe("skill:copywriting");
    expect(searchDirectory(items, "   ")).toEqual([]);
  });

  it("tells an agent's own copy from one it has through its workspace", () => {
    const agent = { skills: ["bluf"], inheritedSkills: ["eli5"] };
    expect(holderState({ name: "bluf" }, agent)).toBe("has");
    expect(holderState({ name: "eli5" }, agent)).toBe("workspace");
    expect(holderState({ name: "copywriting" }, agent)).toBe("none");
  });

  it("says when a skill that was just given is of use", () => {
    expect(givenWords({ name: "Baker" }, { state: "running" })).toBe("Baker uses it from its next message.");
    expect(givenWords({ name: "Baker" }, { state: "running", restartWaiting: { itself: false } })).toBe("Baker has it. Its page says what waits for a restart.");
    expect(givenWords({ name: "Baker" }, { state: "stopped" })).toBe("Baker uses it from its next start.");
    expect(givenWords({ name: "Harbour" })).toBe("Every agent in Harbour has it.");
  });
});
