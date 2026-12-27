import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { getAdapter, loadManifests, registerAdapter } from "@catervas/adapters";
import { catervasHome, daemonPaths, DEFAULT_OWNER, setting } from "@catervas/core";
import { DockerRuntime, LocalRuntime } from "@catervas/runtimes";
import { buildApi } from "./api.js";
import { Backups } from "./backup.js";
import { Autostart } from "./autostart.js";
import { confirmUpdate, keepBeforeUpdate, unprovenUpdate } from "./before-update.js";
import { compactDatabase, compactsAtStart } from "./sql.js";
import { Storage } from "./storage.js";
import { Usage } from "./usage.js";
import type { Sockets } from "./sockets.js";
import { DiscordLink, type SurfaceFactory } from "./discord-bridge.js";
import { discordSurface } from "./discord.js";
import { OutsideChat } from "./outside-chat.js";
import { SlackLinks } from "./slack-bridge.js";
import { slackSurface, type SlackSurfaceFactory } from "./slack.js";
import { GitHub } from "./github.js";
import { Library } from "./library.js";
import { CatervasError } from "./errors.js";
import { AgentManager } from "./manager.js";
import type { JobLimits } from "./job-runs.js";
import type { NoticeLimits } from "./notices.js";
import { OwnApps } from "./own-apps.js";
import { ACCOUNTS_URL, CatervasAccount } from "./catervas-account.js";
import { Phones } from "./phones/phones.js";
import type { LinkTimes } from "./phones/relay-link.js";
import { SIGN_IN_RELAY_URL, SignInRelay } from "./sign-in-relay.js";
import { CallLimits, NO_LIMITS, type CallLimitsOptions } from "./call-limits.js";
import { LAYOUT, Store } from "./store.js";
import { Vault } from "./vault.js";
import { systemKeyStore, type KeyStore } from "./keychain.js";
import { Voice } from "./voice.js";
import { bootId } from "./boot-id.js";
import { DEFAULT_PORT } from "./command-parts.js";
import { codeMark } from "./code-mark.js";
import { ownInstall, UpdateCheck, type Install, type UpdateCheckOptions } from "./update-check.js";
import { FirstUse } from "./first-use.js";

export { AgentManager, CatervasError } from "./manager.js";
export type {
  AgentView,
  EcosystemAdded,
  GroupView,
  HarnessFileView,
  HomeSkill,
  HarnessView,
  PendingPermission,
  SessionView,
  WorkspaceSpending,
  WorkspaceThread,
} from "./manager.js";
export type { DeviceNews, PhoneView, PhonesView } from "./phones/phones.js";
export type { WorkspaceNotice } from "./store-workspace.js";
export type { RepositoryConnection, WorkspaceRepositories } from "./manager-shared.js";
export type { SkillCatalogEntry } from "./catalog.js";
export { ECOSYSTEMS, chosenEcosystem, ecosystemHeading, type Ecosystem } from "./ecosystems.js";
export { READY_MADE_SPACES, layOutSpace, readyMadeSpace, type ReadyMadeSpace } from "./ready-made-spaces.js";
export { Store, type HarnessAccount } from "./store.js";
export {
  LoggedUsage,
  OwnerToken,
  sessionValueFor,
  noLimits,
  type Action,
  type Call,
  type Identity,
  type Limits,
  type Person,
  type Sockets,
  type Usage,
  type UsageRecord,
  type Verdict,
} from "./sockets.js";
export type { SlackStatus } from "./slack-bridge.js";
export type { ChatKeyView, OutsideChatView, OutsideMessage } from "./outside-chat.js";
export type { DeletedPage, PageContent, PageVersion, ItemKind, WorkspaceItem, WorkspaceItemSummary } from "./items.js";
export type { PageChange, VersionInfo } from "./page-store.js";
export type { PageTextHit } from "./page-search.js";
export type { PictureType, WorkspaceFileSummary } from "./files.js";
export { WORKSPACE_CONNECTOR } from "./workspace-mcp.js";
export { type DesignChecks } from "./design-system-check.js";
export { type DesignDeleted, type DesignVersion } from "./design-system-versions.js";
export { type DesignComment, type DesignEntry, type DesignLibraryView, type DesignSection, type DesignSystemSummary, type DesignSystemView } from "./design-system.js";
export { JOBS_CONNECTOR, JOB_QUESTION, JOB_LIMITS, type JobLimits, type JobRunView, type JobStatus, type EffortLevels } from "./job-runs.js";
export { JobSave, RUN_RESULT_WORDS, type JobDetail, type JobRunBrief, type JobRunEntry, type JobSummary, type RunResult } from "./job-book.js";
export { LOOP_DEFAULTS, LOOP_MAX, type LoopRunView, type LoopSettings, type LoopState, type LoopView } from "./loop-book.js";
export { BUILT_IN_LOOP_TEMPLATES, LOOP_SYMBOLS, type LoopSymbol, type LoopTemplateQuestion, type LoopTemplateView } from "./loop-templates.js";
export type { JobDrawing } from "./store.js";
export type { JobRunState, JobRunTrigger, JobStepReport } from "./store.js";
export {
  NOTICE_LIMITS,
  chatAgentOf,
  type GoalView,
  type NoticeLimits,
} from "./notices.js";
export type { VoiceService, VoiceStatus } from "./voice.js";
export { FIRST_USES, type FirstUseChoice, type FirstUseView } from "./first-use.js";
export { OLD_DAYS, type OldDays, type OldKind, type OldThings, type StoragePart, type StorageView } from "./storage.js";
export { USAGE_DAYS, type UsageByKind, type UsageDays, type UsageThread, type UsageThreadView, type UsageTotals, type UsageView } from "./usage.js";
export type { UsageKind } from "./usage-records.js";
export type { AutostartView } from "./autostart.js";
export { bringBack, copyBeforeUpdate, roomForUpdate, unprovenUpdate, workedVersion, type UnprovenUpdate } from "./before-update.js";
export { createBackup, listBackups, restoreBackup, type BackupInfo, type BackupProgress, type BackupState } from "./backup.js";
export { systemKeyStore, type KeyStore } from "./keychain.js";
export type { Finding } from "./doctor.js";
export {
  UpdateCheck,
  compareVersions,
  fetchLatestRelease,
  ownCommand,
  ownInstall,
  updateLine,
  type Install,
  type Release,
  type UpdateCheckOptions,
  type UpdateNews,
} from "./update-check.js";
export { codeMark } from "./code-mark.js";
export { bootId } from "./boot-id.js";
export { readUpdateRun, updateLog, updateUnderWay, writeUpdateRun, type UpdatePhase, type UpdateRun } from "./update-run.js";
export type { SkillInfo } from "./library.js";
export type { SkillContents, SkillFile } from "./skill-files.js";
export type { ProjectFileView } from "./project-file.js";
export type { GitHubAccount, ListedRepository, SignInAttempt } from "./github.js";
export type { AgentUsage } from "@catervas/runtimes";
export type {
  DiscordServer,
  DiscordStatus,
  Outgoing,
  Surface,
  SurfaceFactory,
  SurfaceHandlers,
} from "./discord-bridge.js";

export { DEFAULT_PORT };

/**
 * How long a closing daemon lets requests that are still open finish, in milliseconds.
 * An agent can keep a request open for as long as it runs, for example a stream from
 * Catervas's own tools, so whatever is still open after this is cut, or the daemon would never stop.
 */
export const CLOSE_GRACE_MS = 2000;

/** Where this copy of Catervas keeps the random number the sign-in relay counts it by. */
const INSTALLATION_KEY = "install/relay-installation";

export interface DaemonOptions {
  /** How the Model center's connection tests reach the makers. Tests give a fixture. */
  modelHttp?: import("@catervas/core").HttpFetch;
  home?: string;
  /** A stand-in for the install of a program a kind of key needs, for tests. */
  ensureHelper?: import("./manager.js").ManagerOptions["ensureHelper"];
  /** 0 picks any free port. */
  port?: number;
  /**
   * The first port given to agents' blocks; `CATERVAS_PORT_BASE` sets it too. Tests give each run its own, so that
   * one run's agents never take another run's ports or a real Catervas's.
   */
  portBase?: number;
  /** The real user's home folder, where their own harness setups live. Overridable for tests. */
  hostHome?: string;
  /** Stand-ins for GitHub's addresses, for tests. */
  /**
   * The address of Catervas's sign-in relay, such as a test's stand-in, or null for none. Left out, the setting
   * CATERVAS_SIGN_IN_RELAY, or else catervas.com's.
   */
  signInRelay?: string | null;
  /**
   * The address of Catervas's account service, such as a test's stand-in, or null for none. Left out, the setting
   * CATERVAS_ACCOUNTS, or else catervas.com's. A copy with no linked account never calls it.
   */
  accounts?: string | null;
  /**
   * The address of the phone relay, such as a test's stand-in, or null for none. Left out, the setting
   * CATERVAS_PHONE_RELAY ("off" for none), or else the address that the account service tells an account that phones
   * are open for. Without one, Settings shows nothing about phones. With none here, no browser reaches this computer either.
   */
  phoneRelay?: string | null;
  /** How long the connection to the phone relay waits and how often it checks itself. Tests make it short. */
  phoneTimes?: LinkTimes & { freshMs?: number };
  /**
   * Catervas's limits on calls to the services it reaches with Catervas's own apps, or null for none. A test gives
   * its own; the setting CATERVAS_CALL_LIMITS=off switches them off.
   */
  callLimits?: CallLimitsOptions | null;
  github?: { clientId?: string; webUrl?: string; apiUrl?: string; cloneUrl?: string };
  /** A stand-in for Discord, for tests. */
  discord?: SurfaceFactory;
  /** How each agent reaches its own Slack app. Tests pass a stand-in. */
  slack?: SlackSurfaceFactory;
  /** How long a harness has to pick a conversation up again, in milliseconds. Tests make it short. */
  loadTimeoutMs?: number;
  /** When threads that nobody uses rest, and what the computer's memory is (thread-rest.ts). */
  threadRest?: import("./manager.js").ManagerOptions["threadRest"];
  /**
   * Where the vault's key is kept outside Catervas's folder. Left out, the operating
   * system's keychain is used where there is one; null keeps the key in a file.
   */
  keyStore?: KeyStore | null;
  /** The limits on a job's run and the clock its schedule is read against. Tests change both. */
  jobs?: { limits?: Partial<JobLimits>; now?: () => number };
  /** How often Catervas looks for a workspace export whose time has come; once a minute unless a test says otherwise. */
  exportCheckMs?: number;
  /** How often Catervas asks GitHub for new pull request comments that wake a job; once a minute unless a test asks for less. */
  pullRequestCheckMs?: number;
  /** How long after a reply ends Catervas looks whether to send "Continue" in its thread. Three seconds when left out. */
  threadContinueMs?: number;
  /** How often Catervas asks GitHub about the pull requests of threads' code requests. Two minutes when left out. */
  threadPullRequestCheckMs?: number;
  /** False to leave old tool output whole, for tests that read it; Catervas shortens it after 30 days otherwise. */
  historyTrim?: boolean;
  /** How Catervas asks whether a newer release exists. Tests give a stand-in for GitHub and a clock. */
  updates?: Partial<UpdateCheckOptions>;
  /** The limits on handing Catervas's notices to agents. Tests change them. */
  notices?: { limits?: Partial<NoticeLimits>; now?: () => number };
  /**
   * The pieces plugged into the three sockets: who is calling, what a workspace
   * may do, and what happened that costs money. Each left out is the built-in piece.
   */
  sockets?: Partial<Sockets>;
  /** The version that starts, for the copy of the data before an update. Tests give their own. */
  version?: string;
  /** How long a new version works before it counts as good. */
  provenMs?: number;
}

/** How long a new version of Catervas works before its update counts as good (before-update.ts). */
const PROVEN_MS = 5_000;

/** How long Catervas waits at its start for Docker, and then for each agent, before it answers without the rest. */
const START_WAIT_MS = 1_000;

/** Settings the owner of an installation can change, kept in config.json under Catervas's folder. */
function readConfig(home: string): { githubClientId?: string } {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
  } catch {
    return {};
  }
}

export interface DaemonInfo {
  pid: number;
  port: number;
  startedAt: number;
  /** The version that runs and how it was installed. Left out by a Catervas from before the desktop app. */
  version?: string;
  kind?: Install["kind"];
  /** The start of the computer that Catervas runs in, by Linux's own name for it. Left out on a Mac. */
  boot?: string;
  /** The mark of the code it runs (`codeMark`), so that a start after a build can tell that it is old. */
  code?: string;
}

export interface Daemon {
  port: number;
  url: string;
  /** The secret a client must present. Created by Catervas, never typed by anyone. */
  token: string;
  manager: AgentManager;
  /**
   * Answer one call to the daemon's routes given in the web's standard form,
   * without its web server, as another host such as a Cloudflare Worker would.
   */
  answer(call: Request): Promise<Response>;
  /** Every route the daemon serves, by its method and path, as `ROUTE_ACCESS` in `access.ts` names them. */
  routes: { method: string; path: string }[];
  /** Stop the daemon. Agents keep running. */
  close(): Promise<void>;
}

export interface OpenedDaemon extends Daemon {
  /**
   * Resolves when Catervas has reached its agents, or has given up those that do not answer, and has begun its own work,
   * such as jobs. Rejects when that fails, and Catervas must then end.
   */
  ready: Promise<void>;
}

function loadOrCreateToken(file: string): string {
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8")) as { token?: string };
    if (typeof saved.token === "string" && saved.token.length >= 32) return saved.token;
  } catch {
    // No secret yet.
  }
  const token = randomBytes(32).toString("hex");
  fs.writeFileSync(file, JSON.stringify({ token }), { mode: 0o600 });
  return token;
}

/** The mark of the code, or nothing when the files cannot be read, which is no reason not to start. */
function markOrNothing(): string | undefined {
  try {
    return codeMark();
  } catch {
    return undefined;
  }
}

/**
 * Close the data folder to the other users of this computer. It holds every conversation. Until 25 December 2026, a
 * folder that the start command made was open for reading, so a folder that exists is closed at each start.
 */
function closeToOthers(home: string): void {
  if (process.platform === "win32") return;
  try {
    const { mode } = fs.statSync(home);
    if ((mode & 0o077) !== 0) fs.chmodSync(home, 0o700);
  } catch (error) {
    console.error(`Other users of this computer can possibly read ${home}, because Catervas could not close it: ${(error as Error).message}`);
  }
}

/** Start Catervas and wait until it has reached its agents too. */
export async function startDaemon(options: DaemonOptions = {}): Promise<Daemon> {
  const daemon = await openDaemon(options);
  await daemon.ready;
  return daemon;
}

/**
 * Start Catervas, and give it back when it answers. The whole start is then complete, except when an agent program hangs
 * or Docker does. That does not keep the dashboard away for long: the rest goes on behind it (`late`), what the dashboard
 * shows can be read, and a call that changes something waits for `ready`.
 */
export async function openDaemon(options: DaemonOptions = {}): Promise<OpenedDaemon> {
  const portBase = options.portBase ?? (Number(process.env.CATERVAS_PORT_BASE) || undefined);
  // Read first, while the files on the disk are still the ones that this process loaded.
  const code = markOrNothing();
  const home = options.home ?? catervasHome();
  const paths = daemonPaths(home);
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  closeToOthers(home);
  fs.mkdirSync(paths.logs, { recursive: true });

  const version = options.version ?? ownInstall()?.version ?? null;
  if (version !== null) keepBeforeUpdate(home, version, LAYOUT);
  compactDatabase(paths.db);
  const store = new Store(paths.db);
  const local = new LocalRuntime({ catervasHome: home });
  // Containers are offered only where Docker is installed and running.
  const credentialHelper = fileURLToPath(
    new URL("../assets/git-credential-catervas.mjs", import.meta.url),
  );
  // At the first start of a new version Catervas waits for all of its start, however long that takes: the program that
  // started it takes its answer as the sign that the update works, and must not get it before that is so.
  const waitMs = unprovenUpdate(home) === null ? START_WAIT_MS : null;
  const docker = DockerRuntime.available().then((found) => (found ? new DockerRuntime({ catervasHome: home, mounts: [credentialHelper] }) : null));
  const dockerInTime = await (waitMs === null ? docker : Promise.race([docker, delay(waitMs, undefined)]));
  /** Whether Catervas answers before its start is complete. */
  let late = dockerInTime === undefined;
  let containerBaseUrl: string | null = null;
  let opensDoor: Promise<void> | undefined;
  let begun = false;
  let closed = false;
  // Harness descriptions the user or a third party has added, next to the built-in ones.
  const extra = loadManifests(path.join(home, "manifests"));
  for (const adapter of extra.adapters) registerAdapter(adapter);
  for (const problem of extra.problems) console.error(`Skipped a harness manifest: ${problem}`);

  const library = new Library(home);
  // The vault's key goes into the operating system's keychain where there is one.
  const vault = new Vault(
    paths.vault,
    paths.vaultKey,
    options.keyStore === undefined ? systemKeyStore(home) : options.keyStore,
  );
  let port = options.port ?? DEFAULT_PORT;
  const baseUrl = () => `http://127.0.0.1:${port}`;
  const config = readConfig(home);
  // The app that the person registered with GitHub. An app given as a setting when Catervas starts, or by a test, wins
  // over a saved one.
  const givenGitHubId = options.github?.clientId ?? setting("GITHUB_CLIENT_ID") ?? config.githubClientId;
  const ownApps = new OwnApps(vault, givenGitHubId ? { github: { clientId: givenGitHubId } } : {});
  // Catervas's sign-in relay at catervas.com, which signs people in with Catervas's own apps wherever they have
  // registered none of their own. A test gives its own stand-in, or null for none.
  const relayAddress = options.signInRelay === undefined ? (setting("SIGN_IN_RELAY") ?? SIGN_IN_RELAY_URL) : options.signInRelay;
  // "off" switches the relay off, as the tests do, so that they never reach catervas.com.
  // A random number for this copy of Catervas, chosen once, that the relay counts sign-ins and renewals by. It names
  // no person and no computer.
  let installation = vault.get(INSTALLATION_KEY);
  if (!installation) {
    installation = randomBytes(18).toString("base64url");
    vault.set(INSTALLATION_KEY, installation);
  }
  const signInRelay =
    relayAddress === null || relayAddress === "off" ? null : new SignInRelay(relayAddress.replace(/\/$/, ""), undefined, undefined, installation);
  // The relay is not asked here: a start alone contacts nobody at Catervas. It is asked when a sign-in screen opens, and
  // when a sign-in is renewed.
  // The optional Catervas account (owner, 21 December 2026). Making this calls nothing: only a linked copy, or a
  // person who selects Sign in, reaches the account service. "off" switches it off, as the tests do.
  const accountsAddress = options.accounts === undefined ? (setting("ACCOUNTS") ?? ACCOUNTS_URL) : options.accounts;
  const account = new CatervasAccount(vault, accountsAddress === null || accountsAddress === "off" ? null : accountsAddress.replace(/\/$/, ""), installation);
  const github = new GitHub(
    {
      // GitHub's sign-in needs only the app's public ID: the person's own, or the one the relay gives.
      clientId: () => ownApps.get("github")?.clientId ?? signInRelay?.last.github?.clientId ?? null,
      refresh: async () => {
        if (!ownApps.get("github")) await signInRelay?.apps();
      },
      settable: true,
      relayed: signInRelay !== null,
      // Without an app of the person's own, the sign-in uses Catervas's, which everyone shares.
      sharedApp: () => !ownApps.get("github"),
      // Renewing needs the app's secret, which only the relay holds for Catervas's app. An app of the person's own is
      // given only its public ID, so its sign-ins are not renewed and end as GitHub says.
      renew: async (clientId, refreshToken) => {
        if (!signInRelay || (await signInRelay.apps()).github?.clientId !== clientId) return null;
        return signInRelay.renew("github", refreshToken);
      },
      webUrl: options.github?.webUrl ?? "https://github.com",
      apiUrl: options.github?.apiUrl ?? "https://api.github.com",
    },
    store,
    vault,
  );
  const callLimits =
    options.callLimits === null || (options.callLimits === undefined && setting("CALL_LIMITS") === "off")
      ? undefined
      : new CallLimits(options.callLimits ?? {});
  const manager = new AgentManager({
    mailByAccount: { relay: () => signInRelay, account, limits: callLimits ?? NO_LIMITS },
    ...(options.threadContinueMs !== undefined && { threadContinueMs: options.threadContinueMs }),
    ...(options.ensureHelper && { ensureHelper: options.ensureHelper }),
    ...(options.threadRest && { threadRest: options.threadRest }),
    ...(options.modelHttp && { modelHttp: options.modelHttp }),
    catervasHome: home,
    store,
    runtimes: { local, ...(dockerInTime && { docker: dockerInTime }) },
    ...(late && { docker }),
    door: () => opensDoor,
    ...(portBase !== undefined && { portBase }),
    host: { env: process.env, home: options.hostHome ?? os.homedir() },
    library,
    vault,
    github,
    cloneUrl: options.github?.cloneUrl ?? "https://github.com",
    credentialHelper,
    containerBaseUrl: () => containerBaseUrl,
    baseUrl,
    loadTimeoutMs: options.loadTimeoutMs,
    jobs: options.jobs,
    notices: options.notices,
    limits: options.sockets?.limits,
    usage: options.sockets?.usage,
  });
  if (!(await manager.boot(waitMs))) late = true;
  const discord = new DiscordLink(manager, store, vault, options.discord ?? discordSurface);
  const slack = new SlackLinks(manager, vault, options.slack ?? slackSurface());
  const bootChats = () => {
    discord.boot();
    slack.boot();
  };
  if (!late) bootChats();
  const outsideChat = new OutsideChat(manager, { get: (key) => store.hostSetting(key), set: (key, value) => store.setHostSetting(key, value) });

  // The first-use checklist hears every reply, because a conversation is not always open in a browser.
  const firstUse = new FirstUse(vault);
  manager.on("event", (agentId, stored) => firstUse.observe(agentId, stored));

  const token = loadOrCreateToken(paths.auth);
  const webDir =
    setting("WEB_DIR") ?? fileURLToPath(new URL("../../web/dist", import.meta.url));
  // Whether a newer release of Catervas exists, asked of GitHub at most once a day and only told to the person.
  const updates = new UpdateCheck({ home, ...options.updates });
  let phones: Phones;
  const backups = new Backups(home, vault.key);
  const storage = new Storage(home, {
    oldConversations: (before) => manager.oldConversations(before),
    conversationBytes: () => manager.conversationBytes(),
    deleteConversation: (conversation) => manager.deleteOldConversation(conversation),
    giveBackRoom: async () => {
      const free = await manager.giveBackRoom();
      const later = free > 0 ? compactsAtStart(paths.db) : 0;
      return { later, reused: later > 0 ? 0 : free };
    },
    backingUp: () => backups.state().phase === "running",
  });
  // How many tokens each thread draws. A thread is read again when a reply told its cost, which Claude Code does at its end.
  const usage = new Usage(home, store, {
    agents: () => store.listAgents().map(({ spec }) => ({ id: spec.id, name: spec.name, programId: spec.harness.id, program: getAdapter(spec.harness.id)?.displayName ?? spec.harness.id })),
    sessions: (agentId) => manager.usageSessions(agentId),
    settled: (agentId, sessionId) => manager.threadSettled(agentId, sessionId),
  });
  manager.on("event", (agentId, stored) => {
    if (stored.event.type !== "cost.total" || stored.sessionId === null) return;
    const session = store.getSession(agentId, stored.sessionId);
    if (session) usage.replyEnded(agentId, session.harnessSessionId);
  });
  const { app, answer, routes } = await buildApi({
    backups,
    storage,
    usage,
    manager,
    updates,
    library,
    github,
    discord,
    slack,
    outsideChat,
    voice: new Voice(vault),
    firstUse,
    token,
    settled: async (agentId) => {
      if (!late || begun) return;
      // An agent with no job going on takes a message as soon as it is reached itself.
      if (agentId !== null && !store.activeRuns().some((run) => run.agentId === agentId) && (await manager.agentReached(agentId))) return;
      await ready;
      if (closed) throw new CatervasError(503, "Catervas stops. Try again when it runs.");
      if (agentId !== null) await manager.agentReached(agentId);
    },
    identity: options.sockets?.identity,
    port: () => port,
    toolchains: () => local.toolchains(),
    webDir: fs.existsSync(path.join(webDir, "index.html")) ? webDir : null,
    ownApps,
    ...(signInRelay && { signInRelay }),
    account,
    phones: () => phones,
    accountReturn: () => `${baseUrl()}/api/account/callback`,
    computerName: () => os.hostname(),
    home,
  });
  const phoneRelay = options.phoneRelay === undefined ? setting("PHONE_RELAY") : options.phoneRelay;
  phones = new Phones({
    browserAccess: {
      store: store.account,
      group: (id) => store.account.ownerOfGroup(id) === DEFAULT_OWNER,
      agent: (id) => {
        const record = store.agents.getAgent(id);
        const group = record?.spec.group?.groupId;
        if (!record || !group || store.account.ownerOfGroup(group) !== DEFAULT_OWNER) return false;
        const place = manager.rights.placeOfAgent(id);
        return place !== null && manager.rights.may(DEFAULT_OWNER, "converse", place);
      },
    },
    vault,
    account,
    relay: phoneRelay === "off" || phoneRelay === null ? null : phoneRelay?.replace(/\/$/, ""),
    computerName: () => os.hostname(),
    version: () => ownInstall()?.version ?? "",
    answer,
    // The number of events of an agent is for the people who may read it, as its events are.
    newestEvent: (agentId) => {
      const place = store.agents.getAgent(agentId) ? manager.rights.placeOfAgent(agentId) : null;
      return place !== null && manager.rights.may(DEFAULT_OWNER, "converse", place) ? manager.lastEventNumber(agentId) : null;
    },
    own: () => ({ url: baseUrl(), token }),
    ...(options.phoneTimes && { times: options.phoneTimes, againMs: options.phoneTimes.pingMs, freshMs: options.phoneTimes.freshMs }),
  });
  await app.listen({ port, host: "127.0.0.1" });
  port = (app.server.address() as AddressInfo).port;

  // A second door for agents in containers. It is opened on the address
  // containers can reach this machine at, and lets through only what an agent
  // may ask for: Catervas's own tools and its git sign-in, each guarded by the
  // agent's own secret. The dashboard and its data are not served there.
  let door: http.Server | null = null;
  opensDoor = docker.then(async (found) => {
    if (!found || closed) return;
    const gateway = await DockerRuntime.gateway();
    const opened = gateway
      ? await new Promise<http.Server | null>((resolve) => {
          const server = http.createServer((request, response) => {
            const route = request.url ?? "";
            if (route.startsWith("/mcp/") || route.startsWith("/agent/")) {
              app.routing(request, response);
            } else {
              response.writeHead(404).end();
            }
          });
          server.once("error", () => resolve(null));
          server.listen(0, gateway, () => resolve(server));
        })
      : null;
    if (closed) return void opened?.close();
    if (opened) {
      door = opened;
      containerBaseUrl = `http://host.docker.internal:${(opened.address() as AddressInfo).port}`;
    } else {
      // Where Docker runs in its own virtual machine, that name leads to this
      // machine's own address, and so to the daemon directly.
      containerBaseUrl = `http://host.docker.internal:${port}`;
    }
  });
  if (!late) await opensDoor;

  let activeLimitCheck: Promise<void> | null = null;
  let limitTimer: NodeJS.Timeout | undefined;
  let provenTimer: NodeJS.Timeout | undefined;
  const proven = () => {
    if (version !== null) confirmUpdate(home, version);
  };
  /** What Catervas does by itself, which looks at what the agents do. So it begins when all of them are reached. */
  const begin = async () => {
    if (late) {
      await manager.agentsReached();
      // Agents in containers are given the address of the door.
      if (store.listAgents().some(({ spec }) => spec.runtime.type === "docker")) await opensDoor;
      if (closed) return;
      manager.startAgents();
      bootChats();
    }
    // Jobs begin only now that agents can reach the daemon to report their steps.
    manager.jobs.boot();
    const checkLimits = () => {
      activeLimitCheck ??= manager.tickLimitResumes().catch(error => console.error("Could not check threads after a model limit:", error)).finally(() => { activeLimitCheck = null; });
    };
    limitTimer = setInterval(checkLimits, 30_000).unref();
    checkLimits();
    // Workspace exports on a schedule: Catervas looks once a minute for one whose time has come.
    manager.exports.start(options.exportCheckMs);
    // Jobs that wake for pull request comments: Catervas asks GitHub once a minute for new comments.
    manager.workspaces.pullRequestComments.start(options.pullRequestCheckMs);
    // Code requests of threads: Catervas asks GitHub every two minutes for their pull requests, and settles merged ones.
    manager.threadPullRequests.start(options.threadPullRequestCheckMs);
    // Conversations unused for 30 days keep only the start and the end of each long tool output, looked at once a day.
    if (options.historyTrim !== false) manager.historyTrim.start();
    // Notices that were waiting when Catervas went down are handed over now.
    manager.notices.boot();
    // Threads that nobody uses give their memory back, and more of them when it is short.
    manager.threadRest.start();
    provenTimer = setTimeout(proven, options.provenMs ?? PROVEN_MS).unref();
    begun = true;
  };
  const ready = begin();
  // Whoever started Catervas hears of a failure.
  ready.catch(() => undefined);
  if (!late) await ready;
  updates.start();
  phones.start();
  // A start at sign-in that names a folder or a Node.js that is gone is written again for this one.
  try {
    new Autostart({ home, port }).follow();
  } catch (error) {
    console.error(`Could not renew the start with this computer: ${(error as Error).message}`);
  }
  // The desktop app opens on the start page, so the helper of the first agent is fetched while the person reads it.
  if (setting("DESKTOP") === "1") void manager.fetchHelpers();

  const install = ownInstall();
  const boot = bootId();
  const info: DaemonInfo = { pid: process.pid, port, startedAt: Date.now(), ...(install && { version: install.version, kind: install.kind }), ...(boot && { boot }), ...(code && { code }) };
  fs.writeFileSync(paths.info, JSON.stringify(info));

  return {
    ready,
    port,
    url: `http://127.0.0.1:${port}`,
    token,
    manager,
    answer,
    routes,
    async close() {
      if (closed) return;
      closed = true;
      // A version that is told to stop, and does, worked until then.
      clearTimeout(provenTimer);
      if (begun) proven();
      clearInterval(limitTimer);
      await activeLimitCheck;
      updates.stop();
      phones.close();
      await backups.close();
      await storage.close();
      await usage.close();
      // Closing stops new connections at once, then waits for open requests to end.
      // Those still open after the grace period are cut, so that closing always ends.
      const cut = setTimeout(() => {
        app.server.closeAllConnections();
        door?.closeAllConnections();
      }, CLOSE_GRACE_MS);
      try {
        await app.close();
      } finally {
        clearTimeout(cut);
      }
      await discord.close();
      await slack.closeAll();
      door?.close();
      door?.closeAllConnections();
      manager.shutdown();
      store.close();
      fs.rmSync(paths.info, { force: true });
    },
  };
}

export { unlockExport, type ExportManifest } from "./workspace-export.js";
