/**
 * The connectors and skills of a person's own ChatGPT account, for an agent on Codex (owner, 22 December 2026). The
 * account is a ChatGPT plan of the agent's Model center. The person connects services and installs plugins at
 * chatgpt.com. Each one stays off until the person switches it on for the agent.
 */

export interface ChatGptConnector {
  /** OpenAI's own id, the same for everyone, such as "connector_2128aebfecb84f64a069897515042a44". */
  id: string;
  name: string;
  about: string | null;
  /** Its page at chatgpt.com. */
  page: string | null;
  /** The account no longer has it. Kept only while it is on, so that the person sees why it does not work. */
  gone?: true;
}

/** A plugin installed in the account that brings skills. */
export interface ChatGptPlugin {
  /** Codex's id, such as "linear@openai-curated-remote". */
  id: string;
  name: string;
  about: string | null;
  /** The names of its skills, or null while Codex has not fetched the plugin. */
  skills: string[] | null;
  gone?: true;
}

/** What a switch belongs to. */
export type ChatGptPart = "connector" | "plugin";

/** The tab "ChatGPT Connectors" of one agent. */
export interface ChatGptConnectorsView {
  /** The ChatGPT plan that the lists belong to: the first in the agent's Model center. Null when it has none. */
  plan: { sourceId: string; name: string } | null;
  connectors: (ChatGptConnector & { on: boolean })[];
  plugins: (ChatGptPlugin & { on: boolean })[];
  /** When the lists were last read. */
  checkedAt: number | null;
  checking: boolean;
  /** What went wrong last, in words for the person. */
  problem: string | null;
  /** What the person's last visit to chatgpt.com from this tab switched on. */
  justAdded: { part: ChatGptPart; id: string; name: string }[];
  /** The Model center also holds another key or plan, which waits while something is on. */
  otherKey: boolean;
  /** Until when this plan is at its limit. Its connectors and skills pause until then. Null when it is not. */
  limitedUntil: number | null;
}
