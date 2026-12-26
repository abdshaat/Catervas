import { describe, expect, it } from "vitest";
import {
  baseBranchOf, cleanupNeeds, contextSizeRefusal, listFileText, namedBaseBranch,
  projectSections, repositoryBranches, sectionsText, type SizedFile,
} from "../src/context.js";

describe("project instructions", () => {
  it("preserves introductory text and headings inside code samples", () => {
    const project = "Start here.\n\n## Build ##\n~~~sh\n# Example\n~~~\n\n## Tests\nRun checks.";
    const sections = projectSections(project);
    expect(sections.map((s) => s.heading)).toEqual(["", "Build", "Tests"]);
    expect(sectionsText(sections)).toBe(project);
    expect(projectSections("  \n")).toEqual([]);
  });

  it("keeps the first branch per repository and never assigns it to another project", () => {
    const project = [
      "## Base branch", "catervas/shop base branch `release/one`",
      "Catervas/Shop base branch is later.", "catervas/site base branch: develop.",
    ].join("\n");
    expect(repositoryBranches(project)).toEqual([
      { repository: "catervas/shop", branch: "release/one" },
      { repository: "catervas/site", branch: "develop" },
    ]);
    expect(baseBranchOf(project, "CATERVAS/SHOP")).toBe("release/one");
    expect(namedBaseBranch(project, "catervas/docs")).toBeNull();
    expect(baseBranchOf(project, "catervas/docs")).toBe("main");
  });

  it("reads section defaults and ignores malformed names", () => {
    expect(baseBranchOf("# Base branch\n\n- staging")).toBe("staging");
    expect(baseBranchOf("# Base branch\nUse `release/v2`")).toBe("release/v2");
    expect(baseBranchOf("The base branch is develop.")).toBe("develop");
    for (const name of ["-bad", "a..b", "a//b", "end/", "work.lock", "a".repeat(101)]) {
      expect(namedBaseBranch("Base branch: " + name)).toBeNull();
    }
  });

  it("keeps multiline notes even without a structure section", () => {
    const item = { id: "ctx_12345678", kind: "trap" as const, date: "2026-12-25", source: "person", evidence: "", text: "One\nTwo" };
    const line = "- [ctx_12345678 · trap · 2026-12-25] One\n  Two";
    expect(listFileText("memory", null, [item])).toBe(line);
    expect(listFileText("codemap-note", null, [item])).toBe("## Notes\n\n" + line);
    expect(listFileText("codemap-note", " Map ", [])).toBe("## Structure\n\nMap");
  });
});

describe("context limits", () => {
  const file = (id: string, kind: SizedFile["kind"], size: number): SizedFile => ({ id, kind, text: "x".repeat(size) });

  it("counts a replacement once and distinguishes file, index and total limits", () => {
    const files = [file("p", "project", 4000), file("m", "memory", 5000), file("i", "codemap-index", 3000)];
    expect(contextSizeRefusal(files, files[1]!)).toBeNull();
    expect(contextSizeRefusal(files, file("m", "memory", 5001))).toContain("12,001");
    expect(contextSizeRefusal(files, file("p", "project", 4001))).toContain("4,001");
    expect(contextSizeRefusal(files, file("other", "codemap-index", 1001))).toContain("4,001");
    expect(contextSizeRefusal(files, file("note", "codemap-note", 6000))).toBeNull();
  });

  it("requests cleanup at exactly 90 percent and excludes empty or generated files", () => {
    const files = [file("p", "project", 3600), file("i", "codemap-index", 4000), file("note", "codemap-note", 0)];
    expect(cleanupNeeds([...files, file("m", "memory", 3199)]).map((n) => n.id)).toEqual(["p"]);
    expect(cleanupNeeds([...files, file("m", "memory", 3200)])).toMatchObject([
      { id: "p", why: "file" }, { id: "m", why: "total" },
    ]);
  });
});
