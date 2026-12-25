import type { ModelCenterOrder, ModelSourceKind } from "./model-center.js";

/**
 * What a person reads before something that can cost them their Claude or ChatGPT account (owner, 25 December 2026).
 * Catervas keeps each of these ways, says the risk above it, and names the safer way. One ChatGPT plan has no warning
 * (owner, 25 December 2026): only a second one has.
 */
export interface PlanWarning {
  title: string;
  text: string;
}

/** The subscriptions, each of which can be in an order more than once. */
export type PlanKind = Extract<ModelSourceKind, "claude" | "chatgpt">;

export const PLAN_WARNINGS = {
  /** A pasted token of "claude setup-token", which Catervas keeps and puts on each call. */
  claudeToken: {
    title: "A Claude token can break Anthropic's terms",
    text: "Anthropic does not let other programs keep or pass on a Claude token, and Catervas does both. Anthropic can limit or close your account without notice. Use Sign in to Claude or an Anthropic API key instead.",
  },
  /** The same for an agent whose program cannot sign in to Claude itself, so that nobody looks for that button. */
  claudeTokenOnly: {
    title: "A Claude token can break Anthropic's terms",
    text: "Anthropic does not let other programs keep or pass on a Claude token, and Catervas does both. Anthropic can limit or close your account without notice. Use an Anthropic API key instead.",
  },
  /** Two subscriptions of one maker in the order, with a move to the next one at a limit. */
  secondPlan: {
    claude: {
      title: "A second Claude subscription can break Anthropic's rules",
      text: "At a limit, the agent moves from one Claude subscription to the other. Anthropic can take this for a way around its limits, and can limit or close your accounts. Keep one in the order, or choose Stop at a limit.",
    },
    chatgpt: {
      title: "A second ChatGPT plan can break OpenAI's terms",
      text: "At a limit, the agent moves from one ChatGPT plan to the other. OpenAI's terms do not allow a way around its limits, and OpenAI can limit or close your accounts. Keep one in the order, or choose Stop at a limit.",
    },
  } satisfies Record<PlanKind, PlanWarning>,
  /** A job that wakes for a comment that another person wrote. */
  otherPeople: {
    title: "Other people's comments then use your plan",
    text: "If the agent uses your Claude or ChatGPT plan, work that another person starts can break the maker's rules. The maker can limit or close your account. For this job, choose an agent that uses an API key.",
  },
};

/** The subscriptions that the order holds more than once, so that a limit moves the agent from one to another. */
export function twicePlanned(center: ModelCenterOrder): PlanKind[] {
  const kinds = center.order.map((id) => center.sources.find((source) => source.id === id)?.kind);
  return (["claude", "chatgpt"] as const).filter((kind) => kinds.filter((each) => each === kind).length > 1);
}
