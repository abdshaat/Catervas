import { useSyncExternalStore } from "react";

/** Where the browser remembers that the person hid the column of conversations. */
const HISTORY_KEY = "catervas.conversationSidebar";

function rememberedShown(): boolean {
  try {
    return localStorage.getItem(HISTORY_KEY) !== "hidden";
  } catch {
    return true;
  }
}

let shown = rememberedShown();
const listeners = new Set<() => void>();

/** Whether the column of conversations shows while an agent is open. It shows until the person hides it. */
export function useHistoryShown(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => shown,
  );
}

/** Show or hide the column of conversations; the browser remembers it. A press on an agent's row shows it again. */
export function chooseHistory(next: boolean): void {
  if (next === shown) return;
  shown = next;
  try {
    localStorage.setItem(HISTORY_KEY, next ? "shown" : "hidden");
  } catch {
    // A browser that keeps nothing still shows and hides the column for this visit.
  }
  for (const listener of listeners) listener();
}
