import { z } from "zod";
import type { DomainMail } from "./domain-mail.js";
import type { RouteTable } from "./routes.js";

/*
 * The routes of email with a workspace's own domains (domain-mail.ts): the same methods, paths and bodies on a
 * person's own computer (api.ts) and in the cloud, where each workspace's object answers them
 * (packages/cloud/src/workspace-object.ts). The rights each one needs are in ROUTE_ACCESS (access.ts): everything but
 * the short view needs an Owner. They set up the domains and aliases, in the Email section of the workspace's
 * Settings. Since 13 December 2026 a person reads no mail of an alias in Catervas: the agents an Owner chooses read
 * it with their tools (domain-mail-mcp.ts).
 */

export interface DomainMailRoutesHost {
  /** The workspace's own-domain mail, once the workspace is known to be there. */
  domainMail(groupId: string): DomainMail | Promise<DomainMail>;
}

const MailDomainBody = z.object({ name: z.string().min(1).max(253) });
const AgentIds = z.array(z.string().min(1).max(100)).max(500);
const MailAliasBody = z.object({ name: z.string().min(1).max(64), readers: AgentIds.nullable().optional() });
const MailReadersBody = z.object({ readers: AgentIds.nullable() });

type Params = { id: string };

export function registerDomainMailRoutes(routes: RouteTable, host: DomainMailRoutesHost): void {
  const mail = (groupId: string) => host.domainMail(groupId);
  routes.get<{ Params: Params }>("/api/groups/:id/email/domains", async (request) => (await mail(request.params.id)).view(request.params.id));
  routes.post<{ Params: Params }>("/api/groups/:id/email/domains/sign-in", async (request) => ({ url: await (await mail(request.params.id)).begin(request.params.id) }));
  routes.delete<{ Params: Params }>("/api/groups/:id/email/domains/sign-in", async (request) => (await mail(request.params.id)).signOut(request.params.id));
  routes.get<{ Params: Params }>("/api/groups/:id/email/domains/zones", async (request) => ({ zones: await (await mail(request.params.id)).zones(request.params.id) }));
  routes.post<{ Params: Params }>("/api/groups/:id/email/domains", async (request, reply) => {
    const found = await mail(request.params.id);
    return reply.code(201).send(await found.addDomain(request.params.id, MailDomainBody.parse(request.body).name));
  });
  routes.post<{ Params: Params }>("/api/groups/:id/email/domains/check", async (request) => (await mail(request.params.id)).check(request.params.id));
  routes.delete<{ Params: Params & { domain: string } }>("/api/groups/:id/email/domains/:domain", async (request) =>
    (await mail(request.params.id)).removeDomain(request.params.id, request.params.domain),
  );
  routes.post<{ Params: Params & { domain: string } }>("/api/groups/:id/email/domains/:domain/aliases", async (request, reply) => {
    const found = await mail(request.params.id);
    const body = MailAliasBody.parse(request.body);
    return reply.code(201).send(await found.addAlias(request.params.id, request.params.domain, { name: body.name, readers: body.readers ?? null }));
  });
  routes.put<{ Params: Params & { alias: string } }>("/api/groups/:id/email/aliases/:alias", async (request) =>
    (await mail(request.params.id)).setReaders(request.params.id, request.params.alias, MailReadersBody.parse(request.body).readers),
  );
  routes.delete<{ Params: Params & { alias: string } }>("/api/groups/:id/email/aliases/:alias", async (request) =>
    (await mail(request.params.id)).removeAlias(request.params.id, request.params.alias),
  );
}
