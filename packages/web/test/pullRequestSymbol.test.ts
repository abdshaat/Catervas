import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PULL_REQUEST_TONE, PullRequestSymbol } from "../src/PullRequestSymbol";
import { conversationPulls, shownPullState } from "../src/threadsLogic";

// The pull request symbol beside a thread shows its state as GitHub does (owner, 20 December 2026): GitHub's own
// Octicons shapes, grey for a draft, green for open, purple for merged, and red for closed without a merge.
const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

// The first numbers of each Octicons 16 px path (@primer/octicons 19.44.0).
const OCTICON_START = {
  draft: "M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 14a2.25",
  open: "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177",
  merged: "M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505",
  closed: "M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 5.5a.75",
} as const;

describe("PullRequestSymbol", () => {
  it.each(Object.keys(OCTICON_START) as (keyof typeof OCTICON_START)[])("draws GitHub's %s symbol in its colour", (state) => {
    const html = renderToStaticMarkup(createElement(PullRequestSymbol, { state, size: 14 }));
    expect(html).toContain(`d="${OCTICON_START[state]}`);
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain('width="14"');
    expect(html).toContain(PULL_REQUEST_TONE[state]);
  });

  it("is grey for a draft, green for open, purple for merged and red for closed", () => {
    expect(PULL_REQUEST_TONE).toEqual({ draft: "text-ink-3", open: "text-pr-open", merged: "text-pr-merged", closed: "text-fail" });
  });

  it("is used beside each thread in the sidebar and in the conversation menu, in place of the plain lucide symbols", () => {
    const sidebar = source("Sidebar.tsx");
    expect(sidebar).toMatch(/<ConversationPulls agent=\{agent\} session=\{session\}/);
    const pulls = source("ConversationPulls.tsx");
    expect(pulls).toMatch(/<PullRequestSymbol state=\{pullState\(first\)\}/);
    expect(pulls).toMatch(/<PullRequestSymbol state=\{shownPullState\(pulls\)\}/);
    expect(pulls).toMatch(/<PullRequestSymbol state=\{pullState\(pull\)\}/);
    expect(sidebar).not.toMatch(/\bGitMerge\b/);
    const menu = source("Conversations.tsx");
    expect(menu).not.toMatch(/\b(GitMerge|GitPullRequest|GitPullRequestDraft|GitPullRequestClosed)\b/);
    expect(menu).toMatch(/PullRequestSymbol/);
  });
});

it("draws a pull request that Catervas cannot see with a grey symbol, and never with the green one of an open one", () => {
  const html = renderToStaticMarkup(createElement(PullRequestSymbol, { state: "unseen" }));
  expect(html).toContain(`d="${OCTICON_START.open}`);
  expect(html).toContain("text-ink-3");
  expect(html).not.toContain("text-pr-open");
  expect(shownPullState([{ state: "open", unseen: true }, { state: "merged" }])).toBe("unseen");
  expect(shownPullState([{ state: "open", unseen: true }, { state: "closed" }])).toBe("closed");
});

describe("shownPullState", () => {
  const pull = (state: "draft" | "open" | "merged" | "closed") => ({ state });
  it("shows the state that most needs the person, for a thread with several pull requests", () => {
    expect(shownPullState([pull("merged"), pull("open"), pull("draft")])).toBe("open");
    expect(shownPullState([pull("merged"), pull("draft")])).toBe("draft");
    expect(shownPullState([pull("merged"), pull("closed")])).toBe("closed");
    expect(shownPullState([pull("merged"), pull("merged")])).toBe("merged");
  });
});

describe("conversationPulls keeps a merge that GitHub reported", () => {
  it("never lets an older open or draft link hide a merged or closed state", () => {
    const url = "https://github.com/catervas/site/pull/1";
    const merged = { url, number: 1, state: "merged" as const };
    const stale = { url, repo: "catervas/site", number: 1, state: "open" as const, title: null, checkedAt: 5 };
    const base = { agentId: "a", sessionId: "s", words: "w", code: true, state: "closed" as const, result: null, createdAt: 1, endedAt: 2 };
    const requests = [{ ...base, id: "r", pullRequests: [stale] }];
    expect(conversationPulls({ requests } as never, { pullRequest: merged })).toEqual([merged]);
  });
});
