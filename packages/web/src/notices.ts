import { useEffect, useSyncExternalStore, type RefObject } from "react";
import type { WorkspaceThread } from "@catervas/daemon";
import { Asks, askWords, endWords, markEnded, openedWorkspace, readChoice, ThreadWatch, wanted, type Ask, type NoticeChoice, type NoticeEvent, type NoticeWords } from "./noticesLogic";
import { spaceOn } from "./space";
import { store, type ThreadSign } from "./store";
import { threadKey, threadTitle, type Looked } from "./threadsLogic";

/**
 * Browser notices, and the mark for finished work in the workspace switcher. Both come from what the dashboard already
 * hears from Catervas, so they work only while a Catervas tab is open. Several tabs agree through the browser's locks:
 * a tab in front holds one, so that the others stay quiet, and each notice is noted so that it comes one time.
 */

const CHOICE = "catervas.notices";
const MARKS = "catervas.ended";
/** The failed replies that the person looked at. */
const LOOKED = "catervas.looked";
/** The notices that a tab showed already, by their keys. */
const SHOWN = "catervas.noticed";
const FRONT = "catervas.front";
const SEEN = "catervas.seen ";
/** Catervas sends an agent "Continue" 3 seconds after a reply that left work, so an end counts only after this. */
const SETTLE_MS = 4000;
/** Ends that come within this much of the first become one notice. */
const GATHER_MS = 1000;
/** The title of a thread comes with its news, a moment after its question. */
const ASK_MS = 1000;

/* ---------- What is kept in this browser ---------- */

const listeners = new Set<() => void>();
const told = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function keep(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A browser that keeps nothing: the choice and the marks last as long as the page.
  }
  told();
}

function list(key: string): string[] {
  try {
    const value: unknown = JSON.parse(read(key) ?? "[]");
    return Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];
  } catch {
    return [];
  }
}

export function useNoticeChoice(): NoticeChoice {
  return readChoice(useSyncExternalStore(subscribe, () => read(CHOICE), () => null));
}

export function setNoticeChoice(patch: Partial<NoticeChoice>): void {
  keep(CHOICE, { ...readChoice(read(CHOICE)), ...patch });
}

function readLooked(value: string | null): Record<string, number> {
  try {
    const kept: unknown = JSON.parse(value ?? "{}");
    return kept !== null && typeof kept === "object" ? (kept as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function useLooked(): Looked {
  return readLooked(useSyncExternalStore(subscribe, () => read(LOOKED), () => null));
}

/** The person looks at a conversation: a reply there that ended with a problem needs them no longer. */
function lookAt(thread: WorkspaceThread): void {
  const kept = readLooked(read(LOOKED));
  const key = threadKey(thread);
  if (thread.state.settled || !thread.state.failed || (kept[key] ?? 0) >= thread.lastActiveAt) return;
  keep(LOOKED, Object.fromEntries([...Object.entries(kept).filter(([each]) => each !== key), [key, thread.lastActiveAt]].slice(-200)));
}

export function useEndedMarks(): string[] {
  useSyncExternalStore(subscribe, () => read(MARKS), () => null);
  return list(MARKS);
}

/** "unsupported" where the browser has no notices, such as on an address that is not secure. */
export function noticePermission(): NotificationPermission | "unsupported" {
  return typeof window !== "undefined" && "Notification" in window ? window.Notification.permission : "unsupported";
}

/** The press on the main switch. Only here does the browser ask the person for permission. */
export async function switchNoticesOn(): Promise<NotificationPermission> {
  const permission = await window.Notification.requestPermission();
  if (permission === "granted") setNoticeChoice({ on: true });
  else told();
  return permission;
}

/* ---------- The tabs ---------- */

/** Holds a lock of this name while `wanted`. The browser frees it when the tab closes. */
function held(): (name: string | null) => void {
  let now: string | null = null;
  let free: (() => void) | null = null;
  return (name) => {
    if (name === now || !navigator.locks) return;
    now = name;
    free?.();
    free = null;
    if (name === null) return;
    const release = new Promise<void>((done) => (free = done));
    void navigator.locks.request(name, { mode: "shared" }, () => release);
  };
}

/** Whether no tab is in front, and none that can be seen shows this thread. */
async function unwatched(thread: string | null): Promise<boolean> {
  if (!navigator.locks) return !(document.visibilityState === "visible" && document.hasFocus());
  const names = (await navigator.locks.query()).held?.map((lock) => lock.name) ?? [];
  return !names.includes(FRONT) && (thread === null || !names.includes(SEEN + thread));
}

/** The keys that no tab showed a notice for yet, and notes them as shown. */
function claim(keys: string[]): Promise<string[]> {
  const take = () => {
    const shown = list(SHOWN);
    const own = keys.filter((key) => !shown.includes(key));
    keep(SHOWN, [...shown, ...own].slice(-200));
    return own;
  };
  return navigator.locks ? navigator.locks.request(SHOWN, take) : Promise.resolve(take());
}

/* ---------- The watch ---------- */

export type OpenThread = (agentId: string, sessionId: string | null) => void;

interface Ended {
  agentId: string;
  sessionId: string;
  end: "done" | "failed";
  at: number;
  lastActiveAt: number;
}

function start(open: RefObject<OpenThread>): () => void {
  const watch = new ThreadWatch();
  const asks = new Asks();
  const titles = new Map<string, string>();
  const ended = new Map<string, Map<string, Ended>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** How many signs came of each thread, so that a read that started before a newer one says nothing of it. */
  const signs = new Map<string, number>();
  const peeked = new Set<string>();
  const front = held();
  const seen = held();
  let stopped = false;

  const onScreen = () => {
    const state = store.snapshot();
    return state.phase === "ready" ? spaceOn(state) : null;
  };

  async function show(event: NoticeEvent, thread: string | null, keys: string[], words: (own: string[]) => NoticeWords, agentId: string, sessionId: string | null) {
    const may = () => !stopped && wanted(readChoice(read(CHOICE)), event) && noticePermission() === "granted";
    if (!may() || !(await unwatched(thread))) return;
    const own = await claim(keys);
    if (own.length === 0 || !may()) return;
    const { title, body } = words(own);
    try {
      const notice = new window.Notification(title, { body, tag: own[0]! });
      notice.onclick = () => {
        window.focus();
        open.current(agentId, sessionId);
        notice.close();
      };
    } catch {
      // Some phone browsers allow notices only to a service worker, which Catervas does not have.
    }
  }

  const workspaceOf = (agentId: string) => store.snapshot().agents.find((each) => each.id === agentId)?.group ?? null;
  const titleOf = (agentId: string, sessionId: string | null) => {
    const row = store.snapshot().sessions[agentId]?.find((each) => each.id === sessionId);
    return titles.get(`${agentId} ${sessionId}`) ?? threadTitle({ title: row?.title ?? null });
  };

  function ask({ key, agentId, sessionId, approval }: Ask): void {
    setTimeout(() => {
      const thread = sessionId === null ? null : `${agentId} ${sessionId}`;
      const name = workspaceOf(agentId)?.name ?? "Catervas";
      void show("asks", thread, [key], () => askWords(name, titleOf(agentId, sessionId), approval), agentId, sessionId);
    }, ASK_MS);
  }

  /** Tell of the ends of a workspace that lasted long enough, and keep the others for the next round. */
  function flush(groupId: string): void {
    timers.delete(groupId);
    const waiting = ended.get(groupId);
    if (!waiting) return;
    const due: [string, Ended][] = [];
    for (const [thread, each] of waiting) {
      // Work that started again did not end.
      if (watch.work(thread) !== each.end) waiting.delete(thread);
      else if (Date.now() - each.at >= SETTLE_MS) {
        waiting.delete(thread);
        due.push([thread, each]);
      }
    }
    if (waiting.size > 0) later(groupId);
    if (due.length === 0) return;
    keep(MARKS, markEnded(list(MARKS), groupId, onScreen()));
    for (const end of ["failed", "done"] as const) {
      const rows = due.filter(([, each]) => each.end === end).sort(([, a], [, b]) => b.lastActiveAt - a.lastActiveAt);
      if (rows.length === 0) continue;
      void (async () => {
        const free: [string, Ended][] = [];
        for (const row of rows) if (await unwatched(row[0])) free.push(row);
        const newest = free[0];
        if (!newest) return;
        const key = ([thread, each]: [string, Ended]) => `end ${thread} ${each.lastActiveAt}`;
        const name = workspaceOf(newest[1].agentId)?.name ?? "Catervas";
        const words = (own: string[]) => endWords(end, name, free.filter((row) => own.includes(key(row))).map(([, each]) => titleOf(each.agentId, each.sessionId)));
        await show(end, null, free.map(key), words, newest[1].agentId, newest[1].sessionId);
      })();
    }
  }

  function later(groupId: string): void {
    if (!timers.has(groupId)) timers.set(groupId, setTimeout(() => flush(groupId), SETTLE_MS + GATHER_MS));
  }

  function see(groupId: string, thread: WorkspaceThread): void {
    const { agentId, sessionId, lastActiveAt } = thread;
    const key = `${agentId} ${sessionId}`;
    titles.set(key, threadTitle(thread));
    const end = watch.see(key, thread.state);
    if (!end) return;
    const waiting = ended.get(groupId) ?? new Map<string, Ended>();
    ended.set(groupId, waiting.set(key, { agentId, sessionId, end, at: Date.now(), lastActiveAt }));
    later(groupId);
  }

  /** Read a workspace's threads once, to know which are at work now, or ended while the connection was away. */
  async function peek(groupId: string): Promise<void> {
    peeked.add(groupId);
    const before = new Map(signs);
    const threads = await store.peekThreads(groupId);
    if (stopped || !threads) return;
    for (const thread of threads) {
      const key = `${thread.agentId} ${thread.sessionId}`;
      if (signs.get(key) === before.get(key)) see(groupId, thread);
    }
  }

  function onSign(sign: ThreadSign): void {
    if (sign.kind === "stopped") watch.stop(`${sign.agentId} ${sign.sessionId ?? ""}`);
    else if (sign.kind === "reread") {
      if (sign.groupId === null) peeked.clear();
      for (const group of store.snapshot().groups) if (sign.groupId === null || sign.groupId === group.id) void peek(group.id);
    } else {
      for (const thread of sign.threads) {
        const key = `${thread.agentId} ${thread.sessionId}`;
        signs.set(key, (signs.get(key) ?? 0) + 1);
        see(sign.groupId, thread);
      }
    }
  }

  /** Say which thread this tab shows and whether it is in front, and take the mark from the workspace on screen. */
  function look(): void {
    const state = store.snapshot();
    const visible = document.visibilityState === "visible";
    front(visible && document.hasFocus() ? FRONT : null);
    const agentId = state.page === "agents" && state.agentTab === "chat" ? state.selectedAgentId : null;
    seen(visible && agentId ? `${SEEN}${agentId} ${state.selectedSession[agentId]}` : null);
    const group = agentId ? workspaceOf(agentId) : null;
    const shown = group && state.threads[group.id]?.find((each) => each.agentId === agentId && each.sessionId === state.selectedSession[agentId]);
    if (visible && shown) lookAt(shown);
    const space = onScreen();
    const marks = list(MARKS);
    if (visible && space !== null && marks.includes(space)) keep(MARKS, openedWorkspace(marks, space));
  }

  function changed(): void {
    const state = store.snapshot();
    if (state.phase !== "ready") return;
    for (const each of asks.fresh(state.agents)) ask(each);
    if (state.offers.agents) for (const group of state.groups) if (!peeked.has(group.id)) void peek(group.id);
    look();
  }

  const stops = [store.watchThreads(onSign), store.subscribe(changed)];
  const events = ["focus", "blur", "storage"] as const;
  for (const event of events) window.addEventListener(event, look);
  document.addEventListener("visibilitychange", look);
  changed();
  return () => {
    stopped = true;
    for (const stop of stops) stop();
    for (const event of events) window.removeEventListener(event, look);
    document.removeEventListener("visibilitychange", look);
    for (const timer of timers.values()) clearTimeout(timer);
    front(null);
    seen(null);
  };
}

/** Watch for what a notice or a mark tells of, for as long as the dashboard shows. */
export function useNotices(open: RefObject<OpenThread>): void {
  useEffect(() => start(open), [open]);
}
