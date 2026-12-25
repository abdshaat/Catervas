/**
 * The connectors of a person's own Claude account, which they connect at claude.ai, for an agent on Claude Code
 * (owner, 22 December 2026). Claude Code signs in on Anthropic's own page and keeps that sign-in itself: Catervas
 * never reads or keeps it. Each connector stays off until the person switches it on for the agent.
 */

export interface ClaudeAccount {
  email: string | null;
  /** The plan as Claude Code names it, such as "max", or null when it does not say. */
  plan: string | null;
  /** When the sign-in ends, or null when Claude Code does not say. */
  endsAt: number | null;
}

export interface ClaudeConnector {
  /**
   * claude.ai's fixed id of this one connection. An account can hold several of a service, such as two Gmail accounts,
   * each with an id of its own. A name does not tell them apart for good, so nothing goes by it.
   */
  id: string;
  /** As claude.ai names it, such as "Microsoft 365". */
  name: string;
  /** "sign-in": listed in the account but not connected there yet. */
  state: "ready" | "sign-in" | "problem";
}

/** The tab "Claude Connectors" of one agent. */
export interface ClaudeConnectorsView {
  account: ClaudeAccount | null;
  connectors: (ClaudeConnector & {
    /** The service it is an account of, such as "Gmail" for "Gmail 1f2e3d4c". The accounts of one service show together. */
    service: string;
    /** The email address of the mailbox, for a Gmail account that has sent an email. Null when Catervas does not know it. */
    address: string | null;
    on: boolean;
    /** The agent of another workspace that has this connection on. A connection belongs to one workspace only. */
    usedBy: { agent: string; workspace: string | null } | null;
  })[];
  /** The ones that the person took off this agent's list. Claude still has them, so each can be put back. */
  removed: { id: string; name: string; service: string; address: string | null }[];
  /** When the list was last read. */
  checkedAt: number | null;
  /** The account or the list is read right now. */
  checking: boolean;
  /**
   * A sign-in that waits for the person, with Anthropic's pages once they are known. `page` hands the sign-in back by
   * itself to a program on this computer. `codePage` shows a code instead, for a browser on another computer. With
   * `byCode`, the agent's program cannot take the answer of a page, as in a container: `page` is the page that shows
   * a code, and the person pastes that code. `codeProblem` holds the program's words when it asked again for the
   * code, for example for one that is not whole: the sign-in goes on, and the person pastes once more.
   */
  signingIn: { page: string | null; codePage: string | null; byCode?: true; codeProblem?: string } | null;
  /** What went wrong last, in words for the person. */
  problem: string | null;
  /** The connectors that the person's last visit to claude.ai from this tab switched on, by the names of their services. */
  justAdded: { id: string; name: string }[];
  /** The person went to claude.ai from this tab, and the list read since then has nothing new. */
  nothingNew: boolean;
  /** The Model center also holds another key or subscription, which waits while a connector is on. */
  otherKey: boolean;
  /** Until when the plan of this account is at its limit. The connectors pause until then. Null when it is not. */
  limitedUntil: number | null;
}
