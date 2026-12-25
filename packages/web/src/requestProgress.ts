import { ownFetch } from "./pageKey";

// One non-blocking indicator for overlapping saves, uploads and commands.
// Background reads (including polling) never make the dashboard look busy.
let count = 0;
const listeners = new Set<() => void>();

export function watchRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function pending(): boolean {
  return count > 0;
}

/** Calls that wait for the person, who is at work in the browser. The page says so itself, in its own words. */
const WAITS_FOR_THE_PERSON = /\/model-center\/(claude|chatgpt)$/;

export async function request(url: string, options?: RequestInit): Promise<Response> {
  if (!options?.method || options.method === "GET" || WAITS_FOR_THE_PERSON.test(url)) return ownFetch(url, options);
  if (++count === 1) for (const listener of listeners) listener();
  try {
    return await ownFetch(url, options);
  } finally {
    if (--count === 0) for (const listener of listeners) listener();
  }
}
