/**
 * Delivering a verified software factory run (MVP epic, card kcard_bbc1c3f50d). The agent names the pull request
 * that holds the proven work; Catervas asks GitHub about it and delivers only when its newest commit is the runnable
 * revision the final check proved, it goes into the approved branch, and no required check failed or still runs.
 * Then Catervas writes one report page with how to launch the application, the proof of each requirement and what is
 * left, and the run is delivered. A merge is not a deployment: the report says open or merged, and never deployed
 * without passed evidence of a deployment. Delivering again after a failure in the middle gives the same report.
 */
import { deliverRun, recordOperation, type FactoryRun } from "@catervas/core";
import { CatervasError } from "../errors.js";
import { EPIC_FINAL_CHECK } from "../kanban.js";
import { runnableRevision } from "./verify.js";

/** A call to GitHub's API with the workspace's own sign-in: the HTTP status and the answer, or null when unreachable. */
export type GitHubGet = (route: string) => Promise<{ status: number | null; body: any }>;

export interface PullRequestFacts {
  number: number;
  url: string;
  state: "open" | "merged" | "closed";
  base: string;
  headSha: string;
  /** The checks of the newest commit: all passed, one failed, some still running, or none at all. */
  checks: "passed" | "failed" | "pending" | "none";
}

/** What GitHub says about one pull request of the repository, or null when it cannot be read. */
export async function pullRequestFacts(get: GitHubGet, repository: string, number: number): Promise<PullRequestFacts | null> {
  const pull = await get(`/repos/${repository}/pulls/${number}`);
  if (pull.status !== 200 || !pull.body || typeof pull.body.head?.sha !== "string") return null;
  const sha = pull.body.head.sha as string;
  const state = pull.body.merged === true || pull.body.merged_at ? "merged" : pull.body.state === "closed" ? "closed" : "open";
  const runs = await get(`/repos/${repository}/commits/${sha}/check-runs?per_page=100`);
  const statuses = await get(`/repos/${repository}/commits/${sha}/status`);
  const results: string[] = [];
  for (const run of (runs.status === 200 && Array.isArray(runs.body?.check_runs) ? runs.body.check_runs : []) as { status?: string; conclusion?: string | null }[]) {
    if (run.status !== "completed") results.push("pending");
    else results.push(["success", "neutral", "skipped"].includes(run.conclusion ?? "") ? "passed" : "failed");
  }
  for (const status of (statuses.status === 200 && Array.isArray(statuses.body?.statuses) ? statuses.body.statuses : []) as { state?: string }[]) {
    results.push(status.state === "success" ? "passed" : status.state === "pending" ? "pending" : "failed");
  }
  const checks = results.includes("failed") ? "failed" : results.includes("pending") ? "pending" : results.length > 0 ? "passed" : "none";
  return { number, url: String(pull.body.html_url ?? ""), state, base: String(pull.body.base?.ref ?? ""), headSha: sha, checks };
}

/** The pull request's number from a link or a plain number. */
export function pullRequestNumber(value: unknown, repository: string): number {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  const link = text.match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/);
  if (link && link[1]!.toLowerCase() !== repository.toLowerCase()) throw new CatervasError(400, `That pull request is in ${link[1]}, but the run was approved for ${repository}.`);
  const number = Number(link ? link[2] : text.replace(/^#/, ""));
  if (!Number.isInteger(number) || number <= 0) throw new CatervasError(400, "Name the pull request by its link or its number.");
  return number;
}

export interface DeliveryInput {
  pullRequest: unknown;
  launch: string;
  limitations: string;
}

/** Why a run cannot be delivered with this pull request, or null. */
export function deliveryProblem(run: FactoryRun, facts: PullRequestFacts, revision: string): string | null {
  if (facts.base !== run.approval!.branch) return `Pull request ${facts.number} goes into ${facts.base}, but the run was approved for ${run.approval!.branch}.`;
  if (facts.state === "closed") return `Pull request ${facts.number} is closed without a merge.`;
  if (!facts.headSha.startsWith(revision) && !revision.startsWith(facts.headSha)) {
    return `The newest commit of pull request ${facts.number} is ${facts.headSha.slice(0, 12)}, but the whole product was proven at ${revision.slice(0, 12)}. Prove that commit with the final check again, or push nothing more to the pull request.`;
  }
  if (facts.checks === "failed") return `A required check of pull request ${facts.number} failed. Repair it within the run's limits; it cannot be delivered or merged like this.`;
  if (facts.checks === "pending") return `The checks of pull request ${facts.number} still run. Wait for them, then deliver.`;
  return null;
}

/** The report of a delivered run, for the person: launch, proof of each requirement, what is left. */
export function deliveryReport(run: FactoryRun, facts: PullRequestFacts, revision: string, input: DeliveryInput, title: string): string {
  const deployed = run.evidence.some((each) => each.kind === "deploy" && each.result === "passed" && each.commit === revision);
  const where = facts.state === "merged" ? `merged into ${facts.base}` : `open, waiting for a merge into ${facts.base}`;
  const lines = [
    `The run built "${title}" from revision ${run.approval!.specRevision} of the approved spec. The proven code is at commit ${revision.slice(0, 12)}.`,
    "",
    "## Where it is",
    "",
    `- Pull request ${facts.number} (${facts.url}) is ${where}.`,
    `- Its checks: ${facts.checks === "none" ? "the repository has no checks on this commit" : "passed"}.`,
    deployed ? "- A deployment of this commit passed its checks." : "- It is not deployed. A merge is not a deployment.",
    "",
    "## How to launch it",
    "",
    input.launch,
    "",
    "## Proof of each requirement",
    "",
    ...run.requirements.map((requirement) => {
      const proof = run.evidence.filter((each) => each.requirementId === requirement.id && each.commit === revision && each.result === "passed");
      return `- ${requirement.id}, ${requirement.text}: ${proof.map((each) => `${each.kind} (${each.summary.slice(0, 120)})`).join("; ") || "no proof at this commit"}`;
    }),
    "",
    "## What is left",
    "",
    input.limitations,
  ];
  return lines.join("\n");
}

/**
 * Deliver a verified run: check the pull request, write the report page once, and mark the run delivered. `writeReport`
 * makes or replaces the page of that name and gives its id, so that a second try after a failure keeps one page.
 */
export async function deliver(
  store: { changeFactoryRun(groupId: string, runId: string, change: (run: FactoryRun) => FactoryRun): FactoryRun },
  groupId: string,
  run: FactoryRun,
  input: DeliveryInput,
  get: GitHubGet | null,
  writeReport: (name: string, markdown: string) => string,
  title: string,
  now: number,
): Promise<{ run: FactoryRun; report: string; pullRequest: PullRequestFacts }> {
  // Delivered already, such as on a second try: the same report is written again, and nothing else changes.
  if (run.state !== "verifying" && run.state !== "delivered") throw new CatervasError(409, `The run is ${run.state}. A run is delivered once every task, the final check included, is verified.`);
  const final = run.steps.find((step) => step.title.trim().toLowerCase() === EPIC_FINAL_CHECK.toLowerCase());
  if (!final || final.state !== "verified") throw new CatervasError(409, "The final check of the whole product is not finished yet. Finish it with finish_task first.");
  const revision = runnableRevision(run, final);
  if (!revision) throw new CatervasError(409, "The final check has no proven revision.");
  if (!input.launch.trim() || !input.limitations.trim()) throw new CatervasError(400, "Say how to launch the application, and what is left or limited, even if it is \"nothing known\".");
  if (!get) throw new CatervasError(409, "The workspace has no GitHub sign-in, so Catervas cannot check the pull request.");
  const number = pullRequestNumber(input.pullRequest, run.approval!.repository);
  const facts = await pullRequestFacts(get, run.approval!.repository, number);
  if (!facts) throw new CatervasError(409, `GitHub does not show pull request ${number} of ${run.approval!.repository} to the workspace's sign-in.`);
  const problem = deliveryProblem(run, facts, revision);
  if (problem) throw new CatervasError(409, problem);
  const report = writeReport(`Run report: ${title} (${run.id})`, deliveryReport(run, facts, revision, input, title));
  const delivered = store.changeFactoryRun(groupId, run.id, (current) => {
    // The report's page is kept with the run, so that its card can open it.
    const reported = recordOperation(recordOperation(current, `deliver:${facts.number}:${revision}`, now).run, `report:${report}`, now).run;
    return current.state === "delivered" ? reported : deliverRun(reported, now);
  });
  return { run: delivered, report, pullRequest: facts };
}

/** Make or replace the report page of that name in the workspace, and give its id. */
export function reportWriter(
  items: { writePage(groupId: string, idOrName: string, markdown: string, by: string): { id: string }; createPage(groupId: string, name: string, by: string | null, markdown?: string): { id: string } },
  groupId: string,
  by: string,
): (name: string, markdown: string) => string {
  return (name, markdown) => {
    try {
      return items.writePage(groupId, name, markdown, by).id;
    } catch {
      return items.createPage(groupId, name, by, markdown).id;
    }
  };
}
