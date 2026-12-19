/**
 * What to do after saving an open page failed.
 *
 * Catervas refusing the content (it is not something that can be saved, or it is
 * too large) will be refused again however often it is sent, so it is not
 * sent again until the person changes something. Anything else, such as Catervas
 * not answering, may pass, so the save is tried again after a pause.
 */

/** How long to wait before trying a failed save again. */
export const RETRY_AFTER_MS = 5000;

/** The pause before the next try, or null when trying again cannot help. */
export function retryAfter(status: number | null): number | null {
  if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) return null;
  return RETRY_AFTER_MS;
}
