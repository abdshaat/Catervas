import type { Release, UpdateNews } from "@catervas/daemon";

/** Where this browser keeps the version whose notice the person put away with "Not now". */
const KEY = "catervas.update.later";
/** Where this browser keeps the failed update that the person put away, by the time it started. */
const PUT_KEY = "catervas.update.put";

/** The version the person put away, read without failing where storage is closed. */
export function laterVersion(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Remember that the person put this version's notice away. A newer release brings the notice back. */
export function sayLater(version: string): void {
  try {
    window.localStorage.setItem(KEY, version);
  } catch {
    // Without storage the notice comes back with the next visit, which does no harm.
  }
}

/**
 * The release to tell the person about: a newer one that they did not put away. The Microsoft Store updates its app by
 * itself, so there the Catervas that belongs to the app has nothing to tell.
 */
export function releaseToShow(news: UpdateNews | null, later: string | null, store = false): Release | null {
  if (store && news?.download !== undefined) return null;
  if (!news?.latest || news.latest.version === later) return null;
  return news.latest;
}

/** The failed update whose line the person put away. */
export function putAway(): number | null {
  try {
    return Number(window.localStorage.getItem(PUT_KEY)) || null;
  } catch {
    return null;
  }
}

export function putRunAway(startedAt: number): void {
  try {
    window.localStorage.setItem(PUT_KEY, String(startedAt));
  } catch {
    // Without storage the line comes back with the next visit, which does no harm.
  }
}

/** An update takes a minute or two. After this time the line also says what to do if Catervas does not come back. */
const LATE = 5 * 60_000;

export const updateRuns = (news: UpdateNews | null): boolean => !!news?.run && news.run.phase !== "done" && news.run.phase !== "failed";

/** What the line at the top says about updates. */
export type UpdateLine =
  | { kind: "ready"; release: Release; button: boolean }
  | { kind: "running"; version: string; late: boolean }
  | { kind: "failed"; version: string; words: string; startedAt: number }
  /** Another version runs than the one that this page came from. */
  | { kind: "reload"; version: string };

export interface UpdateSeen {
  /** The version that ran when this page was opened. */
  first: string | null;
  /** When the person pressed Update in this page, until the update ended. */
  pressedAt: number | null;
  now: number;
  later: string | null;
  /** The failed update that the person put away. */
  put: number | null;
  store: boolean;
}

export function lineToShow(news: UpdateNews | null, seen: UpdateSeen): UpdateLine | null {
  if (!news) return null;
  const run = news.run ?? null;
  if (updateRuns(news) || seen.pressedAt !== null) {
    const since = seen.pressedAt ?? run!.startedAt;
    return { kind: "running", version: run?.version ?? news.latest?.version ?? "", late: seen.now - since > LATE };
  }
  if (seen.first !== null && news.current !== null && news.current !== seen.first) return { kind: "reload", version: news.current };
  if (run?.phase === "failed" && run.startedAt !== seen.put) return { kind: "failed", version: run.version, words: run.words ?? "", startedAt: run.startedAt };
  const release = releaseToShow(news, seen.later, seen.store);
  return release && { kind: "ready", release, button: news.button === true };
}

/** Whether the person is in a field now, whose words a reload of the page can lose. */
export function typesNow(): boolean {
  const field = document.activeElement;
  return field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || (field instanceof HTMLElement && field.isContentEditable);
}
