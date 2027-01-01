import { catervasOpening, withoutWorkspaceNote, type ContextFile, type ContextProposal } from "@catervas/core";
import { CatervasError } from "../errors.js";
import type { McpTool } from "../mcp-server.js";
import { cleanupWaits, CLEANUP_SOURCE, refuseCleanup } from "./cleanup.js";
import { LEARN_SOURCE, refuseLearn } from "./learn.js";
import { lessonPlace } from "./lesson-place.js";
import { CATERVAS_AUTHOR, type ContextCenter } from "./context-center.js";

/*
 * How the context improves itself (spec "Context center: each project's context", section of that name):
 * the tool propose_context_change, who may call it, and when Catervas approves a proposal without a person. Both
 * hosts use this module, so that the same calls are refused and the same proposals wait.
 *
 * - Who may propose. A thread with a request that changes code (before threads: a conversation that a board card opened). A conversation the person opened with a plain message
 *   may propose only when the person's newest message there asks the agent to remember something, and the proposal
 *   then records the person's words as its evidence. Catervas reads those words from the conversation itself, never
 *   from the tool's arguments. A run of a job or a loop is refused, except the run Catervas itself started last of a job
 *   it made, such as context-cleanup (cleanup.ts) and context-learn (learn.ts): the host finds that run in context_jobs, by its id, because an
 *   agent can make a job of any name, so a name is no proof.
 * - What may be proposed: ContextCenter.propose checks the kind, the evidence, one item or section, and the limits.
 * - Approval. A proposal waits for the person, unless the workspace's setting "Accept lessons by themselves" is on.
 *   Then Catervas approves it at once, except a person-rule, a change to the project description and a proposal that
 *   removes more than CONTEXT_LIMITS.removalWaitsAbove of the file, which always wait.
 */

/** Where a call to propose_context_change came from, as the host found it. */
export type ProposalOrigin =
  | { from: "thread"; conversation: string }
  | { from: "person"; words: string; conversation: string }
  | { from: "job"; job: string; conversation: string | null }
  | { refused: string };

/** What a host knows about the conversation a call came from. */
export interface ProposalFacts {
  /** The conversation the call named, or null when it named none. */
  conversation: string | null;
  /** True when that conversation belongs to a run of a job or a loop. */
  inRun: boolean;
  /** True when the thread holds a request that changes code (threads, 19 December 2026), which replaced a card's conversation. */
  codeThread: boolean;
  /** The newest message written to the agent in that conversation, as the store keeps it, or null when none. */
  lastMessage: () => Promise<string | null>;
  /**
   * For a run: the name of Catervas's own job, such as "context-cleanup", when this conversation belongs to the run
   * Catervas started last of it (ContextCenter.contextJobOfRun), else null. Left out, every run is refused.
   */
  contextJob?: string | null;
}

const NO_CONVERSATION =
  "Catervas cannot tell which conversation this call came from, so it cannot propose a context change. Name what the next conversation must know in your reply instead.";
const IN_RUN = "A run of a job or a loop cannot propose a context change. Only a thread with a request that changes code can, or one in which the person asks you to remember something.";
const NOT_ASKED =
  "Only a thread with a request that changes code can propose a context change, or one in which the person's newest message asks you to remember something. " +
  "As far as Catervas can read, the person did not ask that here, so nothing was proposed. If they want this kept, ask them to write \"Remember this\". Questions, research and evaluations stay out of the project's context.";

/** Decide where a call came from. */
export async function proposalOrigin(facts: ProposalFacts): Promise<ProposalOrigin> {
  if (facts.conversation === null) return { refused: NO_CONVERSATION };
  if (facts.inRun) return facts.contextJob ? { from: "job", job: facts.contextJob, conversation: facts.conversation } : { refused: IN_RUN };
  if (facts.codeThread) return { from: "thread", conversation: facts.conversation };
  const message = await facts.lastMessage();
  const words = message === null ? null : personWordsOf(message);
  if (words === null || !asksToRemember(words)) return { refused: NOT_ASKED };
  return { from: "person", words, conversation: facts.conversation };
}

/**
 * What the person wrote in a message, without what Catervas added to it: the workspace's note at the end of a first
 * message. Null for a message from Catervas
 * itself, such as a comment on a card, and for work that another agent handed over, which no person wrote.
 */
export function personWordsOf(message: string): string | null {
  const body = withoutWorkspaceNote(message).body.trim();
  if (body === "" || body.startsWith("From Catervas:") || catervasOpening(body)) return null;
  return body;
}

/** How a request of the person begins, so that a question about the lessons of before is not one. */
const ASKING = "^(?:(?:also|and|ok|okay|so|then)[,:]?\\s+)?(?:please\\s+)?(?:(?:can|could|will|would) you\\s+(?:please\\s+)?|i (?:want|need|would like) you to\\s+)?";

/** A sentence asks to remember when it is one of these requests. Asking whether the agent remembers is not one. */
const ASKS: readonly RegExp[] = [
  /^(?:(?:also|and|ok|okay|so|then|one more thing|by the way)[,:]?\s+)?(?:please\s+)?(?:remember|memori[sz]e|keep (?:this |that |it )?in mind|bear (?:this |that |it )?in mind|don'?t forget|do not forget|never forget|note that|note down)\b/i,
  /\b(?:please|always|you must|you need to|you have to|make sure (?:to|you))\s+(?:remember|keep (?:this |that |it )?in mind)\b/i,
  /\b(?:can|could|will|would) you (?:please )?(?:remember|memori[sz]e|keep (?:this |that |it )?in mind|make a note|write (?:this|that|it) down)\b/i,
  /\bi (?:want|need|would like) you to (?:remember|keep (?:this |that |it )?in mind)\b/i,
  /\bfrom now on\b/i,
  /\b(?:make|take) a note\b/i,
  /\b(?:add|save|write|put|keep) (?:this|that|it|these) (?:down\b|(?:in|into|to) (?:your|the) (?:memory|context))/i,
  /(?<!\b(?:do not|don'?t|never) )\b(?:add|save|keep|store|record) (?:this|that|it|these) as an? (?:rule|lesson|trap)\b/i,
  // "Keep this lesson", "Record what we learned" (user test, 29 December 2026).
  new RegExp(`${ASKING}(?:keep|save|store|record) (?:this|that|the|these|my|our) (?:lessons?|traps?)(?=[.,:;!]|$| (?:for|to|in|about|with|that)\\b)`, "i"),
  new RegExp(`${ASKING}(?:keep|save|store|record|write down) what (?:i|we|you) (?:have |just )?learn(?:ed|t)\\b`, "i"),
  new RegExp(`${ASKING}(?:keep|save|store|record)\\b.{0,80}\\bfor (?:the )?(?:later|future|next) (?:agents?|conversations?|threads?)\\b`, "i"),
  new RegExp(`${ASKING}(?:use|call|run) (?:the tool )?\\W?propose_context_change\\b`, "i"),
  // "Write it, and propose it with `propose_context_change`", "Add this check to the project description".
  new RegExp(`${ASKING}(?:propose|write|add|save|keep|put|record)\\b.{0,160}\\b(?:with|using|through) (?:the tool )?\\W?propose_context_change\\b`, "i"),
  new RegExp(`${ASKING}(?:propose|write|add|save|put|update|change|correct)\\b.{0,120}\\b(?:in|into|to|of|the) (?:the |our |this )?(?:project description|context cent(?:er|re))\\b`, "i"),
];

/** Whether the person's words ask the agent to remember something, the only way a plain conversation may propose. */
export function asksToRemember(words: string): boolean {
  const sentences = words
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim().replace(/^[-*>\s]+/, ""))
    .filter(Boolean);
  return sentences.some((sentence) => ASKS.some((pattern) => pattern.test(sentence)));
}

// The tool.

export const PROPOSE_CONTEXT_TOOL: McpTool = {
  name: "propose_context_change",
  description:
    "Propose one change to the project's context, which Catervas gives every later conversation: one item of the memory or of a code map note, or one section of the project description. " +
    "It waits in the Context center until a person approves it, unless the workspace accepts lessons by themselves. " +
    "Use it at the end of real work on a code request, for what the next conversation must know and the code does not show: a trap and how to avoid it, a rule the person gave, a fact about the project, or a note on an area of the code. " +
    "Such lessons about the code, tests or repository go here, not to add_knowledge, which keeps facts about the workspace and the person. " +
    "Never propose short-term things, such as how a task stands, research results or answers to questions. " +
    "In a thread with no code request, use it only when the person asks you to remember something: Catervas then records their words as the evidence. " +
    'file: "project", "memory", or the folder or file of the code it is about, such as "src/billing": Catervas finds the note of that area. ' +
    "kind: trap (memory or note), person-rule (memory or project), project-fact (project) or codemap (note). " +
    'action: add, change or remove. For change and remove, item is the item\'s id, such as ctx_1a2b3c4d, from its line "- [id · kind · date] text", or the heading of a section of the project. ' +
    'A rule for the end of every change, such as a check to run, goes to the project section "## Before you finish". ' +
    "An item is one paragraph of at most 1,000 characters. " +
    "evidence: the test, pull request or run that shows it holds. Refused: no evidence, a whole file at once, and a change over a size limit.",
  inputSchema: {
    type: "object",
    properties: {
      file: { type: "string", description: 'Where: "project", "memory", or the folder or file of the code it is about.' },
      action: { type: "string", enum: ["add", "change", "remove"] },
      item: { type: "string", description: "For change and remove: the item's id, or the section's heading in the project description." },
      text: { type: "string", description: "For add and change: the new item, or the section with its heading." },
      reason: { type: "string", description: "Why the next conversation needs it, in one sentence." },
      evidence: { type: "string", description: "The test, pull request or run that shows it holds." },
      kind: { type: "string", enum: ["trap", "person-rule", "project-fact", "codemap"] },
      different: { type: "boolean", description: "Only after Catervas answered that an item says nearly the same: true when this lesson is still a different one." },
    },
    required: ["file", "action", "reason", "kind"],
  },
};

export const CONTEXT_TOOLS: readonly McpTool[] = [PROPOSE_CONTEXT_TOOL];
export const CONTEXT_TOOL_NAMES: ReadonlySet<string> = new Set(CONTEXT_TOOLS.map((tool) => tool.name));

const textArg = (args: Record<string, unknown>, name: string): string | undefined => {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new CatervasError(400, `"${name}" must be text.`);
  return value;
};

/**
 * The file a proposal names: "project", "memory", a file's id, or a code map note as "repository/area" (the path the
 * code map index gives, with or without ".md"). The repository holds a slash, so the area is the last part.
 */
export function proposalFile(center: ContextCenter, groupId: string, named: string): ContextFile {
  const name = named.trim();
  if (name === "project" || name === "memory") return center.byName(groupId, name, name)!;
  if (name.startsWith("ctxf_")) return center.read(groupId, name);
  const path = name.replace(/^.*?codemap\//, "").replace(/\.md$/, "");
  const at = path.lastIndexOf("/");
  const note = at > 0 ? center.byName(groupId, "codemap-note", path.slice(at + 1), path.slice(0, at)) : null;
  if (!note) {
    throw new CatervasError(
      404,
      `There is no context file "${named}". Name "project", "memory", or a code map note as repository/area, as the code map index names it.`,
    );
  }
  return note;
}

/**
 * Why a proposal waits for the person even with "Accept lessons by themselves" on, or null when Catervas may approve
 * it by itself.
 */
export function waitsForPerson(center: ContextCenter, groupId: string, proposal: ContextProposal, file: Pick<ContextFile, "kind">): string | null {
  if (!center.settings(groupId).acceptLessons) return "It waits in the Context center until a person approves it.";
  if (!proposal.evidence.trim()) return "It has no evidence, so it waits for a person.";
  if (proposal.kind === "person-rule") return "A person's rule always waits for a person, even when the workspace accepts lessons by themselves.";
  if (file.kind === "project") return "A change to the project description always waits for a person, even when the workspace accepts lessons by themselves.";
  // The kind the item holds now, whatever kind the proposal names: a person's rule cannot be removed as a "trap".
  if (center.itemKind(groupId, proposal.fileId, proposal.item) === "person-rule") {
    return "It changes a person's rule, which always waits for a person, even when the workspace accepts lessons by themselves.";
  }
  const cleanup = cleanupWaits(center, groupId, proposal);
  if (cleanup !== null) return cleanup;
  if (center.removedShare(groupId, proposal.id) > center.limits.removalWaitsAbove) {
    return `It removes more than ${Math.round(center.limits.removalWaitsAbove * 100)} % of the file, so it waits for a person.`;
  }
  return null;
}

/**
 * After a proposal was recorded: approve it by itself where the setting allows, or leave it waiting. A proposal that
 * cannot be applied at that moment stays waiting for the person. Gives back the proposal as it is now and why it waits.
 */
export function decideByItself(center: ContextCenter, groupId: string, proposal: ContextProposal, file: Pick<ContextFile, "kind">): { proposal: ContextProposal; waits: string | null } {
  const waits = waitsForPerson(center, groupId, proposal, file);
  if (waits !== null) return { proposal, waits };
  try {
    return { proposal: center.approve(groupId, proposal.id, CATERVAS_AUTHOR).proposal, waits: null };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { proposal, waits: `Catervas could not approve it by itself (${why}), so it waits for a person.` };
  }
}

/** The workspaces whose waiting lessons are being tried now, so that an approval of one does not start the same round again. */
const adding = new WeakMap<ContextCenter, Set<string>>();

/**
 * Add the lessons that waited for room and fit now, the oldest first, where the workspace accepts lessons by
 * themselves. Called after each change of a file, such as one the clean-up made. A lesson proposed before the person
 * switched that setting on still waits for the person. Gives back the proposals it approved.
 */
export function addWaitingLessons(center: ContextCenter, groupId: string): string[] {
  const settings = center.settings(groupId);
  if (!settings.acceptLessons) return [];
  const going = adding.get(center) ?? new Set<string>();
  adding.set(center, going);
  if (going.has(groupId)) return [];
  going.add(groupId);
  const added: string[] = [];
  try {
    for (const proposal of center.proposals(groupId, "waiting")) {
      if (proposal.action !== "add" || proposal.createdAt < (settings.changedAt ?? 0)) continue;
      const file = center.read(groupId, proposal.fileId);
      if (file.kind !== "memory" && file.kind !== "codemap-note") continue;
      if (waitsForPerson(center, groupId, proposal, file) !== null) continue;
      try {
        center.approve(groupId, proposal.id, CATERVAS_AUTHOR);
        added.push(proposal.id);
      } catch (error) {
        // Still no room for this one; a shorter one after it can fit.
        if (!(error instanceof CatervasError)) throw error;
      }
    }
  } finally {
    going.delete(groupId);
  }
  return added;
}

/** The person's words, as a proposal from a plain conversation records them for its evidence. */
const WORDS_KEPT = 600;
function personEvidence(words: string, given: string | undefined): string {
  const quoted = words.length <= WORDS_KEPT ? words : `${words.slice(0, WORDS_KEPT - 1).trimEnd()}…`;
  const extra = given?.trim();
  return `The person wrote: "${quoted}"${extra ? ` ${extra}` : ""}`;
}

/** propose_context_change, for an agent of a workspace, from the origin the host found. */
export function proposeContextChange(center: ContextCenter, groupId: string, origin: ProposalOrigin, args: Record<string, unknown>): unknown {
  if ("refused" in origin) throw new CatervasError(403, origin.refused);
  // A job of Catervas names its files exactly. An agent that learned something can name the place as it knows it.
  const place =
    origin.from === "job"
      ? null
      : lessonPlace(center, groupId, {
          file: textArg(args, "file") ?? "",
          action: textArg(args, "action") ?? "",
          item: textArg(args, "item") ?? null,
          kind: textArg(args, "kind") ?? "",
          text: textArg(args, "text") ?? "",
        });
  const file = place?.file ?? proposalFile(center, groupId, textArg(args, "file") ?? "");
  const moved = place?.moved ? `${place.moved} ` : "";
  const evidence = textArg(args, "evidence");
  const source = origin.from === "thread" ? `thread ${origin.conversation}` : origin.from === "person" ? "person" : `job ${origin.job}`;
  if (source === CLEANUP_SOURCE) {
    const refused = refuseCleanup(center, groupId, file, args.action);
    if (refused !== null) throw new CatervasError(400, refused);
  }
  if (source === LEARN_SOURCE) {
    const refused = refuseLearn(center, groupId, file, args);
    if (refused !== null) throw new CatervasError(400, refused);
  }
  const recorded = center.propose(groupId, {
    file: file.id,
    action: textArg(args, "action") ?? "",
    item: textArg(args, "item") ?? null,
    text: place?.text ?? textArg(args, "text") ?? "",
    reason: textArg(args, "reason") ?? "",
    evidence: origin.from === "person" ? personEvidence(origin.words, evidence) : (evidence ?? ""),
    kind: place?.kind ?? textArg(args, "kind") ?? "",
    conversation: origin.conversation,
    source,
    different: args.different === true,
  });
  if (recorded.action === "add" && center.waitingForRoom(groupId).some((each) => each.id === recorded.id)) {
    const next = waitsForPerson(center, groupId, recorded, file) === null ? "Catervas adds it by itself" : "a person can approve it";
    return {
      proposal: recorded.id,
      state: recorded.state,
      message: `${moved}The lesson is kept, but its file is full, so it waits. Catervas starts a clean-up of the file, and once there is room, ${next}. If the lesson is about one area of the code, propose it now for the note of that area (file: repository/area), which has room of its own. Else do nothing more.`,
    };
  }
  const { proposal, waits } = decideByItself(center, groupId, recorded, file);
  return {
    proposal: proposal.id,
    state: proposal.state,
    message: `${moved}${
      waits ?? `Catervas approved it by itself, because the workspace accepts lessons by themselves. It is in the file now, at version ${proposal.appliedVersion}.`
    }`,
  };
}
