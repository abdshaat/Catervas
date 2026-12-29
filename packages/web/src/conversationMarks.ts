import { pullState, shownPullState, type ShownPullState } from "./threadsLogic";
import type { SessionView } from "@catervas/daemon";

/**
 * The small marks beside a conversation in an agent's list: what is happening
 * in it, and what it has done in a repository elsewhere. Each mark is a shape
 * with words for it, so that it never rests on colour alone.
 */
export interface StatusMark {
  kind: "working" | "waiting" | "done";
  label: string;
}

export interface RemoteMark {
  kind: "pushed" | ShownPullState;
  label: string;
  /** Where the pull request can be read. Null when only a push was made. */
  url: string | null;
}

export function statusMark(session: Pick<SessionView, "status"> & { waitingForResult?: boolean }): StatusMark | null {
  switch (session.status) {
    case "working":
      return session.waitingForResult
        ? { kind: "working", label: "Working: waiting for a result. The agent carries on here by itself when it comes." }
        : { kind: "working", label: "The agent is working in this conversation" };
    case "waiting":
      return { kind: "waiting", label: "The agent is waiting for your answer" };
    case "done":
      return { kind: "done", label: "The agent has finished its answer" };
    default:
      return null;
  }
}

const PULL_REQUEST: Record<ShownPullState, string> = {
  draft: "a draft, not yet ready for review",
  open: "open",
  merged: "merged",
  closed: "closed without merging",
  unseen: "Catervas cannot see it",
};

export function remoteMark(session: Pick<SessionView, "pushed" | "pullRequest" | "pullRequests">): RemoteMark | null {
  const all = session.pullRequests ?? [];
  if (all.length > 1) {
    // One symbol for several: the state that most needs the person, and the newest pull request in that state.
    const kind = shownPullState(all);
    return {
      kind,
      label: `${all.length} pull requests: ${all.map((pull) => `#${pull.number} ${PULL_REQUEST[pullState(pull)]}`).join(", ")}`,
      url: all.filter((pull) => pullState(pull) === kind).at(-1)!.url,
    };
  }
  const pullRequest = session.pullRequest;
  if (pullRequest) {
    return {
      kind: pullState(pullRequest),
      label: `Pull request #${pullRequest.number}: ${PULL_REQUEST[pullState(pullRequest)]}`,
      url: pullRequest.url,
    };
  }
  if (session.pushed) return { kind: "pushed", label: "Pushed to a remote repository. No pull request yet.", url: null };
  return null;
}
