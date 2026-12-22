import type { AgentView } from "@catervas/daemon";

/**
 * Which agents the message box on Home can write to, and which one it offers first (idea 13 on the page
 * "Product Ideas", 25 November 2026). An agent that only runs jobs has no chat of its own, and an agent
 * whose program left Catervas cannot answer, so both are left out.
 */
export function promptableAgents<T extends Pick<AgentView, "id" | "jobsOnly" | "retired">>(agents: T[]): T[] {
  return agents.filter((agent) => !agent.jobsOnly && agent.retired === undefined);
}

/**
 * The agent the box offers: the one chosen there last time when it can still be written to, else the first that
 * is running, else the first of all. Null when there is none to write to.
 */
export function offeredAgent<T extends Pick<AgentView, "id" | "state">>(agents: T[], remembered: string | null): T | null {
  return agents.find((agent) => agent.id === remembered) ?? agents.find((agent) => agent.state === "running") ?? agents[0] ?? null;
}

const KEY = "catervas.home-agent";

/** The agent chosen in the box last time, kept in this browser. */
export function rememberedAgent(storage: Pick<Storage, "getItem"> | null = safeStorage()): string | null {
  try {
    return storage?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
}

export function rememberAgent(agentId: string, storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    storage?.setItem(KEY, agentId);
  } catch {
    // Storage can be blocked; the box then offers the first agent again next time.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * The choices above the message box on Home (the owner's design of 25 November 2026, "Catervas Home redesign:
 * message box first"). "Add a card" left with the board on 19 December 2026. Each one still writes to the chosen agent; the choice only adds a first line that says what
 * the person wants made, so the agent makes it with its own workspace tools.
 */
export const HOME_MODES = [
  { id: "ask", label: "Ask an agent" },
  { id: "page", label: "Write a page" },
  { id: "job", label: "Schedule a job" },
] as const;

export type HomeMode = (typeof HOME_MODES)[number]["id"];

/** What the box says while it is empty, for the choice above it. */
export function placeholderFor(mode: HomeMode, agentName: string): string {
  if (mode === "page") return `Say what the page should be about, and ${agentName} writes it…`;
  if (mode === "job") return "Say what should happen, and when…";
  return `Ask ${agentName} to do something…`;
}

/** The message the agent receives: the person's words, after a first line that says what to make. */
export function messageFor(mode: HomeMode, text: string): string {
  if (mode === "page") return `Write a page in this workspace for the following, and tell me its name when it is made.\n\n${text}`;
  if (mode === "job")
    return `Set up a job in this workspace for the following. If it does not say when the job should run or what a step should do, ask me first.\n\n${text}`;
  return text;
}

/** The greeting over the box, for the hour of the day on the person's own clock. */
export function greetingFor(hour: number): string {
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}
