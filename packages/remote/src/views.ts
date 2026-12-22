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

export interface PhoneGroup {
  id: string;
  name: string;
  colour: string;
  members: string[];
}
