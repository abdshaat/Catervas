import { readDraftEdit, provider as mailProvider } from "./mail-provider.js";
import { randomBytes } from "node:crypto";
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
  CreateAgentInput,
  CreateGroupInput,
  UpdateAgentInput,
  UpdateGroupInput,
  ConnectRepositoriesInput,
  ReorderGroupsInput,
  Role,
  personName,
  sheetExcel,
  EVERYTHING_OFFERED,
  type StoredEvent,
} from "@catervas/core";
import type { Toolchain } from "@catervas/runtimes";
import { listBackups, type Backups } from "./backup.js";
import { OLD_DAYS, OLD_KINDS, type Storage } from "./storage.js";
import { USAGE_DAYS, type Usage, type UsageDays } from "./usage.js";
import { skillCatalogEntries } from "./catalog.js";
import { pageTextAnswer } from "./page-search.js";
import type { CatervasAccount } from "./catervas-account.js";
import { isAppProvider, type AppProvider, type OwnApps } from "./own-apps.js";
import type { SignInRelay } from "./sign-in-relay.js";
import { ECOSYSTEMS } from "./ecosystems.js";
import type { DiscordLink } from "./discord-bridge.js";
import { registerOutsideChat, type OutsideChat } from "./outside-chat.js";
import type { SlackLinks } from "./slack-bridge.js";
import { MAX_RECORDING_BYTES, type Voice } from "./voice.js";
import { FIRST_USES, type FirstUse, type FirstUseView } from "./first-use.js";
import { Autostart } from "./autostart.js";
import { runChecks } from "./doctor.js";
import { NO_UPDATE_NEWS, type UpdateCheck } from "./update-check.js";
import { securityHeaders } from "./security-headers.js";
import { RouteTable, answerError, type RouteReply, type RouteRequest } from "./routes.js";
import { accessOf } from "./access.js";
import { fileSafe } from "./workspace-export.js";
import { Presence } from "./presence.js";
import { registerPhoneCommands } from "./phones/phone-commands.js";
import { registerPhoneSetup } from "./phones/phone-setup.js";
import { serveOnFastify } from "./routes-fastify.js";
import { DEFAULT_BODY_LIMIT, answerFetch } from "./routes-fetch.js";
import { fromAnotherUser } from "./connection-owner.js";
import { LOOK_ROUTES, OpenCodes, PAGE_HEADER, lookIn, lookProof, pageKeyFor, pageProof, proofIn } from "./page-key.js";
import { OwnerToken, StandInPeople, sameToken, sessionValueFor, type Call, type Identity, type Person } from "./sockets.js";
import type { GitHub } from "./github.js";
import { SkillInput, type Library } from "./library.js";
import { signInPage, SIGN_IN_PAGE_RULES } from "./sign-in-page.js";
import { inTurns } from "./asker.js";
import { CatervasError, type AgentManager, type AgentView, type GroupView } from "./manager.js";
import { MAX_ATTACHMENTS } from "@catervas/core";
import { MODEL_SOURCE_KINDS, OWN_MODEL_ACCOUNT_REFUSAL, ownModelCredentialIn } from "@catervas/core";
import { cleanEmoji, type ItemChange, type WorkspaceItemSummary } from "./items.js";
import { downloadDisposition, isPicture, MAX_FILE_BYTES, tooLarge } from "./files.js";
import { viewOfFile } from "./project-file.js";
import { exportFormatOf, exportHeaders, exportPage } from "./page-export.js";
import { registerModelProxy } from "./model-proxy.js";
import { registerWorkspaceMcp } from "./workspace-mcp.js";
import { registerDesignSystemRoutes } from "./design-system-routes.js";
import { registerContextRoutes } from "./context/context-routes.js";
import { registerCodemapRoutes } from "./context/codemap/routes.js";
import { registerJobsMcp } from "./jobs-mcp.js";
import { parseLoopSave, parseLoopSettings, parseLoopTemplateDetails } from "./loop-book.js";
import { parseJobSave } from "./job-book.js";
import type { JobStatus } from "./job-runs.js";
import type { GoalView } from "./notices.js";
import type { DeviceNews, Phones } from "./phones/phones.js";

const SESSION_COOKIE = "catervas_session";
const REPLAY_PAGE = 500;

export interface ApiOptions {
  manager: AgentManager;
  library: Library;
  github: GitHub;
  discord: DiscordLink;
  slack: SlackLinks;
  outsideChat: OutsideChat;
  /** Resolves when a call that changes something can go on: at once, except right after the start. With an agent, when that agent takes messages. */
  settled: (agentId: string | null) => Promise<void>;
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
  /** Makes the backups that the dashboard asks for, one at a time. */
  backups: Backups;
  /** What Catervas keeps on this computer, and the deletion of what is old. */
  storage: Storage;
  usage: Usage;
  /** Whether a newer release of Catervas exists. Left out, nothing is said about updates. */
  updates?: UpdateCheck;
  /** The apps the person registered with each service, where they can register them from the dashboard. */
  ownApps?: OwnApps;
  /** Catervas's sign-in relay, which signs people in with Catervas's own apps where they registered none. */
  signInRelay?: SignInRelay;
  /** The optional Catervas account of this copy. Left out, no account is offered. */
  account?: CatervasAccount;
  /** The phones that reach this computer. Asked at each call, because they begin after the routes. */
  phones?: () => Phones;
  /** Where the account service sends the browser back to, on this computer. */
  accountReturn?: () => string;
  /** The name this computer is known by on the person's account page. */
  computerName?: () => string;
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
const ClaudeCodeBody = z.object({ code: z.string().trim().min(4).max(2000) });
const ClaudeAllowedBody = z.object({ id: z.string().min(1).max(200), on: z.boolean() });
const ClaudeRemovedBody = z.object({ id: z.string().min(1).max(200), removed: z.boolean() });
const ChatGptAllowedBody = z.object({ id: z.string().min(1).max(300), on: z.boolean() });
const SlackBody = z.object({ appToken: z.string().min(1), botToken: z.string().min(1) });
const PermissionBody = z.object({
  optionId: z.string().nullable(),
  /** For a job's question answered with Ask for changes: what to change. */
  note: z.string().max(4000).optional(),
});
const JobSwitchBody = z.object({ on: z.boolean() });
/** A browser stays signed in for a year. The link that opens the dashboard works only once, so it is no way back in. */
const SIGNED_IN_SECONDS = 365 * 24 * 60 * 60;
const AuthBody = z.union([z.object({ token: z.string() }), z.object({ code: z.string() })]);
const InviteBody = z.object({ email: z.string().min(3).max(320), role: Role.default("member") });
const RoleBody = z.object({ role: Role });
const AttachSkillBody = z.object({ name: z.string() });
const AddEcosystemBody = z.object({
  id: z.string(),
  skills: z.array(z.string()).max(100),
});
const CloneBody = z.object({ fullName: z.string() });
const DiscordBody = z.object({ token: z.string().min(1) });
const DiscordOwnerBody = z.object({ ownerId: z.string().min(1).max(100) });
/** Only the page route takes a kind. Sheets have their own route. */
const NewItemBody = z.object({
  kind: z.literal("page", { error: "This route makes pages only. Use the sheets route for a sheet." }),
  name: z.string().min(1).max(200),
  /** The page to make it inside; left out or null for the top level. */
  parentId: z.string().max(100).nullable().optional(),
  /** Its emoji. */
  emoji: z.string().max(40).nullable().optional(),
});
/** A page's new name, another page to sit inside (null for the top level), or an emoji (null or empty to remove it). */
const ChangeItemBody = z
  .object({
    name: z.string().min(1).max(200).refine((name) => name.trim() !== "", "Give it a name.").optional(),
    parentId: z.string().max(100).nullable().optional(),
    /** For a page, with parentId: the page beside it to put it just before, or null for after the last of them. */
    before: z.string().max(100).nullable().optional(),
    emoji: z.string().max(40).nullable().optional(),
    /** True to pin it for the workspace, false to take its pin away. */
    pinned: z.boolean().optional(),
  })
  .refine(
    (body) => body.name !== undefined || body.parentId !== undefined || body.emoji !== undefined || body.pinned !== undefined,
    "Give a new name, a page to sit inside, an emoji or a pin.",
  )
  .refine((body) => body.before === undefined || body.parentId !== undefined, "Give the page it sits inside with the page to put it before.");
const NewSheetBody = NewItemBody.pick({ name: true, parentId: true }).strict();
const SheetRevision = z.number().int().positive();
const SheetUpdateBody = z.union([
  z.strictObject({ revision: SheetRevision, changes: z.record(z.string(), z.unknown()) }),
  z.strictObject({ revision: SheetRevision, restore: SheetRevision }),
]);
const ItemContentBody = z.object({ content: z.unknown(), revision: z.number().int().min(1) });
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
const HarnessFileBody = z.object({ content: z.string() });
/** The workspace or agent that gets the account. Left out by the card in Settings, which gives it to none. */
const GitHubSignInBody = z.object({ target: z.string().max(100).nullable().default(null) });
const ModelKeyBody = z.object({ key: z.string().min(1).max(4000), kind: z.enum(MODEL_SOURCE_KINDS).optional(), label: z.string().max(60).optional() });
const ModelPlanBody = z.object({
  label: z.string().max(60).optional(),
  /** "browser" for a page that comes back to this computer by itself, "code" for a code to type on the page. */
  way: z.enum(["browser", "code"]).optional(),
});
const ModelSourceBody = z.object({ label: z.string().min(1).max(60).optional(), tryAgain: z.literal(true).optional() });
const ModelOrderBody = z.object({ order: z.array(z.string()).max(200) });
const ModelAtLimitBody = z.object({ atLimit: z.enum(["fallback", "stop"]) });
const ModelContinueAfterLimitBody = z.object({ continueAfterLimit: z.boolean() });
const EventsQuery = z.object({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
  session: z.string().optional(),
});
/** A dashboard says which page or spreadsheet it shows, if any, and whether its person is typing in it. */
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
const ProjectFileQuery = z.object({ path: z.string(), download: z.string().optional() });
const HistoryQuery = z.object({ before: z.coerce.number().int().min(1).optional(), from: z.coerce.number().int().min(1).optional() });
const MarksQuery = z.object({ before: z.coerce.number().int().min(1).optional(), words: z.string().max(200).optional() });
const MessageSearchQuery = z.object({ words: z.string().max(200), box: z.string().max(64).optional() });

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

/** Beside a list of threads: the number of the newest news that the list holds already (thread-news.ts). */
const THREAD_NEWS_HEADER = "catervas-news";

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

/**
 * An agent has no model account of its own (owner, 13 December 2026): every key, Claude token and ChatGPT plan is the
 * workspace's, in its Model center. A request that still names a saved account is refused, not quietly ignored.
 */
function refuseOwnModelAccount(body: unknown): void {
  if (ownModelCredentialIn(body) !== null) throw new CatervasError(400, OWN_MODEL_ACCOUNT_REFUSAL);
}

/** The routes of a new thread, a message and its files, which need only the agent that they go to. */
const TO_ONE_AGENT = /^\/api\/agents\/:id\/(sessions|sessions\/:session\/prompt|uploads)$/;

export async function buildApi(options: ApiOptions): Promise<Api> {
  /** Each changed item's sidebar entry, worked out once however many dashboards are told of the change. */
  const sidebarEntries = new WeakMap<ItemChange, WorkspaceItemSummary | null>();
  const sidebarEntry = (item: ItemChange): WorkspaceItemSummary | null => {
    let entry = sidebarEntries.get(item);
    if (entry === undefined) {
      // A page or a sheet; a design system, whose content changed, through the list of artifacts (20 December 2026).
      const items = options.manager.items;
      entry = items.kindOf(item.id) === "design_system" ? items.artifactSummary(item.id) : items.summaryOne(item.id);
      sidebarEntries.set(item, entry);
    }
    return entry;
  };
  const { manager, library, github, token } = options;
  // Who has which page open, as each dashboard says through the live stream.
  const presence = new Presence();
  // Who is making each call. The built-in piece knows the one owner by the daemon's secret.
  // The page's proof is over a number of this start, so that a proof given to another program is worth nothing later.
  const startNumber = randomBytes(24).toString("hex");
  const expectedProof = pageProof(pageKeyFor(token), startNumber);
  const expectedLooks = new Map([...LOOK_ROUTES].map(([route, kind]) => [route, lookProof(pageKeyFor(token), startNumber, kind)]));
  const openCodes = new OpenCodes();
  const owner = new OwnerToken(token, [SESSION_COOKIE], (call) => sameToken(call.headers[PAGE_HEADER], expectedProof));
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
    !["/api/health", "/api/auth", "/api/account/callback"].includes(path);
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
    // The route that the address leads to, because an address can be written in more than one way ("/%61pi/").
    const path = request.routeOptions.url ?? request.url.split("?")[0] ?? "";
    const hosts = allowedHosts();
    // Requests an agent makes carry that agent's own secret. An agent in a container reaches these under another host
    // name. No agent is a web page, so a page of another site is refused before anything of it is read.
    if (path.startsWith("/mcp/") || path.startsWith("/agent/")) {
      const from = request.headers.origin;
      if (from !== undefined && !hosts.has(from.replace(/^https?:\/\//, ""))) return reply.code(403).send({ error: "Requests from other sites are not allowed." });
      return;
    }
    if (fromAnotherUser(request.raw.socket)) return reply.code(403).send({ error: "This Catervas belongs to another user of this computer." });
    if (!hosts.has(request.headers.host ?? "")) {
      return reply.code(403).send({ error: "This address is not allowed." });
    }
    const origin = request.headers.origin;
    if (origin !== undefined && !hosts.has(origin.replace(/^https?:\/\//, ""))) {
      return reply.code(403).send({ error: "Requests from other sites are not allowed." });
    }
    if (!needsSignIn(path) && !needsSignIn(request.url.split("?")[0] ?? "")) return;
    const look = request.method === "GET" ? expectedLooks.get(path) : undefined;
    const looks = look !== undefined && sameToken(lookIn(request.url), look);
    const proof = looks ? expectedProof : proofIn(request.headers);
    if (proof !== undefined) request.headers[PAGE_HEADER] = proof;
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

  routes.get("/api/auth", async (_request, reply) => reply.header("cache-control", "no-store").send({ start: startNumber }));

  // A new link for the dashboard: the start command shows it or opens it. It holds a code that works once.
  routes.post("/api/auth/code", async (_request, reply) => reply.header("cache-control", "no-store").send({ code: openCodes.make() }));

  // The browser trades what it was opened with, a code or the secret, for a cookie and the page's own key (page-key.ts).
  // Neither holds the secret, and neither opens anything alone.
  routes.post("/api/auth", async (request, reply) => {
    const body = AuthBody.parse(request.body);
    if (!("code" in body ? openCodes.take(body.code) : sameToken(body.token, token))) {
      return reply.code(401).send({ error: "This link is used or too old.", signedOut: true });
    }
    reply.header("cache-control", "no-store");
    reply.header(
      "set-cookie",
      `${SESSION_COOKIE}=${sessionValueFor(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SIGNED_IN_SECONDS}`,
    );
    return { ok: true, page: pageKeyFor(token) };
  });

  routes.get<{ Querystring: { refresh?: string } }>("/api/harnesses", async (request) =>
    manager.harnesses(request.query.refresh === "true"),
  );

  // Which of them the person is signed in to on this computer, for the start page to offer that one first.
  routes.get("/api/harnesses/signed-in", async () => manager.signedInHarnesses());

  // Install a harness that is not found here, with the fixed command its description holds.
  routes.post<{ Params: Params }>("/api/harnesses/:id/install", async (request) => manager.installHarness(request.params.id));

  routes.get("/api/toolchains", async () =>
    options.toolchains().map((toolchain) => ({ id: toolchain.id, name: toolchain.name })),
  );

  // The shared shelf of skills.
  routes.get("/api/skills", async () => library.listSkills());
  routes.post("/api/skills", async (request, reply) =>
    reply.code(201).send(library.addSkill(SkillInput.parse(request.body))),
  );
  routes.delete<{ Params: Params }>("/api/skills/:name", async (request, reply) => {
    library.removeSkill(request.params.name!);
    return reply.code(204).send();
  });

  routes.get("/api/skill-catalog", async () => skillCatalogEntries());
  // A skill's files for its card, one of them opened: `file` names it, and without it the instructions are.
  routes.get<{ Params: Params; Querystring: { file?: string } }>("/api/skills/:name", async (request) =>
    library.readSkill(request.params.name!, request.query.file),
  );
  routes.get<{ Params: Params; Querystring: { file?: string } }>("/api/skill-catalog/:name", async (request) =>
    library.readCatalogSkill(request.params.name!, request.query.file),
  );
  routes.post("/api/skills/from-agent", async (request, reply) => {
    const body = z.object({ agentId: z.string(), name: z.string(), replace: z.boolean().default(false) }).parse(request.body);
    return reply.code(201).send(manager.shelveSkill(body.agentId, body.name, body.replace));
  });
  routes.get("/api/ecosystems", async () => ECOSYSTEMS);
  routes.post("/api/skills/from-catalog", async (request, reply) =>
    reply
      .code(201)
      .send(library.addCatalogSkill(z.object({ name: z.string() }).parse(request.body).name)),
  );
  routes.get("/api/runtimes", async () => manager.runtimeTypes());

  routes.get("/api/doctor", async () => runChecks(manager, github, options.discord, options.webDir !== null, options.updates?.news()));
  // "Start with this computer" (autostart.ts).
  const autostart = () => new Autostart({ home: options.home, port: options.port() });
  routes.get("/api/autostart", async () => autostart().view());
  routes.put("/api/autostart", async (request) => autostart().set(z.strictObject({ on: z.boolean() }).parse(request.body).on));
  // What Catervas last learned about a newer release. It never asks GitHub here: the daily check does.
  routes.get("/api/update", async () => options.updates?.news() ?? NO_UPDATE_NEWS);
  // The Update button. The update is a program of its own that stops this Catervas, so this answers at once.
  routes.post("/api/update", async (_request, reply) => {
    if (!options.updates) throw new CatervasError(404, "This copy of Catervas does not update itself.");
    if (options.backups.state().phase === "running") throw new CatervasError(409, "Catervas makes a backup now. Update Catervas when it is finished.");
    if (options.storage.cleaning()) throw new CatervasError(409, "Catervas deletes old data now. Update Catervas when it is finished.");
    return reply.code(202).send(options.updates.begin(options.port()));
  });
  routes.get("/api/backups", async () => listBackups(options.home));
  // A backup can take minutes, so this answers at once. The dashboard then asks how far it is.
  routes.post("/api/backups", async (_request, reply) => {
    if (options.storage.cleaning()) throw new CatervasError(409, "Catervas deletes old data now. Make a backup when it is finished.");
    return reply.code(202).send(options.backups.start());
  });
  routes.get("/api/backups/progress", async () => options.backups.state());
  routes.delete("/api/backups/progress", async () => options.backups.stop());

  // What Catervas keeps on this computer. Measuring and deleting go on after the answer, and the page asks how far they are.
  routes.get("/api/storage", async () => options.storage.state());
  routes.post("/api/storage/measure", async (_request, reply) => reply.code(202).send(options.storage.measure()));
  routes.post("/api/storage/clean", async (request, reply) => {
    const { days, kinds } = z
      .strictObject({ days: z.literal(OLD_DAYS, "Choose 30 or 60 days."), kinds: z.array(z.enum(OLD_KINDS)).min(1, "Choose what to delete.") })
      .parse(request.body);
    return reply.code(202).send(options.storage.clean(days, kinds));
  });

  // The tokens that each thread draws, of the agents that the caller may talk to. The reading goes on after the answer.
  const usageDays = (request: RouteRequest): UsageDays => {
    const asked = Number(request.query.days ?? 7);
    const days = USAGE_DAYS.find((each) => each === asked);
    if (days === undefined) throw new CatervasError(400, "Choose 1, 7 or 30 days, or 0 for everything.");
    return days;
  };
  routes.get("/api/usage", async (request) => {
    const { group, agent } = request.query;
    const shown = manager.list().filter((each) => seesAgent(request, each.id) && (!group || each.group?.id === group) && (!agent || each.id === agent));
    return options.usage.view(new Set(shown.map((each) => each.id)), usageDays(request));
  });
  routes.post("/api/usage/measure", async (_request, reply) => {
    options.usage.measure();
    return reply.code(202).send();
  });
  routes.get("/api/agents/:id/sessions/:session/usage", async (request) => {
    const found = options.usage.thread(request.params.id!, request.params.session!, usageDays(request));
    if (!found) throw new CatervasError(404, "There is no conversation with that id.");
    return found;
  });

  // GitHub accounts. One sign-in can be given to any number of agents.
  // Discord, as a second way to reach agents. The bot is the owner's own.
  routes.get("/api/discord", async () => options.discord.status());
  routes.put("/api/discord", async (request) =>
    options.discord.connect(DiscordBody.parse(request.body).token),
  );
  routes.post("/api/discord/owner", async (request) => options.discord.confirmOwner(DiscordOwnerBody.parse(request.body).ownerId));
  routes.delete("/api/discord", async () => options.discord.disconnect());

  // Voice typing: the dashboard sends a recording, as raw bytes with its own
  // type, and gets the words back to put in the message box.
  app.addContentTypeParser(/^audio\//, { parseAs: "buffer", bodyLimit: MAX_RECORDING_BYTES }, (_request, body, done) =>
    done(null, body),
  );
  // A file attached to a message arrives as raw bytes, whatever its kind; its bytes say what it is. It is handed
  // to its route as it comes, because a video is too large to hold in memory. The route keeps it to its limit.
  app.addContentTypeParser("application/octet-stream", (_request, payload, done) => done(null, payload));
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

  // The optional Catervas account (owner, 21 December 2026). Reading it calls nothing: `view` knows only what this
  // computer keeps. Only Sign in, a refresh of a linked copy and Sign out reach the account service.
  const NO_ACCOUNT = { offered: false, linked: false, email: null, computer: null, tester: false, page: null, problem: null };
  routes.get("/api/account", async () => options.account?.view() ?? NO_ACCOUNT);
  routes.post("/api/account/sign-in", async (request) => {
    if (!options.account || !options.accountReturn) throw new CatervasError(404, "A Catervas account is not available in this copy of Catervas.");
    const { replace } = z.object({ replace: z.boolean().optional() }).parse(request.body ?? {});
    return options.account.begin(options.accountReturn(), options.computerName?.() ?? "This computer", replace);
  });
  routes.post("/api/account/skip", async () => options.account?.skipWelcome() ?? NO_ACCOUNT);
  routes.post("/api/account/refresh", async () => (await options.account?.refresh()) ?? NO_ACCOUNT);
  routes.post("/api/account/sign-out", async () => (await options.account?.signOut()) ?? NO_ACCOUNT);
  // The phones and browsers that control this computer from elsewhere (phones/phones.ts).
  const phones = (): Phones => {
    if (!options.phones) throw new CatervasError(404, "Phones are not available in this copy of Catervas.");
    return options.phones();
  };
  routes.get("/api/phones", async () => phones().view());
  routes.put("/api/phones", async (request) => phones().choose(z.object({ on: z.boolean().optional(), askFirst: z.boolean().optional(), browsers: z.boolean().optional() }).parse(request.body)));
  // The code on the screen holds a secret, so no browser keeps the answer.
  routes.post("/api/phones/pairing", async (_request, reply) => {
    reply.header("cache-control", "no-store");
    return phones().beginPairing();
  });
  routes.delete("/api/phones/pairing", async () => phones().endPairing());
  routes.delete<{ Params: Params }>("/api/phones/:id", async (request) => phones().remove(request.params.id));
  // The person's yes to a new phone or browser, where they asked to be asked.
  routes.post<{ Params: Params }>("/api/phones/:id/allow", async (request) => phones().allow(request.params.id));

  // The browser is not signed in to a Catervas that the desktop app started, so a link there would lead nowhere.
  const openCatervas = process.env.CATERVAS_DESKTOP === "1" ? undefined : "Open Catervas";
  // Where the account service sends the browser back to after the person confirmed the link. The browser comes from
  // another site and carries no sign-in of the dashboard; the one-time state protects this address instead.
  routes.get<{ Querystring: { code?: string; state?: string; remote?: string } }>("/api/account/callback", async (request, reply) => {
    const { code, state } = request.query;
    try {
      if (request.query.remote === "yes" && typeof state === "string" && options.account) {
        const dashboard = options.account.openRemote(state);
        return reply.code(303).header("cache-control", "no-store").header("referrer-policy", "no-referrer").header("location", dashboard).send();
      }
      if (!options.account || typeof code !== "string" || typeof state !== "string")
        throw new CatervasError(400, "The link was not complete. Go back to Catervas and select Sign in again.");
      await options.account.finish(code, state);
    } catch (error) {
      reply.code(error instanceof CatervasError && error.status >= 400 && error.status < 500 ? 400 : 502);
      return signInResultPage(
        reply,
        "This computer could not be linked",
        error instanceof CatervasError ? error.message : "Go back to Catervas and select Sign in again.",
        false,
        openCatervas,
      );
    }
    if (options.account?.view().dashboard)
      return signInResultPage(
        reply,
        "This is your main computer",
        "Your agents run here. Keep Catervas open and this computer awake for access from other devices.",
        true,
        openCatervas,
      );
    return signInResultPage(reply, "This computer is linked", "Return to Catervas. You can close this tab.", true, openCatervas);
  });

  // The app the person registered with GitHub, for this copy of Catervas only.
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
    ownApps().save(provider, (request.body ?? {}) as { clientId?: unknown });
    return ownApps().view(await options.signInRelay?.apps()).find((entry) => entry.provider === provider);
  });
  routes.delete<{ Params: { provider: string } }>("/api/own-apps/:provider", async (request, reply) => {
    ownApps().remove(appProvider(request.params.provider));
    return reply.code(204).send();
  });
  routes.post("/api/github/sign-in", async (request, reply) =>
    reply.code(201).send(await github.begin(GitHubSignInBody.parse(request.body ?? {}).target)),
  );
  routes.get<{ Params: Params }>("/api/github/sign-in/:id", async (request) =>
    github.attempt(request.params.id),
  );
  routes.delete<{ Params: Params }>("/api/github/sign-in/:id", async (request, reply) => {
    github.release(request.params.id);
    return reply.code(204).send();
  });
  routes.delete<{ Params: Params }>("/api/github/accounts/:id", async (request, reply) => {
    manager.removeGitHubAccount(request.params.id);
    return reply.code(204).send();
  });
  routes.get<{ Params: Params }>("/api/github/accounts/:id/installation", async (request) =>
    github.installation(request.params.id),
  );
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

  routes.get<{ Params: Params }>("/api/agents/:id/export", async (request) =>
    manager.exportAgent(request.params.id),
  );
  routes.post("/api/agents/import", async (request, reply) =>
    reply.code(201).send(await manager.importAgent(AgentExport.parse(request.body), personOf(request).id)),
  );
  routes.get<{ Params: Params }>("/api/agents/:id/skills", async (request) => manager.homeSkills(request.params.id));
  routes.get<{ Params: Params; Querystring: { file?: string } }>("/api/agents/:id/skills/:name", async (request) =>
    manager.readAgentSkill(request.params.id, request.params.name!, request.query.file),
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
    return reply.code(201).send(await manager.addEcosystem(request.params.id, body.id, body));
  });

  // Groups: agents that use one GitHub account, and one set of skills.

  // Jobs, each kept on its own and owned by a workspace, or by an agent in no workspace. The Jobs screen uses these. A save carries the whole job, as the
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
    // A new job is made switched off: the person switches it on once it is as they want it.
    const made = manager.jobBook.create({ groupId: request.params.id }, parseJobSave(request.body), { on: false });
    return reply.code(201).send(manager.jobBook.detail(made.id));
  });
  routes.post<{ Params: Params }>("/api/agents/:id/jobs", async (request, reply) => {
    const made = manager.jobBook.create(manager.ownJobsOwner(request.params.id), parseJobSave(request.body), { on: false });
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
  // Stop after the round under way, at once with "now", or take a Stop back with "undo".
  routes.post<{ Params: LoopParams }>("/api/agents/:id/loops/:loop/stop", async (request) => {
    const { now, undo } = z.object({ now: z.boolean().optional(), undo: z.boolean().optional() }).parse(request.body ?? {});
    if (undo) return manager.loops.keepGoing(request.params.id, request.params.loop);
    return manager.loops.stop(request.params.id, request.params.loop, now === true);
  });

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
  routes.get("/api/host", async () => EVERYTHING_OFFERED);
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

  // Who has a page or spreadsheet open: the people on a dashboard, and the agents that read it lately.
  const viewersOf = (itemId: string) => ({ itemId, people: presence.viewers(itemId), agents: manager.items.agentReaders(itemId) });
  routes.get<{ Params: Params }>("/api/items/:id/viewers", async (request) => {
    const kind = manager.items.kindOf(request.params.id);
    // Only the refusal reads the item: a page's text is long, and the dashboard asks again every minute.
    if (kind !== "sheet" && kind !== "page") manager.items.get(request.params.id);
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

    manager.people.remove(request.params.id, request.params.person);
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
  // The whole workspace as one zip file for its client, and closing it once it is handed over.
  routes.get<{ Params: Params }>("/api/groups/:id/export/download", async (request, reply) => {
    manager.groupSpec(request.params.id);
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
  routes.get<{ Params: Params; Querystring: { file?: string } }>("/api/groups/:id/skills/:name", async (request) =>
    manager.readGroupSkill(request.params.id, request.params.name!, request.query.file),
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
      manager.groupSpec(request.params.id);
      if (!Buffer.isBuffer(request.body)) {
        throw new CatervasError(415, "Send the picture itself, with the type the browser gives it, such as image/png.");
      }
      return reply.code(201).send(await manager.files.add(request.params.id, request.query.name ?? "", request.body, null));
    },
  );
  routes.get<{ Params: Params }>("/api/groups/:id/files", async (request) => {
    manager.groupSpec(request.params.id);
    return manager.files.list(request.params.id);
  });
  routes.get<{ Params: Params & { fileId: string }; Querystring: { download?: string } }>("/api/groups/:id/files/:fileId", async (request, reply) => {
    const file = manager.files.get(request.params.fileId, request.params.id);
    const stream = await manager.files.open(file.id, file.groupId);
    return (
      reply
        .header("Content-Type", file.type)
        .header("Content-Length", file.bytes)
        // A picture is shown. Any other file, and any file asked for as a download, is saved by the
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

  routes.post<{ Params: Params }>("/api/groups/:id/sheets", async (request, reply) => {
    const body = NewSheetBody.parse(request.body);
    manager.groupSpec(request.params.id);
    return reply.code(201).send(manager.items.createSheet(request.params.id, body.name, {}, null, body.parentId));
  });
  routes.get<{ Params: Params }>("/api/items/:id/sheet", async (request) => manager.items.readSheet(request.params.id));
  routes.put<{ Params: Params }>("/api/items/:id/sheet", { bodyLimit: 9 * 1024 * 1024 }, async (request) => {
    const body = SheetUpdateBody.parse(request.body);
    return "restore" in body
      ? manager.items.restoreSheet(request.params.id, body.restore, body.revision, null)
      : manager.items.editSheet(request.params.id, body.revision, body.changes, null);
  });
  routes.get<{ Params: Params }>("/api/items/:id/sheet/versions", async (request) => manager.items.sheetVersions(request.params.id));
  routes.get<{ Params: Params }>("/api/items/:id/sheet/excel", async (request, reply) => {
    const expected = SheetRevision.parse(Number(request.query.revision));
    const sheet = manager.items.readSheet(request.params.id);
    if (sheet.revision !== expected) throw new CatervasError(409, "This sheet changed. Open it again before you download it.");
    const name = fileSafe(sheet.name, "Sheet").replace(/\.xlsx$/i, "") || "Sheet";
    return reply.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", downloadDisposition(`${name}.xlsx`))
      .header("Cache-Control", "no-store")
      .send(Buffer.from(sheetExcel(sheet.content)));
  });

  // A workspace's pages ("items"). The spreadsheets kept from before are not given: asked for, one is not found.
  routes.post<{ Params: Params }>("/api/groups/:id/items", async (request, reply) => {
    const body = NewItemBody.parse(request.body);
    manager.groupSpec(request.params.id);
    return reply.code(201).send(manager.items.createPage(request.params.id, body.name, null, "", body.parentId ?? null, body.emoji ?? null));
  });
  routes.get<{ Params: Params }>("/api/items/:id", async (request) => manager.items.get(request.params.id));
  // A page as a Word or PDF file, which the browser saves (page-export.ts). A page in the Deleted list is not found.
  routes.get<{ Params: Params; Querystring: { format?: string } }>("/api/items/:id/export", async (request, reply) => {
    const format = exportFormatOf(request.query.format);
    const file = await exportPage(manager.items, manager.files, request.params.id, format);
    for (const [name, value] of Object.entries(exportHeaders(file))) reply.header(name, value);
    return reply.send(Buffer.from(file.bytes));
  });
  routes.put<{ Params: Params }>(
    "/api/items/:id/content",
    // A page can be larger than an ordinary request.
    { bodyLimit: 9 * 1024 * 1024 },
    async (request) => {
      const body = ItemContentBody.parse(request.body);
      return manager.items.saveFromDashboard(request.params.id, body.content, body.revision);
    },
  );
  // A page is moved, renamed or given an emoji here. A design system is an artifact too, so it is moved here, inside a
  // page or at the top level, and renamed through the Design System, which keeps its rules for names; it has no emoji.
  routes.patch<{ Params: Params }>("/api/items/:id", async (request) => {
    const body = ChangeItemBody.parse(request.body);
    const kind = manager.items.kindOf(request.params.id);
    if (kind === "sheet") {
      if (body.emoji !== undefined) throw new CatervasError(400, "A sheet has no emoji.");
      if (body.parentId !== undefined) manager.items.move(request.params.id, body.parentId, undefined, body.before);
      if (body.name !== undefined) manager.items.renameSheet(request.params.id, body.name);
      if (body.pinned !== undefined) manager.items.setPinned(request.params.id, body.pinned);
      return manager.items.artifactSummary(request.params.id);
    }
    if (kind === "design_system") {
      if (body.emoji !== undefined) throw new CatervasError(400, "A design system has no emoji.");
      // Check the name before a move publishes the new location to every open dashboard.
      if (body.parentId !== undefined && body.name !== undefined) {
        manager.designSystem.checkName(manager.items.workspaceOf(request.params.id)!, body.name, request.params.id);
      }
      if (body.parentId !== undefined) manager.items.move(request.params.id, body.parentId, undefined, body.before);
      if (body.name !== undefined) {
        manager.designSystem.renameSystem(manager.items.workspaceOf(request.params.id)!, request.params.id, body.name);
      }
      if (body.pinned !== undefined) manager.items.setPinned(request.params.id, body.pinned);
      return manager.items.artifactSummary(request.params.id);
    }
    if (body.parentId !== undefined && body.emoji !== undefined) cleanEmoji(body.emoji);
    if (body.parentId !== undefined) manager.items.movePage(request.params.id, body.parentId, undefined, body.before);
    if (body.emoji !== undefined) manager.items.setEmoji(request.params.id, body.emoji);
    if (body.pinned !== undefined) manager.items.setPinned(request.params.id, body.pinned);
    return body.name !== undefined ? manager.items.rename(request.params.id, body.name) : manager.items.get(request.params.id);
  });
  // Deleting a page or a design system puts it, with what is inside it, in the Deleted list, and says how many went
  // with it.
  routes.delete<{ Params: Params }>("/api/items/:id", async (request) => manager.items.remove(request.params.id));
  // The Deleted list (connected pages, stage 4): bring a page or a design system back, or, for the owner only, remove
  // it for good.
  routes.post<{ Params: Params }>("/api/items/:id/undelete", async (request) => {
    const back = manager.items.bringBack(request.params.id);
    return { item: back.kind === "page" ? manager.items.get(request.params.id) : manager.items.artifactSummary(request.params.id), inside: back.inside };
  });
  routes.delete<{ Params: Params }>("/api/items/:id/for-good", async (request) => manager.items.removeForGood(request.params.id));
  routes.post<{ Params: Params }>("/api/groups/:id/deleted-pages/seen", async (request, reply) => {
    manager.groupSpec(request.params.id);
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

  // Each agent's own Model center (owner, 20 December 2026). Only names and the last four characters of each key
  // leave the daemon.
  {
    type SourceParams = Params & { source: string };
    const center = (agentId: string) => manager.modelCenterAgent(agentId).spec.id;
    const changedCenter = (agentId: string) => {
      manager.emitModelCenter(agentId);
      return manager.modelCenterView(agentId);
    };
    routes.get<{ Params: Params }>("/api/agents/:id/model-center", async (request) => manager.modelCenterView(request.params.id));
    routes.post<{ Params: Params }>("/api/agents/:id/model-center/keys", async (request) => {
      const body = ModelKeyBody.parse(request.body);
      return manager.addModelKey(request.params.id, { key: body.key, ...(body.kind && { kind: body.kind }), ...(body.label && { label: body.label }) });
    });
    routes.post<{ Params: Params }>("/api/agents/:id/model-center/chatgpt", async (request) => {
      const { label, way } = ModelPlanBody.parse(request.body ?? {});
      return manager.addModelChatGptPlan(request.params.id, label, way);
    });
    routes.post<{ Params: Params }>("/api/agents/:id/model-center/sign-in/stop", async (request, reply) => {
      await manager.stopModelSignIn(request.params.id);
      return reply.code(204).send();
    });
    routes.patch<{ Params: SourceParams }>("/api/agents/:id/model-center/sources/:source", async (request) => {
      const id = center(request.params.id);
      const body = ModelSourceBody.parse(request.body);
      if (body.label !== undefined) manager.modelCenter.rename(id, request.params.source, body.label);
      if (body.tryAgain) manager.modelCenter.clearLimit(id, request.params.source);
      return changedCenter(id);
    });
    routes.post<{ Params: SourceParams }>("/api/agents/:id/model-center/sources/:source/test", async (request) =>
      manager.testModelSource(request.params.id, request.params.source),
    );
    routes.delete<{ Params: SourceParams }>("/api/agents/:id/model-center/sources/:source", async (request) => {
      const id = center(request.params.id);
      await manager.removeModelSource(id, request.params.source);
      return changedCenter(id);
    });
    routes.put<{ Params: Params }>("/api/agents/:id/model-center/order", async (request) => {
      const id = center(request.params.id);
      manager.modelCenter.setOrder(id, ModelOrderBody.parse(request.body).order);
      return changedCenter(id);
    });
    routes.put<{ Params: Params }>("/api/agents/:id/model-center/continue-after-limit", async (request) => {
      const id = center(request.params.id);
      manager.modelCenter.setContinueAfterLimit(id, ModelContinueAfterLimitBody.parse(request.body).continueAfterLimit);
      return changedCenter(id);
    });
    routes.put<{ Params: Params }>("/api/agents/:id/model-center/at-limit", async (request) => {
      const id = center(request.params.id);
      manager.modelCenter.setAtLimit(id, ModelAtLimitBody.parse(request.body).atLimit);
      return changedCenter(id);
    });
  }
  // The connectors of the person's own Claude account (owner, 22 December 2026). Claude Code signs in and keeps the
  // sign-in: only the account's email, its plan and the names of its connectors pass here.
  {
    const claude = manager.claudeConnectors;
    const of = (request: { params: Params }) => manager.claudeAgent(request.params.id);
    routes.get<{ Params: Params }>("/api/agents/:id/claude-connectors", async (request) => claude.view(of(request)));
    routes.post<{ Params: Params }>("/api/agents/:id/claude-connectors/sign-in", async (request) => claude.signIn(of(request)));
    routes.post<{ Params: Params }>("/api/agents/:id/claude-connectors/code", async (request) => claude.code(of(request), ClaudeCodeBody.parse(request.body).code));
    routes.delete<{ Params: Params }>("/api/agents/:id/claude-connectors/sign-in", async (request) => claude.cancel(of(request)));
    routes.delete<{ Params: Params }>("/api/agents/:id/claude-connectors/account", async (request) => claude.signOut(of(request)));
    routes.post<{ Params: Params }>("/api/agents/:id/claude-connectors/choose", async (request) => claude.choose(of(request)));
    routes.post<{ Params: Params }>("/api/agents/:id/claude-connectors/refresh", async (request) => claude.refresh(of(request)));
    routes.put<{ Params: Params }>("/api/agents/:id/claude-connectors/allowed", async (request) => {
      const { id, on } = ClaudeAllowedBody.parse(request.body);
      return claude.allow(of(request), id, on);
    });
    routes.put<{ Params: Params }>("/api/agents/:id/claude-connectors/removed", async (request) => {
      const { id, removed } = ClaudeRemovedBody.parse(request.body);
      return removed ? claude.remove(of(request), id) : claude.putBack(of(request), id);
    });
  }
  // The connectors and skills of the person's own ChatGPT account, which is a plan of the agent's Model center.
  {
    const chatgpt = manager.chatgptConnectors;
    const of = (request: { params: Params }) => manager.chatgptAgent(request.params.id);
    routes.get<{ Params: Params }>("/api/agents/:id/chatgpt-connectors", async (request) => chatgpt.view(of(request)));
    routes.post<{ Params: Params }>("/api/agents/:id/chatgpt-connectors/choose", async (request) => chatgpt.choose(of(request)));
    routes.post<{ Params: Params }>("/api/agents/:id/chatgpt-connectors/refresh", async (request) => chatgpt.refresh(of(request)));
    routes.put<{ Params: Params }>("/api/agents/:id/chatgpt-connectors/allowed", async (request) => {
      const { id, on } = ChatGptAllowedBody.parse(request.body);
      return chatgpt.allow(of(request), id, on);
    });
  }
  routes.get<{ Params: Params }>("/api/groups/:id/spending-by-month", async (request) => {
    manager.groupSpec(request.params.id);
    return manager.spending(request.params.id);
  });
  // What the workspace's agents did, and as which account, newest first; "before" pages back through older entries.
  routes.get<{ Params: Params; Querystring: { before?: string } }>("/api/groups/:id/activity", async (request) => {
    manager.groupSpec(request.params.id);
    const before = Number(request.query?.before);
    return manager.activity(request.params.id, Number.isInteger(before) && before > 0 ? before : null);
  });
  // The artifacts whose name or text holds the words, for the command bar's search. Guides show only in the Context center.
  routes.get<{ Params: Params; Querystring: { words?: string } }>("/api/groups/:id/pages/search", async (request) => {
    manager.groupSpec(request.params.id);
    return pageTextAnswer(await inTurns(manager.items.searchSteps(request.params.id, String(request.query?.words ?? "").slice(0, 200), false)));
  });
  // The Design System (design-system.ts): the look and the voice of the workspace's project, under Apps.
  registerDesignSystemRoutes(routes, {
    designSystem: (groupId) => {
      manager.groupSpec(groupId);
      return manager.designSystem;
    },
    whoAsks: (request) => {
      const person = manager.people.person(personOf(request).id);
      return { id: personOf(request).id, name: person ? personName(person) : "Owner" };
    },
  });
  // The Context center (context/): the context files the agents read in each conversation, their versions and proposals.
  registerContextRoutes(routes, {
    context: (groupId) => {
      manager.groupSpec(groupId);
      return manager.context;
    },
    whoAsks: (request) => {
      const person = manager.people.person(personOf(request).id);
      return { id: personOf(request).id, name: person ? personName(person) : "Owner" };
    },
    items: (groupId) => {
      manager.groupSpec(groupId);
      return manager.items;
    },
  });
  // The code map of each repository the workspace connects (context/codemap/).
  registerCodemapRoutes(routes, {
    codemap: (groupId) => {
      manager.groupSpec(groupId);
      return manager.codemap;
    },
  });
  // A workspace's export on a schedule into storage the company owns. Only an Owner sets it; agents have no tool for it.
  routes.get<{ Params: Params }>("/api/groups/:id/export", async (request) => {
    manager.groupSpec(request.params.id);
    return manager.exports.view(request.params.id);
  });
  routes.put<{ Params: Params }>("/api/groups/:id/export", async (request) => {
    manager.groupSpec(request.params.id);
    return manager.exports.save(request.params.id, request.body ?? {}, personOf(request).id);
  });
  routes.delete<{ Params: Params }>("/api/groups/:id/export", async (request) => {
    manager.groupSpec(request.params.id);
    return manager.exports.remove(request.params.id);
  });
  routes.post<{ Params: Params }>("/api/groups/:id/export/run", async (request) => {
    manager.groupSpec(request.params.id);
    const made = await manager.exports.run(request.params.id);
    return { ...made, view: manager.exports.view(request.params.id) };
  });
  // Every thread of the workspace's agents that this person may read, each with its state and requests (threads).
  routes.get<{ Params: Params }>("/api/groups/:id/threads", async (request, reply) => {
    manager.group(request.params.id);
    reply.header(THREAD_NEWS_HEADER, manager.newestThreadNews);
    return { threads: manager.workspaceThreads(request.params.id, (agentId) => seesAgent(request, agentId)) };
  });
  // The threads whose messages hold the words: of the agents of one workspace that this person sees, or of one agent.
  // `box` names the search box that asks, whose next search ends this one.
  routes.get<{ Params: Params }>("/api/groups/:id/messages/search", async (request) => {
    manager.group(request.params.id);
    const { words, box } = MessageSearchQuery.parse(request.query);
    return { found: await manager.searchWorkspaceMessages(request.params.id, (agentId) => seesAgent(request, agentId), words, box) };
  });
  routes.get<{ Params: Params }>("/api/agents/:id/messages/search", async (request) => {
    const { words, box } = MessageSearchQuery.parse(request.query);
    return { found: await manager.searchAgentMessages(request.params.id, words, box) };
  });
  // Notices from Catervas that need the person and belong to no thread, such as failed exports (threads, gap 3).
  routes.get<{ Params: Params }>("/api/groups/:id/notices", async (request) => {
    manager.groupSpec(request.params.id);
    return { notices: manager.workspaceNotices(request.params.id) };
  });
  routes.post<{ Params: Params & { notice?: string } }>("/api/groups/:id/notices/:notice/dismiss", async (request) => {
    manager.groupSpec(request.params.id);
    manager.dismissNotice(request.params.id, (request.params as { notice: string }).notice);
    return { ok: true };
  });
  // The person closes a request they no longer want. Only the person decides this.
  routes.post<{ Params: Params & { request?: string } }>("/api/agents/:id/sessions/:session/requests/:request/close", async (request) => {
    const { id, session } = request.params as Required<Pick<Params, "id" | "session">>;
    return manager.closeRequest(id, session, (request.params as { request: string }).request);
  });

  // The person settles a whole thread by hand from Waiting on you (owner, 20 December 2026).
  routes.post<{ Params: Params }>("/api/agents/:id/sessions/:session/settle", async (request) => {
    const { id, session } = request.params as Required<Pick<Params, "id" | "session">>;
    return manager.settleThread(id, session, (request.body as { quiet?: boolean } | null)?.quiet === true);
  });
  // The person lets the agent continue a thread whose work broke off when Catervas was closed.
  routes.post<{ Params: Params }>("/api/agents/:id/sessions/:session/go-on", async (request) => {
    const { id, session } = request.params as Required<Pick<Params, "id" | "session">>;
    return manager.goOn(id, session);
  });

  routes.get("/api/agents", async (request) => manager.list().filter((agent) => seesAgent(request, agent.id)));

  routes.post("/api/agents", async (request, reply) => {
    refuseOwnModelAccount(request.body);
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
  routes.post<{ Params: Params }>("/api/agents/:id/slack/code", async (request) => options.slack.newCode(request.params.id));
  routes.delete<{ Params: Params }>("/api/agents/:id/slack", async (request) => {
    manager.get(request.params.id);
    return options.slack.disconnect(request.params.id);
  });

  // The other programs on this computer that the person lets write to this agent (outside-chat.ts).
  routes.get<{ Params: Params }>("/api/agents/:id/chat-keys", async (request) => options.outsideChat.list(request.params.id));
  routes.delete<{ Params: Params & { key: string } }>("/api/agents/:id/chat-keys/:key", async (request, reply) => {
    options.outsideChat.remove(request.params.id, request.params.key);
    return reply.code(204).send();
  });
  registerOutsideChat(routes, options.outsideChat);

  // The chat's model list from the workspace's Model center: a key or subscription and one of its models.
  routes.put<{ Params: Params }>("/api/agents/:id/model-pick", async (request) => {
    const { value } = OptionBody.parse(request.body);
    return manager.pickModel(request.params.id, value);
  });

  // The model or the effort of one thread alone (owner, 19 December 2026). The Model center list's entry for one
  // thread changes only that thread while the key stays the same.
  routes.put<{ Params: Params & { session: string } }>("/api/agents/:id/sessions/:session/model-pick", async (request) => {
    const { value } = OptionBody.parse(request.body);
    return manager.pickModel(request.params.id, value, request.params.session);
  });

  routes.put<{ Params: Params & { session: string; option: string } }>("/api/agents/:id/sessions/:session/options/:option", async (request) => {
    const { value } = OptionBody.parse(request.body);
    return manager.setSessionOption(request.params.id, request.params.session, request.params.option, value);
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
    refuseOwnModelAccount(request.body);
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
  // `closing`: Catervas itself is being closed (scripts/stop.sh, the desktop app), so work that breaks off waits for the person.
  routes.post<{ Params: Params; Body: { closing?: boolean } | null }>("/api/agents/:id/stop", async (request) =>
    manager.stop(request.params.id, request.body?.closing === true),
  );
  routes.post<{ Params: Params }>("/api/agents/:id/restart", async (request) =>
    manager.restart(request.params.id),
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

  routes.get<{ Params: Params }>("/api/agents/:id/sessions", async (request, reply) => {
    reply.header(THREAD_NEWS_HEADER, manager.newestThreadNews);
    return manager.sessions(request.params.id);
  });

  routes.post<{ Params: Params }>("/api/agents/:id/sessions", async (request, reply) => {
    manager.refuseChatOfJobsOnly(request.params.id, null);
    const session = await manager.newSession(request.params.id, {});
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
      manager.notePersonMessage(request.params.id, request.params.session!);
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
      manager.notePersonMessage(request.params.id, request.params.session!);
      const outcome = await manager.steer(request.params.id, request.params.session!, body.text, { personId: personOf(request).id });
      return reply.code(202).send({ ok: true, outcome });
    },
  );

  // A file for a message the person is writing, sent on its own as raw bytes. The answer is the id the message
  // names it by. The file is checked now, so that a refusal is shown while the message is still being written.
  routes.post<{ Params: Params }>("/api/agents/:id/uploads", async (request, reply) => {
    const { name } = UploadQuery.parse(request.query);
    if (!(request.body instanceof Readable)) throw new CatervasError(415, "Send the file itself, as raw bytes.");
    manager.get(request.params.id);
    const declared = Number(request.headers["content-length"] ?? NaN);
    return reply.code(201).send(await manager.uploads.receive(request.params.id, name, request.body, Number.isNaN(declared) ? undefined : declared));
  });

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
        manager.rights.refuseLeaving(request.params.id);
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
    return manager.history(request.params.id, request.params.session!, query.before ?? null, query.from ?? null);
  });

  // The messages of one conversation, or those that hold some words, for the message tree beside the chat.
  routes.get<{ Params: Params }>("/api/agents/:id/sessions/:session/marks", async (request) => {
    const query = MarksQuery.parse(request.query);
    return { marks: await manager.marks(request.params.id, request.params.session!, query.before ?? null, query.words ?? null) };
  });

  // What one conversation made and used, over all of it, for the panel beside the chat.
  routes.get<{ Params: Params }>("/api/agents/:id/sessions/:session/overview", async (request) =>
    manager.overview(request.params.id, request.params.session!),
  );

  // A file that a thread tells of, as it is now in the agent's project: what to show of it, or with `download` the file.
  routes.get<{ Params: Params }>("/api/agents/:id/sessions/:session/file", async (request, reply) => {
    const query = ProjectFileQuery.parse(request.query);
    const file = await manager.projectFile(request.params.id, request.params.session!, query.path);
    reply.header("Cache-Control", "no-store");
    if (query.download === undefined) return viewOfFile(file);
    // Whatever the file is, the browser saves it and never opens it as a page of Catervas.
    return reply
      .type("application/octet-stream")
      .header("Content-Disposition", downloadDisposition(file.name))
      .header("X-Content-Type-Options", "nosniff")
      .send(Buffer.from(file.bytes));
  });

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
    /** The events of many busy threads arrive in groups. One write takes a whole group to the reader. */
    const line = upgrade.raw.socket;
    let held = false;
    const together = () => {
      if (held) return;
      held = true;
      line.cork();
      process.nextTick(() => {
        held = false;
        line.uncork();
      });
    };
    const onEvent = (agentId: string, stored: StoredEvent) => {
      if (!subscribed.has(agentId) || !seesAgentId(agentId) || socket.readyState !== socket.OPEN) return;
      together();
      socket.send(eventFrame(agentId, stored));
    };
    const onAgent = (agent: AgentView, newsFollows?: boolean) => {
      // A change to the agent, such as a move to another workspace, can change who may see it.
      sees.delete(agent.id);
      if (seesAgentId(agent.id)) send({ type: "agent", agent, ...(newsFollows && { newsFollows }) });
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
    const onModelCenter = (groupId: string, agentId: string) => {
      if (inGroup(groupId)) send({ type: "modelCenter", groupId, agentId });
    };
    manager.on("model-center", onModelCenter);
    const onClaudeConnectors = (agentId: string) => {
      if (seesAgentId(agentId)) send({ type: "claudeConnectors", agentId });
    };
    manager.on("claude-connectors", onClaudeConnectors);
    const onChatGptConnectors = (agentId: string) => {
      if (seesAgentId(agentId)) send({ type: "chatgptConnectors", agentId });
    };
    manager.on("chatgpt-connectors", onChatGptConnectors);
    // An agent did something the workspace's record notes: the dashboard reads the record again if it shows it.
    const onActivity = (groupId: string) => {
      if (inGroup(groupId)) send({ type: "activity", groupId });
    };
    manager.on("activity", onActivity);
    // A thread may have changed. It comes with the news as both lists of threads hold it, so that no dashboard reads
    // every thread of the workspace again.
    const onThreads = (groupId: string, agentId: string, _sessionId: string, message: () => string) => {
      if (inGroup(groupId) && seesAgentId(agentId) && socket.readyState === socket.OPEN) socket.send(message());
    };
    manager.on("threads", onThreads);
    const onThreadsCheck = (groupId: string, agentId: string, message: () => string) => onThreads(groupId, agentId, "", message);
    manager.on("threads-check", onThreadsCheck);
    // A workspace's notices from Catervas changed: Waiting on you reads them again.
    const onNotices = (groupId: string) => {
      if (inGroup(groupId)) send({ type: "notices", groupId });
    };
    manager.on("notices", onNotices);
    // A changed page or spreadsheet: only which one and its new revision. A page can hold up to 8 MB, and
    // sending it whole to every open dashboard of the workspace cost as much at 1000 dashboards as 1000 saves; only a
    // dashboard that has it open reads it again.
    // The item's entry in the sidebar goes with it, worked out once for every dashboard, so that a save no longer
    // sends the whole list of the workspace to each of them.
    const onItem = (item: ItemChange) => {
      if (inGroup(item.groupId)) send({ type: "itemChanged", groupId: item.groupId, id: item.id, revision: item.revision, entry: sidebarEntry(item) });
    };
    manager.items.on("item", onItem);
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
    // A phone or a browser came to this computer for the first time. A phone's own stream leaves this out.
    const onDevice = (device: DeviceNews) => {
      if (manager.rights.mayReachMachine(personId)) send({ type: "new-device", device });
    };
    const devices = options.phones?.();
    devices?.on("device", onDevice);
    socket.on("close", () => {
      manager.people.off("changed", onPeople);
      presence.off("changed", onPresence);
      presence.close(socket);
      manager.items.off("item", onItem);
      manager.jobs.off("jobs", onJobs);
      manager.notices.off("goal", onGoal);
      options.firstUse.off("changed", onFirstUse);
      devices?.off("device", onDevice);
      manager.off("groups", onGroups);
      manager.off("spending", onSpending);
      manager.off("model-center", onModelCenter);
      manager.off("claude-connectors", onClaudeConnectors);
      manager.off("chatgpt-connectors", onChatGptConnectors);
      manager.off("activity", onActivity);
      manager.off("threads", onThreads);
      manager.off("threads-check", onThreadsCheck);
      manager.off("notices", onNotices);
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

  routes.get<{ Params: Params }>("/api/agents/:id/personal-mail", async (request, reply) => {
    reply.header("cache-control", "no-store");
    // Read without a thread by the screen that connects a mailbox, which offers what the relay offers now. The cards in
    // a chat read it again and again, and ask the relay nothing.
    if ((request.query as { thread?: string }).thread === undefined) await manager.mail.askWays(manager.rights.mayReachMachine(personOf(request).id));
    const status = (provider: "gmail" | "outlook") => {
      const person = personOf(request).id;
      const s = manager.mailScope(request.params.id, person, provider);
      const { thread } = z.object({ thread: z.string().optional() }).parse(request.query);
      return { ...manager.mail.status(s, manager.rights.mayReachMachine(person)), reviews: thread ? manager.mail.reviews(s, thread) : [], drafts: thread ? manager.mail.batches(s, thread) : [] };
    };
    return { gmail: status("gmail"), outlook: status("outlook") };
  });
  // This work goes on after the answer. A fault in it must never end Catervas.
  const lostMail = (error: unknown) => console.error("The work on the emails ended early:", error);
  routes.post<{ Params: Params }>("/api/agents/:id/personal-mail", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const body = z.object({
      provider: mailProvider,
      action: z.enum(["connect", "enable", "cancel", "disconnect", "answer", "send-drafts", "discard-drafts", "edit-draft", "allow-drafts", "save-drafts", "keep-in-chat", "hold-draft"]),
    }).parse(request.body);
    const s = manager.mailScope(request.params.id, personOf(request).id, body.provider);
    if (body.action === "connect" || body.action === "enable" || body.action === "allow-drafts") {
      const owner = manager.rights.mayReachMachine(personOf(request).id);
      return manager.mail.begin(s, request.body, body.action === "enable", () => manager.mailAccess(s), owner, body.action === "allow-drafts");
    }
    if (body.action === "answer") {
      const { thread, id, allow, always } = z.object({ thread: z.string(), id: z.string(), allow: z.boolean(), always: z.boolean().optional() }).parse(request.body);
      manager.mail.answer(s, thread, id, allow, always);
    } else if (body.action === "send-drafts" || body.action === "discard-drafts") {
      const { thread, ids, versions } = z.object({ thread: z.string(), ids: z.array(z.string()).min(1).max(100), versions: z.record(z.string(), z.number()).optional() }).parse(request.body);
      if (body.action === "discard-drafts") manager.mail.drafts.discard(s, thread, ids);
      // The emails go out one after the other. The card reads how far that is.
      else manager.mail.drafts.send(s, thread, ids, (draft) => manager.mail.deliver(s, draft, () => manager.mailAccess(s)), versions).catch(lostMail);
    } else if (body.action === "save-drafts" || body.action === "keep-in-chat") {
      const { thread } = z.object({ thread: z.string() }).parse(request.body);
      if (body.action === "keep-in-chat") manager.mail.keepInChat(s, thread);
      else manager.mail.saveWaiting(s, () => manager.mailAccess(s), thread).catch(lostMail);
    } else if (body.action === "edit-draft") {
      const { thread, id, version } = z.object({ thread: z.string(), id: z.string(), version: z.number().optional() }).parse(request.body);
      manager.mail.drafts.edit(s, thread, id, readDraftEdit(request.body), version);
    } else if (body.action === "hold-draft") {
      const { thread, id, on } = z.object({ thread: z.string(), id: z.string(), on: z.boolean() }).parse(request.body);
      manager.mail.drafts.hold(s, thread, id, on);
    } else if (body.action === "cancel") manager.mail.cancel(s);
    else manager.mail.disconnect(s);
    return manager.mail.status(s, manager.rights.mayReachMachine(personOf(request).id));
  });

  await registerModelProxy(app, manager);
  await registerWorkspaceMcp(
    routes,
    manager.items,
    manager.files,
    (agentId, secret, conversation) => manager.workspaceCaller(agentId, secret, conversation),
    manager.notices,
    manager.designSystem,
    manager.context,
    manager.threads,
  );
  await registerJobsMcp(routes, manager.jobs, (agentId, secret) => manager.jobsCaller(agentId, secret), manager.loops);
  registerPhoneSetup(routes, manager, personOf);
  registerPhoneCommands(routes, manager);
  // What a person saves in a page or spreadsheet keeps their name, as an agent's change keeps the
  // agent's. These routes save at once, before anything is waited for, which is all `asPerson` covers.
  for (const route of routes.routes) {
    if (!route.path.startsWith("/api/items/") && !/^\/api\/groups\/:id\/(items|sheets)$/.test(route.path)) continue;
    if (route.method === "GET") continue;
    const handle = route.handle;
    route.handle = (request, reply) => {
      const id = personOf(request).id;
      return manager.items.asPerson({ id, name: manager.people.nameOf(id) }, () => handle(request, reply));
    };
  }
  // One check for every call: each route names who may call it, in ROUTE_ACCESS, and a call is refused before
  // its route runs when its person may not make it. A route that names no one stops the daemon from starting.
  const unnamed = routes.routes.filter((route) => accessOf(route.method, route.path) === undefined);
  if (unnamed.length > 0) {
    throw new Error(`These routes do not say who may call them: ${unnamed.map((route) => `${route.method} ${route.path}`).join(", ")}.`);
  }
  routes.guardEvery(async (route, request) => {
    const access = accessOf(route.method, route.path)!;
    if (access.where !== "open" && access.where !== "agent-secret") {
      const person = await caller(request.headers);
      if (person) request.person = person;
      manager.rights.checkCall(access, person?.id ?? null, request);
    }
    // Right after its start Catervas possibly still looks for its agents. What it shows can be read, and the browser can
    // sign in. A call that changes something waits, or it would change an agent, a job or a page under that work.
    if (route.method !== "GET" && !route.path.startsWith("/api/auth")) await options.settled(TO_ONE_AGENT.test(route.path) ? request.params.id! : null);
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
/** The page that a browser shows at the end of a sign-in (sign-in-page.ts). */
function signInResultPage(reply: RouteReply, title: string, detail: string, good = true, back?: string) {
  return reply.type("text/html").header("content-security-policy", SIGN_IN_PAGE_RULES).send(signInPage(title, detail, good, back));
}
