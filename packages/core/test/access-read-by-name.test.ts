import { describe, expect, it } from "vitest";
import { categoriesOf, levelFor, readsByName, READ_BY_NAME, type ConnectorAccess } from "../src/access-levels.js";

const tool = (name: string, hinted: "read" | "other" | "delete" = "other") => ({ name, description: "", hinted, firstSeen: 1 });
const access = (tools: ReturnType<typeof tool>[], levels: ConnectorAccess["levels"] = {}): ConnectorAccess => ({ levels, moves: {}, tools, looked: [] });

// The owner said yes on 19 December 2026: tools that a service does not describe go to Other at Ask, even DeepWiki's
// reading tools. Those whose names say they read go under a reading category that still starts at Ask.
describe("tools sorted by the words in their names", () => {
  it("knows a reading name, and keeps a name with a changing word out", () => {
    for (const name of ["read_wiki_contents", "get-issue", "listFiles", "search_docs", "query-docs", "fetch_page"]) expect(readsByName(name)).toBe(true);
    for (const name of ["ask_wiki_question", "create_page", "get_and_delete_item", "list_then_run", "browser_click", "reader"]) expect(readsByName(name)).toBe(false);
  });

  it("puts undescribed reading tools in Read by name at Ask, beside hinted Read at Always allow, and the rest in Other", () => {
    const categories = categoriesOf("deepwiki", access([tool("read_wiki_structure"), tool("ask_wiki_question"), tool("lookup", "read")]));
    expect(categories.map((each) => [each.name, each.kind, each.starts, each.tools])).toEqual([
      ["Read", "read", "allow", ["lookup"]],
      [READ_BY_NAME, "read", "ask", ["read_wiki_structure"]],
      ["Other", "other", "ask", ["ask_wiki_question"]],
    ]);
  });

  it("keeps such a tool denied where the person denied Other, until they set Read by name", () => {
    const category = categoriesOf("deepwiki", access([tool("read_wiki_structure")])).find((each) => each.name === READ_BY_NAME)!;
    expect(levelFor(category, access([], { Other: "denied" }), undefined)).toEqual({ level: "denied", from: "agent" });
    expect(levelFor(category, undefined, access([], { Other: "denied" }))).toEqual({ level: "denied", from: "workspace" });
    expect(levelFor(category, access([], { Other: "allow" }), undefined)).toEqual({ level: "ask", from: "start" });
    expect(levelFor(category, access([], { Other: "denied", [READ_BY_NAME]: "allow" }), undefined)).toEqual({ level: "allow", from: "agent" });
  });
});
