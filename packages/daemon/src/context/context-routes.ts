import type { ContextProposalState } from "@catervas/core";
import type { RouteRequest, RouteTable } from "../routes.js";
import type { ContextCenter } from "./context-center.js";

/*
 * The Context center's routes, under each workspace. They are kept apart from api.ts, so that the cloud can serve
 * the same ones. The rights each one needs are in ROUTE_ACCESS (access.ts), checked before a route is reached.
 * Every call names its workspace, and the service finds a file or a proposal only inside it.
 */

export interface ContextRoutesHost {
  /** The workspace's Context center, once the workspace is known to be there. */
  context(groupId: string): ContextCenter;
  /** The person making the call, by the name the workspace knows them by. */
  whoAsks(request: RouteRequest): { id: string; name: string };
}

type Params = { id: string };
type InFile = Params & { fileId: string };
type InProposal = Params & { proposalId: string };
type InCard = Params & { cardId: string };
type InCheck = InCard & { checkId: string };

const STATES = new Set<string>(["waiting", "approved", "refused"]);

export function registerContextRoutes(routes: RouteTable, host: ContextRoutesHost): void {
  const body = (request: RouteRequest) => (request.body && typeof request.body === "object" ? (request.body as Record<string, unknown>) : {});

  // The files, with the total of the text that loads on every call.
  routes.get<{ Params: Params }>("/api/workspaces/:id/context", async (request) => host.context(request.params.id).list(request.params.id));
  routes.get<{ Params: InFile }>("/api/workspaces/:id/context/files/:fileId", async (request) => host.context(request.params.id).read(request.params.id, request.params.fileId));
  // A save makes a new version. One over the file's limit or a shared limit is refused, and the file stays as it was.
  routes.put<{ Params: InFile }>("/api/workspaces/:id/context/files/:fileId", async (request) =>
    host.context(request.params.id).save(request.params.id, request.params.fileId, request.body, host.whoAsks(request).name),
  );
  routes.get<{ Params: InFile }>("/api/workspaces/:id/context/files/:fileId/versions", async (request) => ({
    versions: host.context(request.params.id).versions(request.params.id, request.params.fileId),
  }));
  routes.get<{ Params: Params; Querystring: { state?: string } }>("/api/workspaces/:id/context/proposals", async (request) => {
    const state = request.query?.state && STATES.has(request.query.state) ? (request.query.state as ContextProposalState) : undefined;
    return { proposals: host.context(request.params.id).proposals(request.params.id, state) };
  });
  // The faults that repeat across the workspace's conversations, with the count the Context center shows.
  routes.get<{ Params: Params }>("/api/workspaces/:id/context/faults", async (request) => host.context(request.params.id).faults(request.params.id));
  // "Accept lessons by themselves": anyone in the workspace reads it, and only a person with the right to change the
  // workspace's settings switches it, because it lets Catervas approve a proposal without a person (access.ts).
  routes.get<{ Params: Params }>("/api/workspaces/:id/context/settings", async (request) => host.context(request.params.id).settings(request.params.id));
  routes.put<{ Params: Params }>("/api/workspaces/:id/context/settings", async (request) =>
    host.context(request.params.id).changeSettings(request.params.id, request.body, host.whoAsks(request).name),
  );
  // The person approves a proposal, with its text changed first if they like, or refuses it.
  routes.post<{ Params: InProposal }>("/api/workspaces/:id/context/proposals/:proposalId/approve", async (request) =>
    host.context(request.params.id).approve(request.params.id, request.params.proposalId, host.whoAsks(request).name, { text: body(request).text }),
  );
  routes.post<{ Params: InProposal }>("/api/workspaces/:id/context/proposals/:proposalId/refuse", async (request) => ({
    proposal: host.context(request.params.id).refuse(request.params.id, request.params.proposalId, host.whoAsks(request).name),
  }));

  // A card's acceptance checks and handover (card-progress.ts). Cato only reads the checks, with its tool; a person adds,
  // changes, marks and removes them here. A check marked passed or failed needs its evidence and records who marked it.
  routes.get<{ Params: InCard }>("/api/workspaces/:id/cards/:cardId/checks", async (request) => ({
    checks: host.context(request.params.id).cards.checks(request.params.id, request.params.cardId),
  }));
  routes.post<{ Params: InCard }>("/api/workspaces/:id/cards/:cardId/checks", async (request) => ({
    check: host.context(request.params.id).cards.add(request.params.id, request.params.cardId, request.body, host.whoAsks(request).name),
  }));
  routes.put<{ Params: InCheck }>("/api/workspaces/:id/cards/:cardId/checks/:checkId", async (request) => ({
    check: host.context(request.params.id).cards.change(request.params.id, request.params.cardId, request.params.checkId, request.body, host.whoAsks(request).name),
  }));
  routes.delete<{ Params: InCheck }>("/api/workspaces/:id/cards/:cardId/checks/:checkId", async (request) => {
    host.context(request.params.id).cards.remove(request.params.id, request.params.cardId, request.params.checkId);
    return { removed: true };
  });
  routes.get<{ Params: InCard }>("/api/workspaces/:id/cards/:cardId/handover", async (request) => ({
    handover: host.context(request.params.id).cards.handover(request.params.id, request.params.cardId),
  }));
  routes.put<{ Params: InCard }>("/api/workspaces/:id/cards/:cardId/handover", async (request) => ({
    handover: host.context(request.params.id).cards.writeHandover(request.params.id, request.params.cardId, request.body, host.whoAsks(request).name),
  }));
}
