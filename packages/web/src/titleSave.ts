import { useSyncExternalStore } from "react";

/** The items whose title on screen is not saved yet, so that the page does not say "Saved" for them. */
const waiting = new Set<string>();
const listeners = new Set<() => void>();

export function titleWaits(id: string, waits: boolean): void {
  if (waiting.has(id) === waits) return;
  if (waits) waiting.add(id);
  else waiting.delete(id);
  for (const listener of listeners) listener();
}

export function useTitleWaits(id: string): boolean {
  return useSyncExternalStore(
    (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    () => waiting.has(id),
    () => false,
  );
}
