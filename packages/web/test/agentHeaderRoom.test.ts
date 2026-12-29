import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// In the user test of 29 December 2026 the tabs Loops and Customize lay behind the Stop button at a window of 1280 px,
// and at 1440 px Skills was gone too as soon as the agent worked and served a port. The bar measured the window, but the
// two sidebars take 488 px of it. And the row of tabs was the only part that gave way, with no sign that it scrolls.
const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const app = source("App.tsx");
const bar = app.slice(app.indexOf('<header className="'), app.indexOf("</header>"));
const conversation = source("Conversations.tsx");

/** The classes of the element that holds these words, from its opening mark. */
const classesOf = (text: string, holding: string) => {
  const at = text.indexOf(holding);
  expect(at, holding).toBeGreaterThan(-1);
  return /className=(?:"([^"]*)"|\{`([^`]*)`\})/.exec(text.slice(text.lastIndexOf("<", at)))!.slice(1).join(" ");
};

describe("the bar of an agent's page", () => {
  it("measures its own width, not the window's, because the sidebars take a part of the window", () => {
    expect(bar).toMatch(/^<header className="@container /);
    // "max-xl:hidden" on a word of the bar asks the window, and "@max-[47rem]:hidden" asks the bar.
    const page = app.slice(app.indexOf("function AgentPage("), app.indexOf("</header>"));
    expect(page).not.toMatch(/\bmax-(?:lg|xl|2xl):/);
    expect(page).toMatch(/id === tab \? "@max-\[\d+rem\]:hidden"/);
  });

  it("never makes the row of tabs smaller on a screen wider than a phone", () => {
    expect(classesOf(bar, 'aria-label="Views of this agent"')).toMatch(/\bmd:shrink-0\b/);
  });

  it("lets a long name of the agent give way instead", () => {
    const name = bar.slice(bar.indexOf("<Seal") - 200, bar.indexOf("<Seal"));
    expect(name).not.toContain("md:flex-none");
  });

  it("puts the open conversation under the bar when the bar has no room for it, as on a phone", () => {
    const inBar = /<div className="([^"]*)">\s*<ChevronRight/.exec(bar)![1]!;
    const under = /<div className="@container">\s*<div className="([^"]*)">\s*<ConversationBar/.exec(app)?.[1];
    const width = /^hidden .*\bmd:@min-\[(\d+)rem\]:flex\b/.exec(inBar)?.[1];
    expect(width).toBeDefined();
    // Exactly one of the two shows at every width.
    expect(under).toBe(`md:@min-[${width}rem]:hidden`);
  });

  it("shortens \"2 working\" and \"Port 21000\" in a narrow bar", () => {
    expect(conversation).toMatch(/\{busy\}\s*<span className=\{inHeader \? "@max-\[\d+rem\]:hidden" : ""\}>working<\/span>/);
    expect(conversation).toMatch(/<PreviewButton previews=\{previews\} inHeader=\{inHeader\} \/>/);
  });
});
