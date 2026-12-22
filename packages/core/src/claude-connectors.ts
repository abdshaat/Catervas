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
  /** As claude.ai names it, such as "Microsoft 365". */
  name: string;
  /** The host of its address, such as "mcp.notion.com". */
  host: string;
  /** "sign-in": listed in the account but not connected there yet. */
  state: "ready" | "sign-in" | "problem";
}

/** The tab "Claude Connectors" of one agent. */
export interface ClaudeConnectorsView {
  account: ClaudeAccount | null;
  connectors: (ClaudeConnector & { on: boolean })[];
  /** When the list was last read. */
  checkedAt: number | null;
  /** The account or the list is read right now. */
  checking: boolean;
  /**
   * A sign-in that waits for the person, with Anthropic's pages once they are known. `page` hands the sign-in back by
   * itself to a program on this computer. `codePage` shows a code instead, for a browser on another computer.
   */
  signingIn: { page: string | null; codePage: string | null } | null;
  /** What went wrong last, in words for the person. */
  problem: string | null;
  /** The connectors that the person's last visit to claude.ai from this tab switched on. */
  justAdded: string[];
  /** The agent thinks with the Claude plan of this account rather than with a key of its Model center. */
  usesPlan: boolean;
  /** The Model center holds a key or subscription that this agent could use instead. */
  hasKey: boolean;
}
