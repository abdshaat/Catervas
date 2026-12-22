import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChooseWay, offersAccountWay } from "../src/PersonalMail";

/*
 * The owner's choice screen (21 December 2026): "If a user who isn't signed in tried to connect to Google's or
 * microsoft, then they will be prompted to either sign in or create your own Google app with the steps clearly
 * explained". The account way shows only where Catervas offers it; the own-app steps stay as they are.
 */

const status = (account?: "ready" | "sign-in" | "unavailable", more: Record<string, unknown> = {}) => ({ send: false, waiting: false, ...(account && { ways: { account } }), ...more });

describe("whether the mail setup offers the account way", () => {
  it("offers the choice when the account way is ready or asks to sign in first", () => {
    expect(offersAccountWay(status("ready"))).toBe(true);
    expect(offersAccountWay(status("sign-in"))).toBe(true);
  });

  it("goes straight to the own-app steps where the account way is unavailable, or the service is older", () => {
    expect(offersAccountWay(status("unavailable"))).toBe(false);
    expect(offersAccountWay(status())).toBe(false);
  });

  it("shows no choice for a mailbox that is connected or a sign-in under way", () => {
    expect(offersAccountWay(status("ready", { address: "sam@outlook.example" }))).toBe(false);
    expect(offersAccountWay(status("ready", { waiting: true }))).toBe(false);
  });
});

describe("the choice screen", () => {
  const render = (account: "ready" | "sign-in", service: "outlook" | "gmail" = "outlook") =>
    renderToStaticMarkup(createElement(ChooseWay, { service, account, busy: false, connect: vi.fn(), signIn: vi.fn(), own: vi.fn() }));

  it("offers Catervas's app with one press, beside the person's own app", () => {
    const html = render("ready");
    expect(html).toContain("How do you want to connect Outlook?");
    expect(html).toContain("Sign in to Catervas");
    expect(html).toContain("Use Catervas&#x27;s own app. One press, no registration. Limits apply to each account.");
    expect(html).toMatch(/<button[^>]*>Connect with your Catervas account<\/button>/);
    expect(html).toContain("Use your own app");
    expect(html).toMatch(/<button[^>]*>Use your own app<\/button>/);
  });

  it("asks a person with no account to sign in first, and says what comes next", () => {
    const html = render("sign-in");
    expect(html).toMatch(/<button[^>]*>Sign in to Catervas<\/button>/);
    expect(html).toContain("After you link this computer, Catervas continues here.");
    expect(html).not.toContain("Connect with your Catervas account");
  });

  it("names Google for Gmail", () => {
    const html = render("ready", "gmail");
    expect(html).toContain("How do you want to connect Gmail?");
    expect(html).toContain("Register a free app of your own with Google");
  });
});
