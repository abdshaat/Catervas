import type { CardPack, CardsReceived } from "../../daemon/src/kanban-moves.js";
import { z } from "zod";
import { FIRST_USES, FirstUse } from "../../daemon/src/first-use.js";
import {
  AgentSpec,
  CreateAgentInput,
  CreateGroupInput,
  DEFAULT_KANBAN_RULES,
  nextWorkspaceColour,
  workspaceColourOf,
  GroupSpec,
  NO_GOAL,
  RIGHTS,
  Role,
  personName,
  workspaceAgentName,
  roleMay,
  type HostOffers,
  type Right,
  type FirstReader,
} from "@catervas/core";
import { ROUTE_ACCESS, type Access } from "../../daemon/src/access.js";
import type { HarnessView } from "../../daemon/src/manager-shared.js";
import { CatervasError } from "../../daemon/src/errors.js";
import { ECOSYSTEMS } from "../../daemon/src/ecosystems.js";
import { readyMadeSpace } from "../../daemon/src/ready-made-spaces.js";
import { tooLarge } from "../../daemon/src/files.js";
import { newId } from "../../daemon/src/names.js";
import { answerFetch } from "../../daemon/src/routes-fetch.js";
import { RouteTable, answerError, type RouteReply, type RouteRequest } from "../../daemon/src/routes.js";
import type { Call, Identity, Person } from "../../daemon/src/sockets.js";
import { Accounts, type PlaceKind } from "./accounts.js";
import { connectorFrom } from "./agent-connections.js";
import { CATALOG } from "../../daemon/src/catalog.js";
import { DESCRIBED_RETURN_PATH, holderOfState } from "../../daemon/src/oauth.js";
import { CLOUD_SKILL_CATALOG, cloudEcosystems, cloudLibraryNotHere } from "./ecosystems.js";
import { asksYou, firstReader, withFirstReaders } from "./inbox.js";
import { newTurnId, trace, TURN_HEADER } from "./trace.js";
import { internetFrom, type Answer, type CloudAgentView } from "./agent-object.js";
import { limitFrom } from "./spending.js";
import { MAIL_PUSH_PREFIX, modelKeyFrom, PEOPLE_HEADER, PERSON_HEADER, type CloudEnv, type ModelCenterChange } from "./workspace-object.js";
import { cloudModelKeyFrom } from "./model-center-cloud.js";

/** The pieces a deployment plugs into the Worker. */
export interface WorkerPieces {
  /** Who is making each call. The cloud package has no sign-in of its own; a deployment gives one. */
  identity: Identity;
  /**
   * Whether a person is one of the deployment's first Owners, who alone make workspaces and send invitations while
   * the deployment is in its invited phase. Left out, every signed-in person may. Without it, an invited person can
   * make a workspace and invite anyone, who can invite more (gap 2 of the cloud audit, production plan step 1).
   */
  firstOwner?: (person: Person, env: CloudEnv) => boolean;
  /**
   * Each invited person starts alone (owner, 6 December 2026): a first Owner invites a new person to Catervas Cloud
   * itself, the person signs in, sees the onboarding and makes their own first workspace, and an invitation to a
   * workspace goes only to a person who already signed in. Left out, an invitation to a workspace may name anyone.
   */
  startsAlone?: boolean;
}

/** How many invitations one person may send in a day when the deployment sets no number of its own. */
export const INVITATIONS_PER_DAY = 20;

/** The number of invitations a day from the deployment's `INVITATIONS_PER_DAY`, or the default. */
export function invitationsPerDay(env: Pick<CloudEnv, "INVITATIONS_PER_DAY">): number {
  const set = Number(env.INVITATIONS_PER_DAY);
  return Number.isInteger(set) && set > 0 ? set : INVITATIONS_PER_DAY;
}

export const ONLY_FIRST_OWNERS_INVITE = "Only the first Owners of this Catervas invite new people for now, while it is open to invited people only.";

/** The refusal of an invitation to a workspace for an address that never signed in, where each person starts alone. */
export function signInFirst(email: string): string {
  return `${email.trim().toLowerCase()} has not signed in to this Catervas yet. A new person first gets an invitation to Catervas Cloud from a first Owner, signs in and makes their own workspace. Then you can add them here.`;
}

/** An answer to the onboarding's question, a hidden checklist, or steps the dashboard has seen done, as on a computer. */
const FirstUseBody = z.object({
  use: z.enum(FIRST_USES).nullable().optional(),
  words: z.string().max(300).nullable().optional(),
  asked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  ticked: z.array(z.string().max(40)).max(20).optional(),
});

/** The onboarding of one person, kept as JSON in the account database, read and changed by the daemon's own rules. */
function firstUseFrom(json: string | null): { firstUse: FirstUse; saved: () => string | null } {
  let kept = json ?? undefined;
  const vault = {
    get: () => kept,
    has: () => kept !== undefined,
    set: (_name: string, value: string) => {
      kept = value;
    },
    removePrefix: () => {
      kept = undefined;
    },
  };
  return { firstUse: new FirstUse(vault as never), saved: () => kept ?? null };
}

/**
 * What the cloud host offers the dashboard, as it stands: the workspaces, with their pages, spreadsheets, designs,
 * whiteboards, pictures, board of cards, jobs and people; agents where the deployment has agent objects; and the
 * workspace's model key and spending limit. A workspace's jobs run on its own object and wake its agents as needed.
 * The Ecosystems section of "Connectors and skills" is offered without the rest of that page. A shelf of connectors
 * and skills, Discord, voice and the global settings are not offered in the cloud yet. Changes are sent as they
 * happen on one live connection for each workspace, not on one connection for everything.
 */
export function cloudOffers(env: Pick<CloudEnv, "AGENTS">): HostOffers {
  return {
    agents: Boolean(env.AGENTS),
    shelf: false,
    // The ready-made bundles, given to an agent in the cloud as far as it can use each part (src/ecosystems.ts).
    ecosystems: Boolean(env.AGENTS),
    github: false,
    discord: false,
    voice: false,
    jobs: true,
    // Run code steps need a way to run code in an agent's container with no model; the cloud has none yet.
    codeJobs: false,
    // Loops are kept and run by each workspace's object, beside its jobs. The limits every loop has unless it has its
    // own are not offered, as the rest of Settings is not: a loop has 20 rounds or 2 hours unless given its own.
    loops: Boolean(env.AGENTS),
    // The cloud counts spending itself, through its proxy, on the Spending tab.
    monthSpending: false,
    // The record of a workspace's agents' actions: each agent's object reads its own events and sends each entry to
    // the workspace's object, which keeps the record (card kcard_d62c7a2659). Without agents' objects, it stays empty.
    activity: Boolean(env.AGENTS),
    // What an agent does with each card, as a mark on the board: the workspace's object answers it from what each agent's
    // object tells it (card kcard_0ca36d0a96). Without agents' objects, no card has an agent's work.
    cardWorkMarks: Boolean(env.AGENTS),
    // The Email place with the workspace's own domains, in the person's own Cloudflare account, whose receiving program
    // sends each new email's notice to the Worker (owner, 6 December 2026). No Outlook mailbox is offered here.
    email: true,
    // The export in the cloud is to be made in parts, through Catervas's own file storage; it is not built yet.
    exports: false,
    // The handover is offered: its zip file is sent as it is made, one file at a time, so it needs no storage of its
    // own, and the close deletes each agent and then the workspace, as their own deletions do.
    handover: true,
    // Levels of access to connectors: the agent's object checks each connector tool call, as the daemon does.
    connectorAccess: true,
    // Visibility runs in each workspace's object (visibility-cloud.ts). Google's Search Console is signed in through
    // Catervas's sign-in relay, and the route to Claude through the workspace's agent is not offered.
    visibility: true,
    // The Design System runs in each workspace's object, with the same routes, tools and closed frame as on a person's
    // own computer (card kcard_aa0d84a057).
    designSystem: true,
    // The onboarding: each person's answer and checklist, kept for that person (owner, 6 December 2026).
    firstUse: true,
    settings: false,
    live: false,
    // Each workspace's object keeps the live connections of its own open dashboards (`workspace-object.ts`).
    workspaceLive: true,
    workspaceKeys: true,
    // Each workspace's object keeps its Model center: Anthropic API keys and, where the deployment takes them, Claude
    // tokens, in an order of use (card kcard_2acfb4c71f). The Spending tab keeps only the spending limit.
    modelCenter: true,
    hostedAgents: true,
    // A deployment puts a sign-in in front of the host; its sign-out address is the dashboard's `SIGN_OUT_ADDRESS`.
    signOut: true,
    // A new workspace comes with its own agent, Claude Code named after it, and a page called Welcome, as on a
    // person's computer, wherever the deployment has agents.
    workspaceStarter: Boolean(env.AGENTS),
    // The cloud keeps Catervas's own apps with each service, as settings of the deployment.
    ownApps: false,
    // Whoever runs the cloud updates it, so the people in it are told nothing about releases.
    updates: false,
  };
}

/**
 * The agent programs an agent in the cloud can run, in the form of the daemon's `HarnessView`. The shared image holds
 * both, so each is always installed and never installed by a person. Which ones new agents may run is the
 * deployment's choice (`CLOUD_PROGRAMS`): Goose only, unless it says otherwise (owner, 5 December 2026). Staging also
 * offers Claude Code since the owner's word of 6 December 2026; production offers it only after Anthropic's Commercial Terms.
 */
const ALL_CLOUD_HARNESSES: HarnessView[] = [
  {
    id: "goose",
    // Cato, Catervas's own agent, built on Goose, with the same name and words as on a person's own computer.
    name: "Cato",
    description: "Catervas's own agent, built on Goose.",
    cato: true,
    installed: true,
    version: null,
    supported: true,
    reason: null,
    container: true,
    context: [],
    install: null,
    effort: null,
    extraFiles: false,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    installed: true,
    version: null,
    supported: true,
    reason: null,
    container: true,
    context: [],
    install: null,
    effort: null,
  },
];

/** The programs new agents of this deployment may run, Goose first. */
export function cloudHarnesses(env: { CLOUD_PROGRAMS?: string }): HarnessView[] {
  const allowed = (env.CLOUD_PROGRAMS ?? "goose").split(",").map((each) => each.trim());
  return ALL_CLOUD_HARNESSES.filter((harness) => allowed.includes(harness.id));
}

/** How many agents one workspace may have when the deployment sets no number of its own. */
export const AGENTS_PER_WORKSPACE = 10;

/** The most agents in one workspace, from the deployment's `AGENTS_PER_WORKSPACE`, or the default. */
export function agentsPerWorkspace(env: Pick<CloudEnv, "AGENTS_PER_WORKSPACE">): number {
  const set = Number(env.AGENTS_PER_WORKSPACE);
  return Number.isInteger(set) && set > 0 ? set : AGENTS_PER_WORKSPACE;
}

/** The refusal of a program the deployment does not offer, naming those it does. */
function notOffered(env: { CLOUD_PROGRAMS?: string }): CatervasError {
  return new CatervasError(400, `Agents in the cloud run ${cloudHarnesses(env).map((harness) => harness.name).join(" or ")} for now.`);
}

const SIGNED_OUT = { error: "Not signed in.", signedOut: true };
const NOT_HERE = "This is not offered by Catervas in the cloud yet.";
const InviteBody = z.object({ email: z.string().min(3).max(320), role: Role.default("member") });
const RoleBody = z.object({ role: Role });

/** Every route the daemon serves, by its method and path, to find which one a call is for and the right it needs. */
const ALL_ROUTES = new RouteTable();
for (const key of Object.keys(ROUTE_ACCESS)) {
  const [method, path] = key.split(" ") as [string, string];
  const add = { GET: ALL_ROUTES.get, POST: ALL_ROUTES.post, PUT: ALL_ROUTES.put, PATCH: ALL_ROUTES.patch, DELETE: ALL_ROUTES.delete }[method];
  add?.call(ALL_ROUTES, path, () => undefined);
}

/** The refusal for a person who may not do something, in the daemon's words (`packages/daemon/src/access.ts`). */
function refusal(right: Right, inWorkspace: boolean): CatervasError {
  if (!inWorkspace) return new CatervasError(403, "You are not in this workspace.");
  return new CatervasError(403, `Only an Owner of this workspace can do that: ${RIGHTS[right].toLowerCase()}.`);
}

/** An agent object's answer, or its refusal with its own status and words. */
/** Cards to move to another workspace: some cards with their sub-cards, or the whole board. */
const MoveCardsInput = z
  .object({ toGroupId: z.string().min(1).max(100), cardIds: z.array(z.string().max(100)).max(10_000).optional(), wholeBoard: z.boolean().optional() })
  .refine((body) => body.wholeBoard === true || (body.cardIds ?? []).length > 0, "Choose the cards to move, or the whole board.");

function unwrap<T>(answer: Answer<T>): T {
  if ("refused" in answer) throw new CatervasError(answer.refused.status, answer.refused.message);
  return answer.value as T;
}

/** The cookies a browser sent, by name. */
function cookiesOf(header: string | null): Record<string, string> {
  const found: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (!key || key in found) continue;
    try {
      found[key] = decodeURIComponent(value.join("="));
    } catch {
      // A cookie that is not written properly is not one of Catervas's.
    }
  }
  return found;
}

/**
 * The cloud host's Worker: the code Cloudflare runs for each web call, which keeps nothing between calls. It asks
 * the identity socket who is calling, keeps them in the account database, finds the workspace the call acts in
 * from the daemon's rights table, `ROUTE_ACCESS`, checks the person's role there, and passes the call to that
 * workspace's object with the person and the workspace's people. What lists a person's workspaces and who is in
 * them, it answers itself from the account database.
 *
 * A call to a route the daemon serves that the cloud host does not offer yet is answered "not offered yet"; one
 * to no route at all, "nothing at this address".
 */
export const ANOTHER_SITE = "Catervas refused this request because it came from a page on another site.";

/**
 * Whether a request that changes something, or opens a live connection, came from a page on another site. A browser
 * sends its cookies, the sign-in among them, with such a request too, so without this check a hostile page could open
 * an agent's terminal or start an agent for a person who is signed in. A browser always says where such a request
 * comes from, in `Origin`; a request with neither `Origin` nor `Sec-Fetch-Site` comes from a program, such as our
 * own checks, which a page cannot be. Reading with GET passes, as do the sign-in pages that another site sends back.
 */
export function fromAnotherSite(request: Request): boolean {
  const method = request.method.toUpperCase();
  const live = (request.headers.get("upgrade") ?? "").toLowerCase() === "websocket";
  if (!live && (method === "GET" || method === "HEAD" || method === "OPTIONS")) return false;
  const origin = request.headers.get("origin");
  if (origin === null) return request.headers.get("sec-fetch-site") === "cross-site";
  try {
    return new URL(origin).host !== new URL(request.url).host;
  } catch {
    // "null", from a sandboxed page or a file, is another site too.
    return true;
  }
}

export function cloudWorker(pieces: WorkerPieces): ExportedHandler<CloudEnv> {
  return {
    async fetch(request, env) {
      return answer(pieces, request, env);
    },
  };
}

async function answer(pieces: WorkerPieces, request: Request, env: CloudEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return Response.json({ error: "There is nothing at this address." }, { status: 404 });
  if (url.pathname === "/api/health") return Response.json({ ok: true });
  // A receiving program's notice of a new email, which comes with the program's own secret and no sign-in.
  if (url.pathname.startsWith(MAIL_PUSH_PREFIX)) return mailPushed(request, url, env);
  // A page on another site that a signed-in person visits must not act for them (gap 8 of the cloud audit).
  if (fromAnotherSite(request)) return Response.json({ error: ANOTHER_SITE }, { status: 403 });
  const accounts = new Accounts(env.ACCOUNTS);
  // Headers of Catervas's own, which only the Worker writes, are never taken from the caller.
  const clean = new Headers(request.headers);
  for (const name of [PERSON_HEADER, PEOPLE_HEADER, TURN_HEADER]) clean.delete(name);
  const call: Call = { headers: Object.fromEntries(clean), cookies: cookiesOf(clean.get("cookie")) };
  try {
    const found = await pieces.identity.who(call);
    if (!found) return Response.json(SIGNED_OUT, { status: 401 });
    const person = await accounts.arrive(found);
    const own = await ownAnswer(person, request, env, accounts, pieces);
    if (own) return own;

    // A command line in an agent's container, over a WebSocket: only an Owner of the agent's workspace opens one.
    const terminal = url.pathname.match(/^\/api\/agents\/([^/]+)\/terminal$/);
    if (terminal && env.AGENTS) {
      const agentId = decodeURIComponent(terminal[1]!);
      const groupId = await accounts.workspaceOfAgent(agentId);
      if (!groupId) return Response.json({ error: "There is no such agent." }, { status: 404 });
      const role = await accounts.roleIn(groupId, person.id);
      if (role === undefined) throw refusal("terminal", false);
      if (!roleMay(role, "terminal")) throw refusal("terminal", true);
      clean.set(PERSON_HEADER, JSON.stringify({ id: person.id, email: person.email, name: person.name }));
      return env.AGENTS.get(env.AGENTS.idFromName(agentId)).fetch(new Request(request, { headers: clean }));
    }
    const stream = url.pathname.match(/^\/api\/groups\/([^/]+)\/stream$/);
    const route = stream ? null : ALL_ROUTES.match(request.method, url.pathname);
    if (!stream && !route) return Response.json({ error: "There is nothing at this address." }, { status: 404 });
    const access: Access | undefined = stream ? { right: "converse", where: "group" } : ROUTE_ACCESS[`${route!.route.method} ${route!.route.path}`];
    if (!access) return Response.json({ error: "This address does not take that kind of call." }, { status: 405 });
    const params = stream ? { id: decodeURIComponent(stream[1]!) } : route!.params;
    const groupId = await workspaceOf(access, params, accounts, env);
    if (groupId === null) return Response.json({ error: NOT_HERE }, { status: 404 });
    if (groupId === undefined) return Response.json({ error: "There is nothing at this address." }, { status: 404 });

    // Only the caller's own membership is read, in one query, whatever the number of people in the workspace.
    const role = await accounts.roleIn(groupId, person.id);
    if (role === undefined) throw refusal(access.right ?? "converse", false);
    if (access.right && !roleMay(role, access.right)) throw refusal(access.right, true);

    clean.set(PERSON_HEADER, JSON.stringify({ id: person.id, email: person.email, name: person.name }));
    // Only the caller goes with the call; the workspace's object keeps the whole list (setPeople on every change).
    clean.set(PEOPLE_HEADER, JSON.stringify([{ id: person.id, name: personName(person, role), role }]));
    const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    // An agent's loops are jobs of its workspace, so their calls go to the workspace's object.
    const loopCall = route?.route.path.startsWith("/api/agents/:id/loop") === true;
    if (access.where === "agent" && !loopCall) {
      // A person's message begins a turn of the agent, whose id goes with it everywhere the turn goes.
      const prompt = route?.route.path === "/api/agents/:id/sessions/:session/prompt";
      const turn = prompt ? newTurnId() : null;
      if (turn) clean.set(TURN_HEADER, turn);
      const began = Date.now();
      // An agent's calls go to its own object, which keeps its conversations and runs its container.
      const passed = await env.AGENTS!.get(env.AGENTS!.idFromName(params.id!)).fetch(new Request(request, { headers: clean }));
      if (turn) trace("worker", "message", { turn, agent: params.id, session: params.session, status: passed.status, ms: Date.now() - began, ray: request.headers.get("cf-ray") });
      return passed;
    }
    const passed = await stub.fetch(new Request(request, { headers: clean }));
    // A workspace's settings are listed in the account database too.
    if (route?.route.method === "PATCH" && route.route.path === "/api/groups/:id" && passed.ok) await accounts.saveWorkspace(await stub.spec());
    return passed;
  } catch (error) {
    const { status, body } = answerError(error, url.pathname, tooLarge);
    return Response.json(body, { status });
  }
}

/**
 * A notice from the Catervas mail Worker that a new email for one of a workspace's own domains is waiting
 * (domain-mail.ts). Cloudflare Access lets this one path through without a sign-in, so the Worker answers it before
 * asking who is calling. The path holds the workspace's id and its push token, a secret that only the workspace and its
 * mailbox know. Only a POST to a workspace the account database knows reaches the workspace's object, which checks the
 * token and collects the email. A wrong token gets the same answer as an unknown workspace, so the answer tells a
 * stranger nothing.
 */
async function mailPushed(request: Request, url: URL, env: CloudEnv): Promise<Response> {
  const parts = url.pathname.slice(MAIL_PUSH_PREFIX.length).split("/");
  const refused = Response.json({ error: "Not allowed." }, { status: 401 });
  if (request.method !== "POST" || parts.length !== 2) return refused;
  let groupId: string;
  let token: string;
  try {
    groupId = decodeURIComponent(parts[0]!);
    token = decodeURIComponent(parts[1]!);
  } catch {
    return refused;
  }
  if (!/^[\w-]{1,100}$/.test(groupId) || !/^[\w-]{16,100}$/.test(token)) return refused;
  if (!(await new Accounts(env.ACCOUNTS).workspace(groupId))) return refused;
  const taken = await env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)).mailPushed(token);
  return taken ? new Response(null, { status: 204 }) : refused;
}

/**
 * The workspace a call acts in: its id; undefined when what the call names does not exist; null when the call
 * is one the cloud host does not offer yet, such as this machine's own settings or an agent's routes.
 */
async function workspaceOf(access: Access, params: Record<string, string>, accounts: Accounts, env: CloudEnv): Promise<string | null | undefined> {
  const id = params.id ?? "";
  const place = async (kind: PlaceKind) => accounts.placeOf(kind, id);
  switch (access.where) {
    case "group":
      return (await accounts.workspace(id)) ? id : undefined;
    case "item":
      return place("item");
    case "folder":
      return place("folder");
    case "board-id":
      return place("board");
    case "job":
      return place("job");
    case "run":
      return place("run");
    case "board":
      return params.kind === "board" ? place("board") : null;
    case "agent":
      return env.AGENTS ? accounts.workspaceOfAgent(id) : null;
    default:
      return null;
  }
}

/**
 * The calls the Worker answers itself from the account database: who the caller is, the list of their
 * workspaces and their goals, making and deleting a workspace, and the people of a workspace. Undefined for any other.
 */
async function ownAnswer(person: Person, request: Request, env: CloudEnv, accounts: Accounts, pieces: WorkerPieces): Promise<Response | undefined> {
  const table = new RouteTable();
  // In the invited phase only the first Owners bring people in, so that "invited only" stays true.
  const firstOwner = pieces.firstOwner ? pieces.firstOwner(person, env) : true;
  /** Refuse an invitation past the day's limit of one person, in workspaces and to the cloud together. */
  const underDailyLimit = async () => {
    const most = invitationsPerDay(env);
    if ((await accounts.invitationsSentSince(person.id, Date.now() - 24 * 60 * 60 * 1000)) >= most) {
      throw new CatervasError(429, `You invited ${most} people in the last day, the most for one day. Invite more tomorrow.`);
    }
  };
  /** Only a first Owner invites a new person to this Catervas, where the deployment names its first Owners. */
  const cloudInviter = () => {
    if (!pieces.firstOwner || !firstOwner) throw new CatervasError(403, ONLY_FIRST_OWNERS_INVITE);
  };

  // Invitations to Catervas Cloud itself, with no workspace: the person signs in and starts alone.
  table.get("/api/cloud-invitations", async () => {
    cloudInviter();
    return accounts.cloudInvitations();
  });
  table.post("/api/cloud-invitations", async (call: RouteRequest, reply) => {
    cloudInviter();
    const body = z.object({ email: z.string().min(3).max(320) }).parse(call.body);
    await underDailyLimit();
    await accounts.inviteToCloud(body.email, person.id);
    return reply.code(201).send(await accounts.cloudInvitations());
  });
  table.delete<{ Params: { email: string } }>("/api/cloud-invitations/:email", async (call) => {
    cloudInviter();
    if (!(await accounts.cancelCloudInvitation(decodeURIComponent(call.params.email)))) throw new CatervasError(404, "There is no such invitation.");
    return accounts.cloudInvitations();
  });

  // The onboarding of the person calling: their answer, their checklist, and when their agents last finished a reply.
  const firstUseView = async () => {
    const { firstUse } = firstUseFrom(await accounts.firstUseOf(person.id));
    const view = firstUse.view();
    const lists = await Promise.all((await accounts.workspacesFor(person.id)).map((entry) => stubOf(entry.spec.id).lastReplies().catch(() => ({}))));
    return { ...view, replies: Object.assign({}, ...lists) as Record<string, number> };
  };
  table.get("/api/first-use", async () => firstUseView());
  table.put("/api/first-use", async (call: RouteRequest) => {
    const { firstUse, saved } = firstUseFrom(await accounts.firstUseOf(person.id));
    firstUse.change(FirstUseBody.parse(call.body));
    await accounts.saveFirstUse(person.id, saved()!);
    return firstUseView();
  });
  const stubOf = (groupId: string) => env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
  const role = async (groupId: string, right: Right) => {
    if (!(await accounts.workspace(groupId))) throw new CatervasError(404, "There is no such workspace.");
    const held = await accounts.roleIn(groupId, person.id);
    if (held === undefined) throw refusal(right, false);
    if (!roleMay(held, right)) throw refusal(right, true);
    return held;
  };
  const peopleOf = async (groupId: string) =>
    (await accounts.members(groupId)).map((member) => ({ id: member.personId, name: member.name, role: member.role }));
  const membersFor = async (groupId: string) => ({
    members: await accounts.members(groupId),
    invitations: await accounts.invitations(groupId),
    you: { personId: person.id, role: (await accounts.roleIn(groupId, person.id)) ?? null },
  });

  table.get("/api/host", async () => cloudOffers(env));
  // Lists the dashboard reads at start that a self-hosted Catervas fills from the computer it runs on. In the cloud
  // every agent runs in a container of its own, and its program uses the workspace's model key, so there are no
  // toolchains to choose and no saved accounts of an agent program.
  table.get("/api/runtimes", async () => ["docker"]);
  table.get("/api/toolchains", async () => []);
  table.get("/api/harness-accounts", async () => []);
  table.get("/api/me", async () => ({
    personId: person.id,
    email: person.email ?? null,
    name: personName({ name: person.name ?? null, email: person.email ?? null }),
    ownsThisCatervas: false,
    // More than one person can always sign in to the cloud host.
    severalPeople: true,
    // Whether this person may make workspaces and invite people (only the first Owners, in the invited phase).
    // Every person makes their own workspaces, as the onboarding asks, and an Owner adds people to a workspace.
    mayMakeWorkspaces: true,
    mayInvite: true,
    // Only the first Owners invite a new person to this Catervas, where the deployment names its first Owners.
    ...(pieces.firstOwner && { mayInviteToCloud: firstOwner }),
    workspaces: await accounts.workspacesOf(person.id),
  }));
  // A workspace whose object a delete or a close emptied before it stopped is left out, rather than failing the list.
  table.get("/api/groups", async () =>
    (await Promise.all((await accounts.workspacesFor(person.id)).map((entry) => stubOf(entry.spec.id).listedView()))).filter((view) => view !== null),
  );
  // How every job of the caller's workspaces stands, for the Jobs screen.
  table.get("/api/jobs", async () => (await Promise.all((await accounts.workspacesFor(person.id)).map((entry) => stubOf(entry.spec.id).jobStatuses()))).flat());
  table.get("/api/goals", async () =>
    (await Promise.all((await accounts.workspacesFor(person.id)).map((entry) => stubOf(entry.spec.id).listedGoal()))).filter((goal) => goal !== null),
  );
  /** Make an agent in a workspace, for a caller already checked: Claude Code, in a container of its own. */
  const makeAgent = env.AGENTS
    ? async (groupId: string, input: Pick<CreateAgentInput, "name" | "harness" | "settings" | "approvals" | "jobsOnly">): Promise<CloudAgentView> => {
        const agents = env.AGENTS!;
        if (!cloudHarnesses(env).some((harness) => harness.id === input.harness.id)) throw notOffered(env);
        const taken = new Set((await accounts.agentsOf(groupId)).map((agent) => agent.name.toLowerCase()));
        let name = input.name ?? "Agent";
        for (let count = 2; input.name === undefined && taken.has(name.toLowerCase()); count++) name = `Agent ${count}`;
        if (taken.has(name.toLowerCase())) throw new CatervasError(409, `This workspace already has an agent called ${name}.`);
        const workspace = stubOf(groupId);
        const spec = AgentSpec.parse({
          id: newId("ag"),
          ownerId: person.id,
          name,
          harness: input.harness,
          runtime: { type: "docker", packages: [] },
          settings: input.settings ?? {},
          toolchains: null,
          approvals: input.approvals ?? "ask",
          autostart: false,
          group: { groupId },
          // An agent that only runs jobs sleeps until one of its jobs wakes it, as every agent here does between messages.
          jobsOnly: input.jobsOnly ?? false,
        });
        // A workspace may hold several agents that the person talks to (owner, 7 December 2026), so nothing is refused here.
        const view = await agents.get(agents.idFromName(spec.id)).create(spec, await workspace.spec());
        await accounts.addAgent(groupId, spec.id, spec.name);
        return view;
      }
    : null;
  // Moving board cards to another workspace: only someone who is an Owner of both may. The two workspaces keep their
  // storage apart, so the cards are packed in one, received in the other, and only then removed from the first.
  table.post("/api/groups/:id/kanban/move-to-workspace", async (call: RouteRequest) => {
    const body = MoveCardsInput.parse(call.body);
    const fromId = call.params.id!;
    if (fromId === body.toGroupId) throw new CatervasError(400, "The cards are already in this workspace.");
    const owner = async (groupId: string) => {
      if (!(await accounts.workspace(groupId))) throw new CatervasError(404, "There is no such workspace.");
      if ((await accounts.roleIn(groupId, person.id)) !== "owner") throw new CatervasError(403, "Only someone who is an Owner of both workspaces can move cards between them.");
    };
    await owner(fromId);
    await owner(body.toGroupId);
    const to = await accounts.workspace(body.toGroupId);
    const mover = { personId: person.id, name: person.name ?? null };
    const pack = unwrap(await stubOf(fromId).packCardsForMove(body.cardIds ?? [], body.wholeBoard === true)) as CardPack;
    const received = unwrap(await stubOf(body.toGroupId).receiveMovedCards(pack, mover)) as CardsReceived;
    unwrap(await stubOf(fromId).removeMovedCards(pack, received, body.toGroupId, to!.spec.name, mover));
    return { moved: received.present.length, toGroupId: body.toGroupId };
  });
  table.post("/api/groups", async (call: RouteRequest, reply) => {
    const input = CreateGroupInput.parse(call.body);
    // Refused before anything is made, so that no workspace is left without the agent that was asked for.
    if (input.firstAgent && input.agentHarness !== undefined && !cloudHarnesses(env).some((harness) => harness.id === input.agentHarness)) {
      throw notOffered(env);
    }
    const spec = GroupSpec.parse({
      id: newId("grp"),
      ownerId: person.id,
      name: input.name,
      // The colour the person chose, or else the one the fewest of their other workspaces have, as on a person's computer.
      colour: input.colour ?? nextWorkspaceColour((await accounts.workspacesFor(person.id)).map((entry) => workspaceColourOf(entry.spec))),
      connectors: [],
      skills: [],
      github: null,
      goal: NO_GOAL,
      kanban: DEFAULT_KANBAN_RULES,
    });
    await accounts.createWorkspace(spec, person.id);
    let view = await stubOf(spec.id).setUp(spec, await peopleOf(spec.id));
    // As on a person's computer: the workspace's first agent, named after it, and its Welcome page, on the program
    // asked for, or else the first the deployment offers (Goose). An agent that cannot be made is only logged, and the
    // workspace is made all the same.
    let agentName: string | null = null;
    let agentId: string | null = null;
    if (input.firstAgent && makeAgent) {
      try {
        const program = input.agentHarness ?? cloudHarnesses(env)[0]?.id ?? "goose";
        const made = await makeAgent(spec.id, { name: workspaceAgentName(spec.name), harness: { id: program } });
        agentName = made.name;
        agentId = made.id;
      } catch (error) {
        console.error(JSON.stringify({ workspace: "first-agent-not-made", message: String(error) }));
      }
    }
    // A ready-made space gives the first agent the core part of its ecosystem, as on a person's computer (card
    // kcard_6da2991e81): the connectors and skills that need no key or sign-in. One that is refused is only logged, and
    // the person can give it from the agent's Ecosystems tab.
    if (input.space && agentId && env.AGENTS) {
      const ecosystem = ECOSYSTEMS.find((each) => each.id === readyMadeSpace(input.space!).ecosystem);
      if (ecosystem) {
        const given = await env.AGENTS.get(env.AGENTS.idFromName(agentId)).addEcosystem(
          { id: ecosystem.id, connectors: ecosystem.connectors.core, skills: ecosystem.skills.core },
          person.id,
        );
        if ("refused" in given) console.error(JSON.stringify({ workspace: "space-ecosystem-not-given", message: given.refused.message }));
      }
    }
    if (input.welcomePage) view = await stubOf(spec.id).addWelcomePage(agentName);
    // A ready-made space's columns, pages and job, after the Welcome page so that it stays first. The job needs the
    // first agent to run it, so a workspace without one goes without it.
    if (input.space) view = await stubOf(spec.id).layOutSpace(input.space, agentId);
    return reply.code(201).send(agentName ? await stubOf(spec.id).view() : view);
  });
  table.delete<{ Params: { id: string } }>("/api/groups/:id", async (call, reply) => {
    const groupId = call.params.id;
    await role(groupId, "delete-workspace");
    const agents = await accounts.agentsOf(groupId);
    if (agents.length > 0) {
      throw new CatervasError(409, `This workspace still has agents in it: ${agents.map((agent) => agent.name).join(", ")}. Delete them first.`);
    }
    await stubOf(groupId).forget();
    await accounts.deleteWorkspace(groupId);
    return reply.code(204).send();
  });
  // Handing a workspace over to its client when the work ends, as on a person's own computer (card kcard_daac0ae5ee):
  // the whole workspace as one zip file, sent as it is made, and then the close of the workspace with its agents.
  table.get<{ Params: { id: string } }>("/api/groups/:id/export/download", async (call, reply) => {
    const groupId = call.params.id;
    await role(groupId, "delete-workspace");
    const people = (await accounts.members(groupId)).map((member) => ({ name: member.name, email: member.email || null, role: member.role }));
    const { name, body } = unwrap(await stubOf(groupId).handoverExport(people));
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", `attachment; filename="${name.replace(/[^\w.-]/g, "-")}"`)
      .send(body);
  });
  // Each agent goes as its own deletion takes it, with its container, files and sign-ins, and then the workspace, with
  // its pages, files, keys and people. A close stopped halfway is finished by closing again: what is gone is not asked for.
  table.post<{ Params: { id: string } }>("/api/groups/:id/close", async (call, reply) => {
    const groupId = call.params.id;
    await role(groupId, "delete-workspace");
    const workspace = stubOf(groupId);
    for (const agent of await accounts.agentsOf(groupId)) {
      if (env.AGENTS) {
        await workspace.stopWaiting(agent.id).catch(() => undefined);
        await env.AGENTS.get(env.AGENTS.idFromName(agent.id)).forget();
      }
      await accounts.removeAgent(agent.id);
    }
    await workspace.forget();
    await accounts.deleteWorkspace(groupId);
    return reply.code(204).send();
  });
  if (env.AGENTS) {
    const agents = env.AGENTS;
    const agentStub = (agentId: string) => agents.get(agents.idFromName(agentId));
    table.get("/api/harnesses", async () => cloudHarnesses(env));
    // The ready-made lists, read by the Ecosystems section for each part's name and description, and the bundles,
    // with the parts an agent in the cloud cannot be given yet and why.
    table.get("/api/catalog", async () => CATALOG);
    table.get("/api/skill-catalog", async () => CLOUD_SKILL_CATALOG);
    table.get("/api/ecosystems", async () => cloudEcosystems());
    // The library connectors an agent in the cloud cannot be given yet, each with why.
    table.get("/api/catalog/not-here", async () => cloudLibraryNotHere());
    // The list of agents: one call to each workspace's object, which keeps every agent's last view, rather than one
    // call to each agent's own object, one after another. An agent whose view the workspace does not hold yet, such
    // as one made before 3 December 2026 that has not changed since, is asked itself, once, and its workspace keeps it.
    table.get("/api/agents", async () => {
      const views: CloudAgentView[] = [];
      for (const entry of await accounts.workspacesFor(person.id)) {
        // A workspace emptied by a delete or a close that stopped halfway is left out, and its agents are not asked.
        const listed = await stubOf(entry.spec.id).agentViews();
        if (!listed) continue;
        const kept = new Map(listed.map((view) => [view.id, view]));
        let people: Awaited<ReturnType<typeof peopleOf>> | null = null;
        for (const agent of await accounts.agentsOf(entry.spec.id)) {
          const view = kept.get(agent.id);
          if (view) {
            views.push(view);
            continue;
          }
          const read = await agentStub(agent.id).view();
          await stubOf(entry.spec.id).keepAgentView(read);
          views.push(withFirstReaders(read, (people ??= await peopleOf(entry.spec.id))));
        }
      }
      return views;
    });
    // The Inbox: what every agent of the caller's workspaces waits on, those put to the caller first at the top,
    // and what people answered lately, as on the daemon.
    // One call to each workspace's object, which keeps every agent's last view and the requests people answered
    // lately (scaling study, step 3). An agent the workspace holds neither for, such as one that has not changed
    // since before the workspace kept them, is asked itself, as before.
    table.get("/api/approvals", async () => {
      const waiting = [];
      const answered = [];
      for (const entry of await accounts.workspacesFor(person.id)) {
        const inbox = await stubOf(entry.spec.id).inbox();
        if (!inbox) continue;
        const views = new Map(inbox.views.map((view) => [view.id, view]));
        const sentAnswers = new Set(inbox.answeredBy);
        answered.push(...inbox.answered);
        let people: Awaited<ReturnType<typeof peopleOf>> | null = null;
        for (const agent of await accounts.agentsOf(entry.spec.id)) {
          const view = views.get(agent.id);
          if (view && sentAnswers.has(agent.id)) {
            for (const request of view.pendingPermissions as (typeof view.pendingPermissions[number] & { askFirst: FirstReader })[]) {
              waiting.push({ ...request, agentId: agent.id, agentName: agent.name, groupId: entry.spec.id, asksYou: asksYou(request.askFirst, person.id) });
            }
            continue;
          }
          people ??= await peopleOf(entry.spec.id);
          const stub = agentStub(agent.id);
          // For some minutes after a release, a running agent's object still has the code from before, which has
          // no list of answers: what it waits on is read from its view, and its answers are left out until then.
          const found = await stub.approvals().catch(async () => ({ waiting: (await stub.view()).pendingPermissions, answered: [] }));
          for (const { askedOf, ...request } of found.waiting) {
            const askFirst = firstReader(askedOf, people);
            waiting.push({ ...request, askFirst, agentId: agent.id, agentName: agent.name, groupId: entry.spec.id, asksYou: asksYou(askFirst, person.id) });
          }
          answered.push(...found.answered);
        }
      }
      waiting.sort((a, b) => Number(b.asksYou) - Number(a.asksYou));
      return { waiting, answered: answered.sort((a, b) => b.at - a.at).slice(0, 50) };
    });
    table.post("/api/agents", async (call: RouteRequest, reply) => {
      const input = CreateAgentInput.parse(call.body);
      if (!input.groupId) throw new CatervasError(400, "In the cloud every agent is made in a workspace. Say which one.");
      await role(input.groupId, "manage-agents");
      // A cap on agents in one workspace, so that one Owner cannot make agents without end (gap 11 of the cloud audit).
      const most = agentsPerWorkspace(env);
      const has = (await accounts.agentsOf(input.groupId)).length;
      if (has >= most) {
        // A workspace made before the cap can hold more than the most, so the words name both numbers.
        const delete_ = has - most + 1;
        throw new CatervasError(
          409,
          `This workspace has ${has} agents, and one workspace in the cloud can have at most ${most}. Delete ${delete_ === 1 ? "an agent" : `${delete_} agents`} to make another.`,
        );
      }
      return reply.code(201).send(await makeAgent!(input.groupId, input));
    });
    /** The workspace of an agent, checking that the caller holds the right there. */
    const agentIn = async (agentId: string, right: Right) => {
      const groupId = await accounts.workspaceOfAgent(agentId);
      if (!groupId) throw new CatervasError(404, "There is no such agent.");
      await role(groupId, right);
      return agentStub(agentId);
    };
    // The agent's model account: the workspace's key, or the chooser's own Claude subscription. Only someone who
    // may open the agent's terminal chooses, because the sign-in to the subscription is done there.
    table.put<{ Params: { id: string } }>("/api/agents/:id/model-account", async (call) => {
      const stub = await agentIn(call.params.id, "terminal");
      return unwrap(await stub.setModelAccount(call.body, { id: person.id, name: person.name, email: person.email }));
    });
    // Whether the agent's container reaches the internet. An Owner locks it, with the addresses it may still reach.
    table.get<{ Params: { id: string } }>("/api/agents/:id/internet", async (call) => (await agentIn(call.params.id, "converse")).internet());
    table.put<{ Params: { id: string } }>("/api/agents/:id/internet", async (call) => {
      const chosen = internetFrom(call.body);
      const stub = await agentIn(call.params.id, "manage-agents");
      // A Claude subscription is reached straight from the container, which a locked agent cannot do.
      if (chosen.locked && (await stub.view()).modelAccount.uses === "subscription") {
        throw new CatervasError(409, "This agent uses a person's own Claude subscription, which it reaches straight from its computer, so its internet cannot be locked. Switch it to the workspace's model key first.");
      }
      return stub.setInternet(chosen);
    });
    // The agent's GitHub sign-in, kept in its vault, which the proxy adds to its calls to GitHub. Never given back,
    // and never typed in: a person signs the agent in from the browser, with Catervas's own app on GitHub.
    table.get<{ Params: { id: string } }>("/api/agents/:id/github", async (call) => {
      const stub = await agentIn(call.params.id, "converse");
      const kept = (await stub.secrets())["github-token"];
      return kept ? { saved: true, ...kept, account: await stub.gitHubAccount() } : { saved: false };
    });
    table.delete<{ Params: { id: string } }>("/api/agents/:id/github", async (call) => {
      await (await agentIn(call.params.id, "manage-connections")).forgetSecret("github-token");
      return { saved: false };
    });
    // Which repositories the agent's GitHub sign-in may reach; the proxy refuses any other. An Owner sets them.
    table.get<{ Params: { id: string } }>("/api/agents/:id/github/repositories", async (call) => ({
      repositories: await (await agentIn(call.params.id, "converse")).gitHubRepositories(),
    }));
    table.put<{ Params: { id: string } }>("/api/agents/:id/github/repositories", async (call) => {
      const given = (call.body as { repositories?: unknown } | undefined)?.repositories;
      if (!Array.isArray(given) || given.some((each) => typeof each !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(each))) {
        throw new CatervasError(400, 'Give the repositories as a list such as ["Catervas/stage0-push-test"], or an empty list for all.');
      }
      return { repositories: await (await agentIn(call.params.id, "manage-connections")).setGitHubRepositories(given as string[]) };
    });
    // Signing the agent in to GitHub from the browser: a short code to confirm on github.com, as the daemon does.
    table.post<{ Params: { id: string } }>("/api/agents/:id/github/sign-in", async (call, reply) => {
      const stub = await agentIn(call.params.id, "manage-connections");
      return reply.code(201).send(unwrap(await stub.beginGitHub()));
    });
    table.get<{ Params: { id: string; attempt: string } }>("/api/agents/:id/github/sign-in/:attempt", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).gitHubAttempt(call.params.attempt)),
    );
    // The agent's connectors, of the plan's three kinds. Only an Owner adds or removes one.
    table.get<{ Params: { id: string } }>("/api/agents/:id/connectors", async (call) => unwrap(await (await agentIn(call.params.id, "converse")).connectorViews()));
    table.post<{ Params: { id: string } }>("/api/agents/:id/connectors", async (call, reply) => {
      const given = connectorFrom(call.body);
      if (!env.VAULT_KEY && given.connector.kind !== "web") throw new CatervasError(503, "This deployment has no vault key, so it cannot keep a connector's key.");
      return reply.code(201).send(unwrap(await (await agentIn(call.params.id, "manage-connections")).addConnector(given, person.id)));
    });
    // An ecosystem's connectors and skills given in one step: it needs the right to change connections, and the right
    // to change agents for its skills and instructions, as on a person's own computer.
    table.post<{ Params: { id: string } }>("/api/agents/:id/ecosystems", async (call, reply) => {
      await agentIn(call.params.id, "manage-agents");
      const stub = await agentIn(call.params.id, "manage-connections");
      return reply.code(201).send(unwrap(await stub.addEcosystem(call.body, person.id)));
    });
    // The agent's own instructions file, at the daemon's addresses, which the agent's Details read and save.
    table.get<{ Params: { id: string } }>("/api/agents/:id/files", async (call) => unwrap(await (await agentIn(call.params.id, "converse")).harnessFiles()));
    table.put<{ Params: { id: string; name: string } }>("/api/agents/:id/files/:name", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-agents")).writeHarnessFile(call.params.name, (call.body as { content?: unknown } | null)?.content)),
    );
    // One connector from the ready-made library, with the keys it needs, if any.
    table.post<{ Params: { id: string } }>("/api/agents/:id/connectors/from-library", async (call, reply) => {
      const keys = (call.body as { keys?: Record<string, string> } | null)?.keys;
      if (!env.VAULT_KEY && keys && Object.keys(keys).length > 0) throw new CatervasError(503, "This deployment has no vault key, so it cannot keep a connector's key.");
      return reply.code(201).send(unwrap(await (await agentIn(call.params.id, "manage-connections")).addLibraryConnector(call.body, person.id)));
    });
    // One ready-made skill at a time, as on the Skills tab of an agent on a person's own computer.
    table.post<{ Params: { id: string } }>("/api/agents/:id/skills", async (call, reply) =>
      reply.code(201).send(unwrap(await (await agentIn(call.params.id, "manage-agents")).addSkill(call.body))),
    );
    table.delete<{ Params: { id: string; name: string } }>("/api/agents/:id/skills/:name", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-agents")).removeSkill(call.params.name)),
    );
    // The levels of access to the agent's connectors: anyone in the workspace reads them, and only someone who may
    // change the agent's connectors changes them. A change counts on the agent's next tool call.
    table.get<{ Params: { id: string } }>("/api/agents/:id/access", async (call) => unwrap(await (await agentIn(call.params.id, "converse")).accessView()));
    table.put<{ Params: { id: string; name: string } }>("/api/agents/:id/access/:name", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).setAccess(call.params.name, call.body)),
    );
    table.delete<{ Params: { id: string; name: string } }>("/api/agents/:id/connectors/:name", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).removeConnector(call.params.name)),
    );
    table.post<{ Params: { id: string; name: string } }>("/api/agents/:id/connectors/:name/sign-in", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).beginConnectorSignIn(call.params.name, new URL(request.url).origin)),
    );
    // The browser comes back here from the connector's service, with a one-time code for the agent's sign-in.
    table.get<{ Params: { agent: string } }>("/api/oauth/callback/:agent", async (call, reply) => {
      const query = (call.query ?? {}) as Record<string, string>;
      const page = (words: string, status = 200) =>
        reply.code(status).header("content-type", "text/html; charset=utf-8").send(`<!doctype html><meta charset="utf-8"><title>Catervas</title><p style="font:16px system-ui;margin:3em">${words}</p>`);
      if (!query.state || !query.code) return page("The service did not send Catervas a sign-in. Close this page and press Connect again.", 400);
      const stub = await agentIn(call.params.agent, "manage-connections");
      const done = await stub.completeConnectorSignIn(query.state, query.code, query.iss);
      if ("refused" in done) return page(done.refused.message.replace(/[<>&]/g, ""), done.refused.status);
      return page(`${done.value.connector.replace(/[<>&]/g, "")} is connected. You can close this page; the agent uses it from its next waking.`);
    });
    // A person's own OpenRouter account for an agent on Goose (owner, 5 December 2026): the page to open, and the
    // address OpenRouter sends the browser back to, with a one-time code that the agent's object trades for a key.
    table.post<{ Params: { id: string } }>("/api/agents/:id/harness/openrouter", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).beginOpenRouterSignIn(new URL(request.url).origin)),
    );
    // A person's own ChatGPT plan for an agent on Goose: the sign-in starts inside the agent's container, and the
    // address ChatGPT then sends the person's browser to (localhost:1455) is pasted back here and passed on.
    table.post<{ Params: { id: string } }>("/api/agents/:id/harness/chatgpt", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).beginChatGptSignIn({ id: person.id, name: person.name, email: person.email })),
    );
    // The sign-in with a device code, run inside the agent's computer: no address is pasted back.
    table.post<{ Params: { id: string } }>("/api/agents/:id/harness/chatgpt/device", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).beginChatGptDevice({ id: person.id, name: person.name, email: person.email })),
    );
    table.get<{ Params: { id: string } }>("/api/agents/:id/harness/chatgpt/device", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).chatGptDeviceStatus()),
    );
    // Cancel a ChatGPT sign-in under way, in either way, so that the person can choose another (owner, 7 December 2026).
    table.delete<{ Params: { id: string } }>("/api/agents/:id/harness/chatgpt", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).cancelChatGptSignIn()),
    );
    table.post<{ Params: { id: string } }>("/api/agents/:id/harness/chatgpt/return", async (call) =>
      unwrap(await (await agentIn(call.params.id, "manage-connections")).returnChatGptSignIn((call.body as { address?: unknown } | undefined)?.address)),
    );
    table.get<{ Params: { agent: string } }>("/api/openrouter/callback/:agent", async (call, reply) => {
      const query = (call.query ?? {}) as Record<string, string>;
      const page = (words: string, status = 200) =>
        reply.code(status).header("content-type", "text/html; charset=utf-8").send(`<!doctype html><meta charset="utf-8"><title>Catervas</title><p style="font:16px system-ui;margin:3em">${words}</p>`);
      if (!query.state || !query.code) return page("OpenRouter did not send Catervas a sign-in. Close this page and try again.", 400);
      const stub = await agentIn(call.params.agent, "manage-connections");
      const done = await stub.completeOpenRouterSignIn(query.state, query.code, { id: person.id, name: person.name, email: person.email });
      if ("refused" in done) return page(done.refused.message.replace(/[<>&]/g, ""), done.refused.status);
      return page(`Your OpenRouter account is now in the Model center of ${done.value.agent.replace(/[<>&]/g, "")}'s workspace, and every agent there can use it. You can close this page.`);
    });
    table.delete<{ Params: { id: string } }>("/api/agents/:id", async (call, reply) => {
      const groupId = await accounts.workspaceOfAgent(call.params.id);
      if (!groupId) throw new CatervasError(404, "There is no such agent.");
      await role(groupId, "manage-agents");
      await agentStub(call.params.id).forget();
      await accounts.removeAgent(call.params.id);
      await stubOf(groupId).agentChanged(call.params.id, null);
      return reply.code(204).send();
    });
  }
  // The workspace's model key: an Owner saves or removes it; anyone in the workspace sees only whether one is kept.
  // In the cloud each connector is an agent's own, so a workspace's own Access screen has no connectors to list.
  table.get<{ Params: { id: string } }>("/api/groups/:id/access", async (call) => {
    await role(call.params.id, "converse");
    return { allowsEverything: false, connectors: [] };
  });
  table.get<{ Params: { id: string } }>("/api/groups/:id/model-key", async (call) => {
    await role(call.params.id, "converse");
    return stubOf(call.params.id).modelKeyStatus();
  });
  table.put<{ Params: { id: string } }>("/api/groups/:id/model-key", async (call) => {
    await role(call.params.id, "manage-connections");
    if (!env.VAULT_KEY) throw new CatervasError(503, "This deployment has no vault key, so it cannot keep a model key.");
    const key = (call.body as { key?: unknown } | undefined)?.key;
    return stubOf(call.params.id).saveModelKey(modelKeyFrom(key, env.CLAUDE_SUBSCRIPTION_TOKENS === "on"), person.id);
  });
  table.delete<{ Params: { id: string } }>("/api/groups/:id/model-key", async (call) => {
    await role(call.params.id, "manage-connections");
    return stubOf(call.params.id).forgetModelKey();
  });
  // The workspace's Model center (card kcard_2acfb4c71f): anyone in the workspace sees its keys' names and the last
  // four characters; an Owner adds, orders and removes them. The keys themselves never leave the workspace's vault.
  {
    const center = (groupId: string, change: ModelCenterChange) => async () => {
      await role(groupId, "manage-connections");
      return unwrap(await stubOf(groupId).changeModelCenter(change, person.id));
    };
    const text = (value: unknown, words: string): string => {
      if (typeof value !== "string" || value.trim() === "" || value.length > 200) throw new CatervasError(400, words);
      return value;
    };
    table.get<{ Params: { id: string } }>("/api/groups/:id/model-center", async (call) => {
      await role(call.params.id, "converse");
      return stubOf(call.params.id).modelCenterView();
    });
    table.post<{ Params: { id: string } }>("/api/groups/:id/model-center/keys", async (call) => {
      if (!env.VAULT_KEY) throw new CatervasError(503, "This deployment has no vault key, so it cannot keep a model key.");
      const body = (call.body ?? {}) as { key?: unknown; kind?: unknown; label?: unknown };
      const checked = cloudModelKeyFrom(body.key, env.CLAUDE_SUBSCRIPTION_TOKENS === "on");
      if (body.kind !== undefined && body.kind !== checked.kind) {
        throw new CatervasError(400, checked.kind === "claude" ? "That is a Claude subscription token, not an API key. Paste it in the box at the top, and Catervas puts it in its place." : "That is an Anthropic API key, not a Claude subscription token. Paste it in the box at the top, and Catervas puts it in its place.");
      }
      const label = typeof body.label === "string" && body.label.trim() !== "" ? body.label.slice(0, 60) : undefined;
      return center(call.params.id, { do: "add", key: checked.key, kind: checked.kind, ...(label !== undefined && { label }) })();
    });
    // A ChatGPT plan joins the Model center through a sign-in with a device code, which a Cato agent's container runs.
    table.post<{ Params: { id: string } }>("/api/groups/:id/model-center/chatgpt", async (call) => {
      await role(call.params.id, "manage-connections");
      const stub = stubOf(call.params.id);
      const helper = await stub.chatGptHelper();
      if (!helper || !env.AGENTS) throw new CatervasError(409, "A Cato agent runs the ChatGPT sign-in. Make a Cato agent in this workspace, then try again.");
      const agent = env.AGENTS.get(env.AGENTS.idFromName(helper));
      const code = unwrap(await agent.beginChatGptDevice({ id: person.id, name: person.name, email: person.email })) as { userCode: string; verificationUrl: string; expiresAt: number };
      await stub.centerSignIn({ agentId: helper, userCode: code.userCode, verificationUrl: code.verificationUrl, expiresAt: code.expiresAt });
      return stub.modelCenterView();
    });
    table.delete<{ Params: { id: string } }>("/api/groups/:id/model-center/chatgpt", async (call) => {
      await role(call.params.id, "manage-connections");
      const stub = stubOf(call.params.id);
      const helper = await stub.chatGptHelper();
      if (helper && env.AGENTS) await env.AGENTS.get(env.AGENTS.idFromName(helper)).cancelChatGptSignIn();
      await stub.centerSignIn(null);
      return stub.modelCenterView();
    });
    table.patch<{ Params: { id: string; source: string } }>("/api/groups/:id/model-center/sources/:source", async (call) => {
      const body = (call.body ?? {}) as { label?: unknown; tryAgain?: unknown };
      if (body.label !== undefined) await center(call.params.id, { do: "rename", source: call.params.source, label: text(body.label, "The name is empty.") })();
      if (body.tryAgain === true) await center(call.params.id, { do: "try-again", source: call.params.source })();
      return stubOf(call.params.id).modelCenterView();
    });
    table.delete<{ Params: { id: string; source: string } }>("/api/groups/:id/model-center/sources/:source", async (call) =>
      center(call.params.id, { do: "remove", source: call.params.source })(),
    );
    table.put<{ Params: { id: string } }>("/api/groups/:id/model-center/order", async (call) => {
      const order = (call.body as { order?: unknown } | undefined)?.order;
      if (!Array.isArray(order) || order.length > 100 || order.some((id) => typeof id !== "string" || id.length > 100)) throw new CatervasError(400, "The order is a list of the ids of keys.");
      return center(call.params.id, { do: "order", order: order as string[] })();
    });
    table.put<{ Params: { id: string } }>("/api/groups/:id/model-center/at-limit", async (call) => {
      const atLimit = (call.body as { atLimit?: unknown } | undefined)?.atLimit;
      if (atLimit !== "fallback" && atLimit !== "stop") throw new CatervasError(400, 'Say "fallback" or "stop".');
      return center(call.params.id, { do: "at-limit", atLimit })();
    });
  }
  // The spending limit: anyone in the workspace sees the month's spending; an Owner sets the limit.
  table.get<{ Params: { id: string } }>("/api/groups/:id/spending", async (call) => {
    await role(call.params.id, "converse");
    return stubOf(call.params.id).spending();
  });
  table.put<{ Params: { id: string } }>("/api/groups/:id/spending", async (call) => {
    await role(call.params.id, "set-limits");
    return stubOf(call.params.id).setSpendingLimit(limitFrom(call.body), person.id);
  });
  // The notices for the caller, from every workspace they are in, newest first, for their Inbox.
  table.get("/api/notices", async () => {
    const all = [];
    for (const entry of await accounts.workspacesFor(person.id)) {
      for (const notice of await stubOf(entry.spec.id).notices(person.id)) all.push({ ...notice, groupId: entry.spec.id });
    }
    return all.sort((a, b) => b.at - a.at);
  });
  table.delete<{ Params: { id: string; notice: string } }>("/api/groups/:id/notices/:notice", async (call, reply) => {
    await role(call.params.id, "converse");
    if (!(await stubOf(call.params.id).dismissNotice(person.id, call.params.notice))) throw new CatervasError(404, "There is no such notice.");
    return reply.code(204).send();
  });
  // The pages other sites send the browser back to after a workspace signs in to them: Google or Cloudflare through
  // Catervas's sign-in relay, and OpenRouter for Visibility. Each address names its workspace, so that
  // the right object is woken; the person is signed in to Catervas as for any other page, and the one-time state that
  // the workspace's object keeps protects each one.
  const backPage = (reply: RouteReply, title: string, detail: string, status = 200) => {
    const clean = (words: string) => words.replace(/[<>&"]/g, "");
    return reply
      .code(status)
      .header("content-type", "text/html; charset=utf-8")
      .header("cache-control", "no-store")
      .header("referrer-policy", "no-referrer")
      .send(`<!doctype html><meta charset="utf-8"><title>Catervas: ${clean(title)}</title><h1 style="font:600 20px system-ui;margin:3em 3em 0">${clean(title)}</h1><p style="font:16px system-ui;margin:1em 3em">${clean(detail)}</p>`);
  };
  table.get<{ Params: { id: string } }>("/api/groups/:id/oauth/callback", async (call, reply) => {
    await role(call.params.id, "manage-connections");
    const query = (call.query ?? {}) as Record<string, string>;
    if (!query.state || !query.code) return backPage(reply, "Not connected", "The sign-in was not completed. You can close this tab and press Connect again.", 400);
    const done = await stubOf(call.params.id).completeWorkspaceSignIn(query.state, query.code, query.iss);
    if ("refused" in done) return backPage(reply, "Not connected", done.refused.message, done.refused.status);
    return backPage(reply, "Connected", `${done.value.connector} is now signed in. You can close this tab.`);
  });
  // The one return address of an agent's sign-in made with Catervas's published description
  // (catervas.com/oauth/client.json), used when a service such as Vercel refuses to register Catervas for the agent's
  // own address above (10 December 2026). The state starts with the agent's id, and the caller needs the same right as
  // at the agent's own address. A workspace's sign-ins go through the relay or Google, never this way.
  table.get(DESCRIBED_RETURN_PATH, async (call: RouteRequest, reply) => {
    const query = (call.query ?? {}) as Record<string, string>;
    const agentId = query.state ? holderOfState(query.state) : null;
    if (!agentId || !query.code) return backPage(reply, "Not connected", "The sign-in was not completed. You can close this tab and press Connect again.", 400);
    const groupId = env.AGENTS ? await accounts.workspaceOfAgent(agentId) : null;
    if (!groupId) return backPage(reply, "Not connected", "There is no such agent.", 404);
    await role(groupId, "manage-connections");
    const done = await env.AGENTS!.get(env.AGENTS!.idFromName(agentId)).completeConnectorSignIn(query.state!, query.code, query.iss);
    if ("refused" in done) return backPage(reply, "Not connected", done.refused.message, done.refused.status);
    return backPage(reply, "Connected", `${done.value.connector} is connected. The agent uses it from its next waking.`);
  });
  table.get<{ Params: { id: string; state: string } }>("/api/groups/:id/visibility/openrouter/back/:state", async (call, reply) => {
    await role(call.params.id, "manage-connections");
    const code = ((call.query ?? {}) as Record<string, string>).code;
    if (!code) return backPage(reply, "Not connected", "OpenRouter did not finish the sign-in. You can close this tab and press Connect OpenRouter again.", 400);
    const done = await stubOf(call.params.id).completeVisibilityOpenRouter(call.params.state, code);
    if ("refused" in done) return backPage(reply, "Not connected", done.refused.message, done.refused.status);
    return backPage(reply, "Connected", "OpenRouter is connected to Visibility. You can close this tab.");
  });
  // The workspace's own GitHub sign-in, which its agents use when they have none of their own (owner, 6 December
  // 2026). Everyone in the workspace sees the account; an Owner signs it in, chooses the repositories or signs it out.
  table.get<{ Params: { id: string } }>("/api/groups/:id/github", async (call) => {
    await role(call.params.id, "converse");
    return stubOf(call.params.id).gitHubStatus();
  });
  table.post<{ Params: { id: string } }>("/api/groups/:id/github/sign-in", async (call, reply) => {
    await role(call.params.id, "manage-connections");
    return reply.code(201).send(unwrap((await stubOf(call.params.id).beginGitHub()) as Answer<unknown>));
  });
  table.get<{ Params: { id: string; attempt: string } }>("/api/groups/:id/github/sign-in/:attempt", async (call) => {
    await role(call.params.id, "manage-connections");
    return unwrap((await stubOf(call.params.id).gitHubAttempt(call.params.attempt)) as Answer<unknown>);
  });
  table.get<{ Params: { id: string } }>("/api/groups/:id/github/repositories", async (call) => {
    await role(call.params.id, "manage-connections");
    return unwrap((await stubOf(call.params.id).gitHubRepositoryChoices()) as Answer<unknown>);
  });
  table.put<{ Params: { id: string } }>("/api/groups/:id/github/repositories", async (call) => {
    await role(call.params.id, "manage-connections");
    const body = z.object({ repositories: z.array(z.string().max(200)).max(200) }).parse(call.body);
    await stubOf(call.params.id).setGitHubRepositories(body.repositories);
    return stubOf(call.params.id).gitHubStatus();
  });
  table.delete<{ Params: { id: string } }>("/api/groups/:id/github", async (call) => {
    await role(call.params.id, "manage-connections");
    await stubOf(call.params.id).forgetGitHub();
    return stubOf(call.params.id).gitHubStatus();
  });
  table.get<{ Params: { id: string } }>("/api/groups/:id/members", async (call) => {
    await role(call.params.id, "converse");
    return membersFor(call.params.id);
  });
  table.post<{ Params: { id: string } }>("/api/groups/:id/invitations", async (call, reply) => {
    const groupId = call.params.id;
    await role(groupId, "manage-people");
    const body = InviteBody.parse(call.body);
    // Each invited person starts alone: a workspace takes only people who already signed in and made their own.
    if (pieces.startsAlone && !(await accounts.knownAddress(body.email))) throw new CatervasError(400, signInFirst(body.email));
    await underDailyLimit();
    await accounts.invite(groupId, body.email, body.role, person.id);
    await stubOf(groupId).setPeople(await peopleOf(groupId));
    return reply.code(201).send(await membersFor(groupId));
  });
  table.delete<{ Params: { id: string; invitation: string } }>("/api/groups/:id/invitations/:invitation", async (call) => {
    await role(call.params.id, "manage-people");
    if (!(await accounts.cancelInvitation(call.params.id, call.params.invitation))) throw new CatervasError(404, "There is no such invitation.");
    return membersFor(call.params.id);
  });
  table.put<{ Params: { id: string; person: string } }>("/api/groups/:id/members/:person", async (call) => {
    const groupId = call.params.id;
    await role(groupId, "manage-people");
    await accounts.setRole(groupId, call.params.person, RoleBody.parse(call.body).role);
    await stubOf(groupId).setPeople(await peopleOf(groupId));
    return membersFor(groupId);
  });
  table.delete<{ Params: { id: string; person: string } }>("/api/groups/:id/members/:person", async (call) => {
    const groupId = call.params.id;
    // Anyone may leave a workspace; taking someone else out needs an Owner. The last Owner stays either way.
    if (call.params.person === person.id) await role(groupId, "converse");
    else await role(groupId, "manage-people");
    const leaving = await accounts.person(call.params.person);
    await accounts.removeMember(groupId, call.params.person);
    // Their cards go back to nobody, each with a comment naming who held it.
    await stubOf(groupId).setPeople(await peopleOf(groupId), {
      personId: call.params.person,
      name: leaving ? personName(leaving) : "Member",
      by: person.id,
    });
    return membersFor(groupId);
  });

  const url = new URL(request.url);
  const found = table.match(request.method, url.pathname);
  // A path of the table taken with another method, such as PATCH /api/groups/:id, is the workspace object's.
  if (!found || found.route.path === "") return undefined;
  return answerFetch(table, request, {
    tooLarge,
    before: async (call) => {
      call.person = person;
      return undefined;
    },
  });
}
