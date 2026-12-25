import type { AgentEvent } from "@catervas/core";

/**
 * What a conversation has done in a repository away from this machine: whether
 * it pushed anything, and the pull request it opened. Catervas learns both by
 * reading the commands the agent ran, so that it works for every harness and
 * needs nothing from the agent.
 */
export type PullRequestState = "draft" | "open" | "merged" | "closed";

export interface PullRequestMark {
  url: string;
  /** "owner/name", as GitHub writes it. */
  repo: string;
  number: number;
  state: PullRequestState;
  /** When GitHub was last asked what state it is in. Zero when it never was. */
  checkedAt: number;
}

export interface SessionRemote {
  pushed: boolean;
  pullRequest: PullRequestMark | null;
}

/** What one command the agent started would do, as far as the marks care. */
export interface RemoteCommand {
  /** It sends commits to a repository elsewhere. */
  pushes: boolean;
  /** It opens a pull request. */
  opens: boolean;
  /** The pull request it opens is a draft. */
  draft: boolean;
  /** It changes a pull request's state, so the state is worth asking for again. */
  changes: boolean;
}

/**
 * Whether a text holds "git push", also with options between the two words, but not "git stash push". Each command of
 * the text is looked at one time. One pattern for the whole tried each "git" with all that follows it, and a long
 * command stopped Catervas for minutes.
 */
function hasPush(text: string): boolean {
  // A line that ends in a backslash goes on in the next one.
  return text.replace(/\\\r?\n/g, " ").split(/[|;&\n]/).some((command) => {
    let after = 0;
    for (const stash of command.matchAll(/\bstash\b/g)) after = stash.index + stash[0].length;
    const rest = command.slice(after);
    const git = /\bgit\b/.exec(rest);
    return git !== null && /\spush\b/.test(rest.slice(git.index + 3));
  });
}

const OPEN = /\bgh\s+pr\s+(?:create|new)\b/;
const DRAFT = /\s(?:--draft|-d)\b/;
const CHANGE = /\bgh\s+pr\s+(?:ready|merge|close|reopen)\b/;
const PULL_URL = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/;

function textOf(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

/**
 * Read a command the agent is about to run. Returns nothing when the command
 * has nothing to do with a repository elsewhere.
 */
export function readCommand(event: Extract<AgentEvent, { type: "tool.call" }>): RemoteCommand | null {
  if (event.kind !== "execute" && event.kind !== "other") return null;
  // Harnesses put the command in different places: its name, or somewhere in its input.
  const text = `${event.name}\n${textOf(event.input)}`;
  const opens = OPEN.test(text);
  const command: RemoteCommand = {
    pushes: hasPush(text) || opens,
    opens,
    draft: opens && DRAFT.test(text),
    changes: CHANGE.test(text),
  };
  return command.pushes || command.changes ? command : null;
}

/** The pull request named in what a command printed, if it named one. */
export function pullRequestIn(output: unknown): { url: string; repo: string; number: number } | null {
  const found = PULL_URL.exec(textOf(output));
  if (!found) return null;
  return { url: found[0], repo: found[1]!, number: Number(found[2]) };
}

/**
 * The marks after a command has ended. `ok` says whether it succeeded. Returns
 * the same object when nothing changed.
 */
export function afterCommand(
  before: SessionRemote | null,
  command: RemoteCommand,
  ok: boolean,
  output: unknown,
): SessionRemote | null {
  let next = before;
  if (command.pushes && ok && !next?.pushed) {
    next = { pushed: true, pullRequest: next?.pullRequest ?? null };
  }
  // A refused "gh pr create" still names the pull request when the branch already has one.
  const named = command.opens ? pullRequestIn(output) : null;
  if (named && next?.pullRequest?.url !== named.url) {
    next = {
      pushed: true,
      pullRequest: { ...named, state: command.draft && ok ? "draft" : "open", checkedAt: 0 },
    };
  }
  return next;
}

/** What GitHub says about a pull request, as one of the four states Catervas shows. */
export function stateFrom(answer: { state?: unknown; draft?: unknown; merged?: unknown; merged_at?: unknown }): PullRequestState {
  if (answer.merged === true || (typeof answer.merged_at === "string" && answer.merged_at !== "")) return "merged";
  if (answer.state === "closed") return "closed";
  return answer.draft === true ? "draft" : "open";
}
