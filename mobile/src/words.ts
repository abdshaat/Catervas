import type { ChatAnswer, StoredEvent, ThreadState } from "@catervas/core";
import type { LinkState, PhoneAgent, PhonePermission, PhoneQuestion } from "@catervas/remote";

/** The words and the pure choices of the screens, apart from their drawing, so that they are tested by themselves. */

export type Tone = "quiet" | "working" | "waiting" | "ready" | "problem";

/** What the line at the top says while the computer cannot be used, or null while it can. */
export function linkWords(state: LinkState, computer: string): { title: string; detail: string; retry: boolean } | null {
  switch (state) {
    case "online":
      return null;
    case "connecting":
      return { title: `Connecting to ${computer}`, detail: "This takes a moment.", retry: false };
    case "computer-away":
      return { title: `${computer} is away`, detail: "It is off, asleep or offline. The phone connects again by itself.", retry: true };
    case "no-network":
      return { title: "No connection", detail: "Check the internet connection of this phone.", retry: true };
    case "waiting":
      return { title: "Allow this phone on the computer", detail: `On ${computer}, open Settings, Accounts, Phones, and select Allow.`, retry: true };
    case "removed":
      return { title: "This phone was removed", detail: `${computer} does not know this phone any more. Sign in again, or use a new code.`, retry: false };
  }
}

export function agentState(agent: PhoneAgent): { words: string; tone: Tone } {
  if (agent.pendingPermissions.length + agent.chatQuestions.length > 0) return { words: "Needs you", tone: "waiting" };
  if (agent.retired !== null) return { words: "Cannot start", tone: "quiet" };
  if (agent.error !== null || agent.state === "failed") return { words: "Problem", tone: "problem" };
  if (agent.state === "starting") return { words: "Starting", tone: "working" };
  if (agent.state !== "running") return { words: "Stopped", tone: "quiet" };
  return agent.activity === "busy" ? { words: "Working", tone: "working" } : { words: "Ready", tone: "ready" };
}

export function threadState(state: ThreadState): { words: string; tone: Tone } {
  if (state.settled) return { words: "Settled", tone: "quiet" };
  switch (state.reason) {
    case "needs-you":
      return { words: "Needs you", tone: "waiting" };
    case "working":
      return { words: "Working", tone: "working" };
    case "merge":
      return { words: "Waiting for merge", tone: "ready" };
    case "idle":
      return { words: "Idle", tone: "quiet" };
  }
}

export interface Waiting {
  key: string;
  agent: PhoneAgent;
  sessionId: string | null;
  askedAt: number;
  permission?: PhonePermission;
  question?: { id: string; questions: PhoneQuestion[] };
}

/** Everything that waits on the person, of every agent, newest first. */
export function waitingOf(agents: readonly PhoneAgent[]): Waiting[] {
  return agents
    .flatMap((agent): Waiting[] => [
      ...agent.pendingPermissions.map((permission) => ({ key: `${agent.id}/${permission.id}`, agent, sessionId: permission.sessionId, askedAt: permission.askedAt ?? 0, permission })),
      ...agent.chatQuestions.map((each) => ({ key: `${agent.id}/${each.id}`, agent, sessionId: each.sessionId, askedAt: each.askedAt, question: { id: each.id, questions: each.questions } })),
    ])
    .sort((a, b) => b.askedAt - a.askedAt);
}

const ORDER = { allow_once: 0, reject_once: 1, allow_always: 2, reject_always: 3 } as const;
/** The answers to an approval: the ones for this time first, then the lasting ones. */
export function orderedOptions(permission: PhonePermission): PhonePermission["options"] {
  return [...permission.options].sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
}

/** Whether each question on a card has an answer, so that it can be sent. */
export function answered(questions: readonly PhoneQuestion[], answers: readonly ChatAnswer[]): boolean {
  return questions.every((_, index) => (answers[index]?.picked.length ?? 0) > 0 || (answers[index]?.own ?? "").trim() !== "");
}

/** A sign-in opens a page that must come back to the computer, so it is done there. */
export const onlyOnComputer = (questions: readonly PhoneQuestion[]): boolean => questions.some((each) => each.kind === "sign-in");

/** Put new events among those that are there, each once, in their order. */
export function mergeEvents(have: readonly StoredEvent[], more: readonly StoredEvent[]): StoredEvent[] {
  if (more.length === 0) return have as StoredEvent[];
  const last = have[have.length - 1]?.seq ?? 0;
  // Nearly every new event comes after all others.
  if (more.length === 1 && more[0]!.seq > last) return [...have, more[0]!];
  const all = new Map<number, StoredEvent>();
  for (const stored of have) all.set(stored.seq, stored);
  for (const stored of more) all.set(stored.seq, stored);
  return [...all.values()].sort((a, b) => a.seq - b.seq);
}

/** How long ago something was, in few words. */
export function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
