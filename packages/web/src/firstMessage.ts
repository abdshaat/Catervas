/**
 * The message a person pressed to send before the agent had a model: the first task of the start page. It waits in
 * this browser, for one agent, and the store sends it when that agent's model is connected (27 December 2026). It is
 * kept apart from the drafts of the message boxes (chatDrafts.ts), because a draft never goes by itself.
 */
const KEY = "catervas.first-message";
const DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

type Waiting = Record<string, { text: string; at: number }>;

/** What is kept while the browser keeps nothing. */
let unsaved: Waiting = {};

function read(): Waiting {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Waiting;
    return Object.fromEntries(
      Object.entries({ ...saved, ...unsaved }).filter(([, each]) => typeof each?.text === "string" && Date.now() - each.at <= DAYS * DAY),
    );
  } catch {
    return unsaved;
  }
}

function write(next: Waiting): void {
  try {
    if (Object.keys(next).length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(next));
    unsaved = {};
  } catch {
    unsaved = next;
  }
}

/** The agents that a message waits for. */
export function firstMessageAgents(): string[] {
  return Object.keys(read());
}

export function firstMessage(agentId: string): string | null {
  return read()[agentId]?.text ?? null;
}

/** Keep the message that goes when the agent's model is connected. Empty words mean that nothing goes. */
export function keepFirstMessage(agentId: string, text: string): void {
  const { [agentId]: _old, ...rest } = read();
  write(text.trim() === "" ? rest : { ...rest, [agentId]: { text, at: Date.now() } });
}

/** The message, taken away in the same step, so that it goes one time only. */
export function takeFirstMessage(agentId: string): string | null {
  const text = firstMessage(agentId);
  if (text !== null) keepFirstMessage(agentId, "");
  return text;
}

/**
 * One at a time for each agent, over all open tabs: the panel holds this while it connects and starts the agent again,
 * so that no other tab sends into the agent meanwhile.
 */
export async function withFirstMessage<T>(agentId: string, run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks ? (locks.request(`catervas.first-message.${agentId}`, run) as Promise<T>) : run();
}
