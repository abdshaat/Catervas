/*
 * The optional Catervas account (owner, 21 December 2026), as Settings shows it. A person may link this computer to
 * an account at catervas.com, and then connect Outlook with Catervas's own app. Without one, Catervas works as
 * before. The daemon's side is `catervas-account.ts`.
 */

import type { DeviceNews } from "@catervas/daemon";
import type { Me } from "./people";

/** What the daemon says about this copy's account, as `GET /api/account` gives it. */
export interface AccountView {
  skipped?: boolean;
  remote?: boolean;
  dashboard?: boolean;
  /** False where no account is offered: Settings then shows nothing about accounts. */
  offered: boolean;
  linked: boolean;
  email: string | null;
  /** The person's name, or null for an account without one. */
  name: string | null;
  /** The name this computer has on the person's account page. */
  computer: string | null;
  /** True when the owner invited this account to try email with Catervas's app. */
  tester: boolean;
  /** The person's account page at catervas.com, or null. */
  page: string | null;
  /** What the person should know, in the daemon's own words, or null. */
  problem: string | null;
}

/** What the section says and offers. */
export interface AccountWords {
  /** False while the account is not read yet, or where none is offered. */
  shown: boolean;
  line: string;
  detail: string;
  problem: string | null;
  /** Null where the person can do neither, such as on a phone while no account is linked. */
  action: "sign-in" | "sign-out" | null;
  /** The account page to link to, for a linked computer only. */
  page: string | null;
}

/**
 * Whether this browser runs on the computer that runs Catervas. A sign-in ends at an address of that computer itself
 * (127.0.0.1), so it can only be started there. A phone that opens the dashboard is a different device.
 */
export function onThisComputer(hostname: string = globalThis.location?.hostname ?? "127.0.0.1"): boolean {
  return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(hostname);
}

export function accountWords(view: AccountView | null, here = true): AccountWords {
  if (!view || !view.offered) return { shown: false, line: "", detail: "", problem: null, action: "sign-in", page: null };
  if (!view.linked) {
    return {
      shown: true,
      line: "Not signed in",
      detail: here ? "An account puts your computers in one place. Without one, Catervas works as before." : "To sign in, open Catervas on the computer that runs it.",
      problem: view.problem,
      action: here ? "sign-in" : null,
      page: null,
    };
  }
  return {
    shown: true,
    line: view.name ?? view.email ?? "Signed in",
    detail: `${view.name && view.email ? `${view.email}. ` : ""}This computer is linked as ${view.computer ?? "this computer"}.${view.tester ? " You are invited to try email with Catervas's app." : ""}`,
    problem: view.problem,
    action: "sign-out",
    page: view.page,
  };
}

/** The person at the foot of the sidebar: their account, the offer to sign in, or just the person. */
export interface AccountPerson {
  state: "account" | "sign-in" | "person";
  name: string;
  detail: string | null;
}

/**
 * Who the foot of the sidebar shows (owner, 21 December 2026: "Owner" gives way to the person's account). The account
 * belongs to whoever owns this computer's Catervas, so anyone else who uses it sees their own name.
 */
export function accountPerson(me: Me | null, account: AccountView | null, here = true): AccountPerson {
  if (me && !me.ownsThisCatervas) return { state: "person", name: me.name, detail: me.email === me.name ? null : me.email };
  if (me && account?.linked) {
    return account.name ? { state: "account", name: account.name, detail: account.email } : { state: "account", name: account.email ?? "Signed in", detail: "Catervas account" };
  }
  if (me && account?.offered && here) return { state: "sign-in", name: "Sign in", detail: "Optional" };
  return { state: "person", name: "You", detail: null };
}

/** Only the owner at this installation can start a sign-in. A skip leaves that option open. */
export function canStartSignIn(me: Me | null, account: AccountView | null, here = true): boolean {
  return here && me?.ownsThisCatervas === true && account?.offered === true && !account.linked;
}

/** The installation remembers the skip. Another installation can reuse the same browser address. */
export function asksForAccount(me: Me | null, account: AccountView | null, later: boolean, here = true): boolean {
  return canStartSignIn(me, account, here) && !later && (!account?.skipped || account.remote === true);
}

/** What the person at the computer reads when a device comes for the first time. */
export function newDeviceWords({ name, waits }: DeviceNews): string {
  return waits
    ? `${name} asks to control this computer. Open Settings, Accounts, Phones and browsers to allow or remove it.`
    : `${name} connected to this computer for the first time. If you do not know it, remove it in Settings, Accounts, Phones and browsers.`;
}
