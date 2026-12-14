/**
 * Start one run from an approved spec version (MVP epic, card kcard_ba550eaf53). An Owner approves one revision of a
 * spec page for one repository and branch, with the tests it must pass, a budget and the operations Cato may do.
 * That approval, and nothing else, starts one run. It is refused when the spec was edited since the Owner read it,
 * when the GitHub account or the repository is not available, when no model access has passed its test, and when the
 * same revision was already approved or a run is still going. Pages, the Model center and GitHub are reused as they are.
 */
import { Approval, approveRun, FactoryError, newRun, type FactoryRun } from "@catervas/core";
import { CatervasError } from "../errors.js";
import { newId } from "../names.js";
import type { RouteRequest, RouteTable } from "../routes.js";

export interface StartHost {
  store: {
    startFactoryRun(groupId: string, run: FactoryRun): FactoryRun;
    factoryRun(groupId: string, runId: string): FactoryRun | null;
    factoryRuns(groupId: string): FactoryRun[];
  };
  /** The page, by id or name, with its id and the revision it is at now. Throws when there is none. */
  page(groupId: string, page: string): { id: string; name: string; revision: number };
  /** Null when the workspace may use the repository, else why not. */
  repositoryProblem(groupId: string, repository: string): string | null;
  /** Whether a model access of the workspace has passed its connection test. */
  modelReady(groupId: string): boolean;
  now?: () => number;
}

const text = (value: unknown, name: string): string => {
  if (typeof value !== "string" || value.trim() === "") throw new CatervasError(400, `"${name}" is missing.`);
  return value.trim();
};

export class FactoryStarter {
  constructor(private readonly host: StartHost) {}

  approve(groupId: string, person: { id: string }, body: Record<string, unknown>): FactoryRun {
    const now = (this.host.now ?? Date.now)();
    const pageWords = text(body.page, "page");
    const page = this.host.page(groupId, pageWords);
    if (typeof body.specRevision !== "number" || !Number.isInteger(body.specRevision) || body.specRevision < 1) {
      throw new CatervasError(400, '"specRevision" is the revision of the spec page that you read.');
    }
    // What is approved is the exact revision that was read. A spec edited since then needs a new approval.
    if (body.specRevision !== page.revision) {
      throw new CatervasError(409, `The spec page "${page.name}" changed after you read it: you approved revision ${body.specRevision} and it is now revision ${page.revision}. Read it again, then approve.`);
    }
    let approval: Approval;
    try {
      approval = Approval.parse({
        approvedBy: person.id,
        approvedAt: now,
        specPage: page.id,
        specRevision: page.revision,
        repository: body.repository,
        branch: body.branch,
        tests: body.tests,
        repairLimit: body.repairLimit ?? 3,
        budgetCents: body.budgetCents ?? null,
        operations: body.operations ?? [],
      });
    } catch {
      throw new CatervasError(400, "The approval is not complete: it needs a repository such as owner/name, a branch, at least one test command, a repair limit of 0 to 3, a budget in whole cents or none, and the operations Cato may do.");
    }
    const problem = this.host.repositoryProblem(groupId, approval.repository);
    if (problem) throw new CatervasError(409, problem);
    if (!this.host.modelReady(groupId)) {
      throw new CatervasError(409, "No model access of this workspace has passed its test. Add a key in the Model center, press Test beside it, then approve again.");
    }
    const applicationId = typeof body.applicationId === "string" && body.applicationId.trim() !== "" ? body.applicationId.trim().slice(0, 100) : approval.repository;
    let run = newRun({ id: newId("run"), workspaceId: groupId, applicationId, now });
    try {
      run = approveRun(run, approval, now);
      return this.host.store.startFactoryRun(groupId, run);
    } catch (error) {
      if (error instanceof FactoryError) throw new CatervasError(409, error.message);
      throw error;
    }
  }

  list(groupId: string): FactoryRun[] {
    return this.host.store.factoryRuns(groupId);
  }

  get(groupId: string, runId: string): FactoryRun {
    const run = this.host.store.factoryRun(groupId, runId);
    if (!run) throw new CatervasError(404, "There is no such run in this workspace.");
    return run;
  }
}

/** The routes, for both hosts. The rights are in ROUTE_ACCESS. */

export function registerFactoryRoutes(routes: RouteTable, host: { starter(groupId: string): FactoryStarter; whoAsks(request: RouteRequest): { id: string } }): void {
  const body = (request: RouteRequest) => (request.body && typeof request.body === "object" ? (request.body as Record<string, unknown>) : {});
  routes.post<{ Params: { id: string } }>("/api/groups/:id/factory/runs", async (request) =>
    host.starter(request.params.id).approve(request.params.id, host.whoAsks(request), body(request)),
  );
  routes.get<{ Params: { id: string } }>("/api/groups/:id/factory/runs", async (request) => host.starter(request.params.id).list(request.params.id));
  routes.get<{ Params: { id: string; run: string } }>("/api/groups/:id/factory/runs/:run", async (request) =>
    host.starter(request.params.id).get(request.params.id, request.params.run),
  );
}
