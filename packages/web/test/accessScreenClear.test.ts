import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitBySeen, toolWords, unseenWords } from "../src/connectorAccessLogic";
import { connectorTitle } from "../src/connectorNames";
import { connectorsWords, skillsWords } from "../src/Settings";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

// On 18 December 2026 the owner opened an agent's Details and Access and found "a bunch of odd accesses": every
// connector listed twice, raw tool names, "new tools" on each connector and rows of empty counts.
describe("an Access screen that a person can read", () => {
  it("names each tool in words, with the tool's own name kept beside it", () => {
    expect(toolWords("read_wiki_contents")).toBe("Read wiki contents");
    expect(toolWords("resolve-library-id")).toBe("Resolve library id");
    expect(toolWords("browserTakeScreenshot")).toBe("Browser take screenshot");
    const screen = read("ConnectorAccess.tsx");
    expect(screen).toMatch(/\{toolWords\(tool\.name\)\}[\s\S]*?<code[^>]*>\{tool\.name\}<\/code>/);
  });

  it("puts connectors whose tools are not seen yet on one line instead of empty rows", () => {
    const { seen, unseen } = splitBySeen([
      { title: "Memory", categories: [{}] },
      { title: "Git", categories: [] },
      { title: "Notion", categories: [] },
    ]);
    expect(seen.map((each) => each.title)).toEqual(["Memory"]);
    expect(unseenWords(unseen.map((each) => each.title), "Ada", false)).toBe(
      "Catervas shows the tools of Git and Notion here after Ada first uses them.",
    );
    expect(unseenWords(["Git"], "Ada", true)).toBe("Catervas shows the tools of Git here after an agent first uses it.");
  });

  it("drops the row's bare counts, because the sentence under the name already says the levels", () => {
    expect(read("ConnectorAccess.tsx")).not.toMatch(/countsOf\(connector\)/);
  });

  it("names connectors and skills in Access and leads to their own tabs, instead of a second list with Remove", () => {
    const settings = read("Settings.tsx");
    const access = settings.slice(settings.indexOf('show("access") && <>'), settings.indexOf('show("safety")'));
    expect(access).not.toMatch(/<Connectors /);
    expect(access).not.toMatch(/<Skills /);
    expect(access).toMatch(/button="Open the Connectors tab"[\s\S]*?onOpen=\{onOpenConnectors\}/);
    expect(access).toMatch(/button="Open the Skills tab" onOpen=\{onOpenSkills\}/);
  });

  it("uses the names people know in Details, Access and the chat's notices", () => {
    const catalog = [{ name: "notion", title: "Notion" }, { name: "playwright", title: "Playwright (a browser)" }];
    expect(connectorTitle("notion", catalog)).toBe("Notion");
    expect(connectorTitle("my-own", catalog)).toBe("my-own");
    const agent = {
      name: "Ada",
      connectors: [
        { name: "notion", inherited: false },
        { name: "playwright", inherited: true },
      ],
    } as Parameters<typeof connectorsWords>[0];
    expect(connectorsWords(agent, catalog)).toBe("Notion. Playwright (a browser) (from the workspace)");
    expect(connectorsWords({ ...agent, connectors: [] }, catalog)).toBe("Ada has no connectors yet.");
    expect(skillsWords({ name: "Ada", skills: ["pdf"], inheritedSkills: [] })).toBe("pdf");
    const chat = read("Chat.tsx");
    expect(chat).toMatch(/\$\{title\} is not signed in, so \$\{agent\.name\} cannot use it\. Connect it on the Connectors tab\./);
    expect(chat).toMatch(/store\.selectAgent\(agent\.id, "connectors"\)\}>Open Connectors/);
  });
});
