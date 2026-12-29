/** What GitHub gives an agent now. */
export interface GitHubFacts {
  /** The login of the account that git and `gh` act as, or null without one. */
  account: string | null;
  /** The repositories, as "owner/name", that the person chose for that account, or null when it may work on each one. */
  repositories: string[] | null;
  /** Whether the agent is in a workspace, whose GitHub button connects the account. */
  inWorkspace: boolean;
}

export function githubLines(_facts: GitHubFacts): string[] {
  return [];
}
