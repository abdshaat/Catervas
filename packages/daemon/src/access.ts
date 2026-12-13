import { BoardScope, DEFAULT_OWNER, RIGHTS, roleMay, type Right } from "@catervas/core";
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
  /** The page, spreadsheet or design `:id`. */
  | "item"
  /** The folder `:id`. */
  | "folder"
  /** The job `:id`. */
  | "job"
  /** The run `:id` of a job. */
  | "run"
  /** The whiteboard `:id` of a workspace. */
  | "board-id"
  /** The whiteboard named by `:kind` and `:id`: a workspace's, or an agent's in no workspace. */
  | "board"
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

/**
 * The refusal for a Member who tries to open the workspace's mailbox. The mailbox belongs to the workspace, and only
 * its Owners connect, read and disconnect it; no person connects a private mailbox (owner, 5 December 2026).
 */
const MAILBOX_REFUSED = "Only an Owner of this workspace can open its mailbox. The mailbox belongs to the workspace, and its Owners look after it.";

/** Who may call each route, by its method and path. */
export const ROUTE_ACCESS: Readonly<Record<string, Access>> = {
  "GET /api/health": open,
  "POST /api/auth": open,
  "GET /api/oauth/callback": open,
  "GET /api/openrouter/callback": open,
  "GET /api/visibility/openrouter/back/:state": open,
  "GET /api/visibility/wordpress/back/:state": open,

  // What any signed-in person may read: what Catervas offers, and the lists cut to what they may see.
  "GET /api/harnesses": signedIn,
  "GET /api/toolchains": signedIn,
  "GET /api/catalog": signedIn,
  "GET /api/skill-catalog": signedIn,
  "GET /api/ecosystems": signedIn,
  "GET /api/runtimes": signedIn,
  "GET /api/github": signedIn,
  "GET /api/agents": signedIn,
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
  "GET /api/connectors": machine,
  "POST /api/connectors": machine,
  "DELETE /api/connectors/:id": machine,
  "GET /api/skills": machine,
  "POST /api/skills": machine,
  "DELETE /api/skills/:name": machine,
  "POST /api/skills/from-catalog": machine,
  "GET /api/doctor": machine,
  "GET /api/update": machine,
  "GET /api/backups": machine,
  "GET /api/loop-settings": machine,
  "PUT /api/loop-settings": machine,
  "POST /api/backups": machine,
  "GET /api/harness-accounts": machine,
  "POST /api/harness-accounts": machine,
  "DELETE /api/harness-accounts/:id": machine,
  "GET /api/discord": machine,
  "PUT /api/discord": machine,
  "DELETE /api/discord": machine,
  "GET /api/first-use": machine,
  "PUT /api/first-use": machine,
  "GET /api/voice": machine,
  "PUT /api/voice": machine,
  "DELETE /api/voice": machine,
  "POST /api/voice/transcribe": machine,
  "GET /api/own-apps": machine,
  "PUT /api/own-apps/:provider": machine,
  "DELETE /api/own-apps/:provider": machine,
  "POST /api/github/sign-in": machine,
  "GET /api/github/sign-in/:id": machine,
  "DELETE /api/github/accounts/:id": machine,
  "GET /api/github/accounts/:id/repositories": machine,
  "PUT /api/groups/order": machine,

  // An agent.
  "GET /api/agents/:id": at("agent", "converse"),
  "GET /api/agents/:id/files": at("agent", "converse"),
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
  "GET /api/agents/:id/sessions/:session/overview": at("agent", "converse"),
  "GET /api/agents/:id/events": at("agent", "converse"),
  "GET /api/agents/:id/slack": at("agent", "converse"),
  "GET /api/agents/:id/connection-changes": at("agent", "converse"),
  "POST /api/agents/:id/permissions/:permission": at("agent", "answer"),
  "POST /api/agents/:id/sessions/:session/questions/:question": at("agent", "converse"),
  "POST /api/agents/:id/start": at("agent", "run"),
  "POST /api/agents/:id/stop": at("agent", "run"),
  "POST /api/agents/:id/restart": at("agent", "run"),
  "PATCH /api/agents/:id": at("agent", "manage-agents"),
  "DELETE /api/agents/:id": at("agent", "manage-agents"),
  "POST /api/agents/:id/duplicate": at("agent", "manage-agents"),
  "GET /api/agents/:id/export": at("agent", "manage-agents"),
  "PUT /api/agents/:id/options/:option": at("agent", "manage-agents"),
  "PUT /api/agents/:id/model-pick": at("agent", "manage-agents"),
  "PUT /api/agents/:id/files/:name": at("agent", "manage-agents"),
  "POST /api/agents/:id/skills": at("agent", "manage-agents"),
  "DELETE /api/agents/:id/skills/:name": at("agent", "manage-agents"),
  "POST /api/agents/:id/repositories": at("agent", "manage-agents"),
  "POST /api/agents/:id/connectors": at("agent", "manage-connections"),
  "POST /api/agents/:id/ecosystems": at("agent", "manage-connections"),
  "DELETE /api/agents/:id/connectors/:name": at("agent", "manage-connections"),
  "GET /api/agents/:id/access": at("agent", "manage-connections"),
  "PUT /api/agents/:id/access/:name": at("agent", "manage-connections"),
  "PUT /api/agents/:id/connectors/:name/keys": at("agent", "manage-connections"),
  "POST /api/agents/:id/connectors/:name/sign-in": at("agent", "manage-connections"),
  "DELETE /api/agents/:id/connectors/:name/sign-in": at("agent", "manage-connections"),
  "POST /api/agents/:id/harness/sign-in": at("agent", "manage-connections"),
  "PUT /api/agents/:id/harness/key": at("agent", "manage-connections"),
  "POST /api/agents/:id/harness/openrouter": at("agent", "manage-connections"),
  "DELETE /api/agents/:id/harness/sign-in/:method": at("agent", "manage-connections"),
  "PUT /api/agents/:id/slack": at("agent", "manage-connections"),
  "DELETE /api/agents/:id/slack": at("agent", "manage-connections"),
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
  // Handing a workspace over to its client when the work ends (card kcard_81607cadb1): the whole workspace as one
  // file, and closing it with its agents and sign-ins. Both are for whoever may delete the workspace.
  "GET /api/groups/:id/export/download": at("group", "delete-workspace"),
  "POST /api/groups/:id/close": at("group", "delete-workspace"),
  // Which repositories the workspace's agents work on is a setting of the workspace, like its GitHub account.
  "GET /api/groups/:id/repositories": at("group", "converse"),
  "PUT /api/groups/:id/repositories": at("group", "settings"),
  // The workspace's Model center: its keys, subscriptions and their order (owner, 12 December 2026).
  "GET /api/groups/:id/model-center": at("group", "settings"),
  "POST /api/groups/:id/model-center/keys": at("group", "settings"),
  "POST /api/groups/:id/model-center/chatgpt": at("group", "settings"),
  "PATCH /api/groups/:id/model-center/sources/:source": at("group", "settings"),
  "DELETE /api/groups/:id/model-center/sources/:source": at("group", "settings"),
  "PUT /api/groups/:id/model-center/order": at("group", "settings"),
  "PUT /api/groups/:id/model-center/at-limit": at("group", "settings"),
  "GET /api/groups/:id/members": at("group", "converse"),
  "GET /api/groups/:id/connection-changes": at("group", "converse"),
  "POST /api/groups/:id/invitations": at("group", "manage-people"),
  "DELETE /api/groups/:id/invitations/:invitation": at("group", "manage-people"),
  "PUT /api/groups/:id/members/:person": at("group", "manage-people"),
  "DELETE /api/groups/:id/members/:person": at("group", "manage-people"),
  "POST /api/groups/:id/connectors": at("group", "manage-connections"),
  "DELETE /api/groups/:id/connectors/:name": at("group", "manage-connections"),
  "GET /api/groups/:id/access": at("group", "manage-connections"),
  "PUT /api/groups/:id/access/:name": at("group", "manage-connections"),
  "PUT /api/groups/:id/connectors/:name/keys": at("group", "manage-connections"),
  "POST /api/groups/:id/connectors/:name/sign-in": at("group", "manage-connections"),
  "DELETE /api/groups/:id/connectors/:name/sign-in": at("group", "manage-connections"),
  "POST /api/groups/:id/skills": at("group", "manage-agents"),
  "DELETE /api/groups/:id/skills/:name": at("group", "manage-agents"),
  "GET /api/groups/:id/goal": at("group", "converse"),
  "POST /api/groups/:id/goal/start": at("group", "run"),

  // What a workspace's people make together: whiteboards, jobs, pictures, pages, spreadsheets, designs, folders, cards.
  "POST /api/groups/:id/boards": at("group", "write"),
  "PATCH /api/boards/board/:id": at("board-id", "write"),
  "DELETE /api/boards/board/:id": at("board-id", "write"),
  "GET /api/boards/:kind/:id": at("board", "write"),
  "PUT /api/boards/:kind/:id": at("board", "write"),
  "GET /api/groups/:id/jobs": at("group", "write"),
  "POST /api/groups/:id/jobs": at("group", "write"),
  "GET /api/jobs/:id": at("job", "write"),
  "PUT /api/jobs/:id": at("job", "write"),
  "PUT /api/jobs/:id/switch": at("job", "write"),
  "POST /api/jobs/:id/run": at("job", "write"),
  "GET /api/jobs/:id/runs": at("job", "write"),
  "DELETE /api/jobs/:id": at("job", "write"),
  "PUT /api/jobs/:id/drawing": at("job", "write"),
  "PUT /api/jobs/:id/connectors/:name/keys": at("job", "write"),
  "DELETE /api/jobs/:id/drawing": at("job", "write"),
  "PUT /api/jobs/:kind/:id/:workflow": at("board", "write"),
  "POST /api/jobs/:kind/:id/:workflow/run": at("board", "write"),
  "GET /api/jobs/:kind/:id/:workflow/runs": at("board", "write"),
  "POST /api/job-runs/:id/stop": at("run", "write"),
  "POST /api/groups/:id/files": at("group", "write"),
  "GET /api/groups/:id/files": at("group", "write"),
  "GET /api/groups/:id/files/:fileId": at("group", "write"),
  "POST /api/groups/:id/items": at("group", "write"),
  "POST /api/groups/:id/designs": at("group", "write"),
  "POST /api/groups/:id/deleted-pages/seen": at("group", "write"),
  "POST /api/groups/:id/folders": at("group", "write"),
  "PATCH /api/folders/:id": at("folder", "write"),
  "DELETE /api/folders/:id": at("folder", "write"),
  "GET /api/items/:id": at("item", "write"),
  "PATCH /api/items/:id": at("item", "write"),
  "DELETE /api/items/:id": at("item", "write"),
  "PUT /api/items/:id/content": at("item", "write"),
  "GET /api/items/:id/connections": at("item", "write"),
  "GET /api/items/:id/viewers": at("item", "write"),
  "POST /api/items/:id/changes": at("item", "write"),
  "POST /api/items/:id/ask": at("item", "write"),
  "POST /api/items/:id/agent-change/undo": at("item", "write"),
  "DELETE /api/items/:id/agent-change": at("item", "write"),
  "POST /api/items/:id/undelete": at("item", "write"),
  "DELETE /api/items/:id/for-good": at("item", "write"),
  "GET /api/items/:id/versions": at("item", "write"),
  "GET /api/items/:id/versions/:number": at("item", "write"),
  "POST /api/items/:id/versions/:number/restore": at("item", "write"),
  "POST /api/items/:id/seen": at("item", "write"),
  // The pages that hold some words, for the command bar (card kcard_c288074ce2).
  "GET /api/groups/:id/pages/search": at("group", "write"),
  "GET /api/groups/:id/kanban": at("group", "write"),
  // What the workspace's agents spent on model use this month (card kcard_b5862c31bc).
  "GET /api/groups/:id/spending-by-month": at("group", "write"),
  // The record of what the workspace's agents did, which anyone in the workspace may read (card kcard_0ccf1ad774).
  "GET /api/groups/:id/activity": at("group", "write"),
  "POST /api/groups/:id/kanban/columns": at("group", "write"),
  "PATCH /api/groups/:id/kanban/columns/:column": at("group", "write"),
  "DELETE /api/groups/:id/kanban/columns/:column": at("group", "write"),
  "POST /api/groups/:id/kanban/cards": at("group", "write"),
  "GET /api/groups/:id/kanban/cards/:card": at("group", "write"),
  // What each card's agent does with it, for the marks on the board's tiles; the route leaves out agents the person may not read (card kcard_669f08a4a7).
  "GET /api/groups/:id/kanban/work": at("group", "write"),
  "PATCH /api/groups/:id/kanban/cards/:card": at("group", "write"),
  "POST /api/groups/:id/kanban/cards/:card/move": at("group", "write"),
  "POST /api/groups/:id/kanban/cards/:card/epic/start": at("group", "write"),
  "POST /api/groups/:id/kanban/cards/:card/epic/pause": at("group", "write"),
  // Checked again in the route: the person must be an Owner of both workspaces.
  "POST /api/groups/:id/kanban/move-to-workspace": at("group", "settings"),
  // Visibility: everyone in the workspace reads the report and describes the brand; connecting Google and choosing
  // its sites is a connection, like the workspace's other sign-ins.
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
  "POST /api/groups/:id/design-systems/:system/comments": at("group", "write"),
  "PUT /api/groups/:id/design-systems/:system/comments/:comment": at("group", "write"),
  "DELETE /api/groups/:id/design-systems/:system/comments/:comment": at("group", "write"),
  "POST /api/groups/:id/design-systems/:system/ask": at("group", "write"),
  "GET /api/groups/:id/design-systems/:system/frame/:entry": at("group", "write"),
  "GET /api/groups/:id/visibility": at("group", "write"),
  "GET /api/groups/:id/visibility/report": at("group", "write"),
  "GET /api/groups/:id/visibility/fixes": at("group", "write"),
  "PUT /api/groups/:id/visibility/fixes/:fix": at("group", "write"),
  "POST /api/groups/:id/visibility/fixes/:fix/draft": at("group", "write"),
  "GET /api/groups/:id/visibility/drafts": at("group", "write"),
  "PUT /api/groups/:id/visibility/drafts/limits": at("group", "manage-connections"),
  "PUT /api/groups/:id/visibility/publishing": at("group", "manage-connections"),
  "PUT /api/groups/:id/visibility/publishing/auto": at("group", "manage-connections"),
  "GET /api/groups/:id/visibility/wordpress": at("group", "write"),
  "POST /api/groups/:id/visibility/wordpress/connect": at("group", "write"),
  "PUT /api/groups/:id/visibility/wordpress/account": at("group", "write"),
  "DELETE /api/groups/:id/visibility/wordpress/account": at("group", "write"),
  "POST /api/groups/:id/visibility/drafts/:draft/publish": at("group", "write"),
  "PUT /api/groups/:id/visibility/drafts/:draft/state": at("group", "write"),
  "PUT /api/groups/:id/visibility/drafts/:draft": at("group", "write"),
  "DELETE /api/groups/:id/visibility/drafts/:draft": at("group", "write"),
  "PUT /api/groups/:id/visibility/brand": at("group", "write"),
  "PUT /api/groups/:id/visibility/settings": at("group", "write"),
  "POST /api/groups/:id/visibility/refresh": at("group", "write"),
  "POST /api/groups/:id/visibility/connect": at("group", "manage-connections"),
  "DELETE /api/groups/:id/visibility/connect": at("group", "manage-connections"),
  "GET /api/groups/:id/visibility/google-sites": at("group", "manage-connections"),
  "PUT /api/groups/:id/visibility/sites": at("group", "manage-connections"),
  "POST /api/groups/:id/visibility/openrouter": at("group", "manage-connections"),
  "PUT /api/groups/:id/visibility/openrouter": at("group", "manage-connections"),
  "DELETE /api/groups/:id/visibility/openrouter": at("group", "manage-connections"),
  "PUT /api/groups/:id/visibility/ai": at("group", "manage-connections"),
  "PUT /api/groups/:id/visibility/questions": at("group", "write"),
  "POST /api/groups/:id/visibility/questions/suggest": at("group", "write"),
  "POST /api/groups/:id/visibility/brand/suggest": at("group", "write"),
  "POST /api/groups/:id/visibility/ask": at("group", "write"),
  "GET /api/groups/:id/visibility/answers": at("group", "write"),
  "PUT /api/groups/:id/visibility/answers/recommends": at("group", "write"),
  "GET /api/groups/:id/export": at("group", "settings"),
  "PUT /api/groups/:id/export": at("group", "settings"),
  "DELETE /api/groups/:id/export": at("group", "settings"),
  "POST /api/groups/:id/export/run": at("group", "settings"),
  "POST /api/groups/:id/kanban/cards/:card/comments": at("group", "write"),
  "POST /api/groups/:id/kanban/cards/:card/answer": at("group", "write"),
  "DELETE /api/groups/:id/kanban/cards/:card": at("group", "write"),
  "POST /api/groups/:id/kanban/cards/:card/files": at("group", "write"),
  "DELETE /api/groups/:id/kanban/cards/:card/files/:fileId": at("group", "write"),
  // The workspace's mailbox. Anyone in the workspace may see whether one is connected; everything else is an
  // Owner's: reading it, writing and sending, and signing in.
  "GET /api/groups/:id/email": at("group", "write"),
  "POST /api/groups/:id/email/sign-in": at("group", "manage-connections", MAILBOX_REFUSED),
  "DELETE /api/groups/:id/email/sign-in": at("group", "manage-connections", MAILBOX_REFUSED),
  "PUT /api/groups/:id/email/settings": at("group", "manage-connections", MAILBOX_REFUSED),
  "GET /api/groups/:id/email/messages": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/message": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/compose": at("group", "manage-connections", MAILBOX_REFUSED),
  "PATCH /api/groups/:id/email/drafts": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/drafts/send": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/drafts/delete": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/archive": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/mark": at("group", "manage-connections", MAILBOX_REFUSED),
  // Email with the workspace's own domains, as the Outlook mailbox: anyone in the workspace may see which domains it
  // has; signing in to Cloudflare, changing domains and aliases, and reading the mail are an Owner's.
  "GET /api/groups/:id/email/domains": at("group", "write"),
  "POST /api/groups/:id/email/domains/sign-in": at("group", "manage-connections", MAILBOX_REFUSED),
  "DELETE /api/groups/:id/email/domains/sign-in": at("group", "manage-connections", MAILBOX_REFUSED),
  "GET /api/groups/:id/email/domains/zones": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/domains": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/domains/check": at("group", "manage-connections", MAILBOX_REFUSED),
  "DELETE /api/groups/:id/email/domains/:domain": at("group", "manage-connections", MAILBOX_REFUSED),
  "POST /api/groups/:id/email/domains/:domain/aliases": at("group", "manage-connections", MAILBOX_REFUSED),
  "PUT /api/groups/:id/email/aliases/:alias": at("group", "manage-connections", MAILBOX_REFUSED),
  "DELETE /api/groups/:id/email/aliases/:alias": at("group", "manage-connections", MAILBOX_REFUSED),
  "GET /api/groups/:id/email/aliases/:alias/messages": at("group", "manage-connections", MAILBOX_REFUSED),
  "GET /api/groups/:id/email/domain-messages/:message": at("group", "manage-connections", MAILBOX_REFUSED),
  "PATCH /api/groups/:id/email/domain-messages/:message": at("group", "manage-connections", MAILBOX_REFUSED),
  "DELETE /api/groups/:id/email/domain-messages/:message": at("group", "manage-connections", MAILBOX_REFUSED),
};

/**
 * Who may call a route. What an agent calls, under `/agent/` (its git sign-in and Catervas's own connections),
 * and `/mcp/` (its connectors), proves itself with the agent's own secret, which each route checks.
 */
export function accessOf(method: string, path: string): Access | undefined {
  if (path.startsWith("/agent/") || path.startsWith("/mcp/")) return secret;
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

  /** The workspace of a page, spreadsheet or design, or null when there is none by that id. */
  placeOfItem(itemId: string): { groupId: string } | null {
    const item = this.store.workspaces.getItem(itemId);
    return item ? { groupId: item.groupId } : null;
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
      case "folder": {
        const folder = this.store.workspaces.getFolder(id);
        return folder ? { groupId: folder.groupId } : null;
      }
      case "job":
        return this.placeOfJob(id);
      case "run": {
        const run = this.store.workspaces.getRun(id);
        return run ? this.placeOfJob(run.jobId) : null;
      }
      case "board-id": {
        const entry = this.store.workspaces.boardEntry(id);
        return entry ? { groupId: entry.groupId } : null;
      }
      case "board": {
        const scope = BoardScope.safeParse({ kind: params.kind, id: params.id });
        if (!scope.success) return null;
        if (scope.data.kind === "agent") return this.placeOfAgent(scope.data.id);
        const entry = this.store.workspaces.boardEntry(scope.data.id);
        return entry ? { groupId: entry.groupId } : null;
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
    const place = this.placeOf(access.where, request);
    // What does not exist is left to the route, which says so in its own words.
    if (place === null) return;
    this.check(personId, access.right!, place, access.refused);
  }
}
