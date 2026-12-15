import type { RouteTable } from "../../routes.js";
import type { CodemapBuilder } from "./builder.js";

/*
 * The code map's routes, under each workspace's Context center. Their rights are in ROUTE_ACCESS (access.ts), checked
 * before a route is reached. The builder refuses a repository the workspace does not connect.
 */

export interface CodemapRoutesHost {
  /** The workspace's code map builder, once the workspace is known to be there. */
  codemap(groupId: string): CodemapBuilder;
}

type Params = { id: string };

export function registerCodemapRoutes(routes: RouteTable, host: CodemapRoutesHost): void {
  // The repositories the workspace connects, each with its code map as it stands.
  routes.get<{ Params: Params }>("/api/workspaces/:id/context/codemap", async (request) => ({
    repositories: host.codemap(request.params.id).repositories(request.params.id),
  }));
  // "Build the code map" of one connected repository, at the tip of its base branch. The body is { repository }.
  routes.post<{ Params: Params }>("/api/workspaces/:id/context/codemap/build", async (request) => {
    const body = request.body && typeof request.body === "object" ? (request.body as Record<string, unknown>) : {};
    const repository = typeof body.repository === "string" ? body.repository : "";
    return host.codemap(request.params.id).build(request.params.id, repository);
  });
}
