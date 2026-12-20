import type { ContextProposalState } from "@catervas/core";
import type { RouteRequest, RouteTable } from "../routes.js";
import type { ContextCenter } from "./context-center.js";
import type { WorkspaceItems } from "../items.js";
import { CatervasError } from "../errors.js";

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
  /**
   * The workspace's pages, for the guides of the Context center (owner, 20 December 2026), once the workspace is
   * known to be there. Left out, the guide routes are not served.
   */
  items?(groupId: string): WorkspaceItems;
}

type Params = { id: string };
type InFile = Params & { fileId: string };
type InProposal = Params & { proposalId: string };
type InGuide = Params & { pageId: string };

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
  // The guides: pages for agents, which the Context center lists and the Artifacts tree does not. Each is a page, read
  // and saved through the page routes by its id; these list them, move a page in or out, and set the append-only mark.
  const items = host.items;
  if (items) {
    routes.get<{ Params: Params }>("/api/workspaces/:id/context/guides", async (request) => ({ guides: items(request.params.id).guides(request.params.id) }));
    routes.post<{ Params: InGuide }>("/api/workspaces/:id/context/guides/:pageId/move", async (request) => {
      const to = body(request).to;
      if (to !== "context" && to !== "artifacts") throw new CatervasError(400, '"to" is "context" or "artifacts".');
      const pages = items(request.params.id);
      return pages.moveToPlace(request.params.pageId, to, request.params.id, null);
    });
    routes.put<{ Params: InGuide }>("/api/workspaces/:id/context/guides/:pageId", async (request) => {
      const appendOnly = body(request).appendOnly;
      if (typeof appendOnly !== "boolean") throw new CatervasError(400, '"appendOnly" is true or false.');
      return { item: items(request.params.id).setAppendOnly(request.params.pageId, appendOnly, request.params.id) };
    });
  }
  // The person approves a proposal, with its text changed first if they like, or refuses it.
  routes.post<{ Params: InProposal }>("/api/workspaces/:id/context/proposals/:proposalId/approve", async (request) =>
    host.context(request.params.id).approve(request.params.id, request.params.proposalId, host.whoAsks(request).name, { text: body(request).text }),
  );
  routes.post<{ Params: InProposal }>("/api/workspaces/:id/context/proposals/:proposalId/refuse", async (request) => ({
    proposal: host.context(request.params.id).refuse(request.params.id, request.params.proposalId, host.whoAsks(request).name),
  }));
}
