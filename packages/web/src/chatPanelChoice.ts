import { useSyncExternalStore } from "react";

/**
 * Whether the panel beside the chat is open, and whether the open conversation has anything for it. The chat draws
 * the panel; the bar above the chat holds the Progress button that opens it again, so both read this.
 */
export interface PanelChoice {
  open: boolean;
  available: boolean;
  /** How many subagents of the open conversation work now, for the Progress button while the panel is closed. */
  working: number;
}

/** Where the browser remembers whether the person closed the panel. */
const PANEL_KEY = "catervas.chatPanel";

/** At this width and wider the panel sits beside the chat; narrower, it covers the chat. */
const WIDE = "(min-width: 1280px)";

function wide(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(WIDE).matches;
}

function remembered(): string | null {
  try {
    return localStorage.getItem(PANEL_KEY);
  } catch {
    return null;
  }
}

// On a wide screen it is open until the person closes it; on a narrower one it starts closed each time.
let choice: PanelChoice = { open: wide() && remembered() !== "closed", available: false, working: 0 };
const listeners = new Set<() => void>();

function set(next: PanelChoice): void {
  if (next.open === choice.open && next.available === choice.available && next.working === choice.working) return;
  choice = next;
  for (const listener of listeners) listener();
}

export function usePanelChoice(): PanelChoice {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => choice,
  );
}

/** Open or close the panel. On a wide screen the browser remembers it. */
export function choosePanel(open: boolean): void {
  set({ ...choice, open });
  if (!wide()) return;
  try {
    localStorage.setItem(PANEL_KEY, open ? "open" : "closed");
  } catch {
    // A browser that keeps nothing still opens and closes the panel for this page.
  }
}

/** Say whether the open conversation has anything for the panel, which decides whether the Progress button shows. */
export function panelAvailable(available: boolean): void {
  set({ ...choice, available });
}

/** Say how many subagents of the open conversation work now. */
export function subagentsWorking(working: number): void {
  set({ ...choice, working });
}

/**
 * A subagent started: on a wide screen the panel opens, so that the person sees it in Progress beside the chat
 * (owner, 16 December 2026). On a narrower one the panel would cover the chat, so the Progress button counts it instead.
 */
export function showSubagentStart(): void {
  if (wide() && !choice.open) set({ ...choice, open: true });
}
