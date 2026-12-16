/**
 * Improving a maintained application against measurable targets (MVP epic, card kcard_9871f621fb). When a person
 * approves a maintenance policy with targets, enhancements and release rights, Catervas makes one improvement for each
 * target and gives its card to the agent of the run that built the application. This happens whether or not the
 * health checks pass: a healthy application is still measured against its targets.
 *
 * The agent starts the improvement under one enhancement the policy allows, measures a controlled workload at the
 * release the policy names (the baseline), changes the code, measures the same workload over the same rows at the
 * improved commit (the outcome), and runs every required check there. finish_improvement releases it only as a tested
 * pull request, and only when the outcome reaches the goal, beats the baseline and returns the same results, every
 * check passed at that commit, the policy still allows the enhancement, and GitHub shows that commit with passed
 * checks and no deleted test. A regression, a missed goal or a change outside the policy never leads to a release.
 *
 * Catervas does not merge or deploy here. Both hosts use these with their own store, board and GitHub sign-in.
 */
import { randomBytes } from "node:crypto";
import {
  addImprovementEvidence,
  baselineOf,
  FACTORY_SCHEMA_VERSION,
  FINAL_IMPROVEMENT_STATES,
  improvementProofProblem,
  ImprovementError,
  sameRelease,
  type FactoryRun,
  type Improvement,
  type MaintenancePolicy,
} from "@catervas/core";
import { CatervasError } from "../errors.js";
import type { McpTool } from "../mcp-server.js";
import { pullRequestFacts, pullRequestNumber, type GitHubGet } from "./deliver.js";
import { checkMaintenanceWrite } from "./maintenance.js";
import { maintainedRun, requiredChecks, SECRET, TEST_FILE, type RepairStore } from "./repair.js";

/** The parts of a workspace's store that improvements use. Daemon and Cloud both give them. */
export interface ImprovementStore extends Pick<RepairStore, "factoryRuns" | "maintenancePolicy" | "healthState" | "repairs" | "listKanbanEpics" | "getKanbanCard"> {
  addImprovement(groupId: string, improvement: Improvement): { improvement: Improvement; added: boolean };
  improvement(groupId: string, improvementId: string): Improvement | null;
  improvements(groupId: string, applicationId: string, limit?: number): Improvement[];
  changeImprovement(groupId: string, improvementId: string, change: (improvement: Improvement) => Improvement): Improvement;
}

const IMPROVEMENT = { type: "string", description: "The improvement's id, from its card." };

export const IMPROVEMENT_TOOLS: readonly McpTool[] = [
  {
    name: "start_improvement",
    description:
      "Start the improvement of a maintained application against one measurable target of its maintenance policy, under one enhancement the policy allows. Catervas gives you a card for each target; the improvement's id, the target and the allowed enhancements are on it. Starting it again gives how it stands. The answer says the release to measure the baseline at, the target's goal, the checks to pass (the approved tests, every journey of the policy and the regression tests of delivered repairs) and how many attempts are left. Work in a clean copy of the repository, never on the deployed application. It is refused when the enhancement is not allowed, the policy changed, gives no release rights, or the person stopped maintenance. A change outside the allowed enhancements stays a proposal: write it on the card.",
    inputSchema: {
      type: "object",
      properties: {
        improvement: IMPROVEMENT,
        enhancement: { type: "string", description: "The allowed enhancement of the policy that this improvement makes, word for word." },
      },
      required: ["improvement", "enhancement"],
    },
  },
  {
    name: "record_improvement_evidence",
    description:
      "Save one result of an improvement. kind measurement: one run of a controlled workload, such as listing 50 expenses, with the workload in words, the number of rows, the measured value of the target's metric (such as requests made) and a digest of the results it returned (such as sha256:<hex> of the listed rows). First measure at the release start_improvement named: that is the baseline. If it already reaches the goal, the improvement ends as met and nothing changes. Then measure the same workload over the same rows at your improved commit. kind check: one of the checks start_improvement listed, at that commit. At any commit but the release, a failed check, other results than the baseline's or a value that misses the goal ends the attempt, and the last attempt ends the improvement as missed. Never write a secret in the summary.",
    inputSchema: {
      type: "object",
      properties: {
        improvement: IMPROVEMENT,
        kind: { type: "string", enum: ["measurement", "check"] },
        workload: { type: "string", description: "For a measurement: the workload that ran, word for word, the same each time." },
        rows: { type: "number", description: "For a measurement: how many rows the workload listed." },
        value: { type: "number", description: "For a measurement: the measured value of the target's metric." },
        results: { type: "string", description: "For a measurement: a digest of the results the workload returned." },
        test: { type: "string", description: "For a check: the test command or journey that ran, word for word." },
        result: { type: "string", enum: ["passed", "failed"], description: "For a check." },
        commit: { type: "string", description: "The commit it ran at, 7 to 40 hex characters." },
        summary: { type: "string", description: "What ran and what happened, up to 1,000 characters." },
      },
      required: ["improvement", "kind", "commit", "summary"],
    },
  },
  {
    name: "finish_improvement",
    description:
      "End an improvement. With pull_request: release it as a tested pull request. Catervas checks that the outcome at the improved commit reaches the goal, beats the baseline and returns the same results over the same workload, every check passed there, the policy still allows the enhancement, the pull request's newest commit is that commit, it goes into the approved branch, deletes no test, and no GitHub check failed or still runs. Then it writes a report page. It never merges or deploys. With not_reached: end it without a release and say why.",
    inputSchema: {
      type: "object",
      properties: {
        improvement: IMPROVEMENT,
        pull_request: { type: "string", description: "The pull request's link or number." },
        not_reached: { type: "string", description: "Why the goal was not reached, instead of a pull request." },
      },
      required: ["improvement"],
    },
  },
];

export const IMPROVEMENT_TOOL_NAMES: ReadonlySet<string> = new Set(IMPROVEMENT_TOOLS.map((tool) => tool.name));

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Why maintenance may not write this enhancement now, or null: the policy (scope, release, revision, rights, run still
 * delivered) through checkMaintenanceWrite, and a person's Stop of the application's maintenance.
 */
function writeProblem(store: ImprovementStore, groupId: string, write: { applicationId: string; releaseId: string; policyRevision: number; scope: string }): string | null {
  const policy = store.maintenancePolicy(groupId, write.applicationId);
  try {
    checkMaintenanceWrite(store, groupId, {
      applicationId: write.applicationId,
      environment: policy?.environment ?? "",
      releaseId: write.releaseId,
      policyRevision: write.policyRevision,
      change: { kind: "enhancement", scope: write.scope },
      operation: "pull-request",
    });
  } catch (error) {
    return (error as Error).message;
  }
  if (store.healthState(groupId, write.applicationId)?.stoppedAt != null) return "A person stopped the maintenance of this application, so nothing is written until they resume it.";
  return null;
}

/** Whether a policy lets Catervas improve its application at all: targets, enhancements, release rights, not stopped, run delivered. */
function improvable(store: ImprovementStore, groupId: string, policy: MaintenancePolicy): FactoryRun | null {
  if (policy.targets.length === 0 || policy.allowedEnhancements.length === 0 || policy.releaseRights === "none") return null;
  if (store.healthState(groupId, policy.applicationId)?.stoppedAt != null) return null;
  const run = maintainedRun(store, groupId, policy);
  return run && run.approval!.repairLimit >= 1 ? run : null;
}

export interface ImprovementCaller {
  groupId: string;
  agentId: string;
}

export interface ImprovementOptions {
  now?: () => number;
  /** What an agent has spent so far, in US dollars, where the host measures it. */
  spent?: (groupId: string, agentId: string) => number | null;
  /** The GitHub sign-in a pull request is checked with, or null when there is none. */
  github?: (caller: ImprovementCaller, run: FactoryRun) => GitHubGet | null;
  /** Make or replace the report page of that name, and give its id. */
  writeReport?: (caller: ImprovementCaller, name: string, markdown: string) => string;
}

export class ImprovementTools {
  private readonly now: () => number;

  constructor(
    private readonly store: ImprovementStore,
    private readonly options: ImprovementOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  call(caller: ImprovementCaller, name: string, args: Record<string, unknown>): unknown {
    if (name === "start_improvement") return this.start(caller, args);
    if (name === "record_improvement_evidence") return this.record(caller, args);
    if (name === "finish_improvement") return this.finish(caller, args);
    throw new CatervasError(404, `There is no tool ${name}.`);
  }

  private checks(improvement: Improvement): string[] {
    const policy = this.store.maintenancePolicy(improvement.workspaceId, improvement.applicationId);
    const run = policy ? maintainedRun(this.store, improvement.workspaceId, policy) : null;
    return policy && run ? requiredChecks(this.store, improvement.workspaceId, policy, run) : [];
  }

  /** How an improvement stands, for the agent: what to do next. */
  private view(improvement: Improvement): Record<string, unknown> {
    const policy = this.store.maintenancePolicy(improvement.workspaceId, improvement.applicationId);
    const run = policy ? maintainedRun(this.store, improvement.workspaceId, policy) : null;
    const checks = this.checks(improvement);
    const proof = improvementProofProblem(improvement, checks);
    const baseline = baselineOf(improvement);
    return {
      improvement: improvement.id,
      state: improvement.state,
      target: improvement.target,
      enhancement: improvement.scope,
      allowedEnhancements: policy?.allowedEnhancements ?? [],
      baselineAt: improvement.release,
      baseline: baseline ? { workload: baseline.workload, rows: baseline.rows, value: baseline.value, results: baseline.results } : null,
      repository: run?.approval?.repository ?? null,
      targetBranch: run?.approval?.branch ?? null,
      checks,
      attempt: `${improvement.attempt} of ${improvement.attemptLimit}`,
      ...(FINAL_IMPROVEMENT_STATES.includes(improvement.state)
        ? { outcome: improvement.outcome, pullRequest: improvement.pullRequest, report: improvement.report }
        : { next: improvement.state === "waiting" ? "Start it with start_improvement and one allowed enhancement." : "problem" in proof ? proof.problem : `Proven at ${proof.commit.slice(0, 12)}: ${proof.baseline.value} became ${proof.outcome.value} with the same results. Push it as a pull request into ${run?.approval?.branch}, wait for its checks, then finish_improvement.` }),
    };
  }

  private find(caller: ImprovementCaller, args: Record<string, unknown>): Improvement {
    const improvement = this.store.improvement(caller.groupId, text(args.improvement));
    if (!improvement) throw new CatervasError(404, "There is no such improvement in this workspace.");
    return improvement;
  }

  private own(caller: ImprovementCaller, args: Record<string, unknown>): Improvement {
    const improvement = this.find(caller, args);
    if (improvement.state === "waiting") throw new CatervasError(409, "Start the improvement first, with start_improvement and one enhancement the policy allows.");
    if (improvement.agentId !== caller.agentId) throw new CatervasError(403, "This improvement is the work of another agent.");
    return improvement;
  }

  start(caller: ImprovementCaller, args: Record<string, unknown>): unknown {
    const { groupId } = caller;
    const improvement = this.find(caller, args);
    if (improvement.state !== "waiting") {
      return { message: improvement.agentId === caller.agentId ? "This improvement is started already." : "Another agent works on this improvement.", ...this.view(improvement) };
    }
    const policy = this.store.maintenancePolicy(groupId, improvement.applicationId);
    if (!policy) throw new CatervasError(403, "This application has no approved maintenance policy, so maintenance may not write anything.");
    const scope = text(args.enhancement);
    const allowed = policy.allowedEnhancements.find((each) => same(each, scope));
    // The policy is asked with the revision and release the improvement was planned under: a newer policy refuses it.
    const problem = writeProblem(this.store, groupId, { applicationId: improvement.applicationId, releaseId: improvement.release, policyRevision: improvement.policyRevision, scope });
    if (problem || !allowed) throw new CatervasError(409, problem ?? "That enhancement is not allowed by the policy. Keep it as a proposal for the person.");
    if (policy.budgetCents === 0) throw new CatervasError(409, "The policy's budget is 0, so no improvement may spend anything.");
    const spent = this.options.spent?.(groupId, caller.agentId) ?? null;
    const started = this.store.changeImprovement(groupId, improvement.id, (current) =>
      current.state !== "waiting" ? current : { ...current, state: "measuring", scope: allowed, agentId: caller.agentId, spentAtStartUsd: spent, updatedAt: this.now() },
    );
    return { message: started.agentId === caller.agentId ? "Improvement started. Measure the baseline at the release first." : "Another agent works on this improvement.", ...this.view(started) };
  }

  /** Stop an improvement whose budget is used, and say why; otherwise nothing. */
  private budgetStop(caller: ImprovementCaller, improvement: Improvement): void {
    const policy = this.store.maintenancePolicy(caller.groupId, improvement.applicationId);
    const spent = this.options.spent?.(caller.groupId, caller.agentId) ?? null;
    if (!policy || policy.budgetCents === null || improvement.spentAtStartUsd === null || spent === null) return;
    if (Math.round((spent - improvement.spentAtStartUsd) * 100) < policy.budgetCents) return;
    this.store.changeImprovement(caller.groupId, improvement.id, (current) => ({ ...current, state: "stopped", outcome: "The policy's budget was used, so the improvement stopped. Nothing was released.", updatedAt: this.now() }));
    throw new CatervasError(409, "The policy's budget was used, so the improvement stopped. Nothing was released. Tell the person.");
  }

  record(caller: ImprovementCaller, args: Record<string, unknown>): unknown {
    const improvement = this.own(caller, args);
    const summary = text(args.summary);
    if (SECRET.test(summary)) throw new CatervasError(400, "The summary holds what looks like a key. Write what happened without it.");
    if (FINAL_IMPROVEMENT_STATES.includes(improvement.state)) throw new CatervasError(409, `The improvement is ${improvement.state}, so it takes no more results.`);
    if (this.store.healthState(caller.groupId, improvement.applicationId)?.stoppedAt != null) throw new CatervasError(409, "A person stopped the maintenance of this application, so the improvement waits until they resume it.");
    this.budgetStop(caller, improvement);
    const policy = this.store.maintenancePolicy(caller.groupId, improvement.applicationId);
    if (!policy || policy.revision !== improvement.policyRevision || !maintainedRun(this.store, caller.groupId, policy)) {
      throw new CatervasError(409, "The policy changed or no longer maintains a delivered run, so this improvement cannot go on. A newer card replaces it.");
    }
    const kind = text(args.kind);
    const commit = text(args.commit);
    const input =
      kind === "measurement"
        ? { kind: "measurement" as const, workload: text(args.workload), rows: args.rows as number, value: args.value as number, results: text(args.results), commit, summary }
        : { kind: "check" as const, test: text(args.test), result: args.result as "passed" | "failed", commit, summary };
    try {
      const saved = this.store.changeImprovement(caller.groupId, improvement.id, (current) => addImprovementEvidence(current, input, this.checks(current), this.now()));
      const ended =
        saved.state === "met" ? " The release already reaches the goal, so the improvement ended as met. Change nothing, and tell the person on the card."
        : saved.state === "missed" ? " The improvement used its last attempt and missed its goal. Nothing is released. Tell the person."
        : saved.attempt > improvement.attempt ? ` That result ended attempt ${improvement.attempt}. Attempt ${saved.attempt} of ${saved.attemptLimit} starts from a new commit.`
        : "";
      return { message: `Result saved.${ended}`, ...this.view(saved) };
    } catch (error) {
      if (error instanceof ImprovementError) throw new CatervasError(409, error.message);
      if ((error as Error).name === "ZodError") {
        throw new CatervasError(400, "The result is not complete. A measurement needs a workload, rows, a value, a results digest, a commit of 7 to 40 hex characters and a summary. A check needs a test, passed or failed, a commit and a summary.");
      }
      throw error;
    }
  }

  async finish(caller: ImprovementCaller, args: Record<string, unknown>): Promise<unknown> {
    const improvement = this.own(caller, args);
    const title = this.store.getKanbanCard(improvement.applicationId)?.title ?? improvement.applicationId;
    const name = `Improvement report: ${title} (${improvement.id})`;
    if (improvement.state === "delivered" || improvement.state === "met") return { message: `The improvement ended already as ${improvement.state}.`, ...this.view(improvement) };
    if (FINAL_IMPROVEMENT_STATES.includes(improvement.state)) throw new CatervasError(409, `The improvement is ${improvement.state}, so nothing may be released.`);
    const reason = text(args.not_reached);
    if (reason) {
      const report = this.options.writeReport?.(caller, name, improvementReport(improvement, title, null, `The goal was not reached, so nothing was released. ${reason}`)) ?? null;
      const ended = this.store.changeImprovement(caller.groupId, improvement.id, (current) => ({ ...current, state: "missed", outcome: reason.slice(0, 2000), report, updatedAt: this.now() }));
      return { message: "The improvement ended without a release. Tell the person on the card.", ...this.view(ended) };
    }
    if (this.store.healthState(caller.groupId, improvement.applicationId)?.stoppedAt != null) throw new CatervasError(409, "A person stopped the maintenance of this application, so nothing is released until they resume it.");
    this.budgetStop(caller, improvement);
    const policy = this.store.maintenancePolicy(caller.groupId, improvement.applicationId);
    const run = policy ? maintainedRun(this.store, caller.groupId, policy) : null;
    if (!policy || !run) throw new CatervasError(409, "The application has no approved policy over a delivered run any more, so nothing is released.");
    const proof = improvementProofProblem(improvement, this.checks(improvement));
    if ("problem" in proof) throw new CatervasError(409, proof.problem);
    // The policy is asked again at release, with the revision and enhancement the improvement was planned under.
    const problem = writeProblem(this.store, caller.groupId, { applicationId: improvement.applicationId, releaseId: improvement.release, policyRevision: improvement.policyRevision, scope: improvement.scope! });
    if (problem) throw new CatervasError(409, problem);
    const get = this.options.github?.(caller, run) ?? null;
    if (!get) throw new CatervasError(409, "The workspace has no GitHub sign-in, so Catervas cannot check the pull request.");
    const repository = run.approval!.repository;
    const number = pullRequestNumber(args.pull_request, repository);
    const facts = await pullRequestFacts(get, repository, number);
    if (!facts) throw new CatervasError(409, `GitHub does not show pull request ${number} of ${repository} to the workspace's sign-in.`);
    const commit = proof.commit;
    const refusal =
      facts.base !== run.approval!.branch ? `Pull request ${number} goes into ${facts.base}, but the run was approved for ${run.approval!.branch}.`
      : facts.state === "closed" ? `Pull request ${number} is closed without a merge.`
      : !facts.headSha.startsWith(commit) && !commit.startsWith(facts.headSha) ? `The newest commit of pull request ${number} is ${facts.headSha.slice(0, 12)}, but the improvement was proven at ${commit.slice(0, 12)}. Prove that commit, or push nothing more to the pull request.`
      : facts.checks === "failed" ? `A check of pull request ${number} failed, so the improvement is not released.`
      : facts.checks === "pending" ? `The checks of pull request ${number} still run. Wait for them, then finish the improvement.`
      : null;
    if (refusal) throw new CatervasError(409, refusal);
    // GitHub lists at most 3,000 files of a pull request, 100 on each page.
    const changed: { filename?: string; status?: string }[] = [];
    for (let page = 1; page <= 30; page++) {
      const files = await get(`/repos/${repository}/pulls/${number}/files?per_page=100&page=${page}`);
      if (files.status !== 200 || !Array.isArray(files.body)) throw new CatervasError(409, `GitHub does not show the files of pull request ${number}, so Catervas cannot check that it deletes no test.`);
      changed.push(...(files.body as { filename?: string; status?: string }[]));
      if (files.body.length < 100) break;
    }
    const removed = changed.filter((each) => each.status === "removed" && TEST_FILE.test(each.filename ?? "")).map((each) => each.filename);
    if (removed.length > 0) throw new CatervasError(409, `Pull request ${number} deletes tests (${removed.slice(0, 3).join(", ")}). An improvement never deletes a test.`);
    const where = facts.state === "merged" ? `merged into ${facts.base}` : `open, waiting for a merge into ${facts.base}`;
    const report = this.options.writeReport?.(caller, name, improvementReport({ ...improvement, commit }, title, { number, url: facts.url, where, checks: facts.checks }, null)) ?? null;
    const delivered = this.store.changeImprovement(caller.groupId, improvement.id, (current) =>
      current.state === "delivered"
        ? current
        : { ...current, state: "delivered", pullRequest: number, commit, report, outcome: `${proof.baseline.value} became ${proof.outcome.value} for "${current.target.metric}" over ${proof.outcome.rows} rows, with the same results. Tested pull request ${number}, ${where}. Not deployed.`, updatedAt: this.now() },
    );
    return { message: `Released as tested pull request ${number}. It is not merged or deployed by Catervas. Tell the person on the card.`, ...this.view(delivered) };
  }
}

/** The report of an improvement, for the person. */
export function improvementReport(improvement: Improvement, title: string, pull: { number: number; url: string; where: string; checks: string } | null, ended: string | null): string {
  const { target } = improvement;
  const proof = improvementProofProblem(improvement, []);
  const baseline = baselineOf(improvement);
  const measured = "commit" in proof ? proof : null;
  const lines = [
    `The maintenance policy of "${title}" sets the target "${target.metric}": from ${target.baseline} to ${target.direction === "down" ? "at most" : "at least"} ${target.goal}. This is the improvement under the allowed enhancement "${improvement.scope ?? "none"}", on release ${improvement.release.slice(0, 12)}.`,
    "",
    "## Result",
    "",
    ended ??
      [
        `- Measured at the release: ${baseline?.value} for "${baseline?.workload}" over ${baseline?.rows} rows. At commit ${improvement.commit!.slice(0, 12)}: ${measured?.outcome.value}, over the same rows, with the same results (${baseline?.results.slice(0, 24)}).`,
        `- Pull request ${pull!.number} (${pull!.url}) is ${pull!.where}. Its checks: ${pull!.checks === "none" ? "the repository has none on this commit" : "passed"}.`,
        "- It is not deployed: a merge is not a deployment.",
      ].join("\n"),
    "",
    "## Proof",
    "",
    ...improvement.evidence.map((each) =>
      each.kind === "measurement"
        ? `- Attempt ${each.attempt}, measured ${each.value} for "${each.workload}" over ${each.rows} rows at ${each.commit.slice(0, 12)}, results ${each.results.slice(0, 24)}: ${each.summary.slice(0, 200)}`
        : `- Attempt ${each.attempt}, check "${each.test}" ${each.result} at ${each.commit.slice(0, 12)}: ${each.summary.slice(0, 200)}`,
    ),
  ];
  return lines.join("\n");
}

/**
 * Bring an application's improvements up to date with its approved policy, as after an approval, a Resume or a
 * start of Catervas: one improvement for each target of the policy's revision, each with a card given to the agent of
 * the run that built the application (or the workspace's first agent when that one is gone). An improvement of an
 * older revision that has not ended stops, because the policy it was planned under is gone. Nothing happens when the
 * policy allows no enhancement, gives no release rights, or maintenance is stopped. Says the cards it made.
 */
export function syncImprovements(
  store: ImprovementStore,
  kanban: { addCard(groupId: string, input: { title: string; description: string; assignee: string; labels: string[] }, by: string | null): { id: string } },
  groupId: string,
  applicationId: string,
  members: readonly string[],
  now: number = Date.now(),
): string[] {
  const made: string[] = [];
  try {
    const policy = store.maintenancePolicy(groupId, applicationId);
    if (!policy) return made;
    for (const old of store.improvements(groupId, applicationId, 500)) {
      if (old.policyRevision !== policy.revision && !FINAL_IMPROVEMENT_STATES.includes(old.state)) {
        store.changeImprovement(groupId, old.id, (current) => ({ ...current, state: "stopped", outcome: `The policy changed to revision ${policy.revision}, so this improvement stopped. Nothing was released.`, updatedAt: now }));
      }
    }
    const run = improvable(store, groupId, policy);
    if (!run) return made;
    const builder = store.listKanbanEpics([applicationId]).get(applicationId)?.agentId ?? null;
    const agentId = builder !== null && members.includes(builder) ? builder : (members[0] ?? null);
    if (!agentId) return made;
    const title = store.getKanbanCard(applicationId)?.title ?? applicationId;
    const earlier = store.improvements(groupId, applicationId, 500);
    for (const target of policy.targets) {
      // A target that an earlier revision already delivered or met on this release, with the same metric and goal,
      // gets no second card: a change of the schedule, for example, does not start the same improvement again.
      const done = earlier.some(
        (each) =>
          each.policyRevision !== policy.revision &&
          (each.state === "delivered" || each.state === "met") &&
          each.target.id === target.id &&
          each.target.metric === target.metric &&
          each.target.goal === target.goal &&
          each.target.direction === target.direction &&
          sameRelease(each.release, policy.releaseId),
      );
      if (done) continue;
      const { improvement } = store.addImprovement(groupId, {
        version: FACTORY_SCHEMA_VERSION,
        id: `imp_${now.toString(36)}${randomBytes(4).toString("hex")}`,
        workspaceId: groupId,
        applicationId,
        target,
        release: policy.releaseId,
        policyRevision: policy.revision,
        scope: null,
        agentId,
        cardId: null,
        state: "waiting",
        attempt: 1,
        attemptLimit: run.approval!.repairLimit,
        evidence: [],
        spentAtStartUsd: null,
        pullRequest: null,
        commit: null,
        outcome: null,
        report: null,
        createdAt: now,
        updatedAt: now,
      });
      if (improvement.cardId !== null || FINAL_IMPROVEMENT_STATES.includes(improvement.state)) continue;
      const card = kanban.addCard(
        groupId,
        {
          title: `Improve "${title}": ${target.metric}`.slice(0, 200),
          description: [
            `The maintenance policy of "${title}" (revision ${policy.revision}) sets a measurable target: "${target.metric}", from ${target.baseline} to ${target.direction === "down" ? "at most" : "at least"} ${target.goal}. Improvement ${improvement.id}, on release ${policy.releaseId.slice(0, 12)}.`,
            "",
            `Allowed enhancements: ${policy.allowedEnhancements.map((each) => `"${each}"`).join(", ")}. Release rights: ${policy.releaseRights}.`,
            "",
            `Start with start_improvement (improvement ${improvement.id}, one allowed enhancement). Measure a controlled workload at the release in a clean copy, change the code, measure the same workload over the same rows at your commit with the same results, run every check, record each result with record_improvement_evidence, and end with finish_improvement. If no allowed enhancement suits it, do not change the code: comment on this card with what you propose.`,
          ].join("\n"),
          assignee: agentId,
          labels: ["Improvement"],
        },
        "Catervas",
      );
      store.changeImprovement(groupId, improvement.id, (current) => ({ ...current, cardId: card.id }));
      made.push(card.id);
    }
  } catch (error) {
    console.error(`The improvements of ${applicationId} could not be brought up to date: ${(error as Error).message}`);
  }
  return made;
}

/** Bring every policy's improvements up to date, as when Catervas starts. */
export function syncAllImprovements(
  store: ImprovementStore & { allMaintenancePolicies(): { groupId: string; policy: MaintenancePolicy }[] },
  kanban: Parameters<typeof syncImprovements>[1],
  members: (groupId: string) => string[],
  now: number = Date.now(),
): void {
  for (const { groupId, policy } of store.allMaintenancePolicies()) syncImprovements(store, kanban, groupId, policy.applicationId, members(groupId), now);
}
