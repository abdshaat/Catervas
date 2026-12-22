import { describe, expect, it } from "vitest";
import { CATALOG, skillCatalogEntries } from "../../daemon/src/catalog.js";
import {
  DIRECTORY_CATEGORIES,
  NEWEST,
  STARTERS,
  TRENDING,
  directoryCategory,
  directoryItems,
  giveRoute,
  holderState,
  mostUsed,
  ofKind,
  pick,
  searchDirectory,
  usage,
} from "../src/directoryLogic.js";

const items = directoryItems({ catalog: CATALOG, skillCatalog: skillCatalogEntries() });
const keys = new Set(items.map((item) => item.key));

describe("the directory of connectors and skills on Home", () => {
  it("names only connectors and skills the library has, in every hand-picked row", () => {
    for (const key of [...TRENDING, ...STARTERS, ...NEWEST.map((each) => each.key)]) expect(keys, key).toContain(key);
  });

  it("lists what is new newest first", () => {
    const days = NEWEST.map((each) => each.added);
    expect([...days].sort().reverse()).toEqual(days);
  });

  it("puts every connector and every skill under a category the directory shows, and none under More today", () => {
    const known = new Set(DIRECTORY_CATEGORIES.map((each) => each.id));
    for (const item of items) {
      expect(known, item.key).toContain(item.category);
      expect(item.category, `${item.key} has no directory category`).not.toBe("more");
    }
  });

  it("files a heading it does not know under More, and what the person added under Made by you", () => {
    expect(directoryCategory({ kind: "skill", name: "x", heading: "A heading from tomorrow" })).toBe("more");
    expect(directoryCategory({ kind: "connector", name: "notion", heading: "Work and documents", yours: true })).toBe("yours");
    expect(directoryCategory({ kind: "connector", name: "notion", heading: "Work and documents" })).toBe("notes");
    expect(directoryCategory({ kind: "connector", name: "stripe", heading: "Payments" })).toBe("finance");
  });

  it("adds the person's own connectors and skills, and leaves out shelf copies of library items", () => {
    const own = directoryItems({
      catalog: CATALOG,
      skillCatalog: skillCatalogEntries(),
      connectors: [
        { id: "c1", config: { kind: "http", name: "notion", url: "https://mcp.notion.com/mcp", headers: {}, secrets: [], signIn: true } },
        { id: "c2", config: { kind: "http", name: "our-wiki", url: "https://wiki.example/mcp", headers: {}, secrets: ["Authorization"], signIn: false } },
      ],
      skills: [
        { name: "brainstorming", description: "From the library." },
        { name: "our-style", description: "How we write." },
      ],
    } as Parameters<typeof directoryItems>[0]);
    const yours = own.filter((item) => item.category === "yours").map((item) => item.key);
    expect(yours).toEqual(["connector:our-wiki", "skill:our-style"]);
    expect(own.filter((item) => item.key === "connector:notion")).toHaveLength(1);
  });

  it("counts most used from what agents and workspaces here really have, and says when it is only suggestions", () => {
    expect(mostUsed(items, usage([])).counted).toBe(false);
    expect(mostUsed(items, usage([])).items.map((item) => item.key)).toEqual(pick(items, STARTERS).map((item) => item.key));
    const counts = usage([
      { connectors: [{ name: "stripe" }, { name: "notion", inherited: true }], skills: ["write-spec"] },
      { connectors: [{ name: "stripe" }], skills: ["pdf", "docx"] },
    ]);
    const used = mostUsed(items, counts);
    expect(used.counted).toBe(true);
    // Notion came only through a workspace, so it is not counted for the agent, and every agent has the file skills.
    expect(used.items.map((item) => item.key)).toEqual(["connector:stripe", "skill:write-spec"]);
  });

  it("finds by any word typed, titles that start with it first", () => {
    const found = searchDirectory(items, "notion");
    expect(found[0]?.key).toBe("connector:notion");
    expect(searchDirectory(items, "   ")).toEqual([]);
    expect(searchDirectory(items, "payments stripe").map((item) => item.key)).toContain("connector:stripe");
  });

  it("tells an agent's own copy from one it has through its workspace", () => {
    const agent = { connectors: [{ name: "notion", inherited: true }, { name: "linear" }], skills: ["bluf"], inheritedSkills: ["eli5"] };
    expect(holderState({ kind: "connector", name: "notion" }, agent)).toBe("workspace");
    expect(holderState({ kind: "connector", name: "linear" }, agent)).toBe("has");
    expect(holderState({ kind: "connector", name: "stripe" }, agent)).toBe("none");
    expect(holderState({ kind: "skill", name: "bluf" }, agent)).toBe("has");
    expect(holderState({ kind: "skill", name: "eli5" }, agent)).toBe("workspace");
  });

  it("gives every item through the shelf", () => {
    const notion = items.find((item) => item.key === "connector:notion")!;
    const skill = items.find((item) => item.key === "skill:bluf")!;
    expect(giveRoute(notion)).toBe("shelf-catalog-connector");
    expect(giveRoute(skill)).toBe("shelf-catalog-skill");
    expect(giveRoute({ kind: "connector", shelved: { id: "c", config: notion.entry!.connector } })).toBe("shelf-own-connector");
    expect(giveRoute({ kind: "connector" })).toBe("none");
    expect(giveRoute({ kind: "skill", readyMade: false })).toBe("shelf-own-skill");
  });
});

describe("the switch above the directory", () => {
  it("shows everything, only connectors or only skills, keeping the order", () => {
    const some = pick(items, TRENDING);
    expect(ofKind(some, "all")).toEqual(some);
    expect(ofKind(some, "connector").every((item) => item.kind === "connector")).toBe(true);
    expect(ofKind(some, "skill").every((item) => item.kind === "skill")).toBe(true);
    expect(ofKind(some, "connector").length + ofKind(some, "skill").length).toBe(some.length);
  });
});
