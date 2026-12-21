/*
 * The optional Catervas account (owner, 21 December 2026), as Settings shows it. A person may link this computer to
 * an account at catervas.com, and then connect Outlook with Catervas's own app. Without one, Catervas works as
 * before. The daemon's side is `catervas-account.ts`.
 */

/** What the daemon says about this copy's account, as `GET /api/account` gives it. */
export interface AccountView {
  /** False where no account is offered: Settings then shows nothing about accounts. */
  offered: boolean;
  linked: boolean;
  email: string | null;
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
  action: "sign-in" | "sign-out";
  /** The account page to link to, for a linked computer only. */
  page: string | null;
}

export function accountWords(view: AccountView | null): AccountWords {
  if (!view || !view.offered) return { shown: false, line: "", detail: "", problem: null, action: "sign-in", page: null };
  if (!view.linked) {
    return {
      shown: true,
      line: "Not signed in",
      detail: "Optional. With an account, you connect Outlook with one press. Without one, Catervas works as before.",
      problem: view.problem,
      action: "sign-in",
      page: null,
    };
  }
  return {
    shown: true,
    line: view.email ?? "Signed in",
    detail: `This computer is linked as ${view.computer ?? "this computer"}.${view.tester ? " You are invited to try email with Catervas's app." : ""}`,
    problem: view.problem,
    action: "sign-out",
    page: view.page,
  };
}
