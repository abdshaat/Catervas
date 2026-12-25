/**
 * Writing in an agent's Settings that has not been saved yet: its instructions,
 * its program's settings file, its pull request template. It is kept here,
 * outside the panel, so that it lives on while the dashboard is open: switching
 * section, closing the panel or pressing Escape no longer throws it away, as
 * they did until 2026-11-17. Closing or reloading the browser tab asks first
 * while anything is kept.
 */
const kept = new Map<string, string>();

export function draftKey(agentId: string, what: string): string {
  return `${agentId} ${what}`;
}

export function readDraft(key: string): string | null {
  return kept.get(key) ?? null;
}

/** Keep writing that differs from what is saved, or forget it when it is the same again (null). */
export function keepDraft(key: string, text: string | null): void {
  if (text === null) kept.delete(key);
  else kept.set(key, text);
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (event) => {
    if (kept.size > 0) event.preventDefault();
  });
}
