import { ContextCleanup, workspaceRunner } from "../../daemon/src/context/cleanup.js";
import { ContextCenter } from "../../daemon/src/context/context-center.js";
import { registerContextRoutes } from "../../daemon/src/context/context-routes.js";
import { CatervasError } from "../../daemon/src/errors.js";
import type { KanbanPerson } from "../../daemon/src/kanban.js";
import type { RouteTable } from "../../daemon/src/routes.js";
import type { Workspace } from "./workspace.js";

/*
 * The Context center in the cloud (epic kcard_00f632befa): the same store and the same routes as the installed
 * version, in the workspace's own storage.
 *
 * - The tables. The workspace's object opens the daemon's Store on its own SQLite, and the Store runs every step of
 *   the layout, the Context center's tables (context/schema.ts) among them. So the tables are already there, tied to
 *   the object's one row of `groups`, and `workspace.store.context` keeps their rows. Nothing here makes a second set.
 * - The rows go with the workspace. Deleting a workspace calls the object's forget(), which empties its whole storage
 *   (deleteAll), these tables with it.
 * - The rights. The Worker checks each call against ROUTE_ACCESS (daemon access.ts), which names each of its routes, and
 *   refuses anyone who is not in the workspace before the call reaches the object.
 * - The checks. ContextCenter (daemon context-center.ts) is the one place that checks a save, its limits and its
 *   version, on both hosts, so the answers and the refusals are the same.
 * - One Context center for the object. The routes and the workspace connector use the same one, so that the job
 *   context-cleanup (daemon context/cleanup.ts), which listens to it, hears every change.
 */

export interface CloudContextHost {
  workspace: Workspace;
  /** The people of the workspace, as the Worker last gave them, to name the person who saves or decides. */
  people(): KanbanPerson[];
}

/** Serve the Context center's routes from a workspace's object. Gives back the Context center, for later callers. */
export function registerCloudContext(routes: RouteTable, host: CloudContextHost): ContextCenter {
  const context = new ContextCenter(host.workspace.store.context);
  new ContextCleanup(context, { book: host.workspace.jobBook, runner: (groupId) => workspaceRunner(host.workspace.members(groupId)) });
  registerContextRoutes(routes, {
    context: (groupId) => {
      host.workspace.mustBe(groupId);
      return context;
    },
    whoAsks: (request) => {
      const id = request.person?.id;
      if (!id) throw new CatervasError(401, "Not signed in.");
      const known = host.people().find((person) => person.id === id);
      return { id, name: known?.name ?? "Owner" };
    },
  });
  return context;
}
