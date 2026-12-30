/** What the computer shows a phone of its agents and workspaces (`packages/daemon/src/phones/phone-views.ts`). */
export interface PhonePermission {
  id: string;
  sessionId: string | null;
  tool: string;
  toolKind?: string;
  /** What the call was given, when the agent's program sent it. A Catervas from before 25 December 2026 sends none. */
  input?: string;
  /** Set when `input` is only the start of it, so that nobody says yes on the phone to what they cannot see. */
  inputCut?: true;
  /** What the person must know before they allow it, in plain sentences. A Catervas from before 30 December 2026 sends none. */
  warnings?: string[];
  options: { id: string; label: string; kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" }[];
  /** Set when a subagent asks and not the agent itself. */
  askedBy?: string;
  askedAt?: number;
}

export interface PhoneQuestion {
  question: string;
  kind: "choice" | "yes-no" | "sign-in" | "text" | "action";
  choices: string[];
  multiple: boolean;
  details?: string | undefined;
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
  /** A change that waits for the agent's next start. `itself` says that Catervas starts it again when its work has ended. */
  restartWaiting?: { itself: boolean };
  pendingPermissions: PhonePermission[];
  chatQuestions: { id: string; sessionId: string; questions: PhoneQuestion[]; askedAt: number }[];
  /** What people wrote while the agent worked, oldest first, which goes when it is free. An older computer sends none. */
  waitingMessages?: PhoneWaiting[];
}

/** A message that waits on the computer until the agent is free, whichever page or phone wrote it. */
export interface PhoneWaiting {
  id: string;
  sessionId: string;
  text: string;
  files: { name: string; bytes: number }[];
  /** Why it did not go, in words for the person. */
  problem: string | null;
  /** It is on its way to the agent. */
  sending?: true;
}

/** What comes back when the person takes a waiting message back. */
export interface PhoneTakenBack {
  text: string;
  files: { name: string; bytes: number }[];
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

/** One piece of a file that a phone reads. The phone asks for the next one until it has `bytes`. */
export interface PhonePiece {
  name: string;
  /** The kind of a picture that every browser shows, such as "image/png", or null for any other file. */
  picture: string | null;
  /** The size of the whole file. */
  bytes: number;
  /** The bytes of this piece as base64. */
  data: string;
}

/** What went into a step of an agent and what came out of it, as its program gave them. */
export interface PhoneStep {
  input?: unknown;
  output?: unknown;
}

/** What a thread came to: what the person asked for in it, and what the agent made. */
export interface PhoneAbout {
  requests: { id: string; words: string; state: "open" | "merge" | "settled" | "closed"; result: string | null; pullRequests: { url: string; repo: string; number: number; state: string; title: string | null; /** Catervas cannot learn what became of it. */ unseen?: true }[] }[];
  made: ({ kind: "item"; id: string; name: string } | { kind: "file"; groupId: string; id: string; name: string; bytes: number } | { kind: "outside"; name: string; url: string })[];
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

/** A read-only diagram and the names needed to follow connections on a small screen. */
export interface PhoneWhiteboard {
  id: string;
  name: string;
  picture: string;
  parts: { id: string; label: string }[];
  arrows: { id: string; from: string; to: string; label: string }[];
}

/** What reading one artifact gives. */
export type PhoneReading = { page: PhonePage } | { sheet: PhoneSheet } | { whiteboard: PhoneWhiteboard };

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
