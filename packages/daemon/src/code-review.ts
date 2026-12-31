/** Older dashboards and saved tool calls must never read or reactivate a code-review/<group> rule. */
export const CODE_REVIEW_RETIRED =
  "Catervas Code review is no longer available. Local rules are inactive. Existing GitHub Actions workflows run independently.";

/** @deprecated The built-in reviewer retired. Kept for clients that read settings from older versions. */
export interface ReviewSettings {
  repositories: string[];
  rules: {
    id: string;
    repository: string;
    agentId: string;
    agent: string;
    branch: string;
    mode: "local" | "actions";
    provider: "openai" | "anthropic" | "google";
    model: string;
    instructions: string;
    status: string;
    proposal?: { number: number; url: string };
    removing?: boolean;
  }[];
}
