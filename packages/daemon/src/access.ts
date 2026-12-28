import { DEFAULT_OWNER, RIGHTS, roleMay, type Right } from "@catervas/core";
import { CatervasError } from "./errors.js";
import type { RouteRequest } from "./routes.js";
import type { Store } from "./store.js";

/**
 * One check for every call: may this person do this in this workspace? Every web route names, in
 * `ROUTE_ACCESS`, the right it needs and where to find the workspace it acts in, and the daemon asks `may`
 * before the route runs. A route that names nothing is refused when the daemon starts, so a new route cannot
 * be added without saying who may call it. See "People in a workspace" in the cloud hosting plan.
 */

/** Where a call acts: in a workspace, or among the agents in no workspace that one person owns. */
export type Place = { groupId: string } | { personal: string };

/** How a route finds the place it acts in, from its path or its body. */
export type Where =
  /** Reached before signing in. */
  | "open"
  /** Reached by an agent, which proves itself with its own secret; the route checks that itself. */
  | "agent-secret"
  /** The settings of this Catervas itself, which only the one owner of the machine may reach. */
  | "machine"
  /** Any signed-in person. A list such as the agents or the workspaces is cut to what they may see. */
  | "signed-in"
  /** The workspace `:id`. */
  | "group"
  /** The agent `:id`, in its workspace or among its owner's agents in none. */
  | "agent"
  /** The page `:id`. */
  | "item"
  /** The job `:id`. */
  | "job"
  /** The run `:id` of a job. */
  | "run"
  /** The workspace named by `groupId` in the body, or the caller's own agents when it names none. */
  | "body-group";

export interface Access {
  /** The right the call needs, or null where `where` says everything. */
  right: Right | null;
  where: Where;
  /** What a person of the workspace without the right is told, where the right's own name would mislead them. */
  refused?: string;
}

const open: Access = { right: null, where: "open" };
const secret: Access = { right: null, where: "agent-secret" };
const machine: Access = { right: null, where: "machine" };
const signedIn: Access = { right: null, where: "signed-in" };
const at = (where: Where, right: Right, refused?: string): Access => ({ right, where, ...(refused && { refused }) });

/** Who may call each route, by its method and path. */
export const ROUTE_ACCESS: Readonly<Record<string, Access>> = {
  "GET /api/health": open,
  "POST /api/auth": open,
  // The random number of this start, over which the dashboard's page makes its proof. It is no secret.
  "GET /api/auth": open,
  // The browser's return from the account service, protected by its one-time state.
  "GET /api/account/callback": open,

  // What any signed-in person may read: what Catervas offers, and the lists cut to what they may see.
  "GET /api/harnesses": signedIn,
  "GET /api/toolchains": signedIn,
  "GET /api/skill-catalog": signedIn,
  "GET /api/skill-catalog/:name": signedIn,
  "GET /api/ecosystems": signedIn,
  "GET /api/runtimes": signedIn,
  "GET /api/github": signedIn,
  "GET /api/agents": signedIn,
  "GET /api/usage": signedIn,
  "POST /api/usage/measure": signedIn,
  "GET /api/groups": signedIn,
  "GET /api/goals": signedIn,
  "GET /api/jobs": signedIn,
  "GET /api/me": signedIn,
  "GET /api/host": signedIn,
  "GET /api/approvals": signedIn,
  // A new workspace makes its maker its first Owner.
  "POST /api/groups": signedIn,
  // A new agent in a workspace needs that workspace's Owner; one in no workspace is the caller's own.
  "POST /api/agents": at("body-group", "manage-agents"),
  "POST /api/agents/import": at("body-group", "manage-agents"),

  // This machine's own settings.
  "POST /api/harnesses/:id/install": machine,
  "GET /api/harnesses/signed-in": machine,
  "GET /api/skills": machine,
  "POST /api/skills": machine,
  "DELETE /api/skills/:name": machine,
  "POST /api/skills/from-catalog": machine,
  "GET /api/skills/:name": machine,
  "POST /api/skills/from-agent": machine,
  "GET /api/doctor": machine,
  // Whether Catervas starts when the person signs in to this computer. Not for phones: it changes the computer.
  "GET /api/autostart": machine,
  "PUT /api/autostart": machine,
  "GET /api/update": machine,
  // Not for phones (phones/phone-routes.ts): the person starts an update at the computer that it changes.
  "POST /api/update": machine,
  "GET /api/backups": machine,
  "GET /api/backups/progress": machine,
  "GET /api/storage": machine,
  "POST /api/storage/measure": machine,
  "POST /api/storage/clean": machine,
  "DELETE /api/backups/progress": machine,
  "GET /api/loop-settings": machine,
  "PUT /api/loop-settings": machine,
  "POST /api/backups": machine,
  "GET /api/discord": machine,
  "PUT /api/discord": machine,
  "POST /api/discord/owner": machine,
  "DELETE /api/discord": machine,
  "GET /api/first-use": machine,
  "PUT /api/first-use": machine,
  "GET /api/voice": machine,
  "PUT /api/voice": machine,
  "DELETE /api/voice": machine,
  "POST /api/voice/transcribe": machine,
  // The optional Catervas account belongs to the person whose computer this is.
  "GET /api/account": machine,
  "POST /api/account/sign-in": machine,
  "POST /api/account/skip": machine,
  "POST /api/account/refresh": machine,
  "POST /api/account/sign-out": machine,
  "POST /api/auth/code": machine,
  // Phones that control this computer: only its owner, and never a phone itself (phones/phone-routes.ts).
  "GET /api/phones": machine,
  "PUT /api/phones": machine,
  "POST /api/phones/pairing": machine,
  "DELETE /api/phones/pairing": machine,
  "DELETE /api/phones/:id": machine,
  "POST /api/phones/:id/allow": machine,
  "GET /api/own-apps": machine,
  "PUT /api/own-apps/:provider": machine,
  "DELETE /api/own-apps/:provider": machine,
  "POST /api/github/sign-in": machine,
  "GET /api/github/sign-in/:id": machine,
  "DELETE /api/github/sign-in/:id": machine,
  "DELETE /api/github/accounts/:id": machine,
  "GET /api/github/accounts/:id/installation": machine,
  "GET /api/github/accounts/:id/repositories": machine,
  "PUT /api/groups/order": machine,

  // An agent.
  "GET /api/agents/:id": at("agent", "converse"),
  "GET /api/agents/:id/files": at("agent", "converse"),
  "GET /api/agents/:id/skills": at("agent", "converse"),
  "GET /api/agents/:id/skills/:name": at("agent", "converse"),
  "GET /api/agents/:id/previews": at("agent", "converse"),
  "GET /api/agents/:id/usage": at("agent", "converse"),
  "GET /api/agents/:id/sessions": at("agent", "converse"),
  "POST /api/agents/:id/sessions": at("agent", "converse"),
  "DELETE /api/agents/:id/sessions/:session": at("agent", "converse"),
  "POST /api/agents/:id/sessions/:session/prompt": at("agent", "converse"),
  "POST /api/agents/:id/sessions/:session/steer": at("agent", "converse"),
  "POST /api/agents/:id/uploads": at("agent", "converse"),
  "POST /api/agents/:id/sessions/:session/cancel": at("agent", "converse"),
  "GET /api/agents/:id/sessions/:session/history": at("agent", "converse"),
  "GET /api/agents/:id/sessions/:session/marks": at("agent", "converse"),
  "GET /api/agents/:id/messages/search": at("agent", "converse"),
  "GET /api/agents/:id/sessions/:session/overview": at("agent", "converse"),
  "GET /api/agents/:id/sessions/:session/file": at("agent", "converse"),
  "GET /api/agents/:id/sessions/:session/usage": at("agent", "converse"),
  "GET /api/agents/:id/events": at("agent", "converse"),
  "GET /api/agents/:id/slack": at("agent", "converse"),
  "GET /api/agents/:id/chat-keys": at("agent", "converse"),
  "POST /api/agents/:id/permissions/:permission": at("agent", "answer"),
  "POST /api/agents/:id/sessions/:session/questions/:question": at("agent", "converse"),
  "POST /api/agents/:id/sessions/:session/requests/:request/close": at("agent", "converse"),
  "POST /api/agents/:id/sessions/:session/settle": at("agent", "converse"),
  "POST /api/agents/:id/sessions/:session/go-on": at("agent", "converse"),
  "POST /api/agents/:id/start": at("agent", "run"),
  "POST /api/agents/:id/stop": at("agent", "run"),
  "POST /api/agents/:id/restart": at("agent", "run"),
  "PATCH /api/agents/:id": at("agent", "manage-agents"),
  "DELETE /api/agents/:id": at("agent", "manage-agents"),
  "POST /api/agents/:id/duplicate": at("agent", "manage-agents"),
  "GET /api/agents/:id/export": at("agent", "manage-agents"),
  "PUT /api/agents/:id/options/:option": at("agent", "manage-agents"),
  "PUT /api/agents/:id/model-pick": at("agent", "manage-agents"),
  "PUT /api/agents/:id/sessions/:session/model-pick": at("agent", "manage-agents"),
  "PUT /api/agents/:id/sessions/:session/options/:option": at("agent", "manage-agents"),
  "PUT /api/agents/:id/files/:name": at("agent", "manage-agents"),
  "POST /api/agents/:id/skills": at("agent", "manage-agents"),
  "DELETE /api/agents/:id/skills/:name": at("agent", "manage-agents"),
  "POST /api/agents/:id/repositories": at("agent", "manage-agents"),
  "POST /api/agents/:id/ecosystems": at("agent", "manage-connections"),
  "PUT /api/agents/:id/slack": at("agent", "manage-connections"),
  "POST /api/agents/:id/slack/code": at("agent", "manage-connections"),
  "DELETE /api/agents/:id/slack": at("agent", "manage-connections"),
  "DELETE /api/agents/:id/chat-keys/:key": at("agent", "manage-connections"),
  "GET /api/agents/:id/jobs": at("agent", "write"),
  "POST /api/agents/:id/jobs": at("agent", "write"),
  "GET /api/agents/:id/loops": at("agent", "write"),
  "POST /api/agents/:id/loops": at("agent", "write"),
  "POST /api/agents/:id/loops/describe": at("agent", "write"),
  "PUT /api/agents/:id/loops/:loop": at("agent", "write"),
  "DELETE /api/agents/:id/loops/:loop": at("agent", "write"),
  "POST /api/agents/:id/loops/:loop/start": at("agent", "write"),
  "POST /api/agents/:id/loops/:loop/stop": at("agent", "write"),
  "POST /api/agents/:id/loops/:loop/template": at("agent", "write"),
  "GET /api/agents/:id/loop-templates": at("agent", "write"),
  "PUT /api/agents/:id/loop-templates/:template": at("agent", "write"),
  "DELETE /api/agents/:id/loop-templates/:template": at("agent", "write"),

  // A workspace and its people.
  "PATCH /api/groups/:id": at("group", "settings"),
  "DELETE /api/groups/:id": at("group", "delete-workspace"),
  // Handing a workspace over to its client when the work ends: the whole workspace as one
  // file, and closing it with its agents and sign-ins. Both are for whoever may delete the workspace.
  "GET /api/groups/:id/export/download": at("group", "delete-workspace"),
  "POST /api/groups/:id/close": at("group", "delete-workspace"),
  // Which repositories the workspace's agents work on is a setting of the workspace, like its GitHub account.
  "GET /api/groups/:id/repositories": at("group", "converse"),
  "PUT /api/groups/:id/repositories": at("group", "settings"),
  // The workspace's Model center: its keys, subscriptions and their order (owner, 12 December 2026).
  // Each agent's own Model center (owner, 20 December 2026). Seeing its keys' names takes the same right as changing them.
  "GET /api/agents/:id/model-center": at("agent", "manage-agents"),
  "POST /api/agents/:id/model-center/keys": at("agent", "manage-agents"),
  "POST /api/agents/:id/model-center/chatgpt": at("agent", "manage-agents"),
  "POST /api/agents/:id/model-center/sign-in/stop": at("agent", "manage-agents"),
  "PATCH /api/agents/:id/model-center/sources/:source": at("agent", "manage-agents"),
  "POST /api/agents/:id/model-center/sources/:source/test": at("agent", "manage-agents"),
  "DELETE /api/agents/:id/model-center/sources/:source": at("agent", "manage-agents"),
  "PUT /api/agents/:id/model-center/order": at("agent", "manage-agents"),
  "PUT /api/agents/:id/model-center/continue-after-limit": at("agent", "manage-agents"),
  "PUT /api/agents/:id/model-center/at-limit": at("agent", "manage-agents"),
  // The "/" menu of a phone (phones/phone-commands.ts).
  "GET /api/agents/:id/commands": at("agent", "converse"),
  "GET /api/agents/:id/sessions/:session/commands": at("agent", "converse"),
  "PUT /api/agents/:id/sessions/:session/choice": at("agent", "manage-agents"),
  // Files, steps and what a thread came to, in the pieces that a phone can take (phones/phone-reading.ts).
  "PUT /api/agents/:id/uploads/:upload": at("agent", "converse"),
  "GET /api/agents/:id/sessions/:session/sent/:event/:index/:piece": at("agent", "converse"),
  "GET /api/groups/:id/given/:file/:piece": at("group", "write"),
  "GET /api/agents/:id/sessions/:session/steps/:event": at("agent", "converse"),
  "GET /api/agents/:id/sessions/:session/about": at("agent", "converse"),
  // The same sign-ins in the few steps that a phone may take (phones/phone-setup.ts).
  "GET /api/agents/:id/plan": at("agent", "manage-agents"),
  "POST /api/agents/:id/plan/sign-in": at("agent", "manage-agents"),
  "POST /api/agents/:id/plan/code": at("agent", "manage-agents"),
  "POST /api/agents/:id/plan/stop": at("agent", "manage-agents"),
  "GET /api/groups/:id/artifacts": at("group", "write"),
  "GET /api/groups/:id/artifacts/:artifact": at("group", "write"),
  // As POST /api/groups: a new workspace makes its maker its first Owner.
  "POST /api/new-workspace": signedIn,
  // The person's own Claude account behind an agent on Claude Code, and which of its connectors the agent may use.
  "GET /api/agents/:id/claude-connectors": at("agent", "manage-agents"),
  "POST /api/agents/:id/claude-connectors/sign-in": at("agent", "manage-agents"),
  "POST /api/agents/:id/claude-connectors/code": at("agent", "manage-agents"),
  "DELETE /api/agents/:id/claude-connectors/sign-in": at("agent", "manage-agents"),
  "DELETE /api/agents/:id/claude-connectors/account": at("agent", "manage-agents"),
  "POST /api/agents/:id/claude-connectors/choose": at("agent", "manage-agents"),
  "POST /api/agents/:id/claude-connectors/refresh": at("agent", "manage-agents"),
  "PUT /api/agents/:id/claude-connectors/allowed": at("agent", "manage-agents"),
  "PUT /api/agents/:id/claude-connectors/removed": at("agent", "manage-agents"),
  // The person's own ChatGPT account behind an agent on Codex, and what of it the agent may use.
  "GET /api/agents/:id/chatgpt-connectors": at("agent", "manage-agents"),
  "POST /api/agents/:id/chatgpt-connectors/choose": at("agent", "manage-agents"),
  "POST /api/agents/:id/chatgpt-connectors/refresh": at("agent", "manage-agents"),
  "PUT /api/agents/:id/chatgpt-connectors/allowed": at("agent", "manage-agents"),
  "GET /api/groups/:id/members": at("group", "converse"),
  "GET /api/groups/:id/skills/:name": at("group", "converse"),
  "POST /api/groups/:id/invitations": at("group", "manage-people"),
  "DELETE /api/groups/:id/invitations/:invitation": at("group", "manage-people"),
  "PUT /api/groups/:id/members/:person": at("group", "manage-people"),
  "DELETE /api/groups/:id/members/:person": at("group", "manage-people"),
  "POST /api/groups/:id/skills": at("group", "manage-agents"),
  "DELETE /api/groups/:id/skills/:name": at("group", "manage-agents"),
  "GET /api/groups/:id/goal": at("group", "converse"),
  "POST /api/groups/:id/goal/start": at("group", "run"),

  // What a workspace's people make together: jobs, pictures, pages, cards.
  "GET /api/groups/:id/jobs": at("group", "write"),
  "POST /api/groups/:id/jobs": at("group", "write"),
  "GET /api/jobs/:id": at("job", "write"),
  "PUT /api/jobs/:id": at("job", "write"),
  "PUT /api/jobs/:id/switch": at("job", "write"),
  "POST /api/jobs/:id/run": at("job", "write"),
  "GET /api/jobs/:id/runs": at("job", "write"),
  "DELETE /api/jobs/:id": at("job", "write"),
  "POST /api/job-runs/:id/stop": at("run", "write"),
  "POST /api/groups/:id/files": at("group", "write"),
  "GET /api/groups/:id/files": at("group", "write"),
  "GET /api/groups/:id/files/:fileId": at("group", "write"),
  "POST /api/groups/:id/sheets": at("group", "write"),
  "GET /api/items/:id/sheet": at("item", "write"),
  "PUT /api/items/:id/sheet": at("item", "write"),
  "GET /api/items/:id/sheet/versions": at("item", "write"),
  "GET /api/items/:id/sheet/excel": at("item", "write"),
  "POST /api/groups/:id/items": at("group", "write"),
  "POST /api/groups/:id/deleted-pages/seen": at("group", "write"),
  "GET /api/items/:id": at("item", "write"),
  "PATCH /api/items/:id": at("item", "write"),
  "DELETE /api/items/:id": at("item", "write"),
  "PUT /api/items/:id/content": at("item", "write"),
  "GET /api/items/:id/export": at("item", "write"),
  "GET /api/items/:id/viewers": at("item", "write"),
  "POST /api/items/:id/undelete": at("item", "write"),
  "DELETE /api/items/:id/for-good": at("item", "write"),
  "GET /api/items/:id/versions": at("item", "write"),
  "GET /api/items/:id/versions/:number": at("item", "write"),
  "POST /api/items/:id/versions/:number/restore": at("item", "write"),
  "POST /api/items/:id/seen": at("item", "write"),
  // The pages that hold some words, for the command bar.
  "GET /api/groups/:id/pages/search": at("group", "write"),
  // What the workspace's agents spent on model use this month.
  "GET /api/groups/:id/spending-by-month": at("group", "write"),
  // The record of what the workspace's agents did, which anyone in the workspace may read.
  "GET /api/groups/:id/activity": at("group", "write"),
  "GET /api/groups/:id/threads": at("group", "write"),
  "GET /api/groups/:id/messages/search": at("group", "write"),
  "GET /api/groups/:id/notices": at("group", "write"),
  "POST /api/groups/:id/notices/:notice/dismiss": at("group", "write"),
  // The Design System (design-system.ts): everyone in the workspace who may change its pages reads and changes its
  // design systems, makes and deletes them, comments on them and sends a suggestion to its agent.
  "GET /api/groups/:id/design-systems": at("group", "write"),
  "GET /api/groups/:id/design-systems/stamp": at("group", "write"),
  "POST /api/groups/:id/design-systems": at("group", "write"),
  "GET /api/groups/:id/design-systems/:system": at("group", "write"),
  "PUT /api/groups/:id/design-systems/:system": at("group", "write"),
  "DELETE /api/groups/:id/design-systems/:system": at("group", "write"),
  "PUT /api/groups/:id/design-systems/:system/sections/:section": at("group", "write"),
  "POST /api/groups/:id/design-systems/:system/entries": at("group", "write"),
  "PUT /api/groups/:id/design-systems/:system/entries/:entry": at("group", "write"),
  "PUT /api/groups/:id/design-systems/:system/entries/:entry/place": at("group", "write"),
  "DELETE /api/groups/:id/design-systems/:system/entries/:entry": at("group", "write"),
  "GET /api/groups/:id/design-systems/:system/versions/:target": at("group", "write"),
  "POST /api/groups/:id/design-systems/:system/versions/:target/restore": at("group", "write"),
  "POST /api/groups/:id/design-systems/:system/comments": at("group", "write"),
  "PUT /api/groups/:id/design-systems/:system/comments/:comment": at("group", "write"),
  "DELETE /api/groups/:id/design-systems/:system/comments/:comment": at("group", "write"),
  "POST /api/groups/:id/design-systems/:system/ask": at("group", "write"),
  "GET /api/groups/:id/design-systems/:system/frame/:entry": at("group", "write"),
  // The Context center: anyone in the workspace may read and change its context files and decide the agents' proposals.
  "GET /api/workspaces/:id/context": at("group", "write"),
  "GET /api/workspaces/:id/context/files/:fileId": at("group", "write"),
  "PUT /api/workspaces/:id/context/files/:fileId": at("group", "write"),
  "GET /api/workspaces/:id/context/files/:fileId/versions": at("group", "write"),
  "GET /api/workspaces/:id/context/proposals": at("group", "write"),
  "GET /api/workspaces/:id/context/faults": at("group", "write"),
  // The guides of the Context center: anyone who may change the workspace's pages may list and move them.
  "GET /api/workspaces/:id/context/guides": at("group", "write"),
  "POST /api/workspaces/:id/context/guides/:pageId/move": at("group", "write"),
  "PUT /api/workspaces/:id/context/guides/:pageId": at("group", "write"),
  "POST /api/workspaces/:id/context/proposals/:proposalId/approve": at("group", "write"),
  "POST /api/workspaces/:id/context/proposals/:proposalId/refuse": at("group", "write"),
  // "Accept lessons by themselves" lets Catervas approve a proposal with no person, so switching it needs the settings right.
  "GET /api/workspaces/:id/context/settings": at("group", "write"),
  "PUT /api/workspaces/:id/context/settings": at("group", "settings"),
  // The code map: anyone who changes the context may read it and build it again for a connected repository.
  "GET /api/workspaces/:id/context/codemap": at("group", "write"),
  "POST /api/workspaces/:id/context/codemap/build": at("group", "write"),
  "GET /api/groups/:id/export": at("group", "settings"),
  "PUT /api/groups/:id/export": at("group", "settings"),
  "DELETE /api/groups/:id/export": at("group", "settings"),
  "POST /api/groups/:id/export/run": at("group", "settings"),
};

/**
 * Who may call a route. What an agent calls, under `/agent/` (its git sign-in and Catervas's own tools), proves
 * itself with the agent's own secret, which each route checks.
 */
export function accessOf(method: string, path: string): Access | undefined {
  if (path.startsWith("/agent/")) return secret;
  return ROUTE_ACCESS[`${method} ${path}`];
}

/** The refusal for a person who may not do something, in a sentence for them. */
function refusal(right: Right | "machine", inWorkspace: boolean): CatervasError {
  if (!inWorkspace) return new CatervasError(403, "You are not in this workspace.");
  if (right === "machine") return new CatervasError(403, "Only the owner of this Catervas can change its own settings.");
  return new CatervasError(403, `Only an Owner of this workspace can do that: ${RIGHTS[right].toLowerCase()}.`);
}

/** The one answer to "may this person do this in this workspace". */
export class Rights {
  constructor(private readonly store: Store) {}

  /** The agents whose history is being deleted now. A request for one is answered as if it were gone already. */
  readonly leaving = new Set<string>();

  /** Refuse, in the words for an agent that does not exist, when the agent is being deleted. */
  refuseLeaving(agentId: string): void {
    if (this.leaving.has(agentId)) throw new CatervasError(404, "There is no agent with that id.");
  }

  /** May this person do this here? */
  may(personId: string, right: Right, place: Place): boolean {
    if ("personal" in place) return place.personal === personId;
    const role = this.store.account.roleIn(place.groupId, personId);
    return role !== undefined && roleMay(role, right);
  }

  /** May this person reach this Catervas's own settings? Only its one owner may. */
  mayReachMachine(personId: string): boolean {
    return personId === DEFAULT_OWNER;
  }

  /** Refuse, with a sentence, unless the person may do this here. `refused` is said to a person of the workspace instead. */
  check(personId: string, right: Right, place: Place, refused?: string): void {
    if (this.may(personId, right, place)) return;
    const inWorkspace = "personal" in place ? false : this.store.account.roleIn(place.groupId, personId) !== undefined;
    if (inWorkspace && refused) throw new CatervasError(403, refused);
    throw refusal(right, inWorkspace);
  }

  /** The place an agent acts in, or null when there is no such agent. */
  placeOfAgent(agentId: string): Place | null {
    const record = this.store.agents.getAgent(agentId);
    if (!record) return null;
    const groupId = record.spec.group?.groupId;
    if (groupId && this.store.account.ownerOfGroup(groupId) !== undefined) return { groupId };
    // An owner named as earlier builds wrote it, such as "local", is this Catervas's one owner.
    const ownerId = this.store.account.person(record.spec.ownerId) ? record.spec.ownerId : DEFAULT_OWNER;
    return { personal: ownerId };
  }

  /**
   * The workspace of an artifact, a page or a design system, or null when there is none by that id. A spreadsheet kept
   * from before is none. The routes of one item then refuse a design system wherever only a page will do.
   */
  placeOfItem(itemId: string): { groupId: string } | null {
    const item = this.store.workspaces.getItem(itemId);
    return item?.kind === "page" || item?.kind === "design_system" || item?.kind === "sheet" ? { groupId: item.groupId } : null;
  }

  /** The place of a job: its workspace, or its agent's. */
  placeOfJob(jobId: string): Place | null {
    const job = this.store.workspaces.getJob(jobId);
    if (!job) return null;
    if (job.groupId) return { groupId: job.groupId };
    return job.agentId ? this.placeOfAgent(job.agentId) : null;
  }

  /** Where a call to this route acts, from its path and body, or null when what it names does not exist. */
  placeOf(where: Where, request: RouteRequest): Place | null {
    const params = request.params as Record<string, string | undefined>;
    const id = params.id ?? "";
    switch (where) {
      case "group":
        return this.store.account.ownerOfGroup(id) === undefined ? null : { groupId: id };
      case "agent":
        return this.placeOfAgent(id);
      case "item":
        return this.placeOfItem(id);
      case "job":
        return this.placeOfJob(id);
      case "run": {
        const run = this.store.workspaces.getRun(id);
        return run ? this.placeOfJob(run.jobId) : null;
      }
      default:
        return null;
    }
  }

  /**
   * Check a call before its route runs. Refuses with a sentence when the person may not make it, and with "not
   * found" when what it names does not exist, as the route itself would.
   */
  checkCall(access: Access, personId: string | null, request: RouteRequest): void {
    if (access.where === "open" || access.where === "agent-secret") return;
    if (personId === null) throw Object.assign(new CatervasError(401, "Not signed in to this Catervas daemon."), { signedOut: true });
    if (access.where === "signed-in") return;
    if (access.where === "machine") {
      if (!this.mayReachMachine(personId)) throw refusal("machine", true);
      return;
    }
    if (access.where === "body-group") {
      const groupId = (request.body as { groupId?: unknown } | undefined)?.groupId;
      if (typeof groupId !== "string") return;
      if (this.store.account.ownerOfGroup(groupId) === undefined) throw new CatervasError(404, "There is no such workspace.");
      this.check(personId, access.right!, { groupId });
      return;
    }
    if (access.where === "agent") this.refuseLeaving((request.params as Record<string, string | undefined>).id ?? "");
    const place = this.placeOf(access.where, request);
    // What does not exist is left to the route, which says so in its own words.
    if (place === null) return;
    this.check(personId, access.right!, place, access.refused);
  }
}
