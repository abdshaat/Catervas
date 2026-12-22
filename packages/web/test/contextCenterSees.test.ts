import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContextCenterSees, SEES_WORDS } from "../src/ContextCenterSees";

const words = (props: Parameters<typeof ContextCenterSees>[0]) =>
  renderToStaticMarkup(createElement(ContextCenterSees, props)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("What agents see, in the Context center", () => {
  it("says what each agent receives, with the sizes of the two files that load in every conversation", () => {
    const page = words({ agents: [{ name: "Builder" }, { name: "Writer" }], files: { project: 0, memory: 1138 } });
    expect(page).toContain(SEES_WORDS.receives);
    expect(page).toContain("Memory 1,138 characters");
    expect(page).toContain(`Project description ${SEES_WORDS.empty}`);
    expect(page).toContain("Builder");
    expect(page).toContain("Writer");
    expect(page).not.toContain(SEES_WORDS.noAgents);
  });

  it("says so when the workspace has no agent", () => {
    expect(words({ agents: [], files: { project: 1, memory: 0 } })).toContain(SEES_WORDS.noAgents);
  });
});
