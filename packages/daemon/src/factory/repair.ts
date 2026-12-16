/**
 * Repairing a deployed regression (MVP epic, card kcard_488bb74605). When a health check opens an incident of a
 * maintained application, Catervas gives a card to the agent of the run that built it. That agent starts one repair
 * of the incident with start_repair, under one fix the policy allows. It reproduces the fault in a clean copy at the
 * release the policy names, writes a regression test that fails there, fixes the code, and records each result with
 * record_repair_evidence. finish_repair releases the fix only as a tested pull request: Catervas checks the proof by
 * commit, asks the policy again, and asks GitHub about the pull request the same way a run's delivery does. A fault
 * that was not reproduced, a change outside the policy, a stopped maintenance, a used budget or a fourth attempt
 * never leads to a release. Each delivered repair's regression test becomes a check every later repair must pass.
 *
 * Catervas does not merge, deploy or close the incident here. A merge is not a deployment, and the incident closes
 * only when a check of the deployed application passes (card kcard_37a2fcc3ec).
 *
 * Both hosts use these with their own store, board and GitHub sign-in.
 */
import { randomBytes } from "node:crypto";
import {
  addRepairEvidence,
  currentRelease,
  FACTORY_SCHEMA_VERSION,
  maintainedReleases,
  rolloutHold,
  FINAL_REPAIR_STATES,
  repairProofProblem,
  RepairError,
  sameRelease,
  type Deployment,
  type FactoryRun,
  type Incident,
  type MaintenancePolicy,
  type Repair,
} from "@catervas/core";
import { CatervasError } from "../errors.js";
import type { McpTool } from "../mcp-server.js";
import { pullRequestFacts, pullRequestNumber, type GitHubGet } from "./deliver.js";
import { checkMaintenanceWrite } from "./maintenance.js";
import type { HealthState, KanbanEpicRecord } from "../store-workspace.js";

/** The parts of a workspace's store that repairs use. Daemon and Cloud both give them. */
export interface RepairStore {
  factoryRuns(groupId: string, applicationId?: string): FactoryRun[];
  maintenancePolicy(groupId: string, applicationId: string): MaintenancePolicy | null;
  healthState(groupId: string, applicationId: string): HealthState | null;
  incident(groupId: string, incidentId: string): Incident | null;
  addRepair(groupId: string, repair: Repair): { repair: Repair; added: boolean };
  repair(groupId: string, repairId: string): Repair | null;
  repairOfIncident(groupId: string, incidentId: string): Repair | null;
  repairs(groupId: string, applicationId: string, limit?: number): Repair[];
  changeRepair(groupId: string, repairId: string, change: (repair: Repair) => Repair): Repair;
  listKanbanEpics(cardIds: string[]): Map<string, KanbanEpicRecord>;
  getKanbanCard(id: string): { groupId: string; title: string } | undefined;
  /** The application's rollouts (deployment.ts, card kcard_37a2fcc3ec), where the host keeps them. */
  deployments?(groupId: string, applicationId: string, limit?: number): Deployment[];
}

/**
 * The release an incident is repaired at: the release it saw when that is the policy's or a verified rollout's, and
 * the one that runs by the record when the check got no release (card kcard_37a2fcc3ec). Any other release is kept,
 * and the policy then refuses it.
 */
function repairRelease(store: Pick<RepairStore, "deployments">, groupId: string, policy: MaintenancePolicy, incident: Incident): string {
  const deployments = store.deployments?.(groupId, policy.applicationId, 200) ?? [];
  if (incident.release === "unknown") return currentRelease(policy, deployments);
  return maintainedReleases(policy, deployments).find((each) => sameRelease(each, incident.release)) ?? incident.release;
}

const RUN_REPAIR = { type: "string", description: "The repair's id, from start_repair." };

export const REPAIR_TOOLS: readonly McpTool[] = [
  {
    name: "start_repair",
    description:
      "Start the repair of one open incident of a maintained application, under one fix its maintenance policy allows. Catervas gives you a card when a health check opens an incident; its id and the allowed fixes are on the card. Starting the same incident again gives the same repair and how it stands. The answer says the release to reproduce at, the checks to pass (the approved tests, every journey of the policy, plain-word journeys too, and the regression tests of earlier repairs) and how many attempts are left. Work in a clean copy of the repository, never on the deployed application. It is refused when the policy does not allow the fix, gives no release rights, names another release, or the person stopped the health checks.",
    inputSchema: {
      type: "object",
      properties: {
        incident: { type: "string", description: "The incident's id." },
        fix: { type: "string", description: "The allowed fix of the policy that this repair makes, word for word." },
      },
      required: ["incident", "fix"],
    },
  },
  {
    name: "record_repair_evidence",
    description:
      "Save one result of a repair. kind reproduction: the incident's fault, run in a clean copy at the release start_repair named; failed means the fault showed. kind regression: the new test that catches the fault; give its file with the first result. It must fail at the release, then pass at your fix commit. kind check: one of the checks start_repair listed, at your fix commit. A failed result at any commit but the release ends the attempt, and the last attempt ends the repair as failed. Results from other commits or an earlier attempt never count. Never write a secret in the summary.",
    inputSchema: {
      type: "object",
      properties: {
        repair: RUN_REPAIR,
        kind: { type: "string", enum: ["reproduction", "regression", "check"] },
        test: { type: "string", description: "The test command or journey that ran, word for word." },
        file: { type: "string", description: "For the first regression result: the path of the test file in the repository." },
        result: { type: "string", enum: ["passed", "failed"] },
        commit: { type: "string", description: "The commit it ran at, 7 to 40 hex characters." },
        summary: { type: "string", description: "What ran and what happened, up to 1,000 characters." },
      },
      required: ["repair", "kind", "test", "result", "commit", "summary"],
    },
  },
  {
    name: "finish_repair",
    description:
      "End a repair. With pull_request: release the fix as a tested pull request. Catervas checks that the fault was reproduced, the regression test failed at the release and passes at the fix commit with every check, the policy still allows the fix, the pull request's newest commit is the fix commit, it goes into the approved branch, it holds the regression test file, deletes no test, and no GitHub check failed or still runs. Then it writes a report page. It never merges or deploys. With not_reproduced: end a repair whose fault you could not show at the release, after at least one passed reproduction; nothing is released.",
    inputSchema: {
      type: "object",
      properties: {
        repair: RUN_REPAIR,
        pull_request: { type: "string", description: "The pull request's link or number." },
        not_reproduced: { type: "string", description: "Why the fault did not show, instead of a pull request." },
      },
      required: ["repair"],
    },
  },
];

export const REPAIR_TOOL_NAMES: ReadonlySet<string> = new Set(REPAIR_TOOLS.map((tool) => tool.name));

export const SECRET = /\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,})/;
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
/** A path that holds tests: a test folder, or a file named as a test. */
export const TEST_FILE = /(^|\/)(tests?|__tests__|spec|e2e)\/|\.(test|spec)\.[a-z0-9]+$/i;

/** The run a policy maintains, while it is still delivered. */
export function maintainedRun(store: Pick<RepairStore, "factoryRuns">, groupId: string, policy: MaintenancePolicy): FactoryRun | null {
  const run = store.factoryRuns(groupId, policy.applicationId).find((each) => each.id === policy.runId);
  return run && run.state === "delivered" && run.approval ? run : null;
}

/**
 * The checks every repair of an application must pass at its fix commit: the tests the run was approved with, every
 * journey of the policy (plain words too, which the scheduled check cannot try), and the regression test of each
 * repair delivered before, which keeps every repaired fault tested from then on.
 */
export function requiredChecks(store: Pick<RepairStore, "repairs">, groupId: string, policy: MaintenancePolicy, run: FactoryRun, except?: string): string[] {
  const list: string[] = [];
  const add = (test: string) => {
    if (!list.some((each) => each.trim().toLowerCase() === test.trim().toLowerCase())) list.push(test);
  };
  for (const test of run.approval?.tests ?? []) add(test);
  for (const journey of policy.journeys) add(journey);
  for (const test of permanentRegressionTests(store, groupId, policy.applicationId, except)) add(test);
  return list;
}

/** The regression tests of an application's delivered repairs, oldest first. */
export function permanentRegressionTests(store: Pick<RepairStore, "repairs">, groupId: string, applicationId: string, except?: string): string[] {
  return store
    .repairs(groupId, applicationId, 500)
    .filter((each) => each.state === "delivered" && each.regression && each.id !== except)
    .reverse()
    .map((each) => each.regression!.test);
}

/** Whether the agent's spending since the repair began reached the policy's budget. Null when it cannot be measured. */
function budgetUsed(policy: MaintenancePolicy, repair: Pick<Repair, "spentAtStartUsd">, spent: number | null): boolean | null {
  if (policy.budgetCents === null || repair.spentAtStartUsd === null || spent === null) return null;
  return Math.round((spent - repair.spentAtStartUsd) * 100) >= policy.budgetCents;
}

/**
 * Why maintenance may not write for this repair now, or null: the policy (scope, release, revision, rights, run still
 * delivered) through checkMaintenanceWrite, and a person's Stop of the application's health checks.
 */
function writeProblem(store: RepairStore, groupId: string, write: { applicationId: string; releaseId: string; policyRevision: number; scope: string }): string | null {
  const policy = store.maintenancePolicy(groupId, write.applicationId);
  try {
    checkMaintenanceWrite(store, groupId, {
      applicationId: write.applicationId,
      environment: policy?.environment ?? "",
      releaseId: write.releaseId,
      policyRevision: write.policyRevision,
      change: { kind: "fix", scope: write.scope },
      operation: "pull-request",
    });
  } catch (error) {
    return (error as Error).message;
  }
  if (store.healthState(groupId, write.applicationId)?.stoppedAt != null) return "A person stopped the maintenance of this application, so nothing is written until they resume it.";
  return null;
}

export interface RepairCaller {
  groupId: string;
  agentId: string;
}

export interface RepairOptions {
  now?: () => number;
  /** What an agent has spent so far, in US dollars, where the host measures it. */
  spent?: (groupId: string, agentId: string) => number | null;
  /** The GitHub sign-in a repair's pull request is checked with, or null when there is none. */
  github?: (caller: RepairCaller, run: FactoryRun) => GitHubGet | null;
  /** Make or replace the report page of that name, and give its id. */
  writeReport?: (caller: RepairCaller, name: string, markdown: string) => string;
}

export class RepairTools {
  private readonly now: () => number;

  constructor(
    private readonly store: RepairStore,
    private readonly options: RepairOptions = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  call(caller: RepairCaller, name: string, args: Record<string, unknown>): unknown {
    if (name === "start_repair") return this.start(caller, args);
    if (name === "record_repair_evidence") return this.record(caller, args);
    if (name === "finish_repair") return this.finish(caller, args);
    throw new CatervasError(404, `There is no tool ${name}.`);
  }

  /** How a repair stands, for the agent: what to do next. */
  private view(repair: Repair): Record<string, unknown> {
    const policy = this.store.maintenancePolicy(repair.workspaceId, repair.applicationId);
    const run = policy ? maintainedRun(this.store, repair.workspaceId, policy) : null;
    const checks = policy && run ? requiredChecks(this.store, repair.workspaceId, policy, run, repair.id) : [];
    const proof = repairProofProblem(repair, checks);
    return {
      repair: repair.id,
      state: repair.state,
      incident: { id: repair.incidentId, symptom: repair.symptom },
      fix: repair.scope,
      reproduceAt: repair.release,
      repository: run?.approval?.repository ?? null,
      targetBranch: run?.approval?.branch ?? null,
      checks,
      regression: repair.regression,
      attempt: `${repair.attempt} of ${repair.attemptLimit}`,
      ...(FINAL_REPAIR_STATES.includes(repair.state) ? { outcome: repair.outcome, pullRequest: repair.pullRequest, report: repair.report } : { next: "problem" in proof ? proof.problem : `Proven at ${proof.fixCommit.slice(0, 12)}. Push it as a pull request into ${run?.approval?.branch}, wait for its checks, then finish_repair.` }),
    };
  }

  private own(caller: RepairCaller, args: Record<string, unknown>): Repair {
    const repair = this.store.repair(caller.groupId, text(args.repair));
    if (!repair) throw new CatervasError(404, "There is no such repair in this workspace.");
    if (repair.agentId !== caller.agentId) throw new CatervasError(403, "This repair is the work of another agent.");
    return repair;
  }

  start(caller: RepairCaller, args: Record<string, unknown>): unknown {
    const { groupId } = caller;
    const incident = this.store.incident(groupId, text(args.incident));
    if (!incident) throw new CatervasError(404, "There is no such incident in this workspace.");
    // One repair for each incident: starting it again, such as after a duplicate alert, gives the same repair.
    const kept = this.store.repairOfIncident(groupId, incident.id);
    if (kept) return { message: kept.agentId === caller.agentId ? "This incident already has its repair." : "Another agent repairs this incident.", ...this.view(kept) };
    if (incident.state !== "open") throw new CatervasError(409, "This incident recovered already, so there is nothing to repair.");
    const policy = this.store.maintenancePolicy(groupId, incident.applicationId);
    if (!policy) throw new CatervasError(403, "This application has no approved maintenance policy, so maintenance may not write anything.");
    const run = maintainedRun(this.store, groupId, policy);
    if (!run) throw new CatervasError(409, "The run this policy maintains is no longer delivered, so maintenance may not write anything.");
    // The fault is reproduced at the release the policy names. A check that got no answer names no release, so it
    // counts as that release; a check that saw another release is refused by the policy.
    const release = repairRelease(this.store, groupId, policy, incident);
    const scope = text(args.fix);
    const allowed = policy.allowedFixes.find((each) => each.trim().toLowerCase() === scope.toLowerCase());
    const problem = writeProblem(this.store, groupId, { applicationId: incident.applicationId, releaseId: release, policyRevision: policy.revision, scope });
    if (problem || !allowed) throw new CatervasError(409, problem ?? "That fix is not allowed by the policy.");
    const limit = run.approval!.repairLimit;
    if (limit < 1) throw new CatervasError(409, "The run was approved with no automatic repairs, so report the incident to the person instead.");
    const spent = this.options.spent?.(groupId, caller.agentId) ?? null;
    if (policy.budgetCents === 0) throw new CatervasError(409, "The policy's budget is 0, so no repair may spend anything.");
    const now = this.now();
    const fresh: Repair = {
      version: FACTORY_SCHEMA_VERSION,
      id: `rep_${now.toString(36)}${randomBytes(4).toString("hex")}`,
      workspaceId: groupId,
      applicationId: incident.applicationId,
      incidentId: incident.id,
      symptom: incident.symptom,
      release,
      policyRevision: policy.revision,
      scope: allowed,
      agentId: caller.agentId,
      state: "reproducing",
      attempt: 1,
      attemptLimit: limit,
      regression: null,
      evidence: [],
      spentAtStartUsd: spent,
      pullRequest: null,
      fixCommit: null,
      outcome: null,
      report: null,
      createdAt: now,
      updatedAt: now,
    };
    const { repair, added } = this.store.addRepair(groupId, fresh);
    return { message: added ? "Repair started. Reproduce the fault first." : "This incident already has its repair.", ...this.view(repair) };
  }

  /** Stop a repair whose budget is used, and say why; otherwise nothing. */
  private budgetStop(caller: RepairCaller, repair: Repair): void {
    const policy = this.store.maintenancePolicy(caller.groupId, repair.applicationId);
    if (!policy || budgetUsed(policy, repair, this.options.spent?.(caller.groupId, caller.agentId) ?? null) !== true) return;
    this.store.changeRepair(caller.groupId, repair.id, (current) => ({ ...current, state: "stopped", outcome: "The policy's budget was used, so the repair stopped. Nothing was released.", updatedAt: this.now() }));
    throw new CatervasError(409, "The policy's budget was used, so the repair stopped. Nothing was released. Tell the person.");
  }

  record(caller: RepairCaller, args: Record<string, unknown>): unknown {
    const repair = this.own(caller, args);
    const summary = text(args.summary);
    if (SECRET.test(summary)) throw new CatervasError(400, "The summary holds what looks like a key. Write what happened without it.");
    if (FINAL_REPAIR_STATES.includes(repair.state)) throw new CatervasError(409, `The repair is ${repair.state}, so it takes no more results.`);
    if (this.store.healthState(caller.groupId, repair.applicationId)?.stoppedAt != null) throw new CatervasError(409, "A person stopped the maintenance of this application, so the repair waits until they resume it.");
    this.budgetStop(caller, repair);
    const policy = this.store.maintenancePolicy(caller.groupId, repair.applicationId);
    const run = policy ? maintainedRun(this.store, caller.groupId, policy) : null;
    if (!policy || !run) throw new CatervasError(409, "The application has no approved policy over a delivered run any more, so the repair cannot go on.");
    const kind = text(args.kind);
    const test = text(args.test);
    const file = text(args.file);
    try {
      const saved = this.store.changeRepair(caller.groupId, repair.id, (current) => {
        let next = current;
        if (kind === "regression" && !current.regression) {
          if (!file || file.length > 300 || file.startsWith("/") || file.includes("..")) throw new RepairError("Give the path of the regression test's file in the repository with its first result.");
          next = { ...next, regression: { test, file } };
        }
        return addRepairEvidence(next, { kind: kind as never, test, result: args.result as never, commit: text(args.commit), summary }, requiredChecks(this.store, caller.groupId, policy, run, repair.id), this.now());
      });
      const ended = saved.state === "failed" ? " The repair used its last attempt and failed. Nothing is released. Tell the person." : saved.attempt > repair.attempt ? ` That failure ended attempt ${repair.attempt}. Attempt ${saved.attempt} of ${saved.attemptLimit} starts from a new fix commit.` : "";
      return { message: `Result saved.${ended}`, ...this.view(saved) };
    } catch (error) {
      if (error instanceof RepairError) throw new CatervasError(409, error.message);
      if ((error as Error).name === "ZodError") throw new CatervasError(400, "The result is not complete: it needs a kind, a test, passed or failed, a commit of 7 to 40 hex characters and a summary of up to 1,000 characters.");
      throw error;
    }
  }

  async finish(caller: RepairCaller, args: Record<string, unknown>): Promise<unknown> {
    const repair = this.own(caller, args);
    const title = this.store.getKanbanCard(repair.applicationId)?.title ?? repair.applicationId;
    const reason = text(args.not_reproduced);
    if (repair.state === "delivered" || repair.state === "unreproduced") return { message: `The repair ended already as ${repair.state}.`, ...this.view(repair) };
    if (FINAL_REPAIR_STATES.includes(repair.state)) throw new CatervasError(409, `The repair is ${repair.state}, so nothing may be released.`);
    if (reason) {
      if (repair.state !== "reproducing") throw new CatervasError(409, "The fault was reproduced, so the repair cannot end as not reproduced.");
      if (!repair.evidence.some((each) => each.kind === "reproduction" && each.result === "passed")) {
        throw new CatervasError(409, "Try to reproduce the fault at the release first, and record what you ran as a passed reproduction.");
      }
      const report = this.options.writeReport?.(caller, `Repair report: ${title} (${repair.id})`, repairReport(repair, title, null, `The fault was not reproduced at release ${repair.release.slice(0, 12)}, so nothing was released. ${reason}`)) ?? null;
      const ended = this.store.changeRepair(caller.groupId, repair.id, (current) => ({ ...current, state: "unreproduced", outcome: reason.slice(0, 2000), report, updatedAt: this.now() }));
      return { message: "The repair ended as not reproduced. Nothing was released. Tell the person on the card.", ...this.view(ended) };
    }
    if (this.store.healthState(caller.groupId, repair.applicationId)?.stoppedAt != null) throw new CatervasError(409, "A person stopped the maintenance of this application, so nothing is released until they resume it.");
    this.budgetStop(caller, repair);
    const policy = this.store.maintenancePolicy(caller.groupId, repair.applicationId);
    const run = policy ? maintainedRun(this.store, caller.groupId, policy) : null;
    if (!policy || !run) throw new CatervasError(409, "The application has no approved policy over a delivered run any more, so nothing is released.");
    const proof = repairProofProblem(repair, requiredChecks(this.store, caller.groupId, policy, run, repair.id));
    if ("problem" in proof) throw new CatervasError(409, proof.problem);
    // The policy is asked again at release, with the revision the repair was planned under.
    const problem = writeProblem(this.store, caller.groupId, { applicationId: repair.applicationId, releaseId: repair.release, policyRevision: repair.policyRevision, scope: repair.scope });
    if (problem) throw new CatervasError(409, problem);
    const get = this.options.github?.(caller, run) ?? null;
    if (!get) throw new CatervasError(409, "The workspace has no GitHub sign-in, so Catervas cannot check the pull request.");
    const repository = run.approval!.repository;
    const number = pullRequestNumber(args.pull_request, repository);
    const facts = await pullRequestFacts(get, repository, number);
    if (!facts) throw new CatervasError(409, `GitHub does not show pull request ${number} of ${repository} to the workspace's sign-in.`);
    const fix = proof.fixCommit;
    const refusal =
      facts.base !== run.approval!.branch ? `Pull request ${number} goes into ${facts.base}, but the run was approved for ${run.approval!.branch}.`
      : facts.state === "closed" ? `Pull request ${number} is closed without a merge.`
      : !facts.headSha.startsWith(fix) && !fix.startsWith(facts.headSha) ? `The newest commit of pull request ${number} is ${facts.headSha.slice(0, 12)}, but the repair was proven at ${fix.slice(0, 12)}. Prove that commit, or push nothing more to the pull request.`
      : facts.checks === "failed" ? `A check of pull request ${number} failed, so the repair is not released.`
      : facts.checks === "pending" ? `The checks of pull request ${number} still run. Wait for them, then finish the repair.`
      : null;
    if (refusal) throw new CatervasError(409, refusal);
    // GitHub lists at most 3,000 files of a pull request, 100 on each page.
    const changed: { filename?: string; status?: string }[] = [];
    for (let page = 1; page <= 30; page++) {
      const files = await get(`/repos/${repository}/pulls/${number}/files?per_page=100&page=${page}`);
      if (files.status !== 200 || !Array.isArray(files.body)) throw new CatervasError(409, `GitHub does not show the files of pull request ${number}, so Catervas cannot check that the regression test is in it.`);
      changed.push(...(files.body as { filename?: string; status?: string }[]));
      if (files.body.length < 100) break;
    }
    const removed = changed.filter((each) => each.status === "removed" && TEST_FILE.test(each.filename ?? "")).map((each) => each.filename);
    if (removed.length > 0) throw new CatervasError(409, `Pull request ${number} deletes tests (${removed.slice(0, 3).join(", ")}). A repair never deletes a test.`);
    if (!changed.some((each) => each.filename === repair.regression!.file && each.status !== "removed")) {
      throw new CatervasError(409, `Pull request ${number} does not hold the regression test file ${repair.regression!.file}. The test stays in the repository from now on.`);
    }
    const where = facts.state === "merged" ? `merged into ${facts.base}` : `open, waiting for a merge into ${facts.base}`;
    const report =
      this.options.writeReport?.(caller, `Repair report: ${title} (${repair.id})`, repairReport({ ...repair, fixCommit: fix }, title, { number, url: facts.url, where, checks: facts.checks }, null)) ?? null;
    const delivered = this.store.changeRepair(caller.groupId, repair.id, (current) =>
      current.state === "delivered" ? current : { ...current, state: "delivered", pullRequest: number, fixCommit: fix, report, outcome: `Tested pull request ${number}, ${where}. Not deployed.`, updatedAt: this.now() },
    );
    return { message: `Released as tested pull request ${number}. It is not merged or deployed by Catervas, and the incident stays open until a check of the deployed fix passes. Tell the person on the card.`, ...this.view(delivered) };
  }
}

/** The report of a repair, for the person. */
export function repairReport(repair: Repair, title: string, pull: { number: number; url: string; where: string; checks: string } | null, ended: string | null): string {
  const lines = [
    `A health check of "${title}" found "${repair.symptom}" on release ${repair.release.slice(0, 12)}. This is the repair, under the allowed fix "${repair.scope}".`,
    "",
    "## Result",
    "",
    ended ?? `- Pull request ${pull!.number} (${pull!.url}) is ${pull!.where}. Its checks: ${pull!.checks === "none" ? "the repository has none on this commit" : "passed"}.\n- The fix is at commit ${repair.fixCommit!.slice(0, 12)}. It is not deployed: a merge is not a deployment.`,
    "",
    "## Proof",
    "",
    ...repair.evidence.map((each) => `- Attempt ${each.attempt}, ${each.kind} "${each.test}" ${each.result} at ${each.commit.slice(0, 12)}: ${each.summary.slice(0, 200)}`),
    ...(repair.regression ? ["", `The regression test "${repair.regression.test}" (${repair.regression.file}) stays, and every later repair of this application must pass it.`] : []),
  ];
  return lines.join("\n");
}

/**
 * When a health check opens an incident, give a card to the agent of the run that built the application, so that the
 * repair starts with no person. Only when the policy allows fixes and release rights, the maintenance is not stopped
 * and the incident is on the release the policy names. Says the card to make, or null with nothing to do.
 */
export function repairCardFor(store: RepairStore, groupId: string, incident: Incident, members: readonly string[]): { agentId: string; title: string; description: string } | null {
  const policy = store.maintenancePolicy(groupId, incident.applicationId);
  if (!policy || policy.allowedFixes.length === 0 || policy.releaseRights === "none") return null;
  if (store.healthState(groupId, incident.applicationId)?.stoppedAt != null) return null;
  const run = maintainedRun(store, groupId, policy);
  if (!run || run.approval!.repairLimit < 1) return null;
  const deployments = store.deployments?.(groupId, incident.applicationId, 200) ?? [];
  // A failed rollout holds maintenance (card kcard_37a2fcc3ec): only its recovery may write, so no repair starts.
  if (rolloutHold(deployments)) return null;
  const release = repairRelease(store, groupId, policy, incident);
  if (!maintainedReleases(policy, deployments).some((each) => sameRelease(each, release))) return null;
  if (store.repairOfIncident(groupId, incident.id)) return null;
  // One repair for each fault: a fault that comes and goes opens a new incident each time, but on the same release
  // with the same symptom it already has its repair, whatever that repair's end.
  if (store.repairs(groupId, incident.applicationId, 500).some((each) => each.symptom === incident.symptom && sameRelease(each.release, release))) return null;
  // The agent of the run that built the application, or the workspace's first agent when that one is gone.
  const builder = store.listKanbanEpics([incident.applicationId]).get(incident.applicationId)?.agentId ?? null;
  const agentId = builder !== null && members.includes(builder) ? builder : (members[0] ?? null);
  if (!agentId) return null;
  const title = store.getKanbanCard(incident.applicationId)?.title ?? incident.applicationId;
  return {
    agentId,
    title: `Repair "${title}": ${incident.symptom}`.slice(0, 200),
    description: [
      `A health check of "${title}" opened incident ${incident.id}: ${incident.symptom}, on release ${release.slice(0, 12)}.`,
      "",
      incident.summary.slice(0, 600),
      "",
      `Allowed fixes: ${policy.allowedFixes.map((each) => `"${each}"`).join(", ")}. Release rights: ${policy.releaseRights}.`,
      "",
      `Start with start_repair (incident ${incident.id}, one allowed fix). Reproduce the fault in a clean copy, add a regression test, fix it, record each result with record_repair_evidence, and end with finish_repair. If no allowed fix suits it, do not change the code: comment on this card with what you propose.`,
    ].join("\n"),
  };
}

/** Make the repair card of a new incident on the workspace's board, given to its agent. Says the card's id, or null. */
export function giveRepairCard(
  store: RepairStore,
  kanban: { addCard(groupId: string, input: { title: string; description: string; assignee: string; labels: string[] }, by: string | null): { id: string } },
  groupId: string,
  incident: Incident,
  members: readonly string[],
): string | null {
  try {
    const card = repairCardFor(store, groupId, incident, members);
    return card ? kanban.addCard(groupId, { title: card.title, description: card.description, assignee: card.agentId, labels: ["Repair"] }, "Catervas").id : null;
  } catch (error) {
    console.error(`The repair card of incident ${incident.id} could not be made: ${(error as Error).message}`);
    return null;
  }
}
