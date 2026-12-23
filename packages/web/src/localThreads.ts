import type { SessionView } from "@catervas/daemon";
import { chatDraftKey, keepChatDraft, readChatDraft } from "./chatDrafts";

export function localThread(id: string, now = Date.now()): SessionView {
  return {
    id, createdAt: now, lastActiveAt: now, title: null, live: false, resumable: false,
    status: null, waitingForResult: false, pushed: false, pullRequest: null, job: null, fromCatervas: false,
  };
}

// Only the current tab can recover its unsaved threads. After a reload restore
// queued words as editable drafts, never as commands to repeat automatically.
function key(agent: string) {
  return "catervas.local-threads." + agent;
}

export function rememberLocal(agent: string, rows: SessionView[], queued: Record<string, { text: string }[]>): void {
  try {
    const drafts = rows.filter(row => row.id.startsWith("local-")).map(row => ({
      id: row.id, at: row.createdAt, words: queued[chatDraftKey(agent, row.id)]?.map(message => message.text) ?? [],
    }));
    if (drafts.length) sessionStorage.setItem(key(agent), JSON.stringify(drafts));
    else sessionStorage.removeItem(key(agent));
  } catch {
    // The tab can still work without browser storage.
  }
}

const WAITING = "catervas.waiting-messages";

/** Keep the words of messages that wait for an agent in a saved thread, so that a reload of this tab does not lose them. */
export function rememberWaiting(waiting: Record<string, { text: string }[]>): void {
  try {
    const words = Object.entries(waiting).filter(([key]) => !key.includes(" local-")).map(([key, messages]) => [key, messages.map((message) => message.text)]);
    if (words.length) sessionStorage.setItem(WAITING, JSON.stringify(words));
    else sessionStorage.removeItem(WAITING);
  } catch {
    // The tab can still work without browser storage.
  }
}

/** After a reload, those words are back in the box of their thread, before anything that was typed there. Nothing is sent by itself. */
export function recoverWaiting(): void {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(WAITING) ?? "[]");
    sessionStorage.removeItem(WAITING);
    if (!Array.isArray(saved)) return;
    for (const [draft, texts] of saved as [string, string[]][]) {
      keepChatDraft(draft, [...texts, readChatDraft(draft)].filter((text) => typeof text === "string" && text.trim()).join("\n"));
    }
  } catch {
    // Something else wrote there. The person starts with an empty box, as before.
  }
}

export function recoverLocal(agent: string): SessionView[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key(agent)) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.flatMap(row => {
      if (!row || typeof row.id !== "string" || !/^local-[a-f0-9-]{36}$/.test(row.id) || !Number.isFinite(row.at)) return [];
      const draft = chatDraftKey(agent, row.id);
      const words = [...row.words, readChatDraft(draft)].filter(text => typeof text === "string" && text.trim()).join("\n");
      if (!words) return [];
      keepChatDraft(draft, words);
      return [localThread(row.id, row.at)];
    });
  } catch {
    return [];
  }
}
