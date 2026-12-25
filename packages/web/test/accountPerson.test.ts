import { describe, expect, it } from "vitest";
import { accountPerson, accountWords, canStartSignIn, asksForAccount, onThisComputer, type AccountView } from "../src/catervasAccountLogic";
import type { Me } from "../src/people";

const me: Me = { personId: "owner", email: null, name: "Owner", ownsThisCatervas: true, workspaces: [] };
const none: AccountView = { offered: true, linked: false, email: null, name: null, computer: null, tester: false, page: "https://accounts.catervas.example", problem: null };
const linked: AccountView = { ...none, linked: true, email: "sam@example.com", name: "Sam Rivera", computer: "Sam's laptop" };

describe("the person at the foot of the sidebar", () => {
  it("is the person's Catervas account once this computer is linked", () => {
    expect(accountPerson(me, linked)).toEqual({ state: "account", name: "Sam Rivera", detail: "sam@example.com" });
  });

  it("shows the email address alone for an account without a name", () => {
    expect(accountPerson(me, { ...linked, name: null })).toEqual({ state: "account", name: "sam@example.com", detail: "Catervas account" });
  });

  it("offers the sign-in, and says that it is optional, while no account is linked", () => {
    expect(accountPerson(me, none)).toEqual({ state: "sign-in", name: "Sign in", detail: "Optional" });
  });

  it("never says Owner: where no account is offered, or it is not read yet, it is You", () => {
    expect(accountPerson(me, { ...none, offered: false })).toEqual({ state: "person", name: "You", detail: null });
    expect(accountPerson(me, null)).toEqual({ state: "person", name: "You", detail: null });
    expect(accountPerson(null, null)).toEqual({ state: "person", name: "You", detail: null });
  });

  it("is the person's own name for someone who does not own this computer: the account is not theirs", () => {
    const guest: Me = { ...me, personId: "p2", name: "Kim", email: "kim@example.com", ownsThisCatervas: false };
    expect(accountPerson(guest, linked)).toEqual({ state: "person", name: "Kim", detail: "kim@example.com" });
    expect(accountPerson(guest, none)).toEqual({ state: "person", name: "Kim", detail: "kim@example.com" });
  });

  it("shows an email address once, for a person whose name is that address", () => {
    const guest: Me = { ...me, name: "kim@example.com", email: "kim@example.com", ownsThisCatervas: false };
    expect(accountPerson(guest, null)).toEqual({ state: "person", name: "kim@example.com", detail: null });
  });
});

describe("the question at the first start", () => {
  it("asks the computer's owner once, before the first project", () => {
    expect(asksForAccount(me, none, false)).toBe(true);
  });
  it("does not ask again after the person continued without an account", () => {
    expect(asksForAccount(me, none, true)).toBe(false);
  });
  it("lets the local owner return after a skip without forcing the question again", () => {
    const skipped = { ...none, skipped: true };
    expect(asksForAccount(me, skipped, false)).toBe(false);
    expect(canStartSignIn(me, skipped)).toBe(true);
    expect(canStartSignIn(me, skipped, false)).toBe(false);
    expect(canStartSignIn({ ...me, ownsThisCatervas: false }, skipped)).toBe(false);
    expect(canStartSignIn(me, linked)).toBe(false);
    expect(asksForAccount(me, { ...skipped, remote: true }, false)).toBe(true);
  });
  it("does not ask where there is nothing to ask", () => {
    expect(asksForAccount(me, linked, false)).toBe(false);
    expect(asksForAccount(me, { ...none, offered: false }, false)).toBe(false);
    expect(asksForAccount(me, null, false)).toBe(false);
    expect(asksForAccount({ ...me, ownsThisCatervas: false }, none, false)).toBe(false);
    expect(asksForAccount(null, none, false)).toBe(false);
  });
});

describe("Catervas opened from a phone or another computer", () => {
  // The sign-in comes back to 127.0.0.1, which is the device with the browser. On a phone it would reach nothing.
  it("knows the computer that runs it by the address of the page", () => {
    for (const host of ["127.0.0.1", "localhost", "[::1]", "::1"]) expect(onThisComputer(host), host).toBe(true);
    for (const host of ["192.168.1.20", "desk.tailnet.ts.net", "127.0.0.1.evil.example", ""]) expect(onThisComputer(host), host).toBe(false);
  });

  it("does not offer a sign-in that cannot finish there", () => {
    expect(asksForAccount(me, none, false, false)).toBe(false);
    expect(accountPerson(me, none, false)).toEqual({ state: "person", name: "You", detail: null });
    expect(accountWords(none, false)).toMatchObject({ action: null, detail: "To sign in, open Catervas on the computer that runs it." });
  });

  it("still shows the account of a linked computer, and lets the person sign out", () => {
    expect(accountPerson(me, linked, false)).toMatchObject({ state: "account", name: "Sam Rivera" });
    expect(accountWords(linked, false).action).toBe("sign-out");
  });
});
