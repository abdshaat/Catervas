/**
 * Start one software factory run from an approved spec (MVP epic, card kcard_ba550eaf53). A person approves an epic
 * whose spec page they read: the approval binds the exact spec revision, the repository, the branch, the tests, the
 * budget and the permitted operations. Catervas then saves the run as approved and starts the epic on the one agent
 * the person chose, both in one step, so that one approval makes one run and nothing else. A changed spec, a missing
 * GitHub or model connection, or a second approval while a run goes on never starts a second run.
 *
 * Both hosts call startFactoryRun with what they know of the workspace's GitHub sign-in and Model center.
 */
import { z } from "zod";
import { approveRun, FINAL_RUN_STATES, moveRun, newRun, stepsProblem, type Approval, type FactoryRun } from "@catervas/core";
import { CatervasError } from "../errors.js";
import { EPIC_FINAL_CHECK, type Kanban } from "../kanban.js";
import { stepsFromEpic, type FactoryPlan } from "./plan.js";
import type { KanbanEpicRecord } from "../store-workspace.js";

/** Operations an approval may permit through this epic. Production is never one of them (MVP spec, "Not in this epic"). */
const PERMITTED = ["write-branch", "open-pull-request", "merge", "deploy-test"] as const;

export const StartRunBody = z.object({
  /** The agent that does all the run's work. */
  agentId: z.string().min(1).max(100),
  /** The spec page's revision the person read and approves. */
  specRevision: z.number().int().positive(),
  repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "Name the repository as owner/name."),
  branch: z.string().trim().min(1).max(200),
  tests: z.array(z.string().trim().min(1).max(500)).min(1, "Name at least one test command the work must pass.").max(20),
  budgetCents: z.number().int().nonnegative().nullable(),
  repairLimit: z.number().int().min(0).max(3).default(3),
  operations: z.array(z.string()).max(10).default([]),
});
export type StartRunBody = z.infer<typeof StartRunBody>;

/** What a host knows of the workspace's readiness for the agent that will do the work. */
export interface StartReadiness {
  /** The GitHub sign-in the agent works with: whether there is one, and the repositories it may use (null for every one). */
  github: { signedIn: boolean; repositories: string[] | null };
  /**
   * The Model center's sources in the order of use, with whether a connection test proved a real tool call, and
   * whether Catervas has such a test for that kind of access at all (not yet for subscriptions and plans).
   */
  models: { label: string; usable: boolean | null; testable?: boolean }[];
  /** What the chosen agent has spent so far, in US dollars, where the host keeps it; the run's budget counts from it. */
  spentUsd?: number | null;
}

/** Why the workspace cannot start the run yet, as sentences for the person. Empty when it is ready. */
export function readinessProblems(ready: StartReadiness, repository: string): string[] {
  const problems: string[] = [];
  if (!ready.github.signedIn) problems.push("The agent has no GitHub sign-in. Connect GitHub on the workspace's GitHub button first.");
  else if (ready.github.repositories !== null && ready.github.repositories.length > 0 && !ready.github.repositories.some((each) => each.toLowerCase() === repository.toLowerCase())) {
    problems.push(`${repository} is not one of the repositories connected to this workspace. Connect it on the workspace's GitHub button first.`);
  }
  if (ready.models.length === 0) problems.push("The Model center has no model in its order of use. Add a key or a subscription in the Model center first.");
  // A key with a connection test must pass it. A subscription or plan has no such test yet (card kcard_035e3ef119
  // proves those by hand), so it counts while it has not failed one.
  else if (!ready.models.some((each) => each.usable === true || each.testable === false)) {
    problems.push("No model in the Model center has passed a connection test with a real tool call. Press Test on a model in the Model center first.");
  }
  return problems;
}

/** The parts of a workspace's store that starting a run uses. Daemon and Cloud both give them. */
export interface StartStore {
  factoryRuns(groupId: string, applicationId?: string): FactoryRun[];
  saveFactoryRun(groupId: string, run: FactoryRun): void;
  getItem(id: string): { groupId: string; kind: string; revision: number } | undefined;
  listKanbanEpics(cardIds: string[]): Map<string, KanbanEpicRecord>;
  factoryPlan(groupId: string, epicId: string): FactoryPlan | null;
  inTransaction<T>(work: () => T): T;
}

const unfinished = (run: FactoryRun) => !FINAL_RUN_STATES.includes(run.state);

/**
 * Approve the epic `epicId` and start its run. `person` is the person who approves: an agent never approves, its own
 * spec or any other. The run's application is the epic, so one epic holds one run at a time.
 */
export function startFactoryRun(
  store: StartStore,
  kanban: Pick<Kanban, "startEpic" | "readEpic">,
  groupId: string,
  epicId: string,
  input: unknown,
  person: string | null,
  ready: StartReadiness,
  now: number = Date.now(),
): FactoryRun {
  if (!person) throw new CatervasError(403, "Only a person approves a spec and starts its run, never an agent.");
  const parsed = StartRunBody.safeParse(input);
  if (!parsed.success) throw new CatervasError(400, parsed.error.issues.map((issue) => issue.message).join(" "));
  const body = parsed.data;
  const refused = body.operations.filter((each) => !(PERMITTED as readonly string[]).includes(each));
  if (refused.length > 0) throw new CatervasError(400, `A run cannot be allowed to ${refused.join(", ")}. It may only ${PERMITTED.join(", ")}.`);

  const epic = store.listKanbanEpics([epicId]).get(epicId);
  if (!epic) throw new CatervasError(404, "That card is not an epic, so it has no spec to approve.");
  if (!epic.specPage) throw new CatervasError(400, "This epic names no spec page. Give it the page of its spec first.");
  const page = store.getItem(epic.specPage);
  if (!page || page.groupId !== groupId || page.kind !== "page") throw new CatervasError(409, "The epic's spec page is gone, so there is nothing to approve.");
  if (page.revision !== body.specRevision) {
    throw new CatervasError(409, `The spec changed after you read it: it is at revision ${page.revision}, not ${body.specRevision}. Read it again and approve that revision.`);
  }
  const plan = store.factoryPlan(groupId, epicId);
  if (!plan) {
    throw new CatervasError(409, "This epic lists no requirements, so Catervas cannot check that its tasks build the whole spec. Ask the agent to make the epic again with create_epic and \"requirements\".");
  }
  const problems = readinessProblems(ready, body.repository);
  if (problems.length > 0) throw new CatervasError(409, problems.join(" "));

  const approval: Approval = {
    approvedBy: person,
    approvedAt: now,
    specPage: epic.specPage,
    specRevision: body.specRevision,
    repository: body.repository,
    branch: body.branch,
    tests: body.tests,
    repairLimit: body.repairLimit,
    budgetCents: body.budgetCents,
    operations: body.operations as Approval["operations"],
  };
  // Checked again inside the step that saves, so that two approvals at the same moment make one run.
  return store.inTransaction(() => {
    const runs = store.factoryRuns(groupId, epicId);
    const going = runs.find(unfinished);
    if (going) throw new CatervasError(409, `Run ${going.id} of this epic is already ${going.state}. One approval starts one run: pause or stop it before you approve again.`);
    if (runs.some((run) => run.state === "delivered" && run.approval?.specRevision === body.specRevision)) {
      throw new CatervasError(409, `Revision ${body.specRevision} of this spec was already built and delivered. Change the spec to build again.`);
    }
    const id = `run_${epicId.replace(/^kcard_/, "")}_${runs.length + 1}`;
    // Planning: the epic's tasks as they are now become the run's steps. A circle of waits, a requirement no step
    // covers or a wait for a card outside the epic stops here, before anything runs.
    const approved = approveRun(newRun({ id, workspaceId: groupId, applicationId: epicId, now, requirements: plan.requirements }), approval, now);
    const planning = { ...moveRun(approved, "planning", now), steps: [] as FactoryRun["steps"] };
    const tree = kanban.readEpic(groupId, epicId).tree;
    const problem = stepsProblem({ ...planning, steps: stepsFromEpic(id, tree, plan, EPIC_FINAL_CHECK, false) });
    if (problem) throw new CatervasError(409, `The epic's tasks cannot run as they are: ${problem} Change the epic's cards, then approve again.`);
    const run = { ...moveRun({ ...planning, steps: stepsFromEpic(id, tree, plan, EPIC_FINAL_CHECK) }, "executing", now), spentAtStartUsd: ready.spentUsd ?? null };
    store.saveFactoryRun(groupId, run);
    // The epic starts on its one agent in the same step. If it cannot start, such as for an agent that only runs
    // jobs, nothing is saved.
    kanban.startEpic(groupId, epicId, body.agentId, person);
    return run;
  });
}
