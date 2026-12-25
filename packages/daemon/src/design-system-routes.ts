import { FRAME_POLICY, type DesignAuthor, type DesignSystem } from "./design-system.js";
import type { RouteRequest, RouteTable } from "./routes.js";

/*
 * The Design System's routes, under each workspace (design-system.ts). They are kept apart from api.ts, so that
 * the cloud can serve the same ones. The rights each one
 * needs are in ROUTE_ACCESS (access.ts), checked before a route is reached.
 *
 * A workspace holds a library of design systems: `/design-systems` lists and makes them, and
 * everything of one design system sits under `/design-systems/:system`.
 */

export interface DesignSystemRoutesHost {
  /** The workspace's design systems, once the workspace is known to be there. */
  designSystem(groupId: string): DesignSystem;
  /** The person making the call, by the name the workspace knows them by. */
  whoAsks(request: RouteRequest): { id: string; name: string };
}

type Params = { id: string };
type InSystem = Params & { system: string };

export function registerDesignSystemRoutes(routes: RouteTable, host: DesignSystemRoutesHost): void {
  const author = (request: RouteRequest): DesignAuthor => {
    const person = host.whoAsks(request);
    return { name: person.name, agent: false, personId: person.id };
  };
  const body = (request: RouteRequest) => (request.body && typeof request.body === "object" ? (request.body as Record<string, unknown>) : {});

  // The library: every design system of the workspace as a card, and a new, empty one.
  routes.get<{ Params: Params }>("/api/groups/:id/design-systems", async (request) => host.designSystem(request.params.id).library(request.params.id));
  routes.get<{ Params: Params }>("/api/groups/:id/design-systems/stamp", async (request) => ({ stamp: host.designSystem(request.params.id).stamp(request.params.id) }));
  routes.post<{ Params: Params }>("/api/groups/:id/design-systems", async (request) =>
    host.designSystem(request.params.id).createSystem(request.params.id, { name: body(request).name }, author(request)),
  );

  // One design system.
  routes.get<{ Params: InSystem }>("/api/groups/:id/design-systems/:system", async (request) => host.designSystem(request.params.id).view(request.params.id, request.params.system));
  routes.put<{ Params: InSystem }>("/api/groups/:id/design-systems/:system", async (request) =>
    host.designSystem(request.params.id).renameSystem(request.params.id, request.params.system, body(request).name),
  );
  routes.delete<{ Params: InSystem }>("/api/groups/:id/design-systems/:system", async (request) => {
    host.designSystem(request.params.id).deleteSystem(request.params.id, request.params.system);
    return { deleted: true };
  });
  routes.put<{ Params: InSystem & { section: string } }>("/api/groups/:id/design-systems/:system/sections/:section", async (request) => {
    const given = body(request);
    if (request.params.section === "overview") await host.designSystem(request.params.id).checkStyles(request.params.id, request.params.system, given.data);
    return host
      .designSystem(request.params.id)
      .saveSection(request.params.id, request.params.system, request.params.section, { notes: given.notes, data: given.data }, author(request));
  });
  // A new entry, or a change to one of the same name in that section.
  routes.post<{ Params: InSystem }>("/api/groups/:id/design-systems/:system/entries", { bodyLimit: 4 * 1024 * 1024 }, async (request) => {
    const given = body(request);
    await host.designSystem(request.params.id).ready(request.params.id, null, null, [given.data]);
    return host.designSystem(request.params.id).saveEntry(request.params.id, request.params.system, given.section, { name: given.name, data: given.data }, author(request));
  });
  routes.put<{ Params: InSystem & { entry: string } }>("/api/groups/:id/design-systems/:system/entries/:entry", { bodyLimit: 4 * 1024 * 1024 }, async (request) => {
    const given = body(request);
    const { id, system } = request.params;
    const designs = host.designSystem(id);
    const entry = designs.findEntry(id, system, request.params.entry);
    await designs.ready(id, system, entry.id, [given.data]);
    return designs.saveEntry(id, system, entry.section, { id: entry.id, rename: given.name, data: given.data }, author(request));
  });
  routes.put<{ Params: InSystem & { entry: string } }>("/api/groups/:id/design-systems/:system/entries/:entry/place", async (request) => {
    const given = body(request);
    return host
      .designSystem(request.params.id)
      .moveEntry(request.params.id, request.params.system, request.params.entry, typeof given.before === "string" ? given.before : null, author(request));
  });
  routes.delete<{ Params: InSystem & { entry: string } }>("/api/groups/:id/design-systems/:system/entries/:entry", async (request) => {
    host.designSystem(request.params.id).deleteEntry(request.params.id, request.params.system, request.params.entry, author(request));
    return { deleted: true };
  });
  // The earlier versions of an item, or of a section named as "section:<name>", and the return of one of them.
  routes.get<{ Params: InSystem & { target: string } }>("/api/groups/:id/design-systems/:system/versions/:target", async (request) =>
    host.designSystem(request.params.id).versions(request.params.id, request.params.system, request.params.target),
  );
  routes.post<{ Params: InSystem & { target: string } }>("/api/groups/:id/design-systems/:system/versions/:target/restore", async (request) => {
    host.designSystem(request.params.id).restoreVersion(request.params.id, request.params.system, request.params.target, Number(body(request).version), author(request));
    return { restored: true };
  });
  routes.post<{ Params: InSystem }>("/api/groups/:id/design-systems/:system/comments", async (request) => {
    const given = body(request);
    return host.designSystem(request.params.id).comment(
      request.params.id,
      request.params.system,
      { target: given.target, parentId: given.parentId, kind: given.kind, text: given.text, x: given.x, y: given.y },
      author(request),
    );
  });
  routes.put<{ Params: InSystem & { comment: string } }>("/api/groups/:id/design-systems/:system/comments/:comment", async (request) =>
    host.designSystem(request.params.id).setCommentState(request.params.id, request.params.system, request.params.comment, body(request).state, author(request)),
  );
  routes.delete<{ Params: InSystem & { comment: string } }>("/api/groups/:id/design-systems/:system/comments/:comment", async (request) => {
    host.designSystem(request.params.id).deleteComment(request.params.id, request.params.system, request.params.comment);
    return { deleted: true };
  });
  // A suggestion, or a request in the person's own words, goes to the workspace's agent as a card given to it.
  routes.post<{ Params: InSystem }>("/api/groups/:id/design-systems/:system/ask", async (request) => {
    const given = body(request);
    return host.designSystem(request.params.id).askAgent(request.params.id, request.params.system, { commentId: given.commentId, text: given.text }, author(request));
  });
  // The closed frame that runs one component, animation or mockup. Its own protective policy replaces the dashboard's,
  // which the hook in api.ts keeps: the frame may sit only inside Catervas's own pages, and gets a sandbox without
  // Catervas's address, so its code reaches neither the person's sign-in nor Catervas. It cannot load anything from the internet. A browser still
  // lets such code open a direct connection (WebRTC), so the frame must never hold anything that is private.
  routes.get<{ Params: InSystem & { entry: string }; Querystring: { theme?: string; still?: string; example?: string; bare?: string; version?: string } }>("/api/groups/:id/design-systems/:system/frame/:entry", async (request, reply) => {
    const { id, system, entry } = request.params;
    const designs = host.designSystem(id);
    const version = request.query.version ? Number(request.query.version) : undefined;
    await designs.ready(id, system, entry, undefined, version);
    const html = await designs.frameHtml(id, system, entry, request.query.theme, { still: request.query.still === "1", example: request.query.example, bare: request.query.bare === "1", version });
    return reply
      .header("content-security-policy", FRAME_POLICY)
      .header("x-frame-options", "SAMEORIGIN")
      .header("cache-control", "no-store")
      .type("text/html; charset=utf-8")
      .send(html);
  });
}
