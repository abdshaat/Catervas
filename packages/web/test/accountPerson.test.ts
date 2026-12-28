import { describe, expect, it } from "vitest";
import { accountPerson, accountWords, canStartSignIn, asksForAccount, onThisComputer, type AccountView } from "../src/catervasAccountLogic";

const none: AccountView = { offered: true, linked: false, email: null, name: null, computer: null, page: "https://accounts.catervas.example", problem: null };
const linked: AccountView = { ...none, linked: true, email: "sam@example.com", name: "Sam Rivera", computer: "Sam's laptop" };

describe("the person at the foot of the sidebar", () => {
  it("is the person's Catervas account once this computer is linked", () => {
    expect(accountPerson(linked)).toEqual({ state: "account", name: "Sam Rivera", detail: "sam@example.com" });
  });

  it("shows the email address alone for an account without a name", () => {
    expect(accountPerson({ ...linked, name: null })).toEqual({ state: "account", name: "sam@example.com", detail: "Catervas account" });
  });

  it("offers the sign-in, and says that it is optional, while no account is linked", () => {
    expect(accountPerson(none)).toEqual({ state: "sign-in", name: "Sign in", detail: "Optional" });
  });

  it("never says Owner: where no account is offered, or it is not read yet, it is You", () => {
    expect(accountPerson({ ...none, offered: false })).toEqual({ state: "person", name: "You", detail: null });
    expect(accountPerson(null)).toEqual({ state: "person", name: "You", detail: null });
  });
});

describe("the question at the first start", () => {
  it("asks the computer's owner once, before the first project", () => {
    expect(asksForAccount(none, false)).toBe(true);
  });
  it("does not ask again after the person continued without an account", () => {
    expect(asksForAccount(none, true)).toBe(false);
  });
  it("lets the local owner return after a skip without forcing the question again", () => {
    const skipped = { ...none, skipped: true };
    expect(asksForAccount(skipped, false)).toBe(false);
    expect(canStartSignIn(skipped)).toBe(true);
    expect(canStartSignIn(skipped, false)).toBe(false);
    expect(canStartSignIn(linked)).toBe(false);
    expect(asksForAccount({ ...skipped, remote: true }, false)).toBe(true);
  });
  it("does not ask where there is nothing to ask", () => {
    expect(asksForAccount(linked, false)).toBe(false);
    expect(asksForAccount({ ...none, offered: false }, false)).toBe(false);
    expect(asksForAccount(null, false)).toBe(false);
  });
});

describe("Catervas opened from a phone or another computer", () => {
  // The sign-in comes back to 127.0.0.1, which is the device with the browser. On a phone it would reach nothing.
  it("knows the computer that runs it by the address of the page", () => {
    for (const host of ["127.0.0.1", "localhost", "[::1]", "::1"]) expect(onThisComputer(host), host).toBe(true);
    for (const host of ["192.168.1.20", "desk.tailnet.ts.net", "127.0.0.1.evil.example", ""]) expect(onThisComputer(host), host).toBe(false);
  });

  it("does not offer a sign-in that cannot finish there", () => {
    expect(asksForAccount(none, false, false)).toBe(false);
    expect(accountPerson(none, false)).toEqual({ state: "person", name: "You", detail: null });
    expect(accountWords(none, false)).toMatchObject({ action: null, detail: "To sign in, open Catervas on the computer that runs it." });
  });

  it("still shows the account of a linked computer, and lets the person sign out", () => {
    expect(accountPerson(linked, false)).toMatchObject({ state: "account", name: "Sam Rivera" });
    expect(accountWords(linked, false).action).toBe("sign-out");
  });
});
