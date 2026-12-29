import { closedWords, connectorTool, type AskedField, type ChatAnswer, type StoredEvent, type ThreadReason, type ThreadRequest, type ThreadState, type ToolKind, unsaidOf } from "@catervas/core";
import type { LinkState, PhoneAgent, PhonePermission, PhoneQuestion } from "@catervas/remote";
import type { ChatItem } from "./chatLogic";
import { stepWords } from "./chatSteps";

/**
 * The words and the pure choices of the phone app's screens, apart from their drawing. The dashboard that a phone's
 * browser opens through catervas.com shows the same screens, so both read them from here (mobile/src/words.ts,
 * dashboard/).
 */

/** A thread as the computer lists it (`phoneThread` of the daemon). An older one sends more of each request. */
export interface PhoneThread {
  agentId: string;
  sessionId: string;
  agentName: string;
  title: string | null;
  lastActiveAt: number;
  state: ThreadState;
  requests: Pick<ThreadRequest, "state" | "result" | "endedAt">[];
  /** When the person settled it by hand, until their next message. */
  settledByPersonAt?: number;
}

export type Tone = "quiet" | "working" | "waiting" | "ready" | "merge" | "problem";

/** What the line at the top says while the computer cannot be used, or null while it can. */
export function linkWords(state: LinkState, computer: string, code?: string): { title: string; detail: string; retry: boolean } | null {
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
      return { title: "Allow this phone on the computer", detail: `On ${computer}, open Settings, Accounts, Phones and browsers. ${code ? `Select Allow only if the computer shows all of this code: ${code}.` : "Select Allow."}`, retry: true };
    case "removed":
      return { title: `${computer} does not let this phone in`, detail: "The phone was removed there, or phones are switched off. If it was removed, use a new code.", retry: true };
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

/** What a message waits for that was written in a thread while nothing could take it. */
export function waitsFor(agent: Pick<PhoneAgent, "name" | "state"> & { pendingPermissions: readonly { sessionId: string | null }[]; chatQuestions?: readonly { sessionId: string }[] }, sessionId: string): string {
  if (agent.state !== "running") return `Waiting for ${agent.name} to start`;
  const asks = [...agent.pendingPermissions, ...(agent.chatQuestions ?? [])].some((each) => each.sessionId === sessionId);
  return asks ? `${agent.name} waits for your answer above. This goes after it` : `Waiting for ${agent.name} to finish`;
}

/** What the person hears after they took a message back whose files stay on the computer, or null when it had none. */
export function filesLeftWords(files: readonly { name: string }[]): string | null {
  if (files.length === 0) return null;
  return `Your message is in the box again, without ${files.map((file) => file.name).join(", ")}. Attach ${files.length === 1 ? "it" : "them"} again.`;
}

export function threadState(state: ThreadState): { words: string; tone: Tone } {
  if (state.settled) return { words: "Settled", tone: "quiet" };
  switch (state.reason) {
    case "needs-you":
      return { words: "Needs you", tone: "waiting" };
    case "working":
      return { words: "Working", tone: "working" };
    case "merge":
      return { words: "Waiting for merge", tone: "merge" };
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

/** Whether an approval is about the agent's plan, which the person must read before they say yes. */
export const isPlan = (permission: Pick<PhonePermission, "toolKind">): boolean => permission.toolKind === "switch_mode";

/** Whether an answer can be given here: no yes to something that this phone shows only the start of. */
export const mayChoose = (permission: Pick<PhonePermission, "inputCut">, kind: PhonePermission["options"][number]["kind"]): boolean => !permission.inputCut || kind.startsWith("reject");

/** What a step was given and its question does not say, as a phone shows it. */
export function fieldsOf(permission: Pick<PhonePermission, "tool" | "toolKind" | "input" | "inputCut">): AskedField[] {
  const { tool, toolKind, input, inputCut } = permission;
  const kind = toolKind as ToolKind | undefined;
  // Only what was given tells the lines of a change.
  if (input !== undefined && (kind === "edit" || kind === "delete" || kind === "move")) return [{ name: "", value: input }];
  return unsaidOf({ tool, toolKind: kind, input, inputCut });
}

/** What the person answered to an approval, told where the question was. */
export function saidWords(kind: PhonePermission["options"][number]["kind"]): string {
  return { allow_once: "You said yes", allow_always: "You said yes, also for the next times", reject_once: "You said no", reject_always: "You said no, also for the next times" }[kind];
}

/** The same for a card of questions. */
export function answeredWords(answers: readonly ChatAnswer[]): string {
  return `You answered: ${answers.map((each) => [...each.picked, each.own?.trim() ?? ""].filter(Boolean).join(", ")).join(". ")}`;
}

/** A thread that needs the person without a question of its own on a card, such as a pull request that was closed. */
export function needsYou(threads: readonly PhoneThread[], waiting: readonly Waiting[]): PhoneThread[] {
  return threadsOf(threads, "needs-you").filter((thread) => !waiting.some((each) => each.agent.id === thread.agentId && each.sessionId === thread.sessionId));
}

/** The unsettled threads of one reason, newest change first. */
export function threadsOf(threads: readonly PhoneThread[], reason: ThreadReason): PhoneThread[] {
  return threads.filter((thread) => !thread.state.settled && thread.state.reason === reason).sort((a, b) => b.lastActiveAt - a.lastActiveAt);
}

/** What came of a settled thread, from its newest request with a result: the first line, where a link keeps its words only. */
export function cameTo(requests: readonly Pick<ThreadRequest, "state" | "result" | "endedAt">[]): string | null {
  const newest = [...requests].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  for (const request of newest) {
    const line = request.state === "closed" ? closedWords(request) : request.result?.split("\n").map((each) => each.trim()).find((each) => each !== "");
    if (line) return line.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "");
  }
  return null;
}

/** A step of the agent. `asked` is there when it needs the person's yes: it waits for the answer, or it never ran. */
export type ToolItem = Extract<ChatItem, { kind: "tool" }> & { asked?: Asked };
type Asked = "waits" | "refused";
/** What a thread shows: its items, with the steps that follow one another told as one line. */
export type Shown = Exclude<ChatItem, { kind: "tool" }> | { kind: "steps"; key: number; tools: ToolItem[] };

/** The steps that wait for the person's yes, and those that got a no, by the id of the step. */
export function askedSteps(events: readonly StoredEvent[]): Map<string, Asked> {
  const steps = new Map<string, Asked>();
  const asks = new Map<string, { step: string; yes: string[] }>();
  for (const { event } of events) {
    if (event.type === "permission.request" && event.toolCallId !== undefined) {
      asks.set(event.id, { step: event.toolCallId, yes: event.options.filter((each) => each.kind.startsWith("allow")).map((each) => each.id) });
      steps.set(event.toolCallId, "waits");
    } else if (event.type === "permission.resolved") {
      const ask = asks.get(event.id);
      if (!ask) continue;
      if (event.choice !== null && ask.yes.includes(event.choice)) steps.delete(ask.step);
      else steps.set(ask.step, "refused");
    }
  }
  return steps;
}

export function withSteps(items: readonly ChatItem[], asked?: ReadonlyMap<string, Asked>): Shown[] {
  const shown: Shown[] = [];
  for (const item of items) {
    const last = shown[shown.length - 1];
    if (item.kind !== "tool") {
      shown.push(item);
      continue;
    }
    const answer = asked?.get(item.id);
    const tool: ToolItem = answer ? { ...item, asked: answer } : item;
    if (last?.kind === "steps") last.tools.push(tool);
    else shown.push({ kind: "steps", key: item.key, tools: [tool] });
  }
  return shown;
}

const RUNS = { read: ["Read", "file"], edit: ["Changed", "file"], execute: ["Ran", "command"] } as const;
const several = (count: number, thing: string) => `${count} ${thing}${count === 1 ? "" : "s"}`;
/** Whether a step was tried and did not work. One that the person refused was never tried. */
export const didNotWork = (tool: ToolItem): boolean => tool.status === "failed" && !tool.asked;

/**
 * The steps of one line in few words, such as "Read 4 files, changed 1 file". A step that needs the person's yes is
 * never told as done before they gave it.
 */
export function stepsWords(tools: readonly ToolItem[]): string {
  const counts = new Map<keyof typeof RUNS, number>();
  const others: string[] = [];
  let looked = false;
  let pages = 0;
  let web = false;
  for (const tool of tools) {
    if (tool.asked) continue;
    const own = connectorTool(tool.name) === null;
    const run = own && tool.toolKind in RUNS ? (tool.toolKind as keyof typeof RUNS) : null;
    if (run) counts.set(run, (counts.get(run) ?? 0) + 1);
    // Its name is the command that searched, which says little to a person.
    else if (own && tool.toolKind === "search") looked = true;
    else if (own && tool.toolKind === "fetch" && /^fetch\s/i.test(tool.name)) pages += 1;
    else if (own && tool.toolKind === "fetch" && /search/i.test(tool.name)) web = true;
    else others.push(stepWords(tool));
  }
  const parts = [...counts].map(([run, count]) => `${RUNS[run][0]} ${several(count, RUNS[run][1])}`);
  if (looked) parts.push("Searched files");
  if (web) parts.push("Searched the web");
  if (pages > 0) parts.push(`Read ${several(pages, "web page")}`);
  if (others.length === 1) parts.push(others[0]!);
  else if (others.length > 1) parts.push(`${others.length} ${parts.length > 0 ? "other " : ""}steps`);
  const failed = tools.filter(didNotWork).length;
  if (failed > 0) parts.push(`${failed} failed`);
  for (const asked of ["waits", "refused"] as const) {
    const those = tools.filter((tool) => tool.asked === asked);
    if (those.length === 0) continue;
    const commands = those.every((tool) => tool.toolKind === "execute");
    parts.push(`${several(those.length, commands ? "command" : "step")} ${asked === "refused" ? `not ${commands ? "run" : "done"}` : `${those.length === 1 ? "waits" : "wait"} for your answer`}`);
  }
  return parts.map((part, index) => (index === 0 ? part : part.charAt(0).toLowerCase() + part.slice(1))).join(", ");
}
export { stepWords };

/** The two plans as people know them, and who makes them. */
export function planWords(kind: "claude" | "chatgpt"): { name: string; plan: string; maker: string } {
  return kind === "claude" ? { name: "Claude", plan: "Claude plan", maker: "Anthropic" } : { name: "ChatGPT", plan: "ChatGPT plan", maker: "OpenAI" };
}

/** Whether each question on a card has an answer, so that it can be sent. */
export function answered(questions: readonly PhoneQuestion[], answers: readonly ChatAnswer[]): boolean {
  return questions.every((_, index) => (answers[index]?.picked.length ?? 0) > 0 || (answers[index]?.own ?? "").trim() !== "");
}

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

/** How the last run of a job ended, or null when it never ran. */
export function jobRunState(result: string): { words: string; tone: Tone } | null {
  switch (result) {
    case "done":
      return { words: "Done", tone: "ready" };
    case "failed":
      return { words: "Failed", tone: "problem" };
    case "waiting-for-you":
      return { words: "Waiting for you", tone: "waiting" };
    case "running":
      return { words: "Running", tone: "working" };
    default:
      return null;
  }
}

/** A moment to come, in the phone's own time, such as "today, 23:00". */
export function whenWords(at: number, now: number): string {
  const day = (moment: number) => new Date(moment).setHours(0, 0, 0, 0);
  const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days <= 0) return `today, ${time}`;
  if (days === 1) return `tomorrow, ${time}`;
  return `${new Date(at).toLocaleDateString("en-GB", days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" })}, ${time}`;
}

/** What the notice of a waiting change says, or null when none waits. The phone, the browser and the dashboard say the same. */
export function waitingWords(agent: Pick<PhoneAgent, "name" | "state" | "activity" | "restartWaiting">): string | null {
  if (agent.state !== "running" || !agent.restartWaiting) return null;
  if (!agent.restartWaiting.itself) return `Changes are waiting. They take effect when ${agent.name} restarts.`;
  return `A new connection waits. ${agent.name} restarts by itself when ${agent.activity === "awaiting-approval" ? "you have answered it and " : ""}its work has ended.`;
}

/** The line for a message that the person did not write. Work of another agent shows what it is, because the thread is about it. */
export function sentLine(from: { from: string | null; label: string; body: string } | undefined): string {
  return from?.from ? `${from.label}: ${from.body}` : "Catervas sent a message.";
}
