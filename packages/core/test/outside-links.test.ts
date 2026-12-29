import { describe, expect, it } from "vitest";
import { connectorTool, isNotionAddress, notionLinks } from "../src/outside-links.js";

describe("links to Notion pages an agent made or changed", () => {
  it("takes only https addresses of Notion pages, on notion.so, its parts or notion.site", () => {
    expect(isNotionAddress("https://www.notion.so/Team-plan-1a2b3c4d5e6f40718293a4b5c6d7e8f9")).toBe(true);
    expect(isNotionAddress("https://catervas.notion.site/1a2b3c4d5e6f40718293a4b5c6d7e8f9")).toBe(true);
    expect(isNotionAddress("http://www.notion.so/1a2b3c4d5e6f40718293a4b5c6d7e8f9")).toBe(false);
    expect(isNotionAddress("https://evil.com/notion.so/1a2b3c4d5e6f40718293a4b5c6d7e8f9")).toBe(false);
    expect(isNotionAddress("https://notion.so.evil.com/1a2b3c4d5e6f40718293a4b5c6d7e8f9")).toBe(false);
    expect(isNotionAddress("https://www.notion.so/pricing")).toBe(false);
  });

  it("reads the connector and tool from a harness's name for a call", () => {
    expect(connectorTool("mcp__notion__notion-update-page")).toEqual({ connector: "notion", tool: "notion-update-page" });
    expect(connectorTool("notion.notion-create-pages")).toEqual({ connector: "notion", tool: "notion-create-pages" });
    expect(connectorTool("Read file.ts")).toBeNull();
    expect(connectorTool("mcp__my_notes__find__all")).toEqual({ connector: "my_notes", tool: "find__all" });
    for (const name of ["mcp__", "mcp___a__b", "mcp__a", "mcp__a__", "mcp__a__b\nls"]) expect(connectorTool(name)).toBeNull();
  });

  it("reads the names that Claude Code and Codex show to a person", () => {
    expect(connectorTool("catervas-workspace: create_artifact")).toEqual({ connector: "catervas-workspace", tool: "create_artifact" });
    expect(connectorTool("mcp.mail.send_email")).toEqual({ connector: "mail", tool: "send_email" });
    for (const name of ["Skill: pdf", "Load skill: pdf", "Create task: tidy", "note: two words", "localhost: 8080", "https://a.b"]) expect(connectorTool(name)).toBeNull();
  });

  it("reads a very long command that begins as a connector's tool only once", () => {
    const started = performance.now();
    expect(connectorTool(`mcp__a${"_".repeat(400_000)}\nls`)).toBeNull();
    // Reading the row again from each sign took more than a minute.
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("names a page by the title Notion gave beside its address, else by the words of its address", () => {
    const titled = '{"title": "Q3 plan", "url": "https://www.notion.so/1a2b3c4d5e6f40718293a4b5c6d7e8f9"}';
    expect(notionLinks("mcp__notion__notion-create-pages", titled)[0]!.title).toBe("Q3 plan");
    const spelled = '{"object":"page","url":"https://www.notion.so/Team-plan-1a2b3c4d5e6f40718293a4b5c6d7e8f9"}';
    expect(notionLinks("mcp__notion__API-post-page", spelled)).toEqual([
      { service: "notion", url: "https://www.notion.so/Team-plan-1a2b3c4d5e6f40718293a4b5c6d7e8f9", title: "Team plan" },
    ]);
  });

  it("links a changed page by the number it was given when Notion's answer holds no address", () => {
    const input = { data: { page_id: "1A2B3C4D-5E6F-4071-8293-A4B5C6D7E8F9", command: "replace_content" } };
    expect(notionLinks("mcp__notion__notion-update-page", '{"page_id":"1a2b"}', input)).toEqual([
      { service: "notion", url: "https://www.notion.so/1a2b3c4d5e6f40718293a4b5c6d7e8f9", title: "Notion page" },
    ]);
  });

  it("never links a parent, a destination or an original by the number it was given", () => {
    const parent = { parent: { page_id: "1a2b3c4d5e6f40718293a4b5c6d7e8f9" } };
    expect(notionLinks("mcp__notion__notion-create-pages", "{}", parent)).toEqual([]);
    expect(notionLinks("mcp__notion__notion-move-pages", "{}", { page_id: "1a2b3c4d5e6f40718293a4b5c6d7e8f9" })).toEqual([]);
    expect(notionLinks("mcp__notion__notion-update-page", "{}", { new_parent: { page_id: "1a2b3c4d5e6f40718293a4b5c6d7e8f9" } })).toEqual([]);
  });

  it("reads past an address with a broken escape", () => {
    expect(notionLinks("mcp__notion__notion-create-pages", "https://www.notion.so/Bad%E0%A4%A-1a2b3c4d5e6f40718293a4b5c6d7e8f9")[0]!.title).toBe("Bad%E0%A4%A");
  });

  it("shows nothing for reading tools or other connectors", () => {
    const answer = "https://www.notion.so/1a2b3c4d5e6f40718293a4b5c6d7e8f9";
    expect(notionLinks("mcp__notion__notion-search", answer)).toEqual([]);
    expect(notionLinks("mcp__notion__API-post-search", answer)).toEqual([]);
    expect(notionLinks("mcp__notion__API-post-database-query", answer)).toEqual([]);
    expect(notionLinks("mcp__linear__create_issue", answer)).toEqual([]);
  });
});

it("bounds cyclic input, ignores malformed IDs and deduplicates nested results", () => {
  const id = "1a2b3c4d5e6f40718293a4b5c6d7e8f9";
  const url = "https://notion.so/Report-" + id;
  const input: Record<string, unknown> = { items: [null, { pageId: "bad" }, { page_id: id }] };
  input.self = input;
  const output: unknown[] = [null, { content: [url, url + "."] }];
  output.push(output);
  expect(notionLinks("notion/update", output, input)).toEqual([{ service: "notion", url, title: "Report" }]);
  expect(notionLinks("notion/update", undefined, input)).toEqual([
    { service: "notion", url: "https://www.notion.so/" + id, title: "Notion page" },
  ]);
  expect(isNotionAddress("not a URL")).toBe(false);
});
