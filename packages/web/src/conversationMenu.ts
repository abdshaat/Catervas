import type { SessionView } from "@catervas/daemon";
import { BANDS, bandOf } from "./chatLogic";

/** What the list of an agent's conversations needs to know of each one. */
export type ListedSession = Pick<SessionView, "id" | "title" | "createdAt" | "status"> & Partial<Pick<SessionView, "lastActiveAt">>;

/** When a conversation was last written in, or its start when that is not known. */
function lastActive(session: ListedSession): number {
  return session.lastActiveAt ?? session.createdAt;
}

export const UNTITLED = "New conversation";

/** How many finished conversations the menu lists before "Show older". */
export const NEWEST_SHOWN = 20;

/** Whether the agent is still busy in a conversation: working in it, or waiting there for the person's answer. */
export function isWorking(session: Pick<SessionView, "status">): boolean {
  return session.status === "working" || session.status === "waiting";
}

/**
 * The conversations as the menu shows them: the ones the agent is still busy in
 * at the top, newest first, and every other one below, the one written in most
 * lately first, under the heading of the day it was last written in. So one
 * begun yesterday and written in today goes at the top of Today. A
 * conversation shows once, so one at the top is not repeated below. Words in
 * the search box keep only the conversations whose title holds them.
 *
 * Below the busy ones, only the newest 20 finished conversations show, unless
 * the person asked for older ones or searches: a search looks through all of
 * them. `older` counts the finished conversations left out.
 */
export function conversationGroups<T extends ListedSession>(
  sessions: T[],
  query: string,
  now: Date,
  showOlder = false,
): { working: T[]; bands: { band: (typeof BANDS)[number]; items: T[] }[]; older: number } {
  const wanted = query.trim().toLowerCase();
  const shown = [...sessions]
    .sort((a, b) => b.createdAt - a.createdAt)
    .filter((session) => wanted === "" || (session.title ?? UNTITLED).toLowerCase().includes(wanted));
  const working = shown.filter(isWorking);
  const finished = shown.filter((session) => !isWorking(session)).sort((a, b) => lastActive(b) - lastActive(a));
  const rest = showOlder || wanted !== "" ? finished : finished.slice(0, NEWEST_SHOWN);
  const bands = BANDS.map((band) => ({ band, items: rest.filter((session) => bandOf(lastActive(session), now) === band) })).filter(
    (group) => group.items.length > 0,
  );
  return { working, bands, older: finished.length - rest.length };
}

/**
 * The conversations an agent shows. An agent that only runs jobs has no chat of
 * its own: the conversation of a run that is going is its only one, for the
 * person to answer, and it leaves the list when the run ends.
 */
export function shownSessions<T extends Pick<SessionView, "id">>(sessions: T[], jobsOnly: boolean, goingRunSessions: Iterable<string>): T[] {
  if (!jobsOnly) return sessions;
  const going = new Set(goingRunSessions);
  return sessions.filter((session) => going.has(session.id));
}

/** The words on the button that opens the menu: the open conversation's title, or "New conversation". */
export function buttonTitle(sessions: ListedSession[], sessionId: string | null): string {
  return sessions.find((session) => session.id === sessionId)?.title ?? UNTITLED;
}

/** The round a conversation's title names, for a loop with a conversation for each round, or null. */
export function roundOf(title: string | null): number | null {
  const round = /, round (\d+) · /.exec(title ?? "")?.[1];
  return round === undefined ? null : Number(round);
}

/**
 * The conversations with those of one run of a loop folded under its newest round, or under the one the agent is busy
 * in. A loop makes a conversation for each round, and 20 of them pushed every other conversation out of the list.
 * `earlier` holds the rounds folded under a conversation, by its id, the newest first.
 */
export function foldRounds<T extends ListedSession & Partial<Pick<SessionView, "job">>>(sessions: T[]): { shown: T[]; earlier: Map<string, T[]> } {
  const runs = new Map<string, T[]>();
  for (const session of sessions) {
    if (!session.job || roundOf(session.title) === null) continue;
    runs.set(session.job.runId, [...(runs.get(session.job.runId) ?? []), session]);
  }
  const earlier = new Map<string, T[]>();
  const folded = new Set<string>();
  for (const rounds of runs.values()) {
    const sorted = [...rounds].sort((a, b) => Number(isWorking(b)) - Number(isWorking(a)) || roundOf(b.title)! - roundOf(a.title)!);
    const rest = sorted.slice(1);
    if (rest.length === 0) continue;
    earlier.set(sorted[0]!.id, rest);
    for (const each of rest) folded.add(each.id);
  }
  return { shown: sessions.filter((session) => !folded.has(session.id)), earlier };
}
