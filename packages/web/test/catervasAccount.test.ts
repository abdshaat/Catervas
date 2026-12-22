import { describe, expect, it } from "vitest";
import { accountWords, type AccountView } from "../src/catervasAccount";

const none: AccountView = { offered: true, linked: false, email: null, name: null, computer: null, tester: false, page: "https://accounts.catervas.com", problem: null };
const linked: AccountView = { ...none, linked: true, email: "sam@example.com", name: null, computer: "Sam's laptop" };

describe("the words of Catervas account in Settings", () => {
  it("shows nothing before the account is read, and nothing where no account is offered", () => {
    expect(accountWords(null).shown).toBe(false);
    expect(accountWords({ ...none, offered: false, page: null }).shown).toBe(false);
  });

  it("says that an account is optional, what it is for, and offers Sign in", () => {
    expect(accountWords(none)).toEqual({
      shown: true,
      line: "Not signed in",
      detail: "With an account, you connect Outlook with one press. Without one, Catervas works as before.",
      problem: null,
      action: "sign-in",
      page: null,
    });
  });

  it("names the account and this computer, and offers Sign out and the account page", () => {
    expect(accountWords(linked)).toEqual({
      shown: true,
      line: "sam@example.com",
      detail: "This computer is linked as Sam's laptop.",
      problem: null,
      action: "sign-out",
      page: "https://accounts.catervas.com",
    });
  });

  it("tells an invited person so", () => {
    expect(accountWords({ ...linked, tester: true }).detail).toBe("This computer is linked as Sam's laptop. You are invited to try email with Catervas's app.");
  });

  it("passes on what the person should know, in the daemon's own words", () => {
    const removed = accountWords({ ...none, problem: "This computer is no longer linked to your Catervas account. Sign in again." });
    expect(removed).toMatchObject({ action: "sign-in", problem: "This computer is no longer linked to your Catervas account. Sign in again." });
    expect(accountWords({ ...linked, problem: "Catervas could not reach catervas.com. It will try again." })).toMatchObject({ action: "sign-out", line: "sam@example.com", problem: "Catervas could not reach catervas.com. It will try again." });
  });

  it("uses none of the words the dashboard avoids", () => {
    const all = [none, linked, { ...linked, tester: true }].map((view) => JSON.stringify(accountWords(view))).join(" ");
    expect(all).not.toMatch(/\b(sync|session|instance|token)\b/i);
  });
});
