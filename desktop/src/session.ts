/** The cookie that the app gave its window until 25 December 2026. */
export const SESSION_COOKIE = "catervas_session";

/**
 * The headers of one request of the window. The app adds Catervas's secret itself, and only to requests that go to
 * Catervas's own address, so the secret never reaches the page, an address or the browser's history. A cookie did this
 * before, but the browser also gives a cookie to every other port of this computer.
 */
export function signedHeaders(url: string, headers: Record<string, string>, own: { origin: string; token: string } | null): Record<string, string> {
  if (own === null || !URL.canParse(url)) return headers;
  const { origin } = new URL(url.replace(/^ws/, "http"));
  return origin === own.origin ? { ...headers, Authorization: `Bearer ${own.token}` } : headers;
}

/** What the dashboard may ask of the window. The microphone is for voice typing. */
const ALLOWED = new Set(["clipboard-sanitized-write", "fullscreen"]);

export function permits(permission: string, origin: string, dashboard: string | null, kinds: readonly string[] = []): boolean {
  if (dashboard === null || origin !== dashboard) return false;
  if (permission === "media") return kinds.length > 0 && kinds.every((kind) => kind === "audio");
  return ALLOWED.has(permission);
}
