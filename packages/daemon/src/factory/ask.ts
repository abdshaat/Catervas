/**
 * Asking one address of a maintained application, as the health checks (health.ts) and the verification of a rollout
 * (deployment.ts) both do: within a time limit, reading at most the first part of the answer, and stopping when
 * Catervas stops.
 */

/** How long a check waits for each answer, how much of an answer it reads, and how many journeys it tries. */
export const HEALTH_LIMITS = { timeoutMs: 10_000, bodyBytes: 64 * 1024, journeys: 10 } as const;

export type Fetch = (url: string, init: { method: string; signal: AbortSignal; redirect: "manual" | "follow"; headers: Record<string, string> }) => Promise<Response>;

/** Ask one address, within the time limit, and read at most the first part of its answer. */
export async function ask(fetcher: Fetch, url: string, method: "GET" | "HEAD", stop?: AbortSignal): Promise<{ status: number; body: string; header: (name: string) => string | null } | { error: string }> {
  // One signal for the time limit and for Catervas stopping, with its timer cleared once the answer is read, so that
  // no timer outlives the check.
  const limit = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    limit.abort();
  }, HEALTH_LIMITS.timeoutMs);
  const onStop = () => limit.abort();
  stop?.addEventListener("abort", onStop);
  try {
    const response = await fetcher(url, { method, signal: limit.signal, redirect: "follow", headers: { accept: "application/json, text/plain;q=0.9, */*;q=0.1" } });
    let body = "";
    if (method === "GET" && response.body) {
      const reader = response.body.getReader();
      const parts: Uint8Array[] = [];
      let size = 0;
      while (size < HEALTH_LIMITS.bodyBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        size += value.byteLength;
      }
      if (size >= HEALTH_LIMITS.bodyBytes) await reader.cancel().catch(() => undefined);
      const all = new Uint8Array(Math.min(size, HEALTH_LIMITS.bodyBytes));
      let offset = 0;
      for (const part of parts) {
        if (offset >= all.length) break;
        const piece = part.subarray(0, all.length - offset);
        all.set(piece, offset);
        offset += piece.length;
      }
      body = new TextDecoder().decode(all);
    }
    return { status: response.status, body, header: (name) => response.headers.get(name) };
  } catch {
    return { error: timedOut ? `no answer within ${HEALTH_LIMITS.timeoutMs / 1000} seconds` : "the address could not be reached" };
  } finally {
    clearTimeout(timer);
    stop?.removeEventListener("abort", onStop);
  }
}

