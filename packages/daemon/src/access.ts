import { CatervasError } from "./errors.js";
import type { RouteRequest } from "./routes.js";
import type { Store } from "./store.js";

/**
 * One check for every call: is the caller signed in, and is what the call names still there? Every web route names, in
 * `ROUTE_ACCESS`, who may reach it, and the daemon checks that before the route runs. A route that names nothing stops
 * the daemon from starting, so a new route cannot be added without saying who may call it.
 */

/** Who may reach a route, and what it acts on. */
export type Where =
  /** Reached before signing in. */
  | "open"
  /** Reached by an agent, which proves itself with its own secret; the route checks that itself. */
  | "agent-secret"
  /** The settings of this Catervas itself. No phone reaches one (phones/phone-routes.ts). */
  | "machine"
  /** The signed-in person, for what belongs to no one workspace or agent. */
  | "signed-in"
  /** The workspace `:id`. */
  | "group"
  /** The agent `:id`. */
  | "agent"
  /** The page `:id`. */
  | "item"
  /** The job `:id`. */
  | "job"
  /** The run `:id` of a job. */
  | "run"
  /** The workspace named by `groupId` in the body, or no workspace when it names none. */
  | "body-group";

/** Who may call each route, by its method and path. */
export const ROUTE_ACCESS: Readonly<Record<string, Where>> = {
  "GET /api/health": "open",
  "POST /api/auth": "open",
  // The random number of this start, over which the dashboard's page makes its proof. It is no secret.
  "GET /api/auth": "open",
  // The browser's return from the account service, protected by its one-time state.
  "GET /api/account/callback": "open",

  // What belongs to no one workspace or agent: what Catervas offers, and the lists of everything.
  "GET /api/harnesses": "signed-in",
  "GET /api/toolchains": "signed-in",
  "GET /api/skill-catalog": "signed-in",
  "GET /api/skill-catalog/:name": "signed-in",
  "GET /api/ecosystems": "signed-in",
  "GET /api/runtimes": "signed-in",
  "GET /api/github": "signed-in",
  "GET /api/agents": "signed-in",
  "GET /api/usage": "signed-in",
  "POST /api/usage/measure": "signed-in",
  "GET /api/groups": "signed-in",
  "GET /api/goals": "signed-in",
  "GET /api/jobs": "signed-in",
  "GET /api/host": "signed-in",
  "POST /api/groups": "signed-in",
  // A new agent in the workspace that the body names, or in none.
  "POST /api/agents": "body-group",
  "POST /api/agents/import": "body-group",

  // This machine's own settings.
  "POST /api/harnesses/:id/install": "machine",
  "GET /api/harnesses/signed-in": "machine",
  "GET /api/skills": "machine",
  "POST /api/skills": "machine",
  "DELETE /api/skills/:name": "machine",
  "POST /api/skills/from-catalog": "machine",
  "GET /api/skills/:name": "machine",
  "POST /api/skills/from-agent": "machine",
  "GET /api/doctor": "machine",
  // Whether Catervas starts when the person signs in to this computer. Not for phones: it changes the computer.
  "GET /api/autostart": "machine",
  "PUT /api/autostart": "machine",
  "GET /api/update": "machine",
  // Not for phones (phones/phone-routes.ts): the person starts an update at the computer that it changes.
  "POST /api/update": "machine",
  "GET /api/backups": "machine",
  "GET /api/backups/progress": "machine",
  "GET /api/storage": "machine",
  "POST /api/storage/measure": "machine",
  "POST /api/storage/clean": "machine",
  "DELETE /api/backups/progress": "machine",
  "GET /api/loop-settings": "machine",
  "PUT /api/loop-settings": "machine",
  "GET /api/question-settings": "machine",
  "PUT /api/question-settings": "machine",
  "POST /api/backups": "machine",
  "GET /api/discord": "machine",
  "PUT /api/discord": "machine",
  "POST /api/discord/owner": "machine",
  "DELETE /api/discord": "machine",
  "GET /api/first-use": "machine",
  "PUT /api/first-use": "machine",
  "GET /api/voice": "machine",
  "PUT /api/voice": "machine",
  "DELETE /api/voice": "machine",
  "POST /api/voice/transcribe": "machine",
  // The optional Catervas account belongs to the person whose computer this is.
  "GET /api/account": "machine",
  "POST /api/account/sign-in": "machine",
  "POST /api/account/skip": "machine",
  "POST /api/account/refresh": "machine",
  "POST /api/account/sign-out": "machine",
  "POST /api/auth/code": "machine",
  // Phones that control this computer: never a phone itself (phones/phone-routes.ts).
  "GET /api/phones": "machine",
  "PUT /api/phones": "machine",
  "POST /api/phones/pairing": "machine",
  "DELETE /api/phones/pairing": "machine",
  "DELETE /api/phones/:id": "machine",
  "POST /api/phones/:id/allow": "machine",
  "GET /api/own-apps": "machine",
  "PUT /api/own-apps/:provider": "machine",
  "DELETE /api/own-apps/:provider": "machine",
  "POST /api/github/sign-in": "machine",
  "GET /api/github/sign-in/:id": "machine",
  "DELETE /api/github/sign-in/:id": "machine",
  "DELETE /api/github/accounts/:id": "machine",
  "GET /api/github/accounts/:id/installation": "machine",
  "GET /api/github/accounts/:id/repositories": "machine",
  "PUT /api/groups/order": "machine",

  // An agent.
  "GET /api/agents/:id": "agent",
  "GET /api/agents/:id/files": "agent",
  "GET /api/agents/:id/skills": "agent",
  "GET /api/agents/:id/skills/:name": "agent",
  "GET /api/agents/:id/previews": "agent",
  "GET /api/agents/:id/usage": "agent",
  "GET /api/agents/:id/sessions": "agent",
  "POST /api/agents/:id/sessions": "agent",
  "DELETE /api/agents/:id/sessions/:session": "agent",
  "POST /api/agents/:id/sessions/:session/prompt": "agent",
  "POST /api/agents/:id/sessions/:session/steer": "agent",
  "POST /api/agents/:id/sessions/:session/waiting": "agent",
  "PUT /api/agents/:id/sessions/:session/waiting/choices": "agent",
  "POST /api/agents/:id/sessions/:session/waiting/:message/take-back": "agent",
  "POST /api/agents/:id/sessions/:session/waiting/:message/now": "agent",
  "POST /api/agents/:id/uploads": "agent",
  "POST /api/agents/:id/sessions/:session/cancel": "agent",
  "GET /api/agents/:id/sessions/:session/history": "agent",
  "GET /api/agents/:id/sessions/:session/marks": "agent",
  "GET /api/agents/:id/messages/search": "agent",
  "GET /api/agents/:id/sessions/:session/overview": "agent",
  "GET /api/agents/:id/sessions/:session/file": "agent",
  "GET /api/agents/:id/sessions/:session/pull-request": "agent",
  "POST /api/agents/:id/sessions/:session/pull-request/merge": "agent",
  "GET /api/agents/:id/sessions/:session/usage": "agent",
  "GET /api/agents/:id/events": "agent",
  "GET /api/agents/:id/slack": "agent",
  "GET /api/agents/:id/chat-keys": "agent",
  "POST /api/agents/:id/permissions/:permission": "agent",
  "POST /api/agents/:id/sessions/:session/questions/:question": "agent",
  "POST /api/agents/:id/sessions/:session/requests/:request/close": "agent",
  "POST /api/agents/:id/sessions/:session/settle": "agent",
  "POST /api/agents/:id/sessions/:session/go-on": "agent",
  "POST /api/agents/:id/start": "agent",
  "POST /api/agents/:id/stop": "agent",
  "POST /api/agents/:id/restart": "agent",
  "POST /api/agents/:id/restart-waiting/close": "agent",
  "PATCH /api/agents/:id": "agent",
  "DELETE /api/agents/:id": "agent",
  "POST /api/agents/:id/duplicate": "agent",
  "GET /api/agents/:id/export": "agent",
  "PUT /api/agents/:id/options/:option": "agent",
  "POST /api/agents/:id/options/learn": "agent",
  "GET /api/agents/:id/services": "agent",
  "GET /api/agents/:id/allowed": "agent",
  "POST /api/agents/:id/allowed/remove": "agent",
  "PUT /api/agents/:id/sessions/:session/options/:option": "agent",
  "PUT /api/agents/:id/files/:name": "agent",
  "POST /api/agents/:id/skills": "agent",
  "DELETE /api/agents/:id/skills/:name": "agent",
  "POST /api/agents/:id/repositories": "agent",
  "POST /api/agents/:id/project-repository": "agent",
  "POST /api/agents/:id/ecosystems": "agent",
  "PUT /api/agents/:id/slack": "agent",
  "POST /api/agents/:id/slack/code": "agent",
  "DELETE /api/agents/:id/slack": "agent",
  "DELETE /api/agents/:id/chat-keys/:key": "agent",
  "GET /api/agents/:id/jobs": "agent",
  "POST /api/agents/:id/jobs": "agent",
  "GET /api/agents/:id/loops": "agent",
  "POST /api/agents/:id/loops": "agent",
  "POST /api/agents/:id/loops/describe": "agent",
  "PUT /api/agents/:id/loops/:loop": "agent",
  "DELETE /api/agents/:id/loops/:loop": "agent",
  "POST /api/agents/:id/loops/:loop/start": "agent",
  "POST /api/agents/:id/loops/:loop/stop": "agent",
  "POST /api/agents/:id/loops/:loop/template": "agent",
  "GET /api/agents/:id/loop-templates": "agent",
  "PUT /api/agents/:id/loop-templates/:template": "agent",
  "DELETE /api/agents/:id/loop-templates/:template": "agent",

  // A workspace.
  "PATCH /api/groups/:id": "group",
  "DELETE /api/groups/:id": "group",
  // Handing a workspace over to its client when the work ends: the whole workspace as one
  // file, and closing it with its agents and sign-ins.
  "GET /api/groups/:id/export/download": "group",
  "POST /api/groups/:id/close": "group",
  // Which repositories the workspace's agents work on is a setting of the workspace, like its GitHub account.
  "GET /api/groups/:id/code-review": "group",
  "POST /api/groups/:id/code-review": "group",
  "PUT /api/groups/:id/code-review": "group",
  "GET /api/groups/:id/repositories": "group",
  "PUT /api/groups/:id/repositories": "group",
  // Each agent's own Model center: its keys, subscriptions and their order (owner, 20 December 2026).
  "GET /api/agents/:id/model-center": "agent",
  "POST /api/agents/:id/model-center/keys": "agent",
  "POST /api/agents/:id/model-center/chatgpt": "agent",
  "POST /api/agents/:id/model-center/sign-in/stop": "agent",
  "PATCH /api/agents/:id/model-center/sources/:source": "agent",
  "POST /api/agents/:id/model-center/sources/:source/test": "agent",
  "DELETE /api/agents/:id/model-center/sources/:source": "agent",
  "PUT /api/agents/:id/model-center/order": "agent",
  "PUT /api/agents/:id/model-center/continue-after-limit": "agent",
  "PUT /api/agents/:id/model-center/at-limit": "agent",
  // The "/" menu of a phone (phones/phone-commands.ts).
  "GET /api/agents/:id/commands": "agent",
  "GET /api/agents/:id/sessions/:session/commands": "agent",
  "PUT /api/agents/:id/sessions/:session/choice": "agent",
  // Files, steps and what a thread came to, in the pieces that a phone can take (phones/phone-reading.ts).
  "PUT /api/agents/:id/uploads/:upload": "agent",
  "GET /api/agents/:id/sessions/:session/sent/:event/:index/:piece": "agent",
  "GET /api/groups/:id/given/:file/:piece": "group",
  "GET /api/agents/:id/sessions/:session/steps/:event": "agent",
  "GET /api/agents/:id/sessions/:session/about": "agent",
  // The same sign-ins in the few steps that a phone may take (phones/phone-setup.ts).
  "GET /api/agents/:id/plan": "agent",
  "POST /api/agents/:id/plan/sign-in": "agent",
  "POST /api/agents/:id/plan/code": "agent",
  "POST /api/agents/:id/plan/stop": "agent",
  "GET /api/groups/:id/artifacts": "group",
  "GET /api/groups/:id/artifacts/:artifact": "group",
  "POST /api/new-workspace": "signed-in",
  // The person's own Claude account behind an agent on Claude Code, and which of its connectors the agent may use.
  "GET /api/agents/:id/claude-connectors": "agent",
  "POST /api/agents/:id/claude-connectors/sign-in": "agent",
  "POST /api/agents/:id/claude-connectors/code": "agent",
  "DELETE /api/agents/:id/claude-connectors/sign-in": "agent",
  "DELETE /api/agents/:id/claude-connectors/account": "agent",
  "POST /api/agents/:id/claude-connectors/choose": "agent",
  "POST /api/agents/:id/claude-connectors/refresh": "agent",
  "PUT /api/agents/:id/claude-connectors/allowed": "agent",
  "PUT /api/agents/:id/claude-connectors/removed": "agent",
  // The person's own ChatGPT account behind an agent on Codex, and what of it the agent may use.
  "GET /api/agents/:id/chatgpt-connectors": "agent",
  "POST /api/agents/:id/chatgpt-connectors/choose": "agent",
  "POST /api/agents/:id/chatgpt-connectors/refresh": "agent",
  "PUT /api/agents/:id/chatgpt-connectors/allowed": "agent",
  "GET /api/groups/:id/skills/:name": "group",
  "POST /api/groups/:id/skills": "group",
  "DELETE /api/groups/:id/skills/:name": "group",
  "GET /api/groups/:id/goal": "group",
  "POST /api/groups/:id/goal/start": "group",

  // What a workspace holds: jobs, pictures, pages, sheets.
  "GET /api/groups/:id/jobs": "group",
  "POST /api/groups/:id/jobs": "group",
  "GET /api/jobs/:id": "job",
  "PUT /api/jobs/:id": "job",
  "PUT /api/jobs/:id/switch": "job",
  "POST /api/jobs/:id/run": "job",
  "GET /api/jobs/:id/runs": "job",
  "DELETE /api/jobs/:id": "job",
  "POST /api/job-runs/:id/stop": "run",
  "POST /api/groups/:id/files": "group",
  "GET /api/groups/:id/files": "group",
  "GET /api/groups/:id/files/:fileId": "group",
  "POST /api/groups/:id/whiteboards": "group",
  "GET /api/items/:id/whiteboard": "item",
  "PUT /api/items/:id/whiteboard": "item",
  "GET /api/items/:id/whiteboard/versions": "item",
  "GET /api/items/:id/whiteboard/svg": "item",
  "POST /api/groups/:id/sheets": "group",
  "GET /api/items/:id/sheet": "item",
  "PUT /api/items/:id/sheet": "item",
  "GET /api/items/:id/sheet/versions": "item",
  "GET /api/items/:id/sheet/excel": "item",
  "POST /api/groups/:id/items": "group",
  "POST /api/groups/:id/deleted-pages/seen": "group",
  "GET /api/items/:id": "item",
  "PATCH /api/items/:id": "item",
  "DELETE /api/items/:id": "item",
  "PUT /api/items/:id/content": "item",
  "GET /api/items/:id/export": "item",
  "POST /api/items/:id/undelete": "item",
  "DELETE /api/items/:id/for-good": "item",
  "GET /api/items/:id/versions": "item",
  "GET /api/items/:id/versions/:number": "item",
  "POST /api/items/:id/versions/:number/restore": "item",
  "POST /api/items/:id/seen": "item",
  // The pages that hold some words, for the command bar.
  "GET /api/groups/:id/pages/search": "group",
  // What the workspace's agents spent on model use this month.
  "GET /api/groups/:id/spending-by-month": "group",
  // The record of what the workspace's agents did.
  "GET /api/groups/:id/activity": "group",
  "GET /api/groups/:id/threads": "group",
  "GET /api/groups/:id/messages/search": "group",
  "GET /api/groups/:id/notices": "group",
  "POST /api/groups/:id/notices/:notice/dismiss": "group",
  // The Design System (design-system.ts): its design systems, the comments on them, and suggestions to its agent.
  "GET /api/groups/:id/design-systems": "group",
  "GET /api/groups/:id/design-systems/stamp": "group",
  "POST /api/groups/:id/design-systems": "group",
  "GET /api/groups/:id/design-systems/:system": "group",
  "PUT /api/groups/:id/design-systems/:system": "group",
  "DELETE /api/groups/:id/design-systems/:system": "group",
  "PUT /api/groups/:id/design-systems/:system/sections/:section": "group",
  "POST /api/groups/:id/design-systems/:system/entries": "group",
  "PUT /api/groups/:id/design-systems/:system/entries/:entry": "group",
  "PUT /api/groups/:id/design-systems/:system/entries/:entry/place": "group",
  "DELETE /api/groups/:id/design-systems/:system/entries/:entry": "group",
  "GET /api/groups/:id/design-systems/:system/versions/:target": "group",
  "POST /api/groups/:id/design-systems/:system/versions/:target/restore": "group",
  "POST /api/groups/:id/design-systems/:system/comments": "group",
  "PUT /api/groups/:id/design-systems/:system/comments/:comment": "group",
  "DELETE /api/groups/:id/design-systems/:system/comments/:comment": "group",
  "POST /api/groups/:id/design-systems/:system/ask": "group",
  "GET /api/groups/:id/design-systems/:system/frame/:entry": "group",
  // The Context center: its context files, and the agents' proposals.
  "GET /api/workspaces/:id/context": "group",
  "GET /api/workspaces/:id/context/files/:fileId": "group",
  "PUT /api/workspaces/:id/context/files/:fileId": "group",
  "GET /api/workspaces/:id/context/files/:fileId/versions": "group",
  "GET /api/workspaces/:id/context/proposals": "group",
  "GET /api/workspaces/:id/context/faults": "group",
  // The guides of the Context center.
  "GET /api/workspaces/:id/context/guides": "group",
  "POST /api/workspaces/:id/context/guides/:pageId/move": "group",
  "PUT /api/workspaces/:id/context/guides/:pageId": "group",
  "POST /api/workspaces/:id/context/proposals/:proposalId/approve": "group",
  "POST /api/workspaces/:id/context/proposals/:proposalId/refuse": "group",
  "GET /api/workspaces/:id/context/settings": "group",
  "PUT /api/workspaces/:id/context/settings": "group",
  // The code map of the connected repositories.
  "GET /api/workspaces/:id/context/codemap": "group",
  "POST /api/workspaces/:id/context/codemap/build": "group",
  "GET /api/groups/:id/export": "group",
  "PUT /api/groups/:id/export": "group",
  "DELETE /api/groups/:id/export": "group",
  "POST /api/groups/:id/export/run": "group",
};

/**
 * Who may call a route. What an agent calls, under `/agent/` (its git sign-in and Catervas's own tools), proves
 * itself with the agent's own secret, which each route checks.
 */
export function accessOf(method: string, path: string): Where | undefined {
  if (path.startsWith("/agent/")) return "agent-secret";
  return ROUTE_ACCESS[`${method} ${path}`];
}

/** The check of each call before its route runs. */
export class CallCheck {
  constructor(private readonly store: Store) {}

  /** The agents whose history is being deleted now. A request for one is answered as if it were gone already. */
  readonly leaving = new Set<string>();

  /** Refuse, in the words for an agent that does not exist, when the agent is being deleted. */
  refuseLeaving(agentId: string): void {
    if (this.leaving.has(agentId)) throw new CatervasError(404, "There is no agent with that id.");
  }

  /**
   * Check a call before its route runs. Refuses a caller who is not signed in, and an agent that is being deleted. What
   * does not exist is otherwise left to the route, which says so in its own words.
   */
  check(where: Where, signedIn: boolean, request: RouteRequest): void {
    if (where === "open" || where === "agent-secret") return;
    if (!signedIn) throw Object.assign(new CatervasError(401, "Not signed in to this Catervas daemon."), { signedOut: true });
    if (where === "body-group") {
      const groupId = (request.body as { groupId?: unknown } | undefined)?.groupId;
      if (typeof groupId === "string" && this.store.account.ownerOfGroup(groupId) === undefined) throw new CatervasError(404, "There is no such workspace.");
    }
    if (where === "agent") this.refuseLeaving((request.params as Record<string, string | undefined>).id ?? "");
  }
}
