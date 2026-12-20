import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CatoSeesPanel, SEES_WORDS, pickConversation, tokens, type SeesConversation, type SeesReport } from "../src/ContextCenterSees";

// "What Cato sees" in the Context center (task kcard_ec7984829a): the parts of a running conversation's context and
// their tokens, from Goose's report. With no running conversation, the screen says so and shows no numbers.
const plain = (html: string) => html.replaceAll("&#x27;", "'");
const words = (html: string) => plain(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const conversation: SeesConversation = { agentId: "agt_1", agentName: "Cato", sessionId: "ses_1", title: "Fix the cart", busy: true };
const report: SeesReport = {
  state: "report",
  model: "claude-haiku-5-5",
  contextLimit: 1000000,
  totalTokens: 2039,
  shortensNext: false,
  parts: [
    { key: "project", label: "Project description", tokens: 31, estimate: true },
    { key: "memory", label: "Memory", tokens: 18, estimate: true },
    { key: "codemap", label: "Code map", tokens: 40, estimate: true },
    { key: "instructions", label: "Other instruction files", tokens: 9, estimate: true },
    { key: "base", label: "Cato's own instructions", tokens: 193 },
    { key: "tools", label: "Tool descriptions", tokens: 1199 },
    { key: "conversation", label: "The conversation so far", tokens: 0 },
  ],
};
const render = (props: Partial<Parameters<typeof CatoSeesPanel>[0]>) =>
  words(renderToStaticMarkup(createElement(CatoSeesPanel, { conversations: [conversation], chosen: conversation, report, onChoose: () => undefined, onRefresh: () => undefined, ...props })));

describe("What Cato sees", () => {
  it("lists the project description, the memory and the code map with their token counts, for a running conversation", () => {
    const page = render({});
    expect(page).toContain("Cato · Fix the cart");
    expect(page).toContain("Working");
    expect(page).toContain("Project description about 31 tokens");
    expect(page).toContain("Memory about 18 tokens");
    expect(page).toContain("Code map about 40 tokens");
    expect(page).toContain(`${tokens(2039)} of ${tokens(1000000)} that the model takes`);
    expect(page).toContain(SEES_WORDS.estimate);
    // A part with no tokens is not listed among the rest.
    expect(page).not.toContain("The conversation so far");
  });

  it("says so, and shows no numbers, when no conversation runs", () => {
    for (const page of [render({ conversations: [], chosen: null, report: null }), render({ conversations: [], chosen: null })]) {
      expect(page).toContain(SEES_WORDS.none);
      expect(page).not.toMatch(/\d+ tokens?/);
    }
    const ended = render({ report: { state: "ended" } });
    expect(ended).toContain(SEES_WORDS.ended);
    expect(ended).not.toMatch(/\d+ tokens?/);
    const failed = render({ failed: true });
    expect(failed).toContain(SEES_WORDS.failed);
    expect(failed).not.toMatch(/\d+ tokens?/);
  });

  it("marks a file that Cato does not read as empty", () => {
    const page = render({ report: { ...report, parts: report.parts.map((part) => (part.key === "memory" ? { ...part, tokens: 0, empty: true as const } : part)) } });
    expect(page).toContain("Memory empty");
  });

  it("keeps the chosen conversation while it runs, and else shows one that works", () => {
    const idle = { ...conversation, sessionId: "ses_2", busy: false, title: null };
    expect(pickConversation([idle, conversation], "agt_1/ses_2")).toBe(idle);
    expect(pickConversation([idle, conversation], "agt_1/gone")).toBe(conversation);
    expect(pickConversation([], null)).toBeNull();
    expect(render({ conversations: [idle], chosen: idle, report: null })).toContain("Cato · New conversation");
  });
});

describe("What agents receive, when no conversation of Cato runs", () => {
  const files = { project: 0, memory: 1138 };
  it("lists each agent of the workspace with what its program receives", () => {
    const page = render({ conversations: [], chosen: null, report: null, agents: [{ name: "Builder", cato: false }, { name: "Cato", cato: true }], files });
    expect(page).toContain(SEES_WORDS.receives);
    expect(page).toContain("Builder");
    expect(page).toContain(SEES_WORDS.otherGets);
    expect(page).toContain(SEES_WORDS.catoGets);
    expect(page).toContain("Memory 1,138 characters");
    expect(page).toContain(`Project description ${SEES_WORDS.empty}`);
  });

  it("says that tokens are counted only for Cato, when no agent runs Cato", () => {
    const page = render({ conversations: [], chosen: null, report: null, agents: [{ name: "Builder", cato: false }], files });
    expect(page).toContain(SEES_WORDS.noCato);
    expect(page).not.toContain(SEES_WORDS.none);
  });

  it("does not blame Cato when the workspace has no agent", () => {
    const page = render({ conversations: [], chosen: null, report: null, agents: [], files });
    expect(page).toContain(SEES_WORDS.none);
    expect(page).toContain(SEES_WORDS.noAgents);
  });
});
