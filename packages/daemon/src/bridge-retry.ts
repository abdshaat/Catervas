/**
 * The last update of a message in Slack or Discord, tried again when the service refused it. No later update makes it
 * good, so without this the end of a reply was missing for ever when the service was in trouble at just that moment.
 */

/** How long to wait before each new try. After the last one the update is given up. */
export const LAST_UPDATE_WAITS_MS = [1_000, 3_000, 9_000];

/** A new message for which no answer came. The service can hold it already, so sending it again could double it. */
class MaybeSent extends Error {}

/** Errors of a connection that never came to be, so that nothing was sent. */
const NEVER_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

/** Send a new message, and keep apart whether the service refused it or whether nobody knows. */
export async function sendOnce<T>(sending: Promise<T>): Promise<T> {
  try {
    return await sending;
  } catch (error) {
    const { name, cause } = error as Error;
    const code = ((cause ?? error) as { code?: unknown }).code;
    if (name === "AbortError" || (typeof code === "string" && !NEVER_SENT.has(code))) throw new MaybeSent((error as Error).message);
    throw error;
  }
}

/** Whether the service will refuse this for ever, as when the channel is gone or the app was removed. */
const refusedForGood = (error: unknown): boolean => {
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
};

/** `pause` waits, and answers false when it was cut short because Catervas leaves the chat. */
export async function showLast(show: () => Promise<void>, pause: (ms: number) => Promise<boolean>): Promise<void> {
  for (const ms of LAST_UPDATE_WAITS_MS) {
    try {
      return await show();
    } catch (error) {
      if (error instanceof MaybeSent || refusedForGood(error)) throw error;
      if (!(await pause(ms))) return;
    }
  }
  return show();
}

/** A wait that can be cut short. */
export class Pause {
  private end: ((whole: boolean) => void) | null = null;

  readonly wait = (ms: number): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => this.end?.(true), ms);
      this.end = (whole) => {
        this.end = null;
        clearTimeout(timer);
        resolve(whole);
      };
    });

  cut(): void {
    this.end?.(false);
  }
}
