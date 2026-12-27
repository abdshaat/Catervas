/**
 * The last update of a message in Slack or Discord, tried again when the service refused it. No later update makes it
 * good, so without this the end of a reply was missing for ever when the service was in trouble at just that moment.
 *
 * Only a message that is there already is written again, because that can be repeated without harm. A new message is
 * never sent again here: the service can hold it although it answered with an error, and it would then show twice.
 */

/** How long to wait before the next try to reach Slack or Discord: longer each time, and at most a minute. */
export const reachAgainAfter = (attempt: number): number => Math.min(1000 * 2 ** attempt, 60_000);

/** How long to wait before each new try. After the last one the update is given up. */
export const LAST_UPDATE_WAITS_MS = [1_000, 3_000, 9_000];

/** Whether the service will refuse this for ever, as when the channel is gone or the app was removed. */
const refusedForGood = (error: unknown): boolean => {
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
};

/** `left` says that Catervas left the chat. From then on nothing is tried again, also not an update on its way now. */
export async function updateLast(update: () => Promise<void>, left: AbortSignal): Promise<void> {
  for (const ms of LAST_UPDATE_WAITS_MS) {
    try {
      return await update();
    } catch (error) {
      if (left.aborted || refusedForGood(error)) throw error;
      await waitOrLeave(ms, left);
      if (left.aborted) throw error;
    }
  }
  return update();
}

function waitOrLeave(ms: number, left: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      left.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    left.addEventListener("abort", end);
  });
}
