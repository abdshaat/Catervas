/**
 * What GitHub gives an agent, as the notes of Catervas tell it. The person can connect or change GitHub at any moment.
 * The note of an agent's start (briefing.ts) cannot follow that: Claude Code gives it to every thread of that start,
 * and keeps it in a thread that it picks up again after a restart. So the lines go with the messages, and again when
 * they change (user test of 28 December 2026: "You have no GitHub account" long after GitHub was connected).
 */

/** What GitHub gives an agent now. */
export interface GitHubFacts {
  /** The login of the account that git and `gh` act as, or null without one. */
  account: string | null;
  /** The repositories, as "owner/name", that the person chose for that account, or null when it may work on each one. */
  repositories: string[] | null;
  /** Whether the agent is in a workspace, whose GitHub button connects the account. */
  inWorkspace: boolean;
}

/** The lines of a note about GitHub. They are written to hold over every older text, such as the note of the start. */
export function githubLines({ account, repositories, inWorkspace }: GitHubFacts): string[] {
  const where = inWorkspace ? "on the GitHub button at the top of the workspace's page" : "in this agent's settings";
  if (account === null) return [`- You have no GitHub account. If the work needs one, ask the person to connect it in Catervas, ${where}.`];
  const lines = [
    `- GitHub is connected. Git makes commits as the GitHub account ${account}, Catervas hands git the sign-in when it needs one, and \`gh\` is signed in as the same account. This holds now, whatever an older text of this conversation or of your instructions says about GitHub.`,
  ];
  if (repositories === null) return lines;
  lines.push(
    repositories.length > 0
      ? `- The person connected these repositories for you to work on: ${repositories.join(", ")}. Catervas gives git and \`gh\` the sign-in only for them. If the work needs another one, ask the person to connect it in Catervas, ${where}.`
      : `- The person has connected no repositories for you yet, so git and \`gh\` get no sign-in. If the work needs one, ask the person to connect it in Catervas, ${where}.`,
  );
  return lines;
}
