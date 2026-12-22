import { createHmac } from "node:crypto";

/**
 * The value of the dashboard's sign-in cookie, worked out from Catervas's secret as Catervas does it
 * (`sessionValueFor` in packages/daemon/src/sockets.ts). The app sets the cookie itself, so the secret never reaches
 * the window, an address or the browser's history.
 */
export const SESSION_COOKIE = "catervas_session";
export function sessionValue(token: string): string {
  return createHmac("sha256", token).update("catervas dashboard session").digest("hex");
}

/** What the dashboard may ask of the window. The microphone is for voice typing. */
const ALLOWED = new Set(["clipboard-sanitized-write", "fullscreen"]);

export function permits(permission: string, origin: string, dashboard: string | null, kinds: readonly string[] = []): boolean {
  if (dashboard === null || origin !== dashboard) return false;
  if (permission === "media") return kinds.length > 0 && kinds.every((kind) => kind === "audio");
  return ALLOWED.has(permission);
}
