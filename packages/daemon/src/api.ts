import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AgentExport,
  ConnectorConfig,
  CreateAgentInput,
  BoardScope,
  CreateBoardInput,
  CreateGroupInput,
  RenameBoardInput,
  SaveBoardInput,
  UpdateAgentInput,
  UpdateGroupInput,
  ConnectRepositoriesInput,
  ReorderGroupsInput,
  Role,
  personName,
  EVERYTHING_OFFERED,
  type HostOffers,
  type ConnectionChangeKind,
  type StoredEvent,
} from "@catervas/core";
import type { Toolchain } from "@catervas/runtimes";
import { createBackup, listBackups } from "./backup.js";
import { catalogOffered, skillCatalogEntries } from "./catalog.js";
import { kanbanPageQuery, type KanbanBoard } from "./kanban.js";
import { pageTextAnswer } from "./page-search.js";
import { isAppProvider, type AppProvider, type OwnApps } from "./own-apps.js";
import type { SignInRelay } from "./sign-in-relay.js";
import { ECOSYSTEMS } from "./ecosystems.js";
import type { DiscordLink } from "./discord-bridge.js";
import type { SlackLinks } from "./slack-bridge.js";
import { MAX_RECORDING_BYTES, type Voice } from "./voice.js";
import { FIRST_USES, type FirstUse, type FirstUseView } from "./first-use.js";
import { runChecks } from "./doctor.js";
import { NO_UPDATE_NEWS, type UpdateCheck } from "./update-check.js";
import { securityHeaders } from "./security-headers.js";
import { RouteTable, answerError, type RouteReply, type RouteRequest } from "./routes.js";
import { accessOf } from "./access.js";
import { Presence } from "./presence.js";
import { serveOnFastify } from "./routes-fastify.js";
import { DEFAULT_BODY_LIMIT, answerFetch } from "./routes-fetch.js";
import { OwnerToken, StandInPeople, sameToken, sessionValueFor, type Call, type Identity, type Person } from "./sockets.js";
import type { GitHub } from "./github.js";
import { SkillInput, type Library } from "./library.js";
import { CatervasError, type AgentManager, type AgentView, type BoardView, type GroupView } from "./manager.js";
import { AccessChange, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, DesignError, newDesign, refusalSentence, sizeFrom, type DesignChange } from "@catervas/core";
import { MODEL_SOURCE_KINDS } from "@catervas/core";
import type { WorkspaceItem, WorkspaceItemSummary } from "./items.js";
import { downloadDisposition, isPicture, MAX_FILE_BYTES, tooLarge } from "./files.js";
import { registerConnectorProxy } from "./proxy.js";
import { registerModelProxy } from "./model-proxy.js";
import { registerWorkspaceMcp } from "./workspace-mcp.js";
import { registerVisibilityRoutes } from "./visibility-routes.js";
import { registerDesignSystemRoutes } from "./design-system-routes.js";
import { registerDomainMailRoutes } from "./domain-mail-routes.js";
import { registerWhiteboardMcp } from "./whiteboard-mcp.js";
import { registerJobsMcp } from "./jobs-mcp.js";
import { parseLoopSave, parseLoopSettings, parseLoopTemplateDetails } from "./loop-book.js";
import { parseJobSave } from "./job-book.js";
import type { JobStatus } from "./job-runs.js";
import type { GoalView } from "./notices.js";

const SESSION_COOKIE = "catervas_session";
const REPLAY_PAGE = 500;

export interface ApiOptions {
  manager: AgentManager;
  library: Library;
  github: GitHub;
  discord: DiscordLink;
  slack: SlackLinks;
  voice: Voice;
  firstUse: FirstUse;
  token: string;
  /** Who is making each call. Left out, the one owner, known by `token`. */
  identity?: Identity;
  /** The port the server is listening on, known only once it has started. */
  port: () => number;
  toolchains: () => Toolchain[];
  /** The built dashboard, if there is one to serve. */
  webDir: string | null;
  /** Catervas's own folder. */
  home: string;
  /** The key that locks the vault, written into a backup when it is kept in the keychain. */
  vaultKey: Buffer;
  /** What this Catervas offers the dashboard. Left out, everything, as on a person's own machine. */
  offers?: HostOffers;
  /** Whether a newer release of Catervas exists. Left out, nothing is said about updates. */
  updates?: UpdateCheck;
  /**
   * True when Google's connectors are offered: this copy of Catervas has a Google app to sign in with, or the
   * person can register one first. Asked each time, because the person can register one while Catervas runs.
   */
  googleReady?: () => boolean;
  /** The same for Microsoft's connectors. */
  microsoftReady?: () => boolean;
  /** The same for the Slack connector. */
  slackReady?: () => boolean;
  /** The apps the person registered with each service, where they can register them from the dashboard. */
  ownApps?: OwnApps;
  /** Catervas's sign-in relay, which signs people in with Catervas's own apps where they registered none. */
  signInRelay?: SignInRelay;
}

const PromptBody = z
  .object({
    text: z.string(),
    /** The files the person attached, by the ids their uploads were given. */
    uploads: z.array(z.string().max(64)).max(MAX_ATTACHMENTS).optional(),
  })
  .refine((body) => body.text.trim() !== "" || (body.uploads?.length ?? 0) > 0, { message: "Write a message first." });

/** A message for a turn that is going. It carries no files: a message with files waits for the turn to end. */
const SteerBody = z.object({ text: z.string().refine((text) => text.trim() !== "", { message: "Write a message first." }) });
/** The name of a file being uploaded, given in the address because the body is the file itself. */
const UploadQuery = z.object({ name: z.string().min(1).max(300) });
const OptionBody = z.object({ value: z.string().min(1) });
const SlackBody = z.object({ appToken: z.string().min(1), botToken: z.string().min(1) });
const PermissionBody = z.object({
  optionId: z.string().nullable(),
  /** For a job's question answered with Ask for changes: what to change. */
  note: z.string().max(4000).optional(),
});
const JobSwitchBody = z.object({ on: z.boolean() });
/** Making a job: the whole job (see JobSave), and optionally the whiteboard to draw it on. */
const JobCreateBody = z.object({ drawOn: z.string().min(1).nullable().optional() }).passthrough();
const JobDrawBody = z.object({ board: z.string().min(1) });
const AuthBody = z.object({ token: z.string() });
const InviteBody = z.object({ email: z.string().min(3).max(320), role: Role.default("member") });
const RoleBody = z.object({ role: Role });
const AttachConnectorBody = z.object({
  connectorId: z.string(),
  secrets: z.record(z.string(), z.string()).default({}),
});
const AttachSkillBody = z.object({ name: z.string() });
const AddEcosystemBody = z.object({
  id: z.string(),
  connectors: z.array(z.string()).max(100),
  skills: z.array(z.string()).max(100),
});
const CloneBody = z.object({ fullName: z.string() });
const KeysBody = z.object({ secrets: z.record(z.string(), z.string()) });
const HarnessSignInBody = z.object({ methodId: z.string() });
const DiscordBody = z.object({ token: z.string().min(1) });
const NewItemBody = z.object({
  kind: z.enum(["page", "spreadsheet"]),
  name: z.string().min(1).max(200),
  /** The folder to make a spreadsheet in; left out or null for the top of the workspace. A page is refused one. */
  folderId: z.string().max(100).nullable().optional(),
  /** For a page: the page to make it inside; left out or null for the top level. */
  parentId: z.string().max(100).nullable().optional(),
  /** For a page: its emoji. */
  emoji: z.string().max(40).nullable().optional(),
});
/**
 * A new name, another folder (null for the top of the workspace), or both. For a page: another page to sit inside
 * (null for the top level), or an emoji (null or empty to remove it).
 */
const ChangeItemBody = z
  .object({
    name: z.string().min(1).max(200).optional(),
    folderId: z.string().max(100).nullable().optional(),
    parentId: z.string().max(100).nullable().optional(),
    /** For a page, with parentId: the page beside it to put it just before, or null for after the last of them. */
    before: z.string().max(100).nullable().optional(),
    emoji: z.string().max(40).nullable().optional(),
  })
  .refine(
    (body) => body.name !== undefined || body.folderId !== undefined || body.parentId !== undefined || body.emoji !== undefined,
    "Give a new name, a folder, a page to sit inside or an emoji.",
  )
  .refine((body) => body.before === undefined || body.parentId !== undefined, "Give the page it sits inside with the page to put it before.");
const NewFolderBody = z.object({ name: z.string().min(1).max(120), parentId: z.string().max(100).nullable().optional() });
const ChangeFolderBody = z
  .object({ name: z.string().min(1).max(120).optional(), parentId: z.string().max(100).nullable().optional() })
  .refine((body) => body.name !== undefined || body.parentId !== undefined, "Give a new name or a folder to move it into.");
const ItemContentBody = z.object({ content: z.unknown(), revision: z.number().int().min(1) });
/* A workspace's board of cards. The lengths are checked again, with plainer words, in kanban.ts. */
const KanbanColumnBody = z.object({ name: z.string().max(200) });
const KanbanColumnChangeBody = z
  .object({ name: z.string().max(200).optional(), index: z.number().int().min(0).optional() })
  .refine((body) => body.name !== undefined || body.index !== undefined, "Give a new name or a new place.");
const KanbanNewCardBody = z.object({
  title: z.string().max(1000),
  columnId: z.string().max(100).optional(),
  description: z.string().max(40_000).optional(),
  /** "owner", an agent's id, or null for nobody. */
  assignee: z.string().max(100).nullable().optional(),
  dueDate: z.string().max(40).nullable().optional(),
  labels: z.array(z.string().max(200)).max(50).optional(),
  /** The card it sits inside, which makes it a sub-card. */
  parentId: z.string().max(100).nullable().optional(),
  startDate: z.string().max(40).nullable().optional(),
  priority: z.enum(["urgent", "high", "normal", "low"]).nullable().optional(),
  /** The cards it waits for, by id: it is ready when every one of them is in the finished column. The list replaces the old one. */
  waitsFor: z.array(z.string().max(100)).max(50).optional(),
  index: z.number().int().min(0).optional(),
});
const KanbanCardChangeBody = z.object({
  title: z.string().max(1000).optional(),
  description: z.string().max(40_000).optional(),
  assignee: z.string().max(100).nullable().optional(),
  dueDate: z.string().max(40).nullable().optional(),
  labels: z.array(z.string().max(200)).max(50).optional(),
  /** The card it sits inside, or null to make a sub-card a card of the board. */
  parentId: z.string().max(100).nullable().optional(),
  startDate: z.string().max(40).nullable().optional(),
  priority: z.enum(["urgent", "high", "normal", "low"]).nullable().optional(),
  /** The cards it waits for, by id: it is ready when every one of them is in the finished column. The list replaces the old one. */
  waitsFor: z.array(z.string().max(100)).max(50).optional(),
  /** The revision the change was made on, so that a change made on an old copy is refused. */
  revision: z.number().int().min(1).optional(),
});
/** Where a card goes: a column, and a place from its top (the bottom when left out). */
/** Where a moved card goes: a place from the top, or beside another card of the column, which is how a column shown a page at a time says it. */
const KanbanMoveBody = z.object({
  columnId: z.string().max(100),
  index: z.number().int().min(0).nullable().optional(),
  before: z.string().max(100).optional(),
  after: z.string().max(100).optional(),
});
/** The place a move asks for, as Kanban.moveCard takes it. */
const placeOf = (body: z.infer<typeof KanbanMoveBody>) =>
  body.before !== undefined ? { before: body.before } : body.after !== undefined ? { after: body.after } : (body.index ?? null);
const KanbanCommentBody = z.object({ body: z.string().max(20_000) });
/** A file the workspace keeps, to attach to a card. */
const KanbanFileBody = z.object({ fileId: z.string().min(1).max(100) });
/** Cards to move to another workspace: some cards with their sub-cards, or the whole board. */
const KanbanMoveCardsBody = z
  .object({ toGroupId: z.string().min(1).max(100), cardIds: z.array(z.string().max(100)).max(10_000).optional(), wholeBoard: z.boolean().optional() })
  .refine((body) => body.wholeBoard === true || (body.cardIds ?? []).length > 0, "Choose the cards to move, or the whole board.");
/** The person's answer to a card's question, or the note with which they mark an ordinary card done. */
const KanbanAnswerBody = z.object({ choices: z.array(z.string().max(200)).max(20).optional(), text: z.string().max(20_000).optional() });
const MailId = z.string().min(1).max(2000);
const MailAddresses = z.array(z.string().max(320)).max(100);
const MailIdBody = z.object({ id: MailId });
const MailComposeBody = z.object({
  to: MailAddresses.default([]),
  cc: MailAddresses.optional(),
  subject: z.string().max(400).optional(),
  body: z.string().max(100_000).default(""),
  replyTo: MailId.nullish(),
  replyAll: z.boolean().optional(),
  forward: MailId.nullish(),
  send: z.boolean(),
});
const MailDraftChangeBody = z.object({ id: MailId, to: MailAddresses.optional(), cc: MailAddresses.optional(), subject: z.string().max(400).optional(), body: z.string().max(100_000).optional() });
const MailMarkBody = z.object({ id: MailId, read: z.boolean().optional(), flagged: z.boolean().optional() });
const MailSettingsBody = z.object({
  off: z.array(z.string().min(1).max(200)).max(500).optional(),
  level: z.enum(["read", "draft", "send"]).optional(),
  folders: z.enum(["main", "all"]).optional(),
});
/** A new design: whether it is slides or a creative, and its page size. */
const NewDesignBody = z.object({
  name: z.string().min(1).max(200),
  as: z.enum(["slides", "creative"]),
  size: z.string().max(40).optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  folderId: z.string().max(100).nullable().optional(),
});
/** What the owner asks an agent to change, and where: a page, and a piece on it or none for the whole page. */
const DesignAskBody = z.object({
  agentId: z.string().max(100),
  pageId: z.string().max(64),
  pieceId: z.string().max(64).nullable().optional(),
  text: z.string().trim().min(1).max(4000),
});
/** One small change to a design, checked by the design's own rules. */
const DesignChangeBody = z.object({ change: z.looseObject({ op: z.string() }) });
const VoiceBody = z.object({
  service: z.enum(["browser", "openai", "groq", "local"]),
  url: z.string().max(500).optional(),
  model: z.string().max(200).optional(),
  language: z.string().max(20).optional(),
  vocabulary: z.string().max(2000).optional(),
  key: z.string().max(500).nullable().optional(),
});
/** An answer to the first-use question, a hidden checklist, or steps the dashboard has seen done. */
const FirstUseBody = z.object({
  use: z.enum(FIRST_USES).nullable().optional(),
  words: z.string().max(300).nullable().optional(),
  asked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  ticked: z.array(z.string().max(40)).max(20).optional(),
});
const HarnessAccountBody = z.object({
  harnessId: z.string(),
  key: z.string().min(1),
  label: z.string().max(80).optional(),
});
const HarnessFileBody = z.object({ content: z.string() });
const HarnessKeyBody = z.object({ key: z.string().min(1).nullable() });
const ModelKeyBody = z.object({ key: z.string().min(1).max(4000), kind: z.enum(MODEL_SOURCE_KINDS).optional(), label: z.string().max(60).optional() });
const ModelPlanBody = z.object({ label: z.string().max(60).optional() });
const ModelSourceBody = z.object({ label: z.string().min(1).max(60).optional(), tryAgain: z.literal(true).optional() });
const ModelOrderBody = z.object({ order: z.array(z.string()).max(200) });
const ModelAtLimitBody = z.object({ atLimit: z.enum(["fallback", "stop"]) });
const EventsQuery = z.object({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
  session: z.string().optional(),
});
/** A dashboard says which page, spreadsheet or design it shows, if any, and whether its person is typing in it. */
const Viewing = z.object({
  type: z.literal("viewing"),
  itemId: z.string().min(1).max(100).nullable(),
  writing: z.boolean().optional(),
});
const Subscribe = z.object({
  type: z.literal("subscribe"),
  agentId: z.string(),
  /** Left out by a reader that wants only what happens from now on. */
  after: z.number().int().min(0).optional(),
});
const HistoryQuery = z.object({ before: z.coerce.number().int().min(1).optional() });

/** The cookies a browser sent, by name. */
function cookies(header: string | undefined): Record<string, string> {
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

/** What Identity is shown of a web call, from its headers. */
function callOf(given: Record<string, string | string[] | undefined>): Call {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(given)) headers[name] = Array.isArray(value) ? value.join(", ") : value;
  return { headers, cookies: cookies(headers.cookie) };
}

type Params = { id: string; session?: string; permission?: string; name?: string; column?: string; card?: string; event?: string };

/** The web server, and the same routes answered without it. */
export interface Api {
  app: FastifyInstance;
  /**
   * Answer one call given in the web's standard form, as a Cloudflare Worker is
   * given it, with the same routes and the same check that the caller is signed
   * in. The checks of the address a call came to and from are this machine's
   * own, and are left to the server in front.
   */
  answer(call: Request): Promise<Response>;
  /** Every route of the table, by its method and path. */
  routes: { method: string; path: string }[];
}

/** The person a route's call is from, which the check before every route has found. */
function personOf(request: RouteRequest): { id: string } {
  if (!request.person) throw new CatervasError(401, "Not signed in to this Catervas daemon.");
  return request.person;
}

/**
 * The text of an event as the live stream sends it. Every open dashboard that follows the agent gets the same event,
 * so its text is written once and kept with the event, instead of once for each dashboard.
 */
const eventFrames = new WeakMap<StoredEvent, string>();
function eventFrame(agentId: string, stored: StoredEvent): string {
  let frame = eventFrames.get(stored);
  if (frame === undefined) {
    frame = JSON.stringify({ type: "event", agentId, ...stored });
    eventFrames.set(stored, frame);
  }
  return frame;
}

export async function buildApi(options: ApiOptions): Promise<Api> {
  /**
   * Each board's first page of each column since its last change, worked out when the first dashboard is told of the
   * change and kept for the others. The board's answer is the same for every person.
   */
  const firstBoards = new Map<string, KanbanBoard>();
  options.manager.kanban.on("changed", (groupId: string) => firstBoards.delete(groupId));
  const firstBoardPage = (groupId: string): KanbanBoard | null => {
    let board = firstBoards.get(groupId);
    if (board === undefined) {
      try {
        board = options.manager.kanban.boardPage(groupId);
      } catch {
        // A board that can no longer be read, as when its workspace was just deleted, is read by nobody.
        return null;
      }
      firstBoards.set(groupId, board);
    }
    return board;
  };
  /** Each changed item's sidebar entry, worked out once however many dashboards are told of the change. */
  const sidebarEntries = new WeakMap<WorkspaceItem, WorkspaceItemSummary | null>();
  const sidebarEntry = (item: WorkspaceItem): WorkspaceItemSummary | null => {
    let entry = sidebarEntries.get(item);
    if (entry === undefined) {
      entry = options.manager.items.summaryOne(item.id);
      sidebarEntries.set(item, entry);
    }
    return entry;
  };
  const { manager, library, github, token } = options;
  // Who has which page open, as each dashboard says through the live stream.
  const presence = new Presence();
  // Who is making each call. The built-in piece knows the one owner by the daemon's secret.
  const owner = new OwnerToken(token, [SESSION_COOKIE]);
  // A test's stand-in people are asked first; a call that names none is the owner's, by the secret.
  const severalPeople = options.identity !== undefined;
  const identity = options.identity instanceof StandInPeople ? options.identity.withOwner(owner) : (options.identity ?? owner);
  const app = Fastify({ logger: false });
  // Each route is described once in this table, apart from Fastify, and served on it below.
  const routes = new RouteTable();
  await app.register(websocket);

  const allowedHosts = () => {
    const port = options.port();
    return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  };

  // A daemon on localhost can be reached by any web page open in the browser
  // unless it checks where a request comes from. Checking the Host and Origin
  // headers blocks other sites and DNS-rebinding tricks; the session secret
  // blocks everything else.
  // Protective headers on every answer. The page's own small script is allowed by its fingerprint.
  let indexHtml: string | null = null;
  if (options.webDir !== null) {
    try {
      indexHtml = fs.readFileSync(path.join(options.webDir, "index.html"), "utf8");
    } catch {
      // A missing page leaves the headers without its script, which only matters if the page is served.
    }
  }
  const protective = securityHeaders(indexHtml);
  app.addHook("onSend", async (_request, reply) => {
    // A page that sets a stricter rule of its own keeps it: the sign-in page and a workspace's
    // pictures allow nothing at all, which the general rule must not loosen. Until this was
    // fixed, the general rule was written over theirs.
    for (const [name, value] of Object.entries(protective)) if (!reply.hasHeader(name)) reply.header(name, value);
  });

  // The dashboard's own files hold no secrets; everything under /api does.
  // The sign-in return address is reached by the browser coming back from
  // another site, which carries no cookie; an unguessable one-time value
  // protects it instead.
  const needsSignIn = (path: string) =>
    path.startsWith("/api/") &&
    !["/api/health", "/api/auth", "/api/oauth/callback", "/api/openrouter/callback"].includes(path) &&
    !/^\/api\/visibility\/openrouter\/back\/[\w-]+$/.test(path) &&
    !/^\/api\/visibility\/wordpress\/back\/[\w-]+$/.test(path);
  // Who made a call. A person seen for the first time is kept, and their invitations become memberships.
  const caller = async (headers: Record<string, string | string[] | undefined>): Promise<Person | null> => {
    const person = await identity.who(callOf(headers));
    if (person) manager.people.arrive(person);
    return person;
  };
  const signedIn = async (headers: Record<string, string | string[] | undefined>) => (await caller(headers)) !== null;

  // The mark tells the dashboard that it is this browser that is not signed in
  // to Catervas. Other refusals use the same status, such as a harness that is not
  // signed in to its model account, and must not be mistaken for this one.
  // What a person may see in the lists of workspaces, agents, goals and jobs.
  const seesGroup = (request: RouteRequest, groupId: string) => manager.people.roleIn(groupId, personOf(request).id) !== undefined;
  const seesAgent = (request: RouteRequest, agentId: string) => {
    const place = manager.rights.placeOfAgent(agentId);
    return place !== null && manager.rights.may(personOf(request).id, "converse", place);
  };

  const SIGNED_OUT = { error: "Not signed in to this Catervas daemon.", signedOut: true };

  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0] ?? "";
    // Requests an agent makes carry that agent's own secret, which no web page
    // can know, so they need no check of where they came from. An agent in a
    // container reaches these under another host name.
    if (path.startsWith("/mcp/") || path.startsWith("/agent/")) return;
    const hosts = allowedHosts();
    if (!hosts.has(request.headers.host ?? "")) {
      return reply.code(403).send({ error: "This address is not allowed." });
    }
    const origin = request.headers.origin;
    if (origin !== undefined && !hosts.has(origin.replace(/^https?:\/\//, ""))) {
      return reply.code(403).send({ error: "Requests from other sites are not allowed." });
    }
    if (!needsSignIn(path)) return;
    const person = await caller(request.headers);
    // The two live WebSockets, which are not in the route table, read the person from here.
    if (person) (request as FastifyRequest & { person?: Person }).person = person;
    else return reply.code(401).send(SIGNED_OUT);
  });
  const personOfSocket = (request: FastifyRequest) => (request as FastifyRequest & { person?: Person }).person!;

  app.setErrorHandler((error, request, reply) => {
    const { status, body } = answerError(error, request.url, tooLarge);
    return reply.code(status).send(body);
  });

  routes.get("/api/health", async () => ({ ok: true }));

  // The browser trades the secret it was opened with for a cookie, so the secret does not have to stay in the address
  // bar. The cookie holds a session value worked out from the secret, never the secret itself.
  routes.post("/api/auth", async (request, reply) => {
    const body = AuthBody.parse(request.body);
    if (!sameToken(body.token, token)) {
      return reply.code(401).send({ error: "That is not this daemon's secret.", signedOut: true });
    }
    reply.header(
      "set-cookie",
      `${SESSION_COOKIE}=${sessionValueFor(token)}; HttpOnly; SameSite=Strict; Path=/`,
    );
    return { ok: true };
  });

  routes.get<{ Querystring: { refresh?: string } }>("/api/harnesses", async (request) =>
    manager.harnesses(request.query.refresh === "true"),
  );

  // Install a harness that is not found here, with the fixed command its description holds.
  routes.post<{ Params: Params }>("/api/harnesses/:id/install", async (request) => manager.installHarness(request.params.id));

  routes.get("/api/toolchains", async () =>
    options.toolchains().map((toolchain) => ({ id: toolchain.id, name: toolchain.name })),
  );

  // The shared shelf of connectors and skills.
  routes.get("/api/connectors", async () => library.listConnectors());
  routes.post("/api/connectors", async (request, reply) =>
    reply.code(201).send(library.addConnector(ConnectorConfig.parse(request.body))),
  );
  routes.delete<{ Params: Params }>("/api/connectors/:id", async (request, reply) => {
    library.removeConnector(request.params.id);
    return reply.code(204).send();
  });
  routes.get("/api/skills", async () => library.listSkills());
  routes.post("/api/skills", async (request, reply) =>
    reply.code(201).send(library.addSkill(SkillInput.parse(request.body))),
  );
  routes.delete<{ Params: Params }>("/api/skills/:name", async (request, reply) => {
    library.removeSkill(request.params.name!);
    return reply.code(204).send();
  });

  routes.get("/api/catalog", async () => catalogOffered(options.googleReady?.() ?? false, options.microsoftReady?.() ?? false, options.slackReady?.() ?? false));
  routes.get("/api/skill-catalog", async () => skillCatalogEntries());
  routes.get("/api/ecosystems", async () => ECOSYSTEMS);
  routes.post("/api/skills/from-catalog", async (request, reply) =>
    reply
      .code(201)
      .send(library.addCatalogSkill(z.object({ name: z.string() }).parse(request.body).name)),
  );
  routes.get("/api/runtimes", async () => manager.runtimeTypes());

  routes.get("/api/doctor", async () => runChecks(manager, github, options.discord, options.webDir !== null, options.updates?.news()));
  // What Catervas last learned about a newer release. It never asks GitHub here: the daily check does.
  routes.get("/api/update", async () => options.updates?.news() ?? NO_UPDATE_NEWS);
  routes.get("/api/backups", async () => listBackups(options.home));
  routes.post("/api/backups", async (_request, reply) =>
    reply.code(201).send(await createBackup(options.home, options.vaultKey)),
  );

  // GitHub accounts. One sign-in can be given to any number of agents.
  // Keys and long-lived sign-ins for harnesses, saved once and usable by any number of agents.
  routes.get("/api/harness-accounts", async () => manager.harnessAccounts());
  routes.post("/api/harness-accounts", async (request, reply) =>
    reply.code(201).send(manager.addHarnessAccount(HarnessAccountBody.parse(request.body))),
  );
  routes.delete<{ Params: Params }>("/api/harness-accounts/:id", async (request, reply) => {
    manager.removeHarnessAccount(request.params.id);
    return reply.code(204).send();
  });

  // Discord, as a second way to reach agents. The bot is the owner's own.
  routes.get("/api/discord", async () => options.discord.status());
  routes.put("/api/discord", async (request) =>
    options.discord.connect(DiscordBody.parse(request.body).token),
  );
  routes.delete("/api/discord", async () => options.discord.disconnect());

  // Voice typing: the dashboard sends a recording, as raw bytes with its own
  // type, and gets the words back to put in the message box.
  app.addContentTypeParser(/^audio\//, { parseAs: "buffer", bodyLimit: MAX_RECORDING_BYTES }, (_request, body, done) =>
    done(null, body),
  );
  // A file attached to a message arrives as raw bytes, whatever its kind; its bytes say what it is.
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: MAX_ATTACHMENT_BYTES + 1024 }, (_request, body, done) =>
    done(null, body),
  );
  // A picture for a workspace arrives the same way: raw bytes with the browser's own type.
  app.addContentTypeParser(/^image\//, { parseAs: "buffer" }, (_request, body, done) =>
    done(null, body),
  );
  routes.get("/api/first-use", async () => options.firstUse.view());
  routes.put("/api/first-use", async (request) => options.firstUse.change(FirstUseBody.parse(request.body)));
  routes.get("/api/voice", async () => options.voice.status());
  routes.put("/api/voice", async (request) => options.voice.configure(VoiceBody.parse(request.body)));
  routes.delete("/api/voice", async () => options.voice.forget());
  routes.post("/api/voice/transcribe", { bodyLimit: MAX_RECORDING_BYTES }, async (request) => {
    const type = request.headers["content-type"] ?? "";
    if (!Buffer.isBuffer(request.body)) throw new CatervasError(415, "Send the recording as audio.");
    return options.voice.transcribe(request.body, type);
  });

  routes.get("/api/github", async () => ({ available: github.offered, accounts: github.accounts() }));

  // The apps the person registered with Microsoft, Google, Slack and GitHub, for this copy of Catervas only.
  const ownApps = (): OwnApps => {
    if (!options.ownApps) throw new CatervasError(404, "This copy of Catervas keeps its own apps with each service.");
    return options.ownApps;
  };
  const appProvider = (name: string): AppProvider => {
    if (!isAppProvider(name)) throw new CatervasError(404, "There is no such service.");
    return name;
  };
  routes.get("/api/own-apps", async () => ownApps().view(await options.signInRelay?.apps()));
  routes.put<{ Params: { provider: string } }>("/api/own-apps/:provider", async (request) => {
    const provider = appProvider(request.params.provider);
    ownApps().save(provider, (request.body ?? {}) as { clientId?: unknown; clientSecret?: unknown });
    return ownApps().view(await options.signInRelay?.apps()).find((entry) => entry.provider === provider);
  });
  routes.delete<{ Params: { provider: string } }>("/api/own-apps/:provider", async (request, reply) => {
    ownApps().remove(appProvider(request.params.provider));
    return reply.code(204).send();
  });
  routes.post("/api/github/sign-in", async (_request, reply) =>
    reply.code(201).send(await github.begin()),
  );
  routes.get<{ Params: Params }>("/api/github/sign-in/:id", async (request) =>
    github.attempt(request.params.id),
  );
  routes.delete<{ Params: Params }>("/api/github/accounts/:id", async (request, reply) => {
    manager.removeGitHubAccount(request.params.id);
    return reply.code(204).send();
  });
  routes.get<{ Params: Params }>("/api/github/accounts/:id/repositories", async (request) =>
    github.repositories(request.params.id),
  );
  routes.post<{ Params: Params }>("/api/agents/:id/repositories", async (request, reply) => {
    const body = CloneBody.parse(request.body);
    return reply.code(201).send(await manager.cloneRepository(request.params.id, body.fullName));
  });

  // Called by git inside an agent, which proves itself with the agent's own secret.
  routes.get<{ Params: { agentId: string }; Querystring: { host?: string; path?: string } }>(
    "/agent/:agentId/git-credential",
    async (request) =>
      manager.gitCredential(
        request.params.agentId,
        request.headers.authorization?.replace(/^Bearer\s+/i, ""),
        request.query.host ?? "",
        request.query.path ?? "",
      ),
  );

  // The repositories a workspace's agents work on, each checked with GitHub when asked for.
  routes.get<{ Params: Params }>("/api/groups/:id/repositories", async (request) =>
    manager.workspaces.repositories(request.params.id),
  );
  routes.put<{ Params: Params }>("/api/groups/:id/repositories", async (request) =>
    manager.workspaces.connectRepositories(request.params.id, ConnectRepositoriesInput.parse(request.body)),
  );

  routes.post<{ Params: Params }>("/api/agents/:id/connectors/:name/sign-in", async (request) => ({
    url: await manager.beginSignIn(request.params.id, request.params.name!),
  }));
  routes.delete<{ Params: Params }>("/api/agents/:id/connectors/:name/sign-in", async (request) =>
    manager.signOut(request.params.id, request.params.name!),
  );

  // Where the service sends the browser back to after the user approves.
  routes.get<{ Querystring: { code?: string; state?: string; error?: string; iss?: string } }>(
    "/api/oauth/callback",
    async (request, reply) => {
      const { code, state, error, iss } = request.query;
      const page = (title: string, detail: string) => signInResultPage(reply, title, detail);
      if (error !== undefined || code === undefined || state === undefined) {
        return page("Not connected", "The sign-in was not completed. You can close this tab and press Connect again.");
      }
      try {
        const holder = await manager.completeSignIn(state, code, iss);
        return page("Connected", `${holder.name} is now signed in. You can close this tab.`);
      } catch (failure) {
        return page("Not connected", (failure as Error).message);
      }
    },
  );

  // Where OpenRouter sends the browser back after the person approves Visibility's key (visibility-ai.ts). Like the
  // routes above, it carries no cookie; the one-time value in the path, made for one workspace, protects it.
  // Where WordPress sends the browser back after the person approves Visibility (visibility-wordpress.ts), with the
  // account's name and its new application password in the address. Like the route below, it carries no cookie; the
  // state, good once and for ten minutes, protects it. The route keeps the result and sends the browser on to the same
  // address without the password at once, so that the password stays in neither the address bar nor the history.
  const wordpressResults = new Map<string, { title: string; detail: string }>();
  routes.get<{ Params: { state: string }; Querystring: { user_login?: string; password?: string; site_url?: string; rejected?: string } }>(
    "/api/visibility/wordpress/back/:state",
    async (request, reply) => {
      reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer");
      const { state } = request.params;
      if (request.query.user_login === undefined && request.query.password === undefined && request.query.rejected === undefined) {
        const result = wordpressResults.get(state) ?? { title: "Not connected", detail: "WordPress did not finish the sign-in. You can close this tab and press Connect WordPress again." };
        wordpressResults.delete(state);
        return signInResultPage(reply, result.title, result.detail);
      }
      const wordpressNow = manager.visibility.drafts?.wordpressOf();
      try {
        if (!wordpressNow) throw new CatervasError(404, "This Catervas does not publish to WordPress.");
        const person = await wordpressNow.completeSignIn(state, request.query);
        wordpressResults.set(state, { title: "Connected", detail: `WordPress is connected as ${person.name}. Posts you publish from Visibility name you as the author. You can close this tab.` });
      } catch (failure) {
        wordpressResults.set(state, { title: "Not connected", detail: (failure as Error).message });
      }
      // Kept for a minute at most, for the page the browser asks for next.
      setTimeout(() => wordpressResults.delete(state), 60_000).unref?.();
      return reply.code(303).header("location", `/api/visibility/wordpress/back/${encodeURIComponent(state)}`).send("");
    },
  );

  routes.get<{ Params: { state: string }; Querystring: { code?: string } }>("/api/visibility/openrouter/back/:state", async (request, reply) => {
    if (!manager.visibility.ai || !request.query.code) {
      return signInResultPage(reply, "Not connected", "OpenRouter did not finish the sign-in. You can close this tab and press Connect OpenRouter again.");
    }
    try {
      await manager.visibility.ai.completeSignIn(request.params.state, request.query.code);
      return signInResultPage(reply, "Connected", "OpenRouter is connected to Visibility. You can close this tab.");
    } catch (failure) {
      return signInResultPage(reply, "Not connected", (failure as Error).message);
    }
  });

  // Where OpenRouter sends the browser back to after the person approves (see openrouter.ts). Like the route above,
  // it carries no cookie; the state, good once and for ten minutes, protects it, and the key is never shown.
  routes.get<{ Querystring: { code?: string; state?: string } }>("/api/openrouter/callback", async (request, reply) => {
    const { code, state } = request.query;
    if (code === undefined || state === undefined) {
      return signInResultPage(reply, "Not connected", "The sign-in was not completed. You can close this tab and try again.");
    }
    try {
      const { agentName } = await manager.completeOpenRouterSignIn(state, code);
      return signInResultPage(reply, "Connected", `${agentName} now uses your OpenRouter account. You can close this tab.`);
    } catch (failure) {
      return signInResultPage(reply, "Not connected", (failure as Error).message);
    }
  });

  // What one agent has been given. Each attachment is the agent's own copy.
  routes.post<{ Params: Params }>("/api/agents/:id/connectors", async (request, reply) => {
    const body = AttachConnectorBody.parse(request.body);
    return reply
      .code(201)
      .send(await manager.attachConnector(request.params.id, body.connectorId, body.secrets));
  });
  routes.delete<{ Params: Params }>("/api/agents/:id/connectors/:name", async (request) =>
    manager.detachConnector(request.params.id, request.params.name!),
  );
  routes.put<{ Params: Params }>("/api/agents/:id/connectors/:name/keys", async (request) =>
    manager.setConnectorKeys(
      request.params.id,
      request.params.name!,
      KeysBody.parse(request.body).secrets,
    ),
  );
  routes.get<{ Params: Params }>("/api/agents/:id/access", async (request) => manager.accessOf(request.params.id));
  routes.put<{ Params: Params }>("/api/agents/:id/access/:name", async (request) =>
    manager.setAccess(request.params.id, request.params.name!, AccessChange.parse(request.body)),
  );
  routes.get<{ Params: Params }>("/api/groups/:id/access", async (request) => manager.groupAccessOf(request.params.id));
  routes.put<{ Params: Params }>("/api/groups/:id/access/:name", async (request) =>
    manager.setGroupAccess(request.params.id, request.params.name!, AccessChange.parse(request.body)),
  );
  routes.get<{ Params: Params }>("/api/agents/:id/export", async (request) =>
    manager.exportAgent(request.params.id),
  );
  routes.post("/api/agents/import", async (request, reply) =>
    reply.code(201).send(await manager.importAgent(AgentExport.parse(request.body), personOf(request).id)),
  );
  routes.post<{ Params: Params }>("/api/agents/:id/skills", async (request, reply) => {
    const body = AttachSkillBody.parse(request.body);
    return reply.code(201).send(manager.attachSkill(request.params.id, body.name));
  });
  routes.delete<{ Params: Params }>("/api/agents/:id/skills/:name", async (request) =>
    manager.detachSkill(request.params.id, request.params.name!),
  );
  routes.post<{ Params: Params }>("/api/agents/:id/ecosystems", async (request, reply) => {
    const body = AddEcosystemBody.parse(request.body);
    // The route needs the right to change connections; giving skills also needs the right to change agents.
    const personId = personOf(request).id;
    const place = manager.rights.placeOfAgent(request.params.id);
    if (place) manager.rights.check(personId, "manage-agents", place);
    const added = await manager.addEcosystem(request.params.id, body.id, body);
    // Each connector the bundle gave is kept in the record of who changed a connection, as if added on its own.
    for (const name of added.connectors) {
      manager.people.noteConnectionChange({ agentId: request.params.id }, name, "added", personId);
    }
    return reply.code(201).send(added);
  });

  // Groups: agents that use one GitHub account, one set of connectors and one set of skills.
  // Whiteboards. ":kind" is "board" for one of a workspace's whiteboards, named
  // by its own id, or "agent" for the own board of an agent in no workspace.
  routes.post<{ Params: Params }>("/api/groups/:id/boards", async (request, reply) =>
    reply.code(201).send(manager.createBoard(request.params.id, CreateBoardInput.parse(request.body ?? {}))),
  );
  routes.patch<{ Params: { id: string } }>("/api/boards/board/:id", async (request) =>
    manager.renameBoard(request.params.id, RenameBoardInput.parse(request.body)),
  );
  routes.delete<{ Params: { id: string } }>("/api/boards/board/:id", async (request, reply) => {
    manager.deleteBoard(request.params.id);
    return reply.code(204).send();
  });
  routes.get<{ Params: { kind: string; id: string } }>("/api/boards/:kind/:id", async (request) =>
    manager.board(BoardScope.parse(request.params)),
  );
  routes.put<{ Params: { kind: string; id: string } }>(
    "/api/boards/:kind/:id",
    { bodyLimit: 8 * 1024 * 1024 },
    async (request) => {
      const body = SaveBoardInput.parse(request.body);
      return manager.saveBoard(BoardScope.parse(request.params), body.doc, body.version);
    },
  );

  // Jobs, each kept on its own and owned by a workspace, or by an agent in no workspace. A job needs no
  // whiteboard; it may be drawn on one. The Jobs screen uses these. A save carries the whole job, as the
  // screen saves with a button, and is refused with plain sentences when the job is not ready to run.
  routes.get("/api/jobs", async (request) =>
    manager.jobs.statuses().filter((job) => (job.groupId ? seesGroup(request, job.groupId) : job.agentId !== null && seesAgent(request, job.agentId))),
  );
  routes.get<{ Params: Params }>("/api/groups/:id/jobs", async (request) => {
    manager.groupSpec(request.params.id);
    return manager.jobBook.list({ groupId: request.params.id });
  });
  routes.get<{ Params: Params }>("/api/agents/:id/jobs", async (request) => manager.jobBook.list(manager.ownJobsOwner(request.params.id)));
  routes.post<{ Params: Params }>("/api/groups/:id/jobs", async (request, reply) => {
    manager.groupSpec(request.params.id);
    const body = JobCreateBody.parse(request.body ?? {});
    // A new job is made switched off: the person switches it on once it is as they want it.
    const made = manager.jobBook.create({ groupId: request.params.id }, parseJobSave(request.body), { on: false, drawOn: body.drawOn ?? null });
    return reply.code(201).send(manager.jobBook.detail(made.id));
  });
  routes.post<{ Params: Params }>("/api/agents/:id/jobs", async (request, reply) => {
    const body = JobCreateBody.parse(request.body ?? {});
    const made = manager.jobBook.create(manager.ownJobsOwner(request.params.id), parseJobSave(request.body), { on: false, drawOn: body.drawOn ?? null });
    return reply.code(201).send(manager.jobBook.detail(made.id));
  });
  routes.get<{ Params: Params }>("/api/jobs/:id", async (request) => manager.jobBook.detail(request.params.id));
  routes.put<{ Params: Params }>("/api/jobs/:id", async (request) => {
    const saved = manager.jobBook.save(request.params.id, parseJobSave(request.body));
    return manager.jobBook.detail(saved.id);
  });
  routes.put<{ Params: Params }>("/api/jobs/:id/switch", async (request) => {
    manager.jobBook.setOn(request.params.id, JobSwitchBody.parse(request.body).on);
    return manager.jobBook.detail(request.params.id);
  });
  routes.post<{ Params: Params }>("/api/jobs/:id/run", async (request, reply) => reply.code(202).send(manager.jobBook.runNow(request.params.id)));
  routes.get<{ Params: Params }>("/api/jobs/:id/runs", async (request) => manager.jobBook.runs(request.params.id));
  routes.delete<{ Params: Params }>("/api/jobs/:id", async (_request, reply) => {
    manager.jobBook.delete(_request.params.id);
    return reply.code(204).send();
  });
  // The keys a job's own connector needs, held by the job for its runs alone. An empty value forgets one.
  routes.put<{ Params: Params & { name: string } }>("/api/jobs/:id/connectors/:name/keys", async (request) => {
    const job = manager.jobBook.job(request.params.id);
    const values = z.record(z.string().min(1).max(200), z.string().max(20_000)).parse(request.body);
    manager.setJobKeys(job.id, request.params.name, values);
    return manager.jobBook.detail(job.id);
  });
  routes.put<{ Params: Params }>("/api/jobs/:id/drawing", async (request) => {
    manager.jobBook.drawOn(request.params.id, JobDrawBody.parse(request.body).board);
    return manager.jobBook.detail(request.params.id);
  });
  routes.delete<{ Params: Params }>("/api/jobs/:id/drawing", async (request) => {
    manager.jobBook.removeDrawing(request.params.id);
    return manager.jobBook.detail(request.params.id);
  });
  // The same, for a job named by the whiteboard it is drawn on, as the whiteboard's job card does.
  // ":kind" and ":id" name the whiteboard, as above; ":workflow" is the job's own id.
  type JobParams = { kind: string; id: string; workflow: string };
  const drawnJob = (params: JobParams) => {
    const owner = manager.jobOwnerOfBoard(BoardScope.parse({ kind: params.kind, id: params.id }));
    return manager.jobBook.job(params.workflow, owner).id;
  };
  routes.put<{ Params: JobParams }>("/api/jobs/:kind/:id/:workflow", async (request) => {
    manager.jobs.setEnabled(drawnJob(request.params), JobSwitchBody.parse(request.body).on);
    return { ok: true };
  });
  routes.post<{ Params: JobParams }>("/api/jobs/:kind/:id/:workflow/run", async (request, reply) =>
    reply.code(202).send(manager.jobs.runNow(drawnJob(request.params))),
  );
  routes.get<{ Params: JobParams }>("/api/jobs/:kind/:id/:workflow/runs", async (request) => manager.jobs.history(drawnJob(request.params)));
  routes.post<{ Params: Params }>("/api/job-runs/:id/stop", async (request) => {
    await manager.jobs.stopRun(request.params.id);
    return { ok: true };
  });

  // Loops, on an agent's Loops tab: work the agent repeats round after round until its question is answered no.
  // Each is kept as a job of its own kind, which the routes above never reach. See loop-book.ts.
  type LoopParams = { id: string; loop: string };
  routes.get<{ Params: Params }>("/api/agents/:id/loops", async (request) => manager.loops.list(request.params.id));
  routes.post<{ Params: Params }>("/api/agents/:id/loops", async (request, reply) =>
    reply.code(201).send(manager.loops.create(request.params.id, parseLoopSave(request.body))),
  );
  routes.post<{ Params: Params }>("/api/agents/:id/loops/describe", async (request, reply) =>
    reply.code(202).send(await manager.loops.describe(request.params.id, z.object({ words: z.string() }).parse(request.body).words)),
  );
  routes.put<{ Params: LoopParams }>("/api/agents/:id/loops/:loop", async (request) =>
    manager.loops.save(request.params.id, request.params.loop, parseLoopSave(request.body)),
  );
  routes.delete<{ Params: LoopParams }>("/api/agents/:id/loops/:loop", async (request, reply) => {
    await manager.loops.delete(request.params.id, request.params.loop);
    return reply.code(204).send();
  });
  routes.post<{ Params: LoopParams }>("/api/agents/:id/loops/:loop/start", async (request, reply) =>
    reply.code(202).send(manager.loops.start(request.params.id, request.params.loop)),
  );
  routes.post<{ Params: LoopParams }>("/api/agents/:id/loops/:loop/stop", async (request) =>
    manager.loops.stop(request.params.id, request.params.loop, z.object({ now: z.boolean().optional() }).parse(request.body ?? {}).now === true),
  );
  // Templates to start a loop from: the workspace's own, saved from a loop, and the built-in ones.
  type TemplateParams = { id: string; template: string };
  routes.get<{ Params: Params }>("/api/agents/:id/loop-templates", async (request) => manager.loops.templates(request.params.id));
  routes.post<{ Params: LoopParams }>("/api/agents/:id/loops/:loop/template", async (request, reply) =>
    reply.code(201).send(manager.loops.saveAsTemplate(request.params.id, request.params.loop, parseLoopTemplateDetails(request.body))),
  );
  routes.put<{ Params: TemplateParams }>("/api/agents/:id/loop-templates/:template", async (request) =>
    manager.loops.editTemplate(request.params.id, request.params.template, parseLoopTemplateDetails(request.body)),
  );
  routes.delete<{ Params: TemplateParams }>("/api/agents/:id/loop-templates/:template", async (request, reply) => {
    manager.loops.deleteTemplate(request.params.id, request.params.template);
    return reply.code(204).send();
  });
  // The limits every loop has unless it has its own, in Settings.
  routes.get("/api/loop-settings", async () => manager.loops.settings());
  routes.put("/api/loop-settings", async (request) => manager.loops.setSettings(parseLoopSettings(request.body)));

  // The goal of each workspace, which the person sets by changing the workspace itself, with PATCH
  // /api/groups/:id, and hands to the workspace's agent here.
  routes.get("/api/goals", async (request) => manager.notices.goals().filter((goal) => seesGroup(request, goal.groupId)));
  routes.get<{ Params: Params }>("/api/groups/:id/goal", async (request) => manager.notices.goal(request.params.id));
  routes.post<{ Params: Params }>("/api/groups/:id/goal/start", async (request) => manager.notices.startGoal(request.params.id));

  routes.get("/api/groups", async (request) => manager.groups().filter((group) => seesGroup(request, group.id)));
  routes.post("/api/groups", async (request, reply) =>
    reply.code(201).send(await manager.createWorkspace(CreateGroupInput.parse(request.body), personOf(request).id)),
  );

  // The person making the call, and their role in each workspace they are in.
  // What this Catervas offers, which the dashboard reads before anything else and shows only that.
  routes.get("/api/host", async () => options.offers ?? EVERYTHING_OFFERED);
  routes.get("/api/me", async (request) => {
    const person = manager.people.person(personOf(request).id);
    return {
      personId: personOf(request).id,
      email: person?.email ?? null,
      name: person ? personName(person) : "Owner",
      ownsThisCatervas: manager.rights.mayReachMachine(personOf(request).id),
      // Whether more than one person can sign in to this Catervas: false for the built-in piece, which knows only
      // the one owner by the daemon's secret, and true for any other, such as Cloudflare Access.
      severalPeople,
      workspaces: manager.people.workspacesOf(personOf(request).id),
    };
  });

  // Approval requests, for the Inbox: those waiting that the caller may answer, the ones put to them first at
  // the top, and those answered, newest first, each with who answered.
  routes.get("/api/approvals", async (request) => {
    const me = personOf(request).id;
    const agents = manager.list().filter((agent) => seesAgent(request, agent.id));
    const waiting = agents.flatMap((agent) =>
      agent.pendingPermissions.map((permission) => ({
        ...permission,
        agentId: agent.id,
        agentName: agent.name,
        groupId: agent.group?.id ?? null,
        asksYou:
          permission.askFirst === undefined
            ? false
            : permission.askFirst.kind === "person"
              ? permission.askFirst.personId === me
              : permission.askFirst.people.some((owner) => owner.personId === me),
      })),
    );
    // The sort keeps the agents' order within each group.
    waiting.sort((a, b) => Number(b.asksYou) - Number(a.asksYou));
    return { waiting, answered: manager.answeredApprovals(agents.map((agent) => agent.id)) };
  });

  // Who has a page, spreadsheet or design open: the people on a dashboard, and the agents that read it lately.
  const viewersOf = (itemId: string) => ({ itemId, people: presence.viewers(itemId), agents: manager.items.agentReaders(itemId) });
  routes.get<{ Params: Params }>("/api/items/:id/viewers", async (request) => {
    manager.items.get(request.params.id);
    return viewersOf(request.params.id);
  });

  // The people of a workspace. Anyone in it reads the list; only an Owner changes it. The last Owner cannot be
  // removed or made a Member. Each answer is the whole list again, with the caller's own role.
  const membersFor = (request: RouteRequest, groupId: string) => ({
    ...manager.people.members(groupId),
    you: { personId: personOf(request).id, role: manager.people.roleIn(groupId, personOf(request).id) ?? null },
  });
  routes.get<{ Params: Params }>("/api/groups/:id/members", async (request) => membersFor(request, request.params.id));
  routes.post<{ Params: Params }>("/api/groups/:id/invitations", async (request, reply) => {
    const body = InviteBody.parse(request.body);
    manager.people.invite(request.params.id, body.email, body.role, personOf(request).id);
    return reply.code(201).send(membersFor(request, request.params.id));
  });
  routes.delete<{ Params: Params & { invitation: string } }>("/api/groups/:id/invitations/:invitation", async (request) => {
    manager.people.cancelInvitation(request.params.id, request.params.invitation);
    return membersFor(request, request.params.id);
  });
  routes.put<{ Params: Params & { person: string } }>("/api/groups/:id/members/:person", async (request) => {
    manager.people.setRole(request.params.id, request.params.person, RoleBody.parse(request.body).role);
    return membersFor(request, request.params.id);
  });
  routes.delete<{ Params: Params & { person: string } }>("/api/groups/:id/members/:person", async (request) => {
    const name = manager.people.nameOf(request.params.person);
    manager.people.remove(request.params.id, request.params.person);
    // Their cards go back to nobody, each with a comment naming who held it.
    manager.kanban.forgetPerson(request.params.id, request.params.person, name, personOf(request).id);
    return membersFor(request, request.params.id);
  });
  routes.put("/api/groups/order", async (request) => manager.reorderGroups(ReorderGroupsInput.parse(request.body)));
  routes.patch<{ Params: Params }>("/api/groups/:id", async (request) =>
    manager.updateGroup(request.params.id, UpdateGroupInput.parse(request.body)),
  );
  routes.delete<{ Params: Params }>("/api/groups/:id", async (request, reply) => {
    manager.deleteGroup(request.params.id);
    return reply.code(204).send();
  });
  // The whole workspace as one zip file for its client, and closing it once it is handed over (card kcard_81607cadb1).
  routes.get<{ Params: Params }>("/api/groups/:id/export/download", async (request, reply) => {
    manager.group(request.params.id);
    const { name, body } = await manager.exports.forClient(request.params.id);
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", `attachment; filename="${name.replace(/[^\w.-]/g, "-")}"`)
      .send(Readable.fromWeb(body as NodeReadableStream<Uint8Array>));
  });
  routes.post<{ Params: Params }>("/api/groups/:id/close", async (request, reply) => {
    await manager.closeGroup(request.params.id);
    return reply.code(204).send();
  });
  routes.post<{ Params: Params }>("/api/groups/:id/connectors", async (request, reply) => {
    const body = AttachConnectorBody.parse(request.body);
    return reply
      .code(201)
      .send(await manager.attachGroupConnector(request.params.id, body.connectorId, body.secrets));
  });
  routes.delete<{ Params: Params }>("/api/groups/:id/connectors/:name", async (request) =>
    manager.detachGroupConnector(request.params.id, request.params.name!),
  );
  routes.put<{ Params: Params }>("/api/groups/:id/connectors/:name/keys", async (request) =>
    manager.setGroupConnectorKeys(
      request.params.id,
      request.params.name!,
      KeysBody.parse(request.body).secrets,
    ),
  );
  routes.post<{ Params: Params }>("/api/groups/:id/connectors/:name/sign-in", async (request) => ({
    url: await manager.beginGroupSignIn(request.params.id, request.params.name!),
  }));
  routes.delete<{ Params: Params }>("/api/groups/:id/connectors/:name/sign-in", async (request) =>
    manager.groupSignOut(request.params.id, request.params.name!),
  );
  routes.post<{ Params: Params }>("/api/groups/:id/skills", async (request, reply) => {
    const body = AttachSkillBody.parse(request.body);
    return reply.code(201).send(manager.attachGroupSkill(request.params.id, body.name));
  });
  routes.delete<{ Params: Params }>("/api/groups/:id/skills/:name", async (request) =>
    manager.detachGroupSkill(request.params.id, request.params.name!),
  );

  // A workspace's pictures. One workspace's picture is not found through another.
  routes.post<{ Params: Params; Querystring: { name?: string } }>(
    "/api/groups/:id/files",
    { bodyLimit: MAX_FILE_BYTES },
    async (request, reply) => {
      manager.group(request.params.id);
      if (!Buffer.isBuffer(request.body)) {
        throw new CatervasError(415, "Send the picture itself, with the type the browser gives it, such as image/png.");
      }
      return reply.code(201).send(await manager.files.add(request.params.id, request.query.name ?? "", request.body, null));
    },
  );
  routes.get<{ Params: Params }>("/api/groups/:id/files", async (request) => {
    manager.group(request.params.id);
    return manager.files.list(request.params.id);
  });
  routes.get<{ Params: Params & { fileId: string }; Querystring: { download?: string } }>("/api/groups/:id/files/:fileId", async (request, reply) => {
    const file = manager.files.get(request.params.fileId, request.params.id);
    const stream = await manager.files.open(file.id, file.groupId);
    return (
      reply
        .header("Content-Type", file.type)
        .header("Content-Length", file.bytes)
        // A picture a design shows is shown. Any other file, and any file asked for as a download, is saved by the
        // browser under its name and never opened as a page inside Catervas.
        .header("Content-Disposition", isPicture(file.type) && request.query.download === undefined ? "inline" : downloadDisposition(file.name))
        // The type is the one Catervas read from the bytes, and the browser must not guess another.
        .header("X-Content-Type-Options", "nosniff")
        // An SVG can hold a script. Opened at this address by itself, it may draw and nothing more.
        .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        // A picture's bytes never change under its id, so the browser may keep them.
        .header("Cache-Control", "private, max-age=31536000, immutable")
        .send(stream)
    );
  });

  // A workspace's pages, spreadsheets and designs ("items").
  routes.post<{ Params: Params }>("/api/groups/:id/items", async (request, reply) => {
    const body = NewItemBody.parse(request.body);
    manager.group(request.params.id);
    if (body.kind === "page" && (body.folderId ?? null) === null) {
      return reply.code(201).send(manager.items.createPage(request.params.id, body.name, null, "", body.parentId ?? null, body.emoji ?? null));
    }
    return reply
      .code(201)
      .send(manager.items.create(request.params.id, body.kind, body.name, null, "", undefined, undefined, body.folderId ?? null));
  });
  routes.post<{ Params: Params }>("/api/groups/:id/designs", async (request, reply) => {
    const body = NewDesignBody.parse(request.body);
    manager.group(request.params.id);
    let design;
    try {
      design = newDesign(body.as, sizeFrom(body, body.as === "slides" ? "slide" : "square"));
    } catch (error) {
      throw error instanceof DesignError ? new CatervasError(400, error.message) : error;
    }
    return reply.code(201).send(manager.items.createDesign(request.params.id, body.name, null, design, body.folderId ?? null));
  });
  // One small change to a design, made on its newest version, so that it never undoes a change to another piece.
  routes.post<{ Params: Params }>("/api/items/:id/changes", async (request) =>
    manager.items.changeDesignFromDashboard(request.params.id, DesignChangeBody.parse(request.body).change as DesignChange),
  );
  // The owner asks an agent to change a design, from the design's own page.
  routes.post<{ Params: Params }>("/api/items/:id/ask", async (request) => {
    const body = DesignAskBody.parse(request.body);
    return manager.designAsks.ask(request.params.id, body.agentId, body.pageId, body.pieceId ?? null, body.text);
  });
  // What an agent last changed in a design: put it back, or keep it and stop pointing at it.
  routes.post<{ Params: Params }>("/api/items/:id/agent-change/undo", async (request) => manager.items.undoAgentChange(request.params.id));
  routes.delete<{ Params: Params }>("/api/items/:id/agent-change", async (request) => manager.items.keepAgentChange(request.params.id));
  routes.get<{ Params: Params }>("/api/items/:id", async (request) => manager.items.get(request.params.id));
  // What a page is connected to, for its "Connected" area: the page it sits inside, the pages inside, links both ways.
  routes.get<{ Params: Params }>("/api/items/:id/connections", async (request) => manager.items.connections(request.params.id));
  routes.put<{ Params: Params }>(
    "/api/items/:id/content",
    // A spreadsheet can be larger than an ordinary request.
    { bodyLimit: 9 * 1024 * 1024 },
    async (request) => {
      const body = ItemContentBody.parse(request.body);
      return manager.items.saveFromDashboard(request.params.id, body.content, body.revision);
    },
  );
  routes.patch<{ Params: Params }>("/api/items/:id", async (request) => {
    const body = ChangeItemBody.parse(request.body);
    if (body.folderId !== undefined) manager.items.moveItem(request.params.id, body.folderId);
    if (body.parentId !== undefined) manager.items.movePage(request.params.id, body.parentId, undefined, body.before);
    if (body.emoji !== undefined) manager.items.setEmoji(request.params.id, body.emoji);
    return body.name !== undefined ? manager.items.rename(request.params.id, body.name) : manager.items.get(request.params.id);
  });
  // Deleting a page puts it, with the pages inside it, in the Deleted list, and says how many went with it. A
  // spreadsheet or design is deleted for good.
  routes.delete<{ Params: Params }>("/api/items/:id", async (request) => manager.items.remove(request.params.id));
  // The Deleted list (connected pages, stage 4): bring a page back, or, for the owner only, remove it for good.
  routes.post<{ Params: Params }>("/api/items/:id/undelete", async (request) => manager.items.undelete(request.params.id));
  routes.delete<{ Params: Params }>("/api/items/:id/for-good", async (request) => manager.items.removeForGood(request.params.id));
  routes.post<{ Params: Params }>("/api/groups/:id/deleted-pages/seen", async (request, reply) => {
    manager.group(request.params.id);
    manager.items.deletedListSeen(request.params.id);
    return reply.code(204).send();
  });
  // A page's versions, newest first; one version's text; and restoring one as a new version.
  routes.get<{ Params: Params }>("/api/items/:id/versions", async (request) => manager.items.versions(request.params.id));
  routes.get<{ Params: Params & { number: string } }>("/api/items/:id/versions/:number", async (request) =>
    manager.items.readVersion(request.params.id, Number(request.params.number)),
  );
  routes.post<{ Params: Params & { number: string } }>("/api/items/:id/versions/:number/restore", async (request) =>
    manager.items.restoreVersion(request.params.id, Number(request.params.number)),
  );
  // The owner opened a page: what someone else changed since the owner last saw it, which then counts as seen.
  routes.post<{ Params: Params }>("/api/items/:id/seen", async (request) => manager.items.seen(request.params.id));

  // A workspace's board of cards ("Board" to people, "kanban" in the code). Everything the owner does
  // here is done by the owner, so `by` is null. The dashboard reads one page of each column at a time,
  // newest first, and the stream below tells every open dashboard that the board changed, so that it
  // reads the pages it shows again.
  // The workspace's Model center. Only names and the last four characters of each key leave the daemon.
  {
    type SourceParams = Params & { source: string };
    const changedCenter = (groupId: string) => {
      manager.emit("model-center", groupId);
      return manager.modelCenterView(groupId);
    };
    routes.get<{ Params: Params }>("/api/groups/:id/model-center", async (request) => manager.modelCenterView(request.params.id));
    routes.post<{ Params: Params }>("/api/groups/:id/model-center/keys", async (request) => {
      manager.group(request.params.id);
      const body = ModelKeyBody.parse(request.body);
      manager.modelCenter.addKey(request.params.id, { key: body.key, ...(body.kind && { kind: body.kind }), ...(body.label && { label: body.label }) });
      return changedCenter(request.params.id);
    });
    routes.post<{ Params: Params }>("/api/groups/:id/model-center/chatgpt", async (request) =>
      manager.addModelChatGptPlan(request.params.id, ModelPlanBody.parse(request.body ?? {}).label),
    );
    routes.patch<{ Params: SourceParams }>("/api/groups/:id/model-center/sources/:source", async (request) => {
      manager.group(request.params.id);
      const body = ModelSourceBody.parse(request.body);
      if (body.label !== undefined) manager.modelCenter.rename(request.params.id, request.params.source, body.label);
      if (body.tryAgain) manager.modelCenter.clearLimit(request.params.id, request.params.source);
      return changedCenter(request.params.id);
    });
    routes.delete<{ Params: SourceParams }>("/api/groups/:id/model-center/sources/:source", async (request) => {
      manager.group(request.params.id);
      manager.modelCenter.remove(request.params.id, request.params.source);
      return changedCenter(request.params.id);
    });
    routes.put<{ Params: Params }>("/api/groups/:id/model-center/order", async (request) => {
      manager.group(request.params.id);
      manager.modelCenter.setOrder(request.params.id, ModelOrderBody.parse(request.body).order);
      return changedCenter(request.params.id);
    });
    routes.put<{ Params: Params }>("/api/groups/:id/model-center/at-limit", async (request) => {
      manager.group(request.params.id);
      manager.modelCenter.setAtLimit(request.params.id, ModelAtLimitBody.parse(request.body).atLimit);
      return changedCenter(request.params.id);
    });
  }
  routes.get<{ Params: Params }>("/api/groups/:id/spending-by-month", async (request) => {
    manager.group(request.params.id);
    return manager.spending(request.params.id);
  });
  // What the workspace's agents did, and as which account, newest first; "before" pages back through older entries.
  routes.get<{ Params: Params; Querystring: { before?: string } }>("/api/groups/:id/activity", async (request) => {
    manager.group(request.params.id);
    const before = Number(request.query?.before);
    return manager.activity(request.params.id, Number.isInteger(before) && before > 0 ? before : null);
  });
  // The pages whose name or text holds the words, for the command bar's search (card kcard_c288074ce2).
  routes.get<{ Params: Params; Querystring: { words?: string } }>("/api/groups/:id/pages/search", async (request) => {
    manager.group(request.params.id);
    return pageTextAnswer(manager.items.searchPages(request.params.id, String(request.query?.words ?? "").slice(0, 200)));
  });
  routes.get<{ Params: Params }>("/api/groups/:id/kanban", async (request) => {
    manager.group(request.params.id);
    return manager.kanban.boardPage(request.params.id, kanbanPageQuery(request.query));
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/columns", async (request, reply) => {
    manager.group(request.params.id);
    return reply.code(201).send(manager.kanban.addColumn(request.params.id, KanbanColumnBody.parse(request.body).name, null));
  });
  routes.patch<{ Params: Params }>("/api/groups/:id/kanban/columns/:column", async (request) => {
    const body = KanbanColumnChangeBody.parse(request.body);
    const { id, column } = request.params as Required<Pick<Params, "id" | "column">>;
    manager.group(id);
    if (body.name !== undefined) manager.kanban.renameColumn(id, column, body.name, null);
    return body.index !== undefined ? manager.kanban.moveColumn(id, column, body.index, null) : manager.kanban.boardPage(id);
  });
  routes.delete<{ Params: Params }>("/api/groups/:id/kanban/columns/:column", async (request) => {
    const { id, column } = request.params as Required<Pick<Params, "id" | "column">>;
    manager.group(id);
    return manager.kanban.removeColumn(id, column, null);
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards", async (request, reply) => {
    manager.group(request.params.id);
    return reply.code(201).send(manager.kanban.addCard(request.params.id, KanbanNewCardBody.parse(request.body), null, null, personOf(request).id));
  });
  // What the agent does with each card of the board that it has a conversation for, for the mark on the card's tile
  // (card kcard_669f08a4a7): card id to state, only for agents whose conversations this person may read.
  routes.get<{ Params: Params }>("/api/groups/:id/kanban/work", async (request) => {
    manager.group(request.params.id);
    return { cards: manager.cardWorkMarks(request.params.id, (agentId) => seesAgent(request, agentId)) };
  });
  routes.get<{ Params: Params }>("/api/groups/:id/kanban/cards/:card", async (request) => {
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    const detail = manager.kanban.card(id, card);
    // What the agent does with the card, for a person who may read that agent's conversations (card kcard_4c5aa5ade1).
    const work = detail.assignee?.kind === "agent" && seesAgent(request, detail.assignee.id) ? manager.cardWork(id, detail, detail.comments) : null;
    return work ? { ...detail, work } : detail;
  });
  routes.patch<{ Params: Params }>("/api/groups/:id/kanban/cards/:card", async (request) => {
    const { revision, ...change } = KanbanCardChangeBody.parse(request.body);
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    return manager.kanban.changeCard(id, card, change, null, revision, null, personOf(request).id);
  });
  // Visibility (visibility.ts): how Google finds the workspace's site, and what AI assistants say about it. The same
  // routes serve the cloud's workspace objects (visibility-routes.ts).
  registerVisibilityRoutes(routes, {
    visibility: (groupId) => {
      manager.group(groupId);
      return manager.visibility;
    },
    whoAsks: (request) => {
      const person = manager.people.person(personOf(request).id);
      return { id: personOf(request).id, name: person ? personName(person) : "Owner" };
    },
  });
  // The Design System (design-system.ts): the look and the voice of the workspace's project, under Apps.
  registerDesignSystemRoutes(routes, {
    designSystem: (groupId) => {
      manager.group(groupId);
      return manager.designSystem;
    },
    whoAsks: (request) => {
      const person = manager.people.person(personOf(request).id);
      return { id: personOf(request).id, name: person ? personName(person) : "Owner" };
    },
  });
  // A workspace's export on a schedule into storage the company owns. Only an Owner sets it; agents have no tool for it.
  routes.get<{ Params: Params }>("/api/groups/:id/export", async (request) => {
    manager.group(request.params.id);
    return manager.exports.view(request.params.id);
  });
  routes.put<{ Params: Params }>("/api/groups/:id/export", async (request) => {
    manager.group(request.params.id);
    return manager.exports.save(request.params.id, request.body ?? {}, personOf(request).id);
  });
  routes.delete<{ Params: Params }>("/api/groups/:id/export", async (request) => {
    manager.group(request.params.id);
    return manager.exports.remove(request.params.id);
  });
  routes.post<{ Params: Params }>("/api/groups/:id/export/run", async (request) => {
    manager.group(request.params.id);
    const made = await manager.exports.run(request.params.id);
    return { ...made, view: manager.exports.view(request.params.id) };
  });
  // Moving cards to another workspace. Only someone who is an Owner of both workspaces may; organisations, whose
  // admin may too, are not built yet. Agents have no tool for it.
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/move-to-workspace", async (request) => {
    const body = KanbanMoveCardsBody.parse(request.body);
    const from = manager.group(request.params.id);
    const to = manager.group(body.toGroupId);
    const person = personOf(request).id;
    if (manager.people.roleIn(from.id, person) !== "owner" || manager.people.roleIn(to.id, person) !== "owner") {
      throw new CatervasError(403, "Only someone who is an Owner of both workspaces can move cards between them.");
    }
    const name = manager.people.nameOf(person);
    const moved = await manager.cardMoves.moveHere(from.id, from.name, to.id, to.name, body.cardIds ?? [], body.wholeBoard === true, { personId: person, name });
    return { moved: moved.present.length, toGroupId: to.id };
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/move", async (request) => {
    const body = KanbanMoveBody.parse(request.body);
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    return manager.kanban.moveCard(id, card, body.columnId, placeOf(body), null, personOf(request).id);
  });
  // An epic is started and paused only by a person (owner, 9 December 2026): the person chooses its one agent.
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/epic/start", async (request) => {
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    const body = z.object({ agentId: z.string().max(100) }).parse(request.body);
    return manager.kanban.startEpic(id, card, body.agentId, personOf(request).id);
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/epic/pause", async (request) => {
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    return manager.kanban.pauseEpic(id, card, personOf(request).id);
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/comments", async (request, reply) => {
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    return reply.code(201).send(manager.kanban.comment(id, card, KanbanCommentBody.parse(request.body).body, null, personOf(request).id));
  });
  routes.post<{ Params: Params }>("/api/groups/:id/kanban/cards/:card/answer", async (request) => {
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    const answered = manager.kanban.answer(id, card, KanbanAnswerBody.parse(request.body), personOf(request).id);
    // A yes to an email an agent asked to send is carried out now: the answer says how it went.
    const outcome = manager.mail.outcome(answered.id);
    return outcome ? { ...answered, outcome: await outcome } : answered;
  });
  routes.delete<{ Params: Params }>("/api/groups/:id/kanban/cards/:card", async (request) => {
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    return manager.kanban.removeCard(id, card, null, personOf(request).id);
  });
  // A file attached to a card: the file itself, with its name in the address, or a file the workspace already keeps.
  routes.post<{ Params: Params; Querystring: { name?: string } }>("/api/groups/:id/kanban/cards/:card/files", { bodyLimit: MAX_ATTACHMENT_BYTES + 1024 }, async (request, reply) => {
    const { id, card } = request.params as Required<Pick<Params, "id" | "card">>;
    manager.group(id);
    manager.kanban.card(id, card);
    const fileId = Buffer.isBuffer(request.body)
      ? (await manager.files.attach(id, request.query.name ?? "", request.body, null)).id
      : KanbanFileBody.parse(request.body).fileId;
    return reply.code(201).send(manager.kanban.attachFile(id, card, fileId, null, personOf(request).id));
  });
  routes.delete<{ Params: Params & { fileId: string } }>("/api/groups/:id/kanban/cards/:card/files/:fileId", async (request) => {
    const { id, card, fileId } = request.params as Required<Pick<Params, "id" | "card">> & { fileId: string };
    manager.group(id);
    return manager.kanban.detachFile(id, card, fileId, null, personOf(request).id);
  });

  // A workspace's mailbox: the Outlook account an Owner signed in to on its Email place. The workspace owns it, and
  // everything but the short view needs an Owner (access.ts). What the person does here is done at once.
  routes.get<{ Params: Params; Querystring: { fresh?: string } }>("/api/groups/:id/email", async (request) => {
    manager.group(request.params.id);
    return manager.mail.view(request.params.id, { fresh: request.query.fresh === "1" });
  });
  routes.post<{ Params: Params }>("/api/groups/:id/email/sign-in", async (request) => {
    manager.group(request.params.id);
    return { url: await manager.mail.begin(request.params.id) };
  });
  routes.delete<{ Params: Params }>("/api/groups/:id/email/sign-in", async (request) => {
    manager.group(request.params.id);
    return manager.mail.signOut(request.params.id);
  });
  routes.put<{ Params: Params }>("/api/groups/:id/email/settings", async (request) => {
    manager.group(request.params.id);
    return manager.mail.setSettings(request.params.id, MailSettingsBody.parse(request.body));
  });
  routes.get<{ Params: Params; Querystring: { box?: string; unread?: string; agents?: string; search?: string; page?: string } }>(
    "/api/groups/:id/email/messages",
    async (request) => {
      manager.group(request.params.id);
      const query = request.query ?? {};
      if (!query.box) throw new CatervasError(400, "Say which folder to list.");
      return manager.mail.list(request.params.id, query.box, {
        unread: query.unread === "1",
        agents: query.agents === "1",
        search: query.search,
        page: query.page ?? null,
      });
    },
  );
  // An email is named in the body, as its id at Microsoft can hold any character.
  routes.post<{ Params: Params }>("/api/groups/:id/email/message", async (request) => {
    manager.group(request.params.id);
    return manager.mail.message(request.params.id, MailIdBody.parse(request.body).id);
  });
  routes.post<{ Params: Params }>("/api/groups/:id/email/compose", async (request, reply) => {
    manager.group(request.params.id);
    return reply.code(201).send(await manager.mail.compose(request.params.id, MailComposeBody.parse(request.body)));
  });
  routes.patch<{ Params: Params }>("/api/groups/:id/email/drafts", async (request) => {
    manager.group(request.params.id);
    const { id, ...change } = MailDraftChangeBody.parse(request.body);
    return manager.mail.changeDraft(request.params.id, id, change);
  });
  routes.post<{ Params: Params }>("/api/groups/:id/email/drafts/send", async (request) => {
    manager.group(request.params.id);
    await manager.mail.sendDraft(request.params.id, MailIdBody.parse(request.body).id);
    return { sent: true };
  });
  routes.post<{ Params: Params }>("/api/groups/:id/email/drafts/delete", async (request) => {
    manager.group(request.params.id);
    await manager.mail.deleteDraft(request.params.id, MailIdBody.parse(request.body).id);
    return { deleted: true };
  });
  routes.post<{ Params: Params }>("/api/groups/:id/email/archive", async (request) => {
    manager.group(request.params.id);
    await manager.mail.archive(request.params.id, MailIdBody.parse(request.body).id);
    return { archived: true };
  });
  routes.post<{ Params: Params }>("/api/groups/:id/email/mark", async (request) => {
    manager.group(request.params.id);
    const { id, ...change } = MailMarkBody.parse(request.body);
    await manager.mail.mark(request.params.id, id, change);
    return { marked: true };
  });

  // Email with the workspace's own domains, in the person's own Cloudflare account (domain-mail-routes.ts).
  registerDomainMailRoutes(routes, {
    domainMail: (groupId) => {
      manager.group(groupId);
      return manager.domainMail;
    },
  });

  // A workspace's folders, for sorting its spreadsheets, slides and creatives. Pages do not go in folders.
  routes.post<{ Params: Params }>("/api/groups/:id/folders", async (request, reply) => {
    const body = NewFolderBody.parse(request.body);
    manager.group(request.params.id);
    return reply.code(201).send(manager.items.createFolder(request.params.id, body.name, body.parentId ?? null));
  });
  routes.patch<{ Params: Params }>("/api/folders/:id", async (request) =>
    manager.items.updateFolder(request.params.id, ChangeFolderBody.parse(request.body)),
  );
  // Deleting a folder moves what it holds up into its parent; nothing in it is deleted.
  routes.delete<{ Params: Params }>("/api/folders/:id", async (request) => manager.items.removeFolder(request.params.id));

  routes.get("/api/agents", async (request) => manager.list().filter((agent) => seesAgent(request, agent.id)));

  routes.post("/api/agents", async (request, reply) => {
    const agent = await manager.create(CreateAgentInput.parse(request.body), { ownerId: personOf(request).id });
    return reply.code(201).send(agent);
  });

  routes.get<{ Params: Params }>("/api/agents/:id", async (request) =>
    manager.get(request.params.id),
  );

  // Each agent's own Slack app.
  routes.get<{ Params: Params }>("/api/agents/:id/slack", async (request) => options.slack.freshStatus(request.params.id));
  routes.put<{ Params: Params }>("/api/agents/:id/slack", async (request) => {
    const { appToken, botToken } = SlackBody.parse(request.body);
    return options.slack.connect(request.params.id, appToken, botToken);
  });
  routes.delete<{ Params: Params }>("/api/agents/:id/slack", async (request) => {
    manager.get(request.params.id);
    return options.slack.disconnect(request.params.id);
  });

  // The chat's model list from the workspace's Model center: a key or subscription and one of its models.
  routes.put<{ Params: Params }>("/api/agents/:id/model-pick", async (request) => {
    const { value } = OptionBody.parse(request.body);
    return manager.pickModel(request.params.id, value);
  });

  routes.put<{ Params: Params & { option: string } }>("/api/agents/:id/options/:option", async (request) => {
    const { value } = OptionBody.parse(request.body);
    return manager.setOption(request.params.id, request.params.option, value);
  });

  routes.patch<{ Params: Params }>("/api/agents/:id", async (request) => {
    if (typeof request.body === "object" && request.body !== null && "groupId" in request.body) {
      throw new CatervasError(
        409,
        "An agent's workspace is chosen when the agent is made, and cannot be changed afterwards.",
      );
    }
    return manager.update(request.params.id, UpdateAgentInput.parse(request.body));
  });

  routes.delete<{ Params: Params }>("/api/agents/:id", async (request, reply) => {
    await manager.destroy(request.params.id);
    return reply.code(204).send();
  });

  routes.post<{ Params: Params }>("/api/agents/:id/duplicate", async (request, reply) => {
    const agent = await manager.duplicate(request.params.id);
    return reply.code(201).send(agent);
  });

  routes.post<{ Params: Params }>("/api/agents/:id/start", async (request) =>
    manager.start(request.params.id),
  );
  routes.post<{ Params: Params }>("/api/agents/:id/stop", async (request) =>
    manager.stop(request.params.id),
  );
  routes.post<{ Params: Params }>("/api/agents/:id/restart", async (request) =>
    manager.restart(request.params.id),
  );

  routes.post<{ Params: Params }>("/api/agents/:id/harness/sign-in", async (request) =>
    manager.harnessSignIn(request.params.id, HarnessSignInBody.parse(request.body).methodId),
  );
  // Sign-ins of Catervas's own (HarnessAdapter.signIns): OpenRouter's page to open, and leaving a harness's own sign-in.
  routes.post<{ Params: Params }>("/api/agents/:id/harness/openrouter", async (request) =>
    manager.beginOpenRouterSignIn(request.params.id),
  );
  routes.delete<{ Params: Params & { method: string } }>("/api/agents/:id/harness/sign-in/:method", async (request) =>
    manager.signOutOfHarness(request.params.id, request.params.method),
  );
  routes.put<{ Params: Params }>("/api/agents/:id/harness/key", async (request) =>
    manager.setHarnessKey(request.params.id, HarnessKeyBody.parse(request.body).key),
  );

  // The harness's own instructions and settings for this agent, as text.
  routes.get<{ Params: Params }>("/api/agents/:id/files", async (request) =>
    manager.personHarnessFiles(request.params.id),
  );
  routes.put<{ Params: Params }>("/api/agents/:id/files/:name", async (request) =>
    manager.writePersonHarnessFile(
      request.params.id,
      request.params.name!,
      HarnessFileBody.parse(request.body).content,
    ),
  );

  routes.get<{ Params: Params }>("/api/agents/:id/previews", async (request) =>
    manager.previews(request.params.id),
  );

  routes.get<{ Params: Params }>("/api/agents/:id/usage", async (request) => ({
    usage: await manager.usage(request.params.id),
  }));

  routes.get<{ Params: Params }>("/api/agents/:id/sessions", async (request) =>
    manager.sessions(request.params.id),
  );

  routes.post<{ Params: Params }>("/api/agents/:id/sessions", async (request, reply) => {
    manager.refuseChatOfJobsOnly(request.params.id, null);
    // { plain: true } opens a plain conversation, with nothing of the workspace in it (see SessionChoices.plain).
    const plain = (request.body as { plain?: unknown } | undefined)?.plain === true;
    const session = await manager.newSession(request.params.id, plain ? { plain: true } : {});
    return reply.code(201).send(session);
  });

  routes.delete<{ Params: Params }>("/api/agents/:id/sessions/:session", async (request, reply) => {
    await manager.deleteSession(request.params.id, request.params.session!);
    return reply.code(204).send();
  });

  routes.post<{ Params: Params }>(
    "/api/agents/:id/sessions/:session/prompt",
    async (request, reply) => {
      const body = PromptBody.parse(request.body);
      manager.refuseChatOfJobsOnly(request.params.id, request.params.session!);
      await manager.prompt(request.params.id, request.params.session!, body.text, { personId: personOf(request).id }, body.uploads);
      return reply.code(202).send({ ok: true });
    },
  );

  // A message for the agent's turn that is going, which it reads at its next pause and works on without stopping.
  // The answer says "steered", or "sent" when no turn was going and the message started the next reply.
  routes.post<{ Params: Params }>(
    "/api/agents/:id/sessions/:session/steer",
    async (request, reply) => {
      const body = SteerBody.parse(request.body);
      manager.refuseChatOfJobsOnly(request.params.id, request.params.session!);
      const outcome = await manager.steer(request.params.id, request.params.session!, body.text, { personId: personOf(request).id });
      return reply.code(202).send({ ok: true, outcome });
    },
  );

  // A file for a message the person is writing, sent on its own as raw bytes. The answer is the id the message
  // names it by. The file is checked now, so that a refusal is shown while the message is still being written.
  routes.post<{ Params: Params }>(
    "/api/agents/:id/uploads",
    { bodyLimit: MAX_ATTACHMENT_BYTES + 1024 },
    async (request, reply) => {
      const { name } = UploadQuery.parse(request.query);
      if (!Buffer.isBuffer(request.body)) throw new CatervasError(415, "Send the file itself, as raw bytes.");
      manager.get(request.params.id);
      return reply.code(201).send(manager.uploads.take(request.params.id, name, request.body));
    },
  );

  routes.post<{ Params: Params }>("/api/agents/:id/sessions/:session/cancel", async (request) => {
    await manager.cancel(request.params.id, request.params.session!);
    return { ok: true };
  });

  routes.post<{ Params: Params }>(
    "/api/agents/:id/permissions/:permission",
    async (request) => {
      const body = PermissionBody.parse(request.body);
      await manager.resolvePermission(request.params.id, request.params.permission!, body.optionId, body.note, { personId: personOf(request).id });
      return { ok: true };
    },
  );

  // The person's answers to a card of questions the agent asked in its chat with ask_in_chat.
  routes.post<{ Params: Params & { question?: string } }>(
    "/api/agents/:id/sessions/:session/questions/:question",
    async (request) => {
      const body = z.object({ answers: z.array(z.unknown()) }).parse(request.body);
      await manager.answerChatQuestion(request.params.id, request.params.session!, request.params.question!, body.answers, { personId: personOf(request).id });
      return { ok: true };
    },
  );

  routes.get<{ Params: Params }>("/api/agents/:id/events", async (request) => {
    const query = EventsQuery.parse(request.query);
    return manager.events(request.params.id, query.after, query.limit, query.session);
  });

  // A command line inside an agent's environment, carried over a WebSocket.
  // With "signIn", it runs the harness's own setup in place of a command line.
  app.get<{ Params: Params; Querystring: { cols?: string; rows?: string; signIn?: string } }>(
    "/api/agents/:id/terminal",
    { websocket: true },
    async (socket, request) => {
      const send = (message: unknown) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
      };
      let terminal;
      try {
        // Only an Owner opens a terminal in an agent's computer.
        const place = manager.rights.placeOfAgent(request.params.id);
        if (place) manager.rights.check(personOfSocket(request).id, "terminal", place);
        terminal = await manager.openTerminal(
          request.params.id,
          Number(request.query.cols) || 80,
          Number(request.query.rows) || 24,
          request.query.signIn || undefined,
        );
      } catch (error) {
        send({ type: "error", error: (error as Error).message });
        socket.close();
        return;
      }
      terminal.onData((data) => send({ type: "output", data }));
      terminal.onExit(() => {
        send({ type: "exit" });
        socket.close();
      });
      socket.on("close", () => terminal.close());
      socket.on("message", (raw: Buffer) => {
        try {
          const message = JSON.parse(raw.toString());
          if (message.type === "input" && typeof message.data === "string") terminal.write(message.data);
          else if (message.type === "resize") terminal.resize(Number(message.cols), Number(message.rows));
        } catch {
          // A message that is not understood is ignored.
        }
      });
    },
  );

  // The latest turns of one conversation, or with `before`, the turns that end
  // before that event number. The dashboard reads history through this, a part
  // at a time, and never through the live stream.
  routes.get<{ Params: Params }>("/api/agents/:id/sessions/:session/history", async (request) => {
    const query = HistoryQuery.parse(request.query);
    return manager.history(request.params.id, request.params.session!, query.before ?? null);
  });

  // What one conversation made and used, over all of it, for the panel beside the chat.
  routes.get<{ Params: Params }>("/api/agents/:id/sessions/:session/overview", async (request) =>
    manager.overview(request.params.id, request.params.session!),
  );

  // Live updates. A reader says which agent it wants. If it gives the last
  // event number it has seen, it gets everything after that, then new events as
  // they happen: this is how a reader that lost its connection catches up. If
  // it gives none, it gets only new events, and is told the number they start
  // after, so that it can read the history it wants through the route above.
  app.get("/api/stream", { websocket: true }, (socket, upgrade) => {
    // Each reader is sent only what its person may see: the workspaces they are in and the agents of those, and
    // their own agents in no workspace. Whether they may see an agent is remembered for this reader until the agent
    // or the people of a workspace change, which is asked afresh then, so a person removed from a workspace stops
    // hearing of it at once. Before, it was asked for every event and every reader: one reply to 1,000 open
    // dashboards read and parsed the agent 55,000 times (scaling study, step 5).
    const personId = personOfSocket(upgrade).id;
    const inGroup = (groupId: string | null) => groupId !== null && manager.people.roleIn(groupId, personId) !== undefined;
    const sees = new Map<string, boolean>();
    const seesAgentId = (agentId: string) => {
      let yes = sees.get(agentId);
      if (yes === undefined) {
        const place = manager.rights.placeOfAgent(agentId);
        yes = place !== null && manager.rights.may(personId, "converse", place);
        sees.set(agentId, yes);
      }
      return yes;
    };
    const subscribed = new Set<string>();
    const send = (message: unknown) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };
    const onEvent = (agentId: string, stored: StoredEvent) => {
      if (subscribed.has(agentId) && seesAgentId(agentId) && socket.readyState === socket.OPEN) socket.send(eventFrame(agentId, stored));
    };
    const onAgent = (agent: AgentView) => {
      // A change to the agent, such as a move to another workspace, can change who may see it.
      sees.delete(agent.id);
      if (seesAgentId(agent.id)) send({ type: "agent", agent });
    };
    // Only the id of a deleted agent is sent, to every reader, because whose it was is gone with it.
    const onRemoved = (agentId: string) => {
      subscribed.delete(agentId);
      sees.delete(agentId);
      send({ type: "removed", agentId });
    };
    manager.on("event", onEvent);
    manager.on("agent", onAgent);
    manager.on("removed", onRemoved);
    const onGroups = (groups: GroupView[]) => {
      sees.clear();
      send({ type: "groups", groups: groups.filter((group) => inGroup(group.id)) });
    };
    manager.on("groups", onGroups);
    // What a workspace's agents spent changed: the dashboard reads it again where it shows it.
    const onSpending = (groupId: string) => {
      if (inGroup(groupId)) send({ type: "spending", groupId });
    };
    manager.on("spending", onSpending);
    // A workspace's Model center changed, such as a key that reached its limit: the dashboard reads it again.
    const onModelCenter = (groupId: string) => {
      if (inGroup(groupId)) send({ type: "modelCenter", groupId });
    };
    manager.on("model-center", onModelCenter);
    // An agent did something the workspace's record notes: the dashboard reads the record again if it shows it.
    const onActivity = (groupId: string) => {
      if (inGroup(groupId)) send({ type: "activity", groupId });
    };
    manager.on("activity", onActivity);
    // What an agent does with a card changed: only the card's id is sent, and an open card reads its work again.
    const onCardWork = (groupId: string, cardId: string, agentId: string) => {
      if (inGroup(groupId) && seesAgentId(agentId)) send({ type: "cardWork", groupId, cardId });
    };
    manager.on("cardWork", onCardWork);
    const onBoard = (board: BoardView) => {
      if (board.groupId !== null ? inGroup(board.groupId) : board.scope.kind === "agent" && seesAgentId(board.scope.id)) send({ type: "board", board });
    };
    manager.on("board", onBoard);
    // A changed page, spreadsheet or design: only which one and its new revision. A page can hold up to 8 MB, and
    // sending it whole to every open dashboard of the workspace cost as much at 1000 dashboards as 1000 saves; only a
    // dashboard that has it open reads it again.
    // The item's entry in the sidebar goes with it, worked out once for every dashboard, so that a save no longer
    // sends the whole list of the workspace to each of them.
    const onItem = (item: WorkspaceItem) => {
      if (inGroup(item.groupId)) send({ type: "itemChanged", groupId: item.groupId, id: item.id, revision: item.revision, entry: sidebarEntry(item) });
    };
    manager.items.on("item", onItem);
    // A change to a workspace's board of cards comes with the board's first page of each column, worked out once for
    // every dashboard: a dashboard that shows those keeps them, and only one that shows another page or a search
    // reads its pages again. Before, every open dashboard read the board again after each change, so a card move
    // cost 1,000 reads of the board at 1,000 open dashboards (scaling study, step 2).
    const onKanban = (groupId: string) => {
      if (inGroup(groupId)) send({ type: "kanban", groupId, board: firstBoardPage(groupId) });
    };
    manager.kanban.on("changed", onKanban);
    // A change to a workspace's mailbox, by the person or an agent: the dashboard reads what it shows again.
    const onMail = (groupId: string) => {
      if (inGroup(groupId)) send({ type: "email", groupId });
    };
    manager.mail.on("changed", onMail);
    manager.domainMail.on("changed", onMail);
    const onJobs = (jobs: JobStatus[]) =>
      send({ type: "jobs", jobs: jobs.filter((job) => (job.groupId ? inGroup(job.groupId) : job.agentId !== null && seesAgentId(job.agentId))) });
    manager.jobs.on("jobs", onJobs);
    const onGoal = (goal: GoalView) => {
      if (inGroup(goal.groupId)) send({ type: "goal", goal });
    };
    manager.notices.on("goal", onGoal);
    // The people of a workspace changed: its people are sent them, and every reader its list of workspaces
    // again, so that a person who was removed loses the workspace at once and one who joined gains it.
    const onPeople = (groupId: string) => {
      sees.clear();
      if (inGroup(groupId)) send({ type: "members", groupId, ...manager.people.members(groupId) });
      send({ type: "groups", groups: manager.groups().filter((group) => inGroup(group.id)) });
    };
    manager.people.on("changed", onPeople);
    // Someone opened, closed or began typing in a page of one of the reader's workspaces.
    const onPresence = (itemId: string) => {
      const place = manager.rights.placeOfItem(itemId);
      if (place && inGroup(place.groupId)) send({ type: "presence", ...viewersOf(itemId) });
    };
    presence.on("changed", onPresence);
    const onFirstUse = (firstUse: FirstUseView) => {
      if (manager.rights.mayReachMachine(personId)) send({ type: "first-use", firstUse });
    };
    options.firstUse.on("changed", onFirstUse);
    socket.on("close", () => {
      manager.people.off("changed", onPeople);
      presence.off("changed", onPresence);
      presence.close(socket);
      manager.off("board", onBoard);
      manager.items.off("item", onItem);
      manager.kanban.off("changed", onKanban);
      manager.mail.off("changed", onMail);
      manager.domainMail.off("changed", onMail);
      manager.jobs.off("jobs", onJobs);
      manager.notices.off("goal", onGoal);
      options.firstUse.off("changed", onFirstUse);
      manager.off("groups", onGroups);
      manager.off("spending", onSpending);
      manager.off("model-center", onModelCenter);
      manager.off("activity", onActivity);
      manager.off("cardWork", onCardWork);
      manager.off("event", onEvent);
      manager.off("agent", onAgent);
      manager.off("removed", onRemoved);
    });
    socket.on("message", (data: Buffer) => {
      let request: z.infer<typeof Subscribe>;
      try {
        const message = JSON.parse(data.toString());
        if (message?.type === "viewing") {
          const viewing = Viewing.parse(message);
          if (viewing.itemId !== null) {
            const place = manager.rights.placeOfItem(viewing.itemId);
            if (!place) throw new CatervasError(404, "There is no such page.");
            manager.rights.check(personId, "write", place);
          }
          presence.show(socket, { personId, name: manager.people.nameOf(personId) }, viewing.itemId, viewing.writing ?? false);
          return;
        }
        request = Subscribe.parse(message);
      } catch (error) {
        send({ type: "error", error: error instanceof CatervasError ? error.message : "The message was not understood." });
        return;
      }
      try {
        const place = manager.rights.placeOfAgent(request.agentId);
        if (place) manager.rights.check(personId, "converse", place);
        // Replaying and subscribing happen in one uninterrupted step, so no
        // event can fall between the two.
        let after = request.after ?? manager.lastEventNumber(request.agentId);
        const from = after;
        for (;;) {
          const page = manager.events(request.agentId, after, REPLAY_PAGE);
          for (const stored of page) send({ type: "event", agentId: request.agentId, ...stored });
          if (page.length < REPLAY_PAGE) break;
          after = page[page.length - 1]!.seq;
        }
        subscribed.add(request.agentId);
        send({ type: "subscribed", agentId: request.agentId, from });
      } catch (error) {
        send({ type: "error", error: (error as Error).message });
      }
    });
  });

  await registerConnectorProxy(app, manager);
  await registerModelProxy(app, manager);
  await registerWorkspaceMcp(
    routes,
    manager.items,
    manager.files,
    manager.kanban,
    (agentId, secret, conversation) => manager.workspaceCaller(agentId, secret, conversation),
    manager.notices,
    manager.visibility,
    manager.mail,
    manager.domainMail,
    manager.designSystem,
  );
  await registerWhiteboardMcp(routes, manager.whiteboards, (agentId, secret) => manager.whiteboardCaller(agentId, secret));
  await registerJobsMcp(routes, manager.jobs, (agentId, secret) => manager.jobsCaller(agentId, secret), manager.loops);
  // Who changed a connection is kept, once the change has been made. The connector is named in the path, or
  // for a new one by its id on the shelf in the body.
  const CONNECTION_CHANGES: Record<string, ConnectionChangeKind> = {
    "POST /api/groups/:id/connectors": "added",
    "DELETE /api/groups/:id/connectors/:name": "removed",
    "PUT /api/groups/:id/connectors/:name/keys": "keys",
    "POST /api/groups/:id/connectors/:name/sign-in": "signed-in",
    "DELETE /api/groups/:id/connectors/:name/sign-in": "signed-out",
    "POST /api/agents/:id/connectors": "added",
    "DELETE /api/agents/:id/connectors/:name": "removed",
    "PUT /api/agents/:id/connectors/:name/keys": "keys",
    "POST /api/agents/:id/connectors/:name/sign-in": "signed-in",
    "DELETE /api/agents/:id/connectors/:name/sign-in": "signed-out",
  };
  for (const route of routes.routes) {
    const change = CONNECTION_CHANGES[`${route.method} ${route.path}`];
    if (!change) continue;
    const handle = route.handle;
    route.handle = async (request, reply) => {
      const answer = await handle(request, reply);
      const params = request.params as { id: string; name?: string };
      const connectorId = (request.body as { connectorId?: unknown } | undefined)?.connectorId;
      const connector =
        params.name ?? library.listConnectors().find((each) => each.id === connectorId)?.config.name ?? String(connectorId ?? "");
      const owner = route.path.startsWith("/api/groups/") ? { groupId: params.id } : { agentId: params.id };
      manager.people.noteConnectionChange(owner, connector, change, personOf(request).id);
      return answer;
    };
  }
  // What a person saves in a page, spreadsheet or design keeps their name, as an agent's change keeps the
  // agent's. These routes save at once, before anything is waited for, which is all `asPerson` covers.
  for (const route of routes.routes) {
    if (!route.path.startsWith("/api/items/") && !/^\/api\/groups\/:id\/(items|designs)$/.test(route.path)) continue;
    if (route.method === "GET") continue;
    const handle = route.handle;
    route.handle = (request, reply) => {
      const id = personOf(request).id;
      return manager.items.asPerson({ id, name: manager.people.nameOf(id) }, () => handle(request, reply));
    };
  }
  routes.get<{ Params: Params }>("/api/groups/:id/connection-changes", async (request) => {
    manager.groupSpec(request.params.id);
    return manager.people.connectionChanges({ groupId: request.params.id });
  });
  routes.get<{ Params: Params }>("/api/agents/:id/connection-changes", async (request) => {
    manager.get(request.params.id);
    return manager.people.connectionChanges({ agentId: request.params.id });
  });

  // One check for every call: each route names who may call it, in ROUTE_ACCESS, and a call is refused before
  // its route runs when its person may not make it. A route that names no one stops the daemon from starting.
  const unnamed = routes.routes.filter((route) => accessOf(route.method, route.path) === undefined);
  if (unnamed.length > 0) {
    throw new Error(`These routes do not say who may call them: ${unnamed.map((route) => `${route.method} ${route.path}`).join(", ")}.`);
  }
  routes.guardEvery(async (route, request) => {
    const access = accessOf(route.method, route.path)!;
    if (access.where === "open" || access.where === "agent-secret") return;
    const person = await caller(request.headers);
    if (person) request.person = person;
    manager.rights.checkCall(access, person?.id ?? null, request);
  });
  serveOnFastify(app, routes);

  if (options.webDir !== null) {
    await app.register(fastifyStatic, { root: options.webDir });
    // The dashboard is a single page: any address that is not a file or an
    // API route shows it.
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/api/")) {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: "There is nothing at this address." });
    });
  }

  const answer = (call: Request) =>
    answerFetch(routes, call, {
      tooLarge,
      bodyLimits: [
        { type: /^audio\//, bytes: MAX_RECORDING_BYTES },
        { type: /^image\//, bytes: DEFAULT_BODY_LIMIT },
      ],
      before: async (request) => {
        const path = request.url.split("?")[0] ?? "";
        return !needsSignIn(path) || (await signedIn(request.headers)) ? undefined : Response.json(SIGNED_OUT, { status: 401 });
      },
    });
  return { app, answer, routes: routes.routes.map((route) => ({ method: route.method, path: route.path })) };
}

// Anything shown in the page below is made safe first, so that no name or message can be read by the browser as markup.
const safe = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The small page a browser sees when it comes back from a sign-in on another site. */
function signInResultPage(reply: RouteReply, rawTitle: string, rawDetail: string) {
  const title = safe(rawTitle);
  const detail = safe(rawDetail);
  return reply
    .type("text/html")
    .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'")
    .send(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>` +
        // Brand kit v2 colours; this page is shown outside the dashboard, so it carries its own small style.
        `<style>body{margin:0;background:#0C0E10;color:#E6E4DF;font:16px/1.5 system-ui,sans-serif}` +
        `main{max-width:28rem;margin:18vh auto 0;padding:0 1.5rem}` +
        `h1{font-size:1.6rem;letter-spacing:-.02em;margin:2rem 0 .5rem}p{color:#B5B8B9;margin:0}` +
        `.brand{display:flex;align-items:center;gap:.6rem;font-weight:700;font-size:1.2rem;letter-spacing:-.02em}</style>` +
        `<main><div class="brand"><svg aria-hidden="true" viewBox="0 0 100 100" height="22" width="22" fill="#E6E4DF">` +
        `<path d="M0 11Q0 0 11 0L83 0Q92 0 92 9L92 10Q92 14 89.17 16.83L23.24 82.76Q19 87 13 87L9 87Q0 87 0 78ZM54 64Q54 54 64 54L90 54Q100 54 100 64L100 90Q100 100 90 100L64 100Q54 100 54 90Z"/></svg>Catervas</div>` +
        `<h1>${title}</h1><p>${detail}</p></main>`,
    );
}
