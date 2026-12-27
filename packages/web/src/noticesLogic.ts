import { THREAD_TROUBLES, type ThreadState } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";

/**
 * Browser notices and the mark for finished work: what is a new question, when work ended, and the words of each.
 * The browser itself is in notices.ts.
 */

/** The events a notice can tell of: an agent asks, work failed or stopped, work finished. */
export type NoticeEvent = "asks" | "failed" | "done";

export type NoticeChoice = { on: boolean } & Record<NoticeEvent, boolean>;

/** The choice kept in this browser. Notices are off until the person switches them on. */
export function readChoice(stored: string | null): NoticeChoice {
  const choice: NoticeChoice = { on: false, asks: true, failed: true, done: true };
  try {
    const kept = JSON.parse(stored ?? "{}") as Partial<NoticeChoice> | null;
    for (const key of Object.keys(choice) as (keyof NoticeChoice)[]) if (typeof kept?.[key] === "boolean") choice[key] = kept[key];
  } catch {
    // Something else under this name: the choice is the one of the start.
  }
  return choice;
}

export function wanted(choice: NoticeChoice, event: NoticeEvent): boolean {
  return choice.on && choice[event];
}

export type Work = "working" | "asking" | "done" | "failed";

const TROUBLES = new Set<string>(Object.values(THREAD_TROUBLES));

export function workOf(state: ThreadState): Work {
  if (state.settled) return "done";
  if (state.reason === "working") return "working";
  if (state.reason === "needs-you") return "asking";
  return state.detail !== null && TROUBLES.has(state.detail) ? "failed" : "done";
}

/**
 * Watches threads for the end of their work. Only a thread that was seen at work can end, so that work that ended
 * before the page opened is never told.
 */
export class ThreadWatch {
  private readonly seen = new Map<string, Work>();
  /** Threads at work that the person stopped: their end is not news. */
  private readonly stopped = new Set<string>();

  /** The thread as it is now. Gives how its work ended, when it just did. */
  see(key: string, state: ThreadState): "done" | "failed" | null {
    const before = this.seen.get(key);
    const now = workOf(state);
    this.seen.set(key, now);
    if (now !== "working" && this.stopped.delete(key)) return null;
    return before === "working" && (now === "done" || now === "failed") ? now : null;
  }

  work(key: string): Work | undefined {
    return this.seen.get(key);
  }

  /** The person stopped the thread, or all threads whose key starts with this. */
  stop(keyStart: string): void {
    for (const [key, work] of this.seen) if (key.startsWith(keyStart) && work === "working") this.stopped.add(key);
  }
}

export interface Ask {
  /** Names this question in every tab. */
  key: string;
  agentId: string;
  sessionId: string | null;
  approval: boolean;
}

/** The questions and approvals of all agents. The first look notes those that waited already. */
export class Asks {
  private known: Set<string> | null = null;

  fresh(agents: readonly AgentView[]): Ask[] {
    const all = agents.flatMap((agent) => [
      // An email draft waits in the person's own mailbox, and no thread waits for it.
      ...agent.pendingPermissions.filter((each) => each.review !== "drafts").map((each) => ({ id: each.id, agentId: agent.id, sessionId: each.sessionId, approval: true })),
      ...(agent.chatQuestions ?? []).map((each) => ({ id: each.id, agentId: agent.id, sessionId: each.sessionId, approval: false })),
    ]);
    const fresh: Ask[] = [];
    const first = this.known === null;
    this.known ??= new Set();
    for (const { id, ...each } of all) {
      const key = `ask ${each.agentId} ${id}`;
      if (!first && !this.known.has(key)) fresh.push({ key, ...each });
      this.known.add(key);
    }
    return fresh;
  }
}

export interface NoticeWords {
  title: string;
  body: string;
}

/** A notice names the workspace and the thread, and never what a message or a command says: screens get shared. */
export function askWords(workspace: string, thread: string, approval: boolean): NoticeWords {
  return { title: `An agent ${approval ? "asks for your approval" : "has a question"} in ${workspace}`, body: thread };
}

/** `threads` holds the titles, newest first. */
export function endWords(end: "done" | "failed", workspace: string, threads: readonly string[]): NoticeWords {
  const many = threads.length > 1;
  const title =
    end === "done" ? `${many ? `${threads.length} threads` : "A thread"} finished in ${workspace}`
    : `Work stopped in ${many ? `${threads.length} threads in ` : ""}${workspace}`;
  return { title, body: threads[0] ?? "" };
}

/** The workspaces with work that ended and that the person did not open yet, after one more ends. */
export function markEnded(marks: readonly string[], groupId: string, onScreen: string | null): string[] {
  return groupId === onScreen || marks.includes(groupId) ? [...marks] : [...marks, groupId];
}

export function openedWorkspace(marks: readonly string[], groupId: string | null): string[] {
  return marks.filter((each) => each !== groupId);
}

/** How many other workspaces have the mark. */
export function endedElsewhere(marks: readonly string[], groupIds: readonly string[], onScreen: string | null): number {
  return groupIds.filter((id) => id !== onScreen && marks.includes(id)).length;
}

export function endedWords(count: number): string {
  return `Work ended in ${count} other ${count === 1 ? "workspace" : "workspaces"}`;
}
