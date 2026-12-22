import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { typedRepository } from "../src/repositoryChoice";
import { GitHubHeading, repositoryCountWords } from "../src/WorkspaceGitHub";

describe("the GitHub button of a workspace", () => {
  it("counts the connected repositories, and says nothing while none were chosen", () => {
    expect(repositoryCountWords(null)).toBeNull();
    expect(repositoryCountWords([])).toBe("0 repositories");
    expect(repositoryCountWords(["catervas/billing"])).toBe("1 repository");
    expect(repositoryCountWords(["catervas/billing", "catervas/docs"])).toBe("2 repositories");
  });
});

describe("a repository typed by hand", () => {
  it("is read as owner/name, from a name or a GitHub address", () => {
    expect(typedRepository("catervas/billing")).toBe("catervas/billing");
    expect(typedRepository("  https://github.com/catervas/billing.git ")).toBe("catervas/billing");
    expect(typedRepository("https://github.com/catervas/billing/")).toBe("catervas/billing");
    expect(typedRepository("billing")).toBeNull();
    expect(typedRepository("catervas/billing/issues")).toBeNull();
  });
});

it("does not describe a person who approved sign-in as signed out during installation", () => {
  const title = renderToStaticMarkup(createElement(GitHubHeading, { login: null }));
  expect(title).toContain("Connect an account");
  expect(title).not.toContain("Not signed in");
  expect(renderToStaticMarkup(createElement(GitHubHeading, { login: "demo" }))).toContain("demo");
});
