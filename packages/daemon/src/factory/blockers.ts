/**
 * report_blocker (MVP epic, card kcard_2924ec8328): the one way for Cato to stop and ask the person in the middle of
 * autonomous work, in a chat, a task or a job. Only what a person alone can do qualifies: a missing secret, a missing
 * permission, an account or a payment, a physical step. The request must say what is missing, why, where the person
 * puts it (never in the chat, for a secret), the steps to take, and how Catervas will check it was done. A vague
 * request, a routine one (merge, review, "may I go on") and a repeat of one still open are refused here, so the card
 * the person sees is always one that needs them. When the person says it is done, Catervas checks it, and the agent
 * is told once to go on or that the check failed.
 */
import { createHash } from "node:crypto";
import { CatervasError } from "../errors.js";
import type { Kanban, KanbanAnswerAction, KanbanCardDetail } from "../kanban.js";

export const BLOCKER_NEEDS = ["secret", "permission", "account", "payment", "physical-action"] as const;
export type BlockerNeed = (typeof BLOCKER_NEEDS)[number];

/** How Catervas verifies that the person did it. "person-confirms" is only for what nothing can check. */
export const BLOCKER_CHECKS = ["model-center-key", "github-account", "person-confirms"] as const;
export type BlockerCheck = (typeof BLOCKER_CHECKS)[number];

export interface BlockerInput {
  need: BlockerNeed;
  what: string;
  why: string;
  destination: string;
  steps: string[];
  check: BlockerCheck;
  /** The run step it stops, when there is one. Part of what makes two reports the same. */
  step?: string;
}

const SECRET = /\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,})/;
const VAGUE = /^(help|need (help|access|permission|something)|please|fix (it|this)|something|stuck|unknown|n\/a|tbd|todo)\W*$/i;
const ROUTINE = /\b(merge|approve|approval|review|sign[- ]?off|go ahead|proceed|continue|carry on|next step|start the|ok(ay)? to|confirm (the )?(plan|spec|design)|permission to (go|start|build))\b/i;
const LACKS = /\b(do(es)? not have|don't have|doesn't have|lack|no (access|rights|permission|role)|denied|forbidden|403|cannot (push|write|create)|insufficient|read[- ]only)\b/i;
const NOT_A_PLACE = /\b(chat|reply|message me|here|tell me|send me|email me|paste (it )?(in|here)|dm)\b/i;
const A_PLACE = /(settings|model center|connectors?|vault|sign[- ]?in|dashboard|console|page|https:\/\/|tab\b)/i;

const text = (value: unknown, name: string, min: number, max: number): string => {
  if (typeof value !== "string") throw new CatervasError(400, `"${name}" is missing.`);
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length < min) throw new CatervasError(400, `"${name}" is too short to act on: say it in at least ${min} characters, with the name of the thing.`);
  if (clean.length > max) throw new CatervasError(400, `"${name}" can be at most ${max} characters.`);
  if (VAGUE.test(clean)) throw new CatervasError(400, `"${name}" is too vague. Name exactly what is missing.`);
  if (SECRET.test(clean)) throw new CatervasError(400, `"${name}" holds what looks like a key. Never write a secret in a request: say where the person puts it.`);
  return clean;
};

/** Check a request and give it back cleaned, or refuse it with the reason. */
export function validateBlocker(args: Record<string, unknown>): BlockerInput {
  const need = args.need;
  if (!BLOCKER_NEEDS.includes(need as BlockerNeed)) throw new CatervasError(400, `"need" is one of ${BLOCKER_NEEDS.join(", ")}. Only what a person alone can do is a blocker.`);
  const check = args.check;
  if (!BLOCKER_CHECKS.includes(check as BlockerCheck)) throw new CatervasError(400, `"check" is one of ${BLOCKER_CHECKS.join(", ")}: how Catervas verifies that it was done.`);
  const what = text(args.what, "what", 12, 200);
  const why = text(args.why, "why", 25, 600);
  const destination = text(args.destination, "destination", 8, 300);
  if (!Array.isArray(args.steps) || args.steps.length < 1 || args.steps.length > 10) throw new CatervasError(400, '"steps" is a list of one to ten steps the person takes, in order.');
  const steps = args.steps.map((each, at) => text(each, `steps[${at}]`, 8, 300));
  const whole = [what, why, ...steps].join(" ");
  // A request to merge, review or go on is covered by the approved spec. Only a missing right to the repository is not.
  if (ROUTINE.test(whole) && !(need === "permission" && LACKS.test(whole))) {
    throw new CatervasError(400, "Merging, reviewing, approving and going on are not blockers: the approved spec already covers them. Go on with the work. Report a blocker only for something missing that only the person can give.");
  }
  if (need === "secret") {
    if (NOT_A_PLACE.test(destination) || !A_PLACE.test(destination)) {
      throw new CatervasError(400, "A secret never goes through the chat. Name the secure place where the person saves it, such as the Model center in the workspace's Settings or the connector's sign-in.");
    }
  }
  if (check === "person-confirms" && need !== "physical-action" && need !== "payment") {
    throw new CatervasError(400, `A ${need} can be checked by Catervas: use "model-center-key" or "github-account". "person-confirms" is only for a physical action or a payment.`);
  }
  const step = typeof args.step === "string" && args.step.trim() !== "" ? args.step.trim().slice(0, 100) : undefined;
  return { need: need as BlockerNeed, what, why, destination, steps, check: check as BlockerCheck, ...(step && { step }) };
}

/** Two reports of the same missing thing for the same step are the same blocker. */
export function blockerKey(groupId: string, input: BlockerInput): string {
  const same = `${groupId}|${input.need}|${input.what.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}|${input.step ?? ""}`;
  return createHash("sha256").update(same).digest("hex").slice(0, 16);
}

const CHECK_WORDS: Record<BlockerCheck, string> = {
  "model-center-key": "Catervas tests the key in the Model center. It must sign in and call a tool.",
  "github-account": "Catervas checks that the workspace has a GitHub account connected.",
  "person-confirms": "Nothing can check this, so your word that it is done is taken.",
};

/**
 * Put the request on Waiting on you as one card with an action button, unless the same one is still open.
 * The card carries its key and its check as labels, so that it is found again after a restart.
 */
export function reportBlocker(kanban: Kanban, groupId: string, self: { id: string; name: string }, conversation: string | null, args: Record<string, unknown>): KanbanCardDetail {
  const input = validateBlocker(args);
  const key = blockerKey(groupId, input);
  const label = `blocker:${key}`;
  const open = kanban.board(groupId).cards.find((card) => card.labels.includes(label) && !kanban.isFinishedColumn(groupId, card.columnId));
  if (open) throw new CatervasError(409, `This blocker is already on Waiting on you as card ${open.id}. Do not report it again: end your reply and wait for the person.`);
  const details = [
    `**Why:** ${input.why}`,
    "",
    `**Where:** ${input.destination}`,
    "",
    "**Steps:**",
    ...input.steps.map((step, at) => `${at + 1}. ${step}`),
    "",
    `**How Catervas checks it:** ${CHECK_WORDS[input.check]}`,
  ].join("\n");
  return kanban.ask(
    groupId,
    { question: `Needed from you: ${input.what}`.slice(0, 200), kind: "action", details, button: "I did this", assignee: "owner", labels: ["blocker", label, `check:${input.check}`] },
    self,
    conversation,
  );
}

/** The checks every host has, built from what it can see of a workspace. */
export function hostChecks(host: { modelReady(groupId: string): boolean; githubConnected(groupId: string): boolean }): BlockerChecks {
  return (check, groupId) => {
    if (check === "model-center-key") return host.modelReady(groupId) ? null : "No key in the Model center has passed its test. Add the key, press Test beside it, and tell me when it works.";
    if (check === "github-account") return host.githubConnected(groupId) ? null : "No GitHub account is connected to this workspace.";
    return null;
  };
}

/** What the host can check when the person says a blocker is done. Returns null when it holds, else why not. */
export type BlockerChecks = (check: BlockerCheck, groupId: string) => string | null;

/**
 * When the person presses the button on a blocker card, check it, write the result on the card, and tell the agent
 * once: go on, or not yet and why. A card answers once, so the agent is resumed once.
 */
export class BlockerVerifier implements KanbanAnswerAction {
  constructor(
    private readonly options: {
      kanban: Kanban;
      checks: BlockerChecks;
      tell: (groupId: string, agentId: string, words: string, shown: string, about: { cardId: string }) => void;
    },
  ) {
    options.kanban.onAnswer(this);
  }

  answered(groupId: string, card: KanbanCardDetail): boolean {
    const key = card.labels.find((label) => label.startsWith("blocker:"));
    const check = card.labels.find((label) => label.startsWith("check:"))?.slice("check:".length) as BlockerCheck | undefined;
    if (!key || !check || !BLOCKER_CHECKS.includes(check)) return false;
    const problem = this.options.checks(check, groupId);
    this.options.kanban.note(groupId, card.id, problem === null ? "Checked: it is done." : `Not done yet: ${problem}`);
    const hearer = card.answerGoesTo;
    if (hearer) {
      const words =
        problem === null
          ? `The blocker "${card.title}" (card ${card.id}) is done and checked. Go on with the work it stopped. Do not report it again.`
          : `The person said "${card.title}" (card ${card.id}) is done, but Catervas could not verify it: ${problem} Do not go on with what it stopped. If it is still needed, report the blocker again and say what the check found.`;
      this.options.tell(groupId, hearer.id, words, problem === null ? `Blocker checked; ${hearer.name} was told to go on.` : `Blocker not verified; ${hearer.name} was told.`, { cardId: card.id });
    }
    return true;
  }
}

export const REPORT_BLOCKER_TOOL = {
  name: "report_blocker",
  description:
    'Stop and ask the person for something only they can give, when you cannot go on without it: a "secret" (a key or token), a "permission" (a right to the repository or a service that your account lacks), an "account", a "payment" or a "physical-action". It makes one card on Waiting on you with the steps and where to put it, and Catervas checks the result when the person says it is done, then tells you once to go on. Do not use it to ask whether to merge, review, approve or continue: the approved spec already allows that, so go on. Say exactly what is missing ("what"), why you cannot go on ("why"), the secure place the person puts it ("destination", never this chat for a secret), the steps they take, and how it is checked: "model-center-key", "github-account", or "person-confirms" for a physical action or a payment. Never write a secret in it. A request that is vague, routine or already open is refused. Then end your reply.',
  inputSchema: {
    type: "object",
    properties: {
      need: { type: "string", enum: [...BLOCKER_NEEDS] },
      what: { type: "string", description: "What is missing, named exactly, 12 to 200 characters." },
      why: { type: "string", description: "Why you cannot go on without it, 25 to 600 characters." },
      destination: { type: "string", description: "Where the person puts it, such as \"Model center, in the workspace's Settings\"." },
      steps: { type: "array", items: { type: "string" }, description: "One to ten steps the person takes, in order." },
      check: { type: "string", enum: [...BLOCKER_CHECKS] },
      step: { type: "string", description: "The run step it stops, if any." },
    },
    required: ["need", "what", "why", "destination", "steps", "check"],
  },
} as const;
