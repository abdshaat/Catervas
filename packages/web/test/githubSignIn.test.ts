import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { retryWords, SignInCode } from "../src/GitHubSignIn";

const card = (target?: string) =>
  renderToStaticMarkup(
    createElement(SignInCode, { code: "AB12-CD34", address: "https://github.com/login/device", target, onOpen: () => undefined }),
  );

describe("the card with the GitHub code", () => {
  it("names who gets the account, copies the code and says which account GitHub connects", () => {
    const words = card("the workspace “Harbor Books”");
    expect(words).toContain("the workspace “Harbor Books”");
    expect(words).toContain("Copy code");
    expect(words).toContain("the account that your browser is signed in to");
    expect(words).toContain("github.com/login/device in a private window");
  });

  it("names nobody where the account is only added to Catervas", () => {
    expect(card()).toContain("Enter this code on GitHub to connect.");
  });
});

describe("when a refused sign-in can be tried again", () => {
  const at = Date.UTC(2026, 11, 1, 20, 5);

  it("is told in the person's local time", () => {
    expect(retryWords(at, at - 30 * 60_000, "en-US", "America/New_York").replace(/\s/g, " ")).toBe("Or try again after 3:05 PM.");
  });

  it("names the day when that is not today", () => {
    expect(retryWords(at, at - 20 * 60 * 60_000, "en-US", "America/New_York").replace(/\s/g, " ")).toBe("Or try again after 3:05 PM tomorrow.");
  });
});
