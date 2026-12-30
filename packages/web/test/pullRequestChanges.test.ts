import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentView, PullRequestChanges } from "@catervas/daemon";
import { MergeBar, PullRequestFiles } from "../src/PullRequestChanges.js";
import { ProjectRepositoryLine } from "../src/ProjectRepository.js";
import { patchLines } from "../src/pullRequestChangesLogic.js";

/** What a pull request changes, as a person reads it beside the thread before the merge. */

const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

const changes = (over: Partial<PullRequestChanges> = {}): PullRequestChanges => ({
  url: "https://github.com/catervas/site/pull/1", repo: "catervas/site", number: 1, title: "Tax for France", state: "open", branch: "tax", into: "main", commit: "abc",
  added: 12, removed: 1, fileCount: 2,
  files: [
    { path: "src/tax.js", status: "changed", added: 1, removed: 1, patch: "@@ -4,3 +4,3 @@ function tax() {\n same\n-  return 0;\n+  return 20;\n }" },
    { path: "logo.png", status: "added", added: 0, removed: 0, patch: null },
  ],
  ...over,
});

describe("the lines of a changed file", () => {
  it("are the added, removed and same lines of GitHub's text, with the number of lines left out before and between", () => {
    expect(patchLines("@@ -4,2 +4,2 @@ function tax() {\n same\n-old\n+new\n@@ -20 +20,2 @@\n end\n+more\n\\ No newline at end of file")).toEqual([
      { kind: "skip", text: "3" },
      { kind: "same", text: "same" },
      { kind: "remove", text: "old" },
      { kind: "add", text: "new" },
      { kind: "skip", text: "14" },
      { kind: "same", text: "end" },
      { kind: "add", text: "more" },
    ]);
  });

  it("keep a line that itself begins like a mark", () => {
    expect(patchLines("@@ -1,2 +1,2 @@\n--- a title\n+++ a sum\n ")).toEqual([
      { kind: "remove", text: "-- a title" },
      { kind: "add", text: "++ a sum" },
      { kind: "same", text: "" },
    ]);
  });
});

describe("the changed files of a pull request", () => {
  const shown = (over?: Partial<PullRequestChanges>) => renderToStaticMarkup(createElement(PullRequestFiles, { changes: changes(over) }));

  it("show each file with its counts and its lines", () => {
    const text = words(shown());
    expect(text).toContain("2 files changed");
    expect(text).toContain("src/tax.js");
    expect(text).toContain("return 20;");
    expect(text).toContain("return 0;");
    // GitHub gives no lines for a picture.
    expect(text).toContain("logo.png New file");
    expect(text).toContain("Its lines cannot be shown here");
  });

  it("have no button that merges or approves: the merge has its own place under them", () => {
    const markup = shown();
    expect(words(markup)).toContain("src/tax.js");
    expect(markup).not.toMatch(/merge|approve/i);
  });

  it("warn when the pull request has no description, or only the name of a file in its place", () => {
    expect(words(shown())).not.toContain("description");
    expect(words(shown({ noDescription: "" }))).toContain("It has no description. Ask the agent to write one.");
    expect(words(shown({ noDescription: "/tmp/pr-body.md" }))).toContain("Its description is only the name of a file: /tmp/pr-body.md. Ask the agent to write the description again.");
  });

  it("say how many files are missing from a very large one", () => {
    expect(words(shown({ fileCount: 900 }))).toContain("898 more files are on GitHub");
  });
});

describe("the merge under the changes", () => {
  type Merge = NonNullable<PullRequestChanges["merge"]>;
  const bar = (merge: Partial<Merge> | undefined, over: Partial<PullRequestChanges> = {}, more: { busy?: boolean; problem?: string } = {}) =>
    renderToStaticMarkup(
      createElement(MergeBar, {
        changes: changes({ ...(merge && { merge: { as: "reader", method: "merge", checks: { failed: [], running: 0, passed: 3 }, ...merge } }), ...over }),
        busy: more.busy ?? false, merging: false, problem: more.problem ?? null, onMerge: () => {},
      }),
    );

  it("offers one button that only asks at first, beside what the checks say", () => {
    const markup = bar({});
    expect(markup.match(/<button/g)).toHaveLength(1);
    expect(words(markup)).toBe("3 checks passed. Merge");
  });

  it("says before the question what speaks against the merge", () => {
    expect(words(bar({ checks: { failed: ["test"], running: 0, passed: 2 } }))).toContain("1 check failed: test.");
    expect(words(bar({ checks: { failed: ["a", "b", "c", "d"], running: 1, passed: 0 } }))).toContain("4 checks failed: a, b, c and 1 more. 1 check still runs.");
    expect(words(bar({ checks: { failed: [], running: 0, passed: 0 } }))).toContain("It has no checks.");
    expect(words(bar({ checks: null }))).toContain("Catervas cannot read all its checks. Look at them on GitHub.");
    expect(words(bar({}, {}, { busy: true }))).toContain("The agent still works in this thread.");
  });

  it("has no button when a merge is not possible, and says why", () => {
    const markup = bar({ blocked: "It has conflicts with main. Ask the agent to resolve them." });
    expect(words(markup)).toContain("It has conflicts with main. Ask the agent to resolve them.");
    expect(markup).not.toContain("<button");
  });

  it("says that it is merged, and shows nothing for a closed one", () => {
    expect(words(bar(undefined, { state: "merged" }))).toBe("Merged into main.");
    expect(bar(undefined, { state: "closed" })).toBe("");
  });

  it("keeps the button beside the reason of a merge that did not work", () => {
    const markup = bar({}, {}, { problem: "GitHub did not merge it: a review is missing." });
    expect(markup).toContain('role="alert"');
    expect(words(markup)).toContain("GitHub did not merge it: a review is missing.");
    expect(markup).toContain("<button");
  });
});

describe("the line about the repository of a new agent, above the message box", () => {
  const line = (projectRepository: AgentView["projectRepository"]) =>
    words(renderToStaticMarkup(createElement(ProjectRepositoryLine, { agent: { id: "a", name: "Ada", ...(projectRepository && { projectRepository }) } as AgentView })));

  it("says what comes, what went wrong, and which one the person can choose", () => {
    expect(line({ state: "next", fullName: "me/site" })).toContain("Ada gets a copy of me/site with your next message");
    expect(line({ state: "copying", fullName: "me/site" })).toContain("Copying me/site");
    expect(line({ state: "failed", fullName: "me/site", reason: "Repository not found." })).toMatch(/could not copy me\/site.*Repository not found\..*Try again/);
    expect(line({ state: "choose", fullNames: ["me/site", "me/docs"] })).toMatch(/Which repository does Ada work on\?.*me\/site.*me\/docs/);
    // The person never has to think of a folder.
    expect(line({ state: "choose", fullNames: ["me/site", "me/docs"] })).not.toContain("folder");
  });

  it("says nothing when there is nothing to do", () => {
    expect(line({ state: "next", fullName: "me/site" })).not.toBe("");
    expect(line(undefined)).toBe("");
  });
});
