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

export async function request(url: string, options?: RequestInit): Promise<Response> {
  if (!options?.method || options.method === "GET") return fetch(url, options);
  if (++count === 1) for (const listener of listeners) listener();
  try {
    return await fetch(url, options);
  } finally {
    if (--count === 0) for (const listener of listeners) listener();
  }
}
