/**
 * The plan of a software factory epic (MVP epic, card kcard_42d4c62df9): the spec's requirements, which task covers
 * which requirement, and what each task must refuse. Cato writes it with create_epic; Catervas keeps it with the epic
 * and, when a person approves the spec, turns the epic's tasks into the run's steps. A plan with a circle of waits, a
 * requirement no task covers or a wait for a card that is not in the epic never reaches execution.
 */
import { z } from "zod";
import type { FactoryStep } from "@catervas/core";
import { CatervasError } from "../errors.js";
import type { KanbanEpicNode } from "../kanban.js";

const RequirementId = z.string().trim().regex(/^[A-Za-z0-9][\w.-]{0,39}$/, "A requirement id is up to 40 letters, digits, dots, dashes or underscores, such as R1.");

export const FactoryPlan = z.object({
  version: z.literal(1),
  requirements: z.array(z.object({ id: RequirementId, text: z.string().trim().min(1).max(1000) })).max(100),
  /** For each task card: the requirement ids it covers. */
  covers: z.record(z.string(), z.array(z.string())),
  /** For each task card: the cases it must refuse, its negative checks. */
  refusals: z.record(z.string(), z.array(z.string())),
});
export type FactoryPlan = z.infer<typeof FactoryPlan>;

/** A task of a new epic as the plan check sees it. */
export interface PlannedCard {
  key: string;
  /** True for a card that holds no cards: a task. */
  task: boolean;
  /** True for the last part, "Check the whole product", which covers every requirement. */
  final: boolean;
  covers: string[];
  refusals: string[];
}

/**
 * Check the requirements of a new epic: each id once, each task covering known ids only, and every requirement
 * covered by at least one task that names a case it must refuse. Throws a CatervasError that says what to change.
 */
export function checkPlanCoverage(requirements: { id: string; text: string }[], cards: PlannedCard[]): void {
  const parsed = FactoryPlan.shape.requirements.safeParse(requirements);
  if (!parsed.success) throw new CatervasError(400, `The requirements are not complete: ${parsed.error.issues.map((issue) => issue.message).join(" ")}`);
  const ids = new Set<string>();
  for (const requirement of parsed.data) {
    if (ids.has(requirement.id)) throw new CatervasError(400, `Two requirements have the id "${requirement.id}". Each id must be different.`);
    ids.add(requirement.id);
  }
  for (const card of cards) {
    if (!card.task && card.covers.length > 0) throw new CatervasError(400, `The part "${card.key}" holds tasks, so "covers" goes on its tasks, not on the part.`);
    for (const id of card.covers) if (!ids.has(id)) throw new CatervasError(400, `The card "${card.key}" covers "${id}", but no requirement has that id.`);
  }
  for (const requirement of parsed.data) {
    const covering = cards.filter((card) => card.task && !card.final && card.covers.includes(requirement.id));
    if (covering.length === 0) throw new CatervasError(400, `No task covers the requirement "${requirement.id}" (${requirement.text.slice(0, 80)}). Give a task "covers": ["${requirement.id}"].`);
    if (!covering.some((card) => card.refusals.length > 0)) {
      throw new CatervasError(400, `The requirement "${requirement.id}" has no failure check. Give a task that covers it "fails_when": what it must refuse, such as "a manager cannot approve their own expense".`);
    }
  }
}

/**
 * The run's steps from the epic as it is now: one step for each task, waiting for the tasks it and its part wait
 * for (a wait for a part is a wait for each of its tasks). The final check covers every requirement; with
 * `finalCoversAll` false it covers none, so that a check of coverage counts only the real tasks. A wait for a
 * card that is no longer in the epic stays as it is, so that the run's own check refuses it.
 */
export function stepsFromEpic(runId: string, tree: KanbanEpicNode[], plan: FactoryPlan, finalTitle: string, finalCoversAll = true): FactoryStep[] {
  const nodes = new Map<string, KanbanEpicNode>();
  const partOf = new Map<string, KanbanEpicNode>();
  const leaves: KanbanEpicNode[] = [];
  const walk = (node: KanbanEpicNode, parent: KanbanEpicNode | null) => {
    nodes.set(node.card.id, node);
    if (parent) partOf.set(node.card.id, parent);
    if (node.children.length === 0) leaves.push(node);
    for (const child of node.children) walk(child, node);
  };
  for (const node of tree) walk(node, null);
  const tasksOf = (id: string): string[] => {
    const node = nodes.get(id);
    if (!node) return [id];
    if (node.children.length === 0) return [id];
    return node.children.flatMap((child) => tasksOf(child.card.id));
  };
  const all = plan.requirements.map((each) => each.id);
  return leaves.map((leaf) => {
    const part = partOf.get(leaf.card.id);
    const waits = [...leaf.card.waitsFor.map((wait) => wait.id), ...(part ? part.card.waitsFor.map((wait) => wait.id) : [])];
    const final = !part && leaf.card.title.trim().toLowerCase() === finalTitle.toLowerCase();
    return {
      id: leaf.card.id,
      runId,
      title: leaf.card.title.slice(0, 200),
      cardId: leaf.card.id,
      after: [...new Set(waits.flatMap(tasksOf))].filter((id) => id !== leaf.card.id),
      covers: final ? (finalCoversAll ? all : []) : (plan.covers[leaf.card.id] ?? []),
      state: leaf.done ? "skipped" : "waiting",
      attempt: 0,
      handover: null,
    } satisfies FactoryStep;
  });
}
