import { describe, expect, it } from "vitest";
import { KIND_MEANINGS, newTools, type ConnectorAccess } from "../src/access-levels.js";

const tool = (name: string, firstSeen: number) => ({ name, description: "", hinted: "other" as const, firstSeen });
const access = (tools: ReturnType<typeof tool>[], looked: string[] = []): ConnectorAccess => ({ levels: {}, moves: {}, tools, looked });

describe("new tools of a connector", () => {
  // On 18 December 2026 the owner opened Access and found every connector marked "new tools", because every tool of
  // the first listing counted as new. Only a tool that the service adds later is news.
  it("marks none of the tools that Catervas saw in the connector's first listing", () => {
    expect(newTools(access([tool("read_wiki_structure", 1000), tool("ask_question", 1000)]))).toEqual([]);
  });

  it("marks a tool first seen after the first listing until the person looks at it", () => {
    const later = access([tool("read_wiki_structure", 1000), tool("devin_session_create", 5000)]);
    expect(newTools(later)).toEqual(["devin_session_create"]);
    expect(newTools({ ...later, looked: ["devin_session_create"] })).toEqual([]);
  });

  it("marks nothing for a connector whose tools are not seen yet, or were kept before Catervas noted when", () => {
    expect(newTools(access([]))).toEqual([]);
    expect(newTools(access([tool("a", 0), tool("b", 0)]))).toEqual([]);
  });

  it("says in plain words what the Other kind holds", () => {
    expect(KIND_MEANINGS.other).toBe("The service does not say what these tools do");
  });
});
