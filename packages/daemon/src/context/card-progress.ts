import { randomBytes } from "node:crypto";
import {
  ACCEPTANCE_LIMITS,
  ACCEPTANCE_STATES,
  COMMIT_ID,
  checksFromCard,
  type AcceptanceCheck,
  type AcceptanceState,
  type Handover,
} from "@catervas/core";
import { z } from "zod";
import { CatervasError } from "../errors.js";
import type { ContextData } from "./context-data.js";

/*
 * A card's acceptance checks and its handover (core acceptance.ts), on both hosts. Every call names the workspace
 * and the card, and a card that is not on that workspace's board is not found.
 *
 * Who may do what:
 * - The person adds, changes, removes and marks checks through the routes (context-routes.ts).
 * - Catervas's checking steps mark a check with `mark`, by the name of the step (ACCEPTANCE_SETTERS).
 * - Cato only reads the checks. No connector tool calls `add`, `change`, `mark` or `remove` (card-progress-tools.ts).
 * - Cato writes the handover of the card that opened its conversation with write_card_handover; the person can too.
 */

/** A new check's id: `chk_` and 8 hex characters. */
export function newCheckId(): string {
  return `chk_${randomBytes(4).toString("hex")}`;
}

const bad = (message: string) => new CatervasError(400, message);
const tooBig = (message: string) => new CatervasError(413, message);

const AddBody = z.object({ requirement: z.string(), howToCheck: z.string().optional() });
const ChangeBody = z.object({
  requirement: z.string().optional(),
  howToCheck: z.string().optional(),
  state: z.enum(ACCEPTANCE_STATES).optional(),
  evidence: z.string().optional(),
});
const HandoverBody = z.object({ note: z.string(), lastCommit: z.string().nullable().optional() });

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw bad(`${what}: ${parsed.error.issues.map((issue) => `${issue.path.join(".") || "body"} ${issue.message}`).join("; ")}.`);
  return parsed.data;
}

function within(text: string, limit: number, what: string): string {
  const trimmed = text.trim();
  if (trimmed.length > limit) throw tooBig(`${what} holds ${trimmed.length} characters, over its limit of ${limit}.`);
  return trimmed;
}

export class CardProgress {
  constructor(
    private readonly data: ContextData,
    private readonly now: () => number = Date.now,
  ) {}

  private card(groupId: string, cardId: string): void {
    if (!this.data.hasCard(groupId, cardId)) throw new CatervasError(404, `There is no card ${cardId} on this workspace's board.`);
  }

  private check(groupId: string, cardId: string, checkId: string): AcceptanceCheck {
    this.card(groupId, cardId);
    const found = this.data.checks(groupId, cardId).find((each) => each.id === checkId);
    if (!found) throw new CatervasError(404, `Card ${cardId} has no acceptance check ${checkId}.`);
    return found;
  }

  /** The card's checks, in their order. */
  checks(groupId: string, cardId: string): AcceptanceCheck[] {
    this.card(groupId, cardId);
    return this.data.checks(groupId, cardId);
  }

  /** Add a check at the end of the card's list. It starts open. */
  add(groupId: string, cardId: string, body: unknown, by: string): AcceptanceCheck {
    const input = parse(AddBody, body, "The check is not valid");
    this.card(groupId, cardId);
    const requirement = within(input.requirement, ACCEPTANCE_LIMITS.requirement, "The requirement");
    if (requirement === "") throw bad("A check needs a requirement: what must hold.");
    const howToCheck = within(input.howToCheck ?? "", ACCEPTANCE_LIMITS.howToCheck, "How to check it");
    if (this.data.checks(groupId, cardId).length >= ACCEPTANCE_LIMITS.checks) throw tooBig(`A card holds at most ${ACCEPTANCE_LIMITS.checks} acceptance checks.`);
    const id = newCheckId();
    this.data.addCheck(groupId, { id, card: cardId, requirement, howToCheck, at: this.now(), by });
    return this.check(groupId, cardId, id);
  }

  /**
   * Change a check: its words, or its state with the evidence for it. A check marked passed or failed needs evidence,
   * and records who marked it. A check that opens again loses its evidence.
   */
  change(groupId: string, cardId: string, checkId: string, body: unknown, by: string): AcceptanceCheck {
    const input = parse(ChangeBody, body, "The change is not valid");
    const before = this.check(groupId, cardId, checkId);
    const requirement = input.requirement === undefined ? before.requirement : within(input.requirement, ACCEPTANCE_LIMITS.requirement, "The requirement");
    if (requirement === "") throw bad("A check needs a requirement: what must hold.");
    const howToCheck = input.howToCheck === undefined ? before.howToCheck : within(input.howToCheck, ACCEPTANCE_LIMITS.howToCheck, "How to check it");
    if (input.state === undefined && input.evidence === undefined) {
      this.data.changeCheck(groupId, cardId, checkId, { requirement, howToCheck, state: before.state, evidence: before.evidence, setBy: before.setBy, at: this.now() });
      return this.check(groupId, cardId, checkId);
    }
    return this.mark(groupId, cardId, checkId, { state: input.state ?? before.state, evidence: input.evidence ?? before.evidence }, by, { requirement, howToCheck });
  }

  /**
   * Mark a check passed or failed with its evidence, or open again. For the person's routes and for Catervas's
   * checking steps, which give their own name (ACCEPTANCE_SETTERS). Never for a connector tool.
   */
  mark(
    groupId: string,
    cardId: string,
    checkId: string,
    result: { state: AcceptanceState; evidence?: string },
    setBy: string,
    words?: { requirement: string; howToCheck: string },
  ): AcceptanceCheck {
    const before = this.check(groupId, cardId, checkId);
    if (!ACCEPTANCE_STATES.includes(result.state)) throw bad(`A check's state is ${ACCEPTANCE_STATES.join(", ")}.`);
    const evidence = result.state === "open" ? "" : within(result.evidence ?? "", ACCEPTANCE_LIMITS.evidence, "The evidence");
    if (result.state !== "open" && evidence === "") throw bad(`A check is marked ${result.state} only with its evidence: the test, run, pull request or screenshot that shows it.`);
    this.data.changeCheck(groupId, cardId, checkId, {
      requirement: words?.requirement ?? before.requirement,
      howToCheck: words?.howToCheck ?? before.howToCheck,
      state: result.state,
      evidence,
      setBy: result.state === "open" ? null : setBy,
      at: this.now(),
    });
    return this.check(groupId, cardId, checkId);
  }

  remove(groupId: string, cardId: string, checkId: string): void {
    this.check(groupId, cardId, checkId);
    this.data.removeCheck(groupId, cardId, checkId);
  }

  /**
   * Make the card's first checks from its description when its work starts and it has none (checksFromCard): each
   * checklist line, or each sentence that starts with "Done when", after a failing test first when a label is "Bug".
   * Gives the checks it made.
   */
  makeFromCard(groupId: string, cardId: string, description: string, labels: readonly string[] = []): AcceptanceCheck[] {
    if (!this.data.hasCard(groupId, cardId) || this.data.checks(groupId, cardId).length > 0) return [];
    const at = this.now();
    for (const each of checksFromCard(description, labels)) this.data.addCheck(groupId, { id: newCheckId(), card: cardId, requirement: each.requirement, howToCheck: each.howToCheck, at, by: "Catervas" });
    return this.data.checks(groupId, cardId);
  }

  /** The card's handover, or null before any conversation wrote one. */
  handover(groupId: string, cardId: string): Handover | null {
    this.card(groupId, cardId);
    return this.data.handover(groupId, cardId);
  }

  /** Write the card's handover. It replaces the one before, which the new note must carry on from. */
  writeHandover(groupId: string, cardId: string, body: unknown, by: string): Handover {
    const input = parse(HandoverBody, body, "The handover is not valid");
    this.card(groupId, cardId);
    const note = within(input.note, ACCEPTANCE_LIMITS.handover, "The handover");
    if (note === "") throw bad("The handover needs a note: what is finished, what is open and what failed.");
    const commit = input.lastCommit?.trim() || null;
    if (commit !== null && !COMMIT_ID.test(commit)) throw bad("The last commit is 7 to 40 hex characters, such as 1a2b3c4.");
    const handover: Handover = { card: cardId, note, lastCommit: commit, updatedAt: this.now(), updatedBy: by };
    this.data.setHandover(groupId, handover);
    return this.data.handover(groupId, cardId)!;
  }
}
