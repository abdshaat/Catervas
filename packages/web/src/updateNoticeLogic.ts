import type { Release, UpdateNews } from "@catervas/daemon";

/** Where this browser keeps the version whose notice the person put away with "Not now". */
const KEY = "catervas.update.later";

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
