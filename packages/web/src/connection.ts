/**
 * The rules for the dashboard's connection to Catervas: how long to wait before
 * trying again, what to read from the link the dashboard was opened with, and
 * what the dashboard can do without when it starts.
 */

/** What a person is told when a request could not reach Catervas at all. */
export const NOT_ANSWERING = "The dashboard cannot reach Catervas. If this stays, run scripts/start.sh in the Catervas folder.";

/**
 * What a person is told when what they sent got no answer. The connection can also break while Catervas runs, such as
 * when it refuses a large file before the browser sent all of it, so Catervas is asked before it is called away.
 */
export async function whyNotReceived(
  what: "file" | "picture" | "recording",
  ask: () => Promise<{ ok: boolean }> = () => fetch("/api/health", { signal: AbortSignal.timeout(3000) }),
): Promise<string> {
  const answers = await ask().then(
    (response) => response.ok,
    () => false,
  );
  if (!answers) return NOT_ANSWERING;
  return `Catervas did not receive the whole ${what}. Try again. If it fails again, run scripts/stop.sh and then scripts/start.sh in the Catervas folder.`;
}

/**
 * How long to wait before the next try to connect, in thousandths of a second.
 * The first tries come quickly, because Catervas is usually back within a
 * second or two of a restart. After that it is tried every 5 seconds. Until
 * 2026-11-16 the wait grew to 16 seconds, so a person could look at a page that
 * was out of date for a quarter of a minute after Catervas had come back.
 */
export function retryDelay(failedTries: number): number {
  return Math.min(250 * 2 ** Math.max(0, failedTries), 5000);
}

/**
 * What the part of the address after "#" holds. Catervas opens the dashboard
 * with its secret there. `token` is the secret when it is well formed. `clear`
 * says that the address holds something that looks like a secret and must be
 * taken out of the address bar, whether or not it could be used: a secret that
 * was cut short or mistyped is still most of a secret.
 */
export function readLink(hash: string): { token: string | null; clear: boolean } {
  const given = /(?:^|[#&])token=([^&]*)/.exec(hash);
  if (!given) return { token: null, clear: false };
  const value = given[1] ?? "";
  return { token: /^[a-f0-9]+$/.test(value) ? value : null, clear: true };
}

/**
 * What the dashboard asks Catervas for when it starts. It cannot be shown
 * without the first three. Each of the others has a value the dashboard can
 * start with, so that one of them failing, such as voice typing, does not make
 * the whole dashboard say that Catervas is not answering, which would be untrue.
 */
export const ESSENTIAL = ["agents", "harnesses", "groups"] as const;

export type Settled<T> = { [K in keyof T]: { ok: true; value: T[K] } | { ok: false; error: unknown } };

/**
 * Put together what was read at the start. Gives the values to start with, the
 * names of the optional ones that could not be read, or the failure of an
 * essential one.
 */
/** Whether Catervas answered that the caller may not do this, which a Member of a shared workspace hears for the machine's own settings. */
function isRefused(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 403;
}

export function startWith<T extends Record<string, unknown>>(
  settled: Settled<T>,
  defaults: NoInfer<Partial<T>>,
  essential: readonly string[] = ESSENTIAL,
): { values: T; missing: string[] } | { failed: unknown } {
  const values: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const [name, result] of Object.entries(settled) as [string, Settled<T>[keyof T]][]) {
    if (result.ok) values[name] = result.value;
    else if (essential.includes(name) || !(name in defaults)) return { failed: result.error };
    else {
      values[name] = defaults[name as keyof T];
      // A part this person may not see, such as a Member asking for the machine's voice typing, is not missing:
      // it starts empty and the dashboard says nothing about it.
      if (!isRefused(result.error)) missing.push(name);
    }
  }
  return { values: values as T, missing };
}
