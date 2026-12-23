/**
 * What a person's own ChatGPT account has for an agent on Codex (owner, 22 December 2026): the connectors that they
 * connected at chatgpt.com and the plugins that they installed there, which bring skills. The account is a ChatGPT
 * plan of the agent. Each thing stays off until the person switches it on for the agent.
 */

/** One thing with one switch: a connector, a plugin with skills, or both where they belong together, as for Linear. */
export interface ChatGptItem {
  /** The connector's id at OpenAI, or the plugin's where there is no connector. */
  id: string;
  name: string;
  about: string | null;
  /** Whether it brings a connector. */
  connector: boolean;
  /** The names of the skills it brings, or null while Codex has not fetched its plugin. */
  skills: string[] | null;
  on: boolean;
  /**
   * The agent of another workspace that has this connector of the same ChatGPT account on. A connection belongs to one
   * workspace only. Skills alone hold nothing of the person's, so every workspace can have them.
   */
  usedBy: { agent: string; workspace: string | null } | null;
  /** ChatGPT has it for everyone, such as Sites. The person did not add it. */
  builtIn: boolean;
  /** Its page at chatgpt.com. */
  page: string | null;
  /** The account no longer has it. Kept only while it is on, so that the person sees why it does not work. */
  gone?: true;
}

/** The tab "ChatGPT Connectors" of one agent. */
export interface ChatGptConnectorsView {
  /** The ChatGPT account: the agent's first ChatGPT plan. Null when it has none. */
  account: { sourceId: string; name: string } | null;
  items: ChatGptItem[];
  /** When the account was last read. */
  checkedAt: number | null;
  checking: boolean;
  /** What went wrong last, in words for the person. */
  problem: string | null;
  /** What the person's last visit to chatgpt.com from this tab switched on. */
  justAdded: { id: string; name: string }[];
  /** The agent also has another key or plan, which waits while something is on. */
  otherKey: boolean;
  /** Until when this plan is at its limit. What is on pauses until then. Null when it is not. */
  limitedUntil: number | null;
}
