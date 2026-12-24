/** What the computer shows a phone of its agents and workspaces (`packages/daemon/src/phones/phone-views.ts`). */
export interface PhonePermission {
  id: string;
  sessionId: string | null;
  tool: string;
  toolKind?: string;
  options: { id: string; label: string; kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" }[];
  askedAt?: number;
}

export interface PhoneQuestion {
  question: string;
  kind: "choice" | "yes-no" | "sign-in" | "text" | "action";
  choices: string[];
  multiple: boolean;
  details?: string | undefined;
  /** For a sign-in: the service, and whether the workspace holds it or gets it with the sign-in. */
  connector?: { name: string; title: string; workspace: boolean; add?: boolean | undefined } | undefined;
}

export interface PhoneAgent {
  id: string;
  name: string;
  /** The agent program, such as "claude-code". */
  program: string;
  groupId: string | null;
  state: string;
  activity: string;
  waitingForResult: boolean;
  error: string | null;
  jobsOnly: boolean;
  /** Why the agent cannot start, for one whose program left Catervas. */
  retired: string | null;
  canSteer: boolean;
  pendingPermissions: PhonePermission[];
  chatQuestions: { id: string; sessionId: string; questions: PhoneQuestion[]; askedAt: number }[];
}

/** The model or the effort of a thread, and what can be chosen instead. */
export interface PhoneChoice {
  value: string;
  choices: { value: string; name: string; description: string | null }[];
}

/** What the "/" menu of a phone needs of an agent, or of one of its threads (`phones/phone-commands.ts` of the daemon). */
export interface PhoneCommands {
  /** The commands that the agent's program lists. */
  listed: { name: string; description: string; hint: string | null }[];
  /** Null when there is nothing to choose. */
  model: PhoneChoice | null;
  effort: PhoneChoice | null;
}

/** An agent's sign-in to its Claude or ChatGPT plan, as a phone shows it (`phones/phone-setup.ts` of the daemon). */
export interface PhonePlan {
  /** The plan that the agent's program uses, or null when it signs in on the computer only. */
  kind: "claude" | "chatgpt" | null;
  /** The agent has a key or a plan to think with. */
  connected: boolean;
  /** The agent has none and never had one, so a message to it would fail. */
  needed: boolean;
  /** Who is signed in, as the maker names them. */
  account: string | null;
  /**
   * A sign-in that waits for the person. `code` is typed on the maker's page. With `asksCode`, the page shows a code
   * instead, which the person brings back.
   */
  signingIn: { page: string | null; code: string | null; asksCode: boolean } | null;
  problem: string | null;
}

/** A service that a workspace's agents can use after a sign-in in the browser. */
export interface PhoneService {
  name: string;
  title: string;
  category: string;
  description: string;
  /** "sign-in" for one that is in the workspace and has no sign-in, or lost it. */
  state: "offered" | "sign-in" | "connected";
}

export interface PhoneProgram {
  id: string;
  name: string;
  /** Whether an agent on it can be made now. */
  ready: boolean;
}

export interface PhoneArtifact {
  id: string;
  kind: string;
  name: string;
  emoji: string | null;
  parentId: string | null;
  updatedAt: number;
}

export interface PhonePage {
  id: string;
  name: string;
  emoji: string | null;
  /** The page as Markdown. */
  content: string;
  updatedAt: number;
}

export interface PhoneSheet {
  id: string;
  name: string;
  columns: { id: string; name: string; type: string }[];
  rows: { id: string; cells: Record<string, string | number | boolean | null> }[];
  /** How many rows the sheet has. The phone is sent the first of them. */
  total: number;
}

/** What reading one artifact gives. */
export type PhoneReading = { page: PhonePage } | { sheet: PhoneSheet };

export interface PhoneJob {
  id: string;
  name: string;
  on: boolean;
  /** Whether it passes the checks a job must pass before it can run. */
  ready: boolean;
  agentId: string | null;
  scheduleWords: string;
  nextWake: number | null;
  lastRun: { result: string; words: string; at: number | null };
}

export interface PhoneGroup {
  id: string;
  name: string;
  colour: string;
  members: string[];
}
