import { MODEL_CHECK, modelPause } from "./thread-model.js";
import type { FirstReader, MemberView } from "@catervas/core";
import {
  agentPaths,
  workspaceColourOf,
  type AgentActivity,
  type ConnectorConfig,
} from "@catervas/core";
import { getAdapter, retiredProgram, retiredProgramWords } from "@catervas/adapters";
import type { GitHub } from "./github.js";
import { isGroupId, secretKey, type AgentUses, type AgentView, type ConnectorView, type GroupView, type Live, type OpenChatQuestion, type PendingPermission, type SessionView } from "./manager-shared.js";
import type { WorkspaceManager } from "./manager-workspaces.js";
import type { ConnectorSignIn } from "./oauth.js";
import type { AgentRecord, SessionRecord, Store } from "./store.js";
import type { Secrets } from "./vault.js";

/** What the views read from the rest of the manager. */
export interface ViewsHost {
  /** What each running agent is doing now, by agent. */
  readonly live: ReadonlyMap<string, Live>;
  liveState(agentId: string): Live;
  /** Everything an agent can use: its own connections and its workspace's. */
  uses(spec: AgentRecord["spec"]): AgentUses;
  /** The folders in an agent's project folder that are git repositories. */
  repositories(agentId: string): string[];
  /** The questions a job's run is waiting on a person for. */
  jobQuestions(agentId: string): PendingPermission[];
  /** The questions an agent asked inside its chats that wait for the person. */
  chatQuestions(agentId: string): OpenChatQuestion[];
  readonly workspaces: WorkspaceManager;
  /** The sign-ins of Catervas's own for an agent's harness (null when it has none), one under way and one it has. */
  /** The chat's model list from the workspace's Model center, for an agent that thinks with it. */
  modelPicks(spec: AgentRecord["spec"]): AgentView["modelPicks"];
  /** Whether the agent has the tab Claude Connectors. */
  offersClaudeConnectors(spec: AgentRecord["spec"]): boolean;
  /** Whether the agent has the tab ChatGPT Connectors. */
  offersChatGptConnectors(spec: AgentRecord["spec"]): boolean;
}

export interface ManagerViewsOptions {
  store: Store;
  catervasHome: string;
  vault: Secrets;
  signIn: ConnectorSignIn;
  github: GitHub;
  host: ViewsHost;
}

/**
 * What serves web calls: an agent, a conversation, a connector and a workspace as the dashboard is sent them,
 * made from what the agent and workspace parts keep. It changes nothing.
 */
export class ManagerViews {
  private readonly store: Store;
  private readonly catervasHome: string;
  private readonly vault: Secrets;
  private readonly signIn: ConnectorSignIn;
  private readonly github: GitHub;
  private readonly host: ViewsHost;

  constructor(options: ManagerViewsOptions) {
    this.store = options.store;
    this.catervasHome = options.catervasHome;
    this.vault = options.vault;
    this.signIn = options.signIn;
    this.github = options.github;
    this.host = options.host;
  }

  groups(): GroupView[] {
    const agents = this.store.listAgents();
    return this.store.listGroups().map(({ spec, createdAt }) => ({
      id: spec.id,
      name: spec.name,
      logo: spec.logo,
      continueOpenRequests: spec.continueOpenRequests !== false,
      resumeAfterReset: spec.resumeAfterReset !== false,
      colour: workspaceColourOf(spec),
      connectors: spec.connectors.map((connector) => ({
        ...this.connectorView(spec.id, connector),
        inherited: false,
      })),
      skills: spec.skills,
      github: spec.github
        ? (this.github.accounts().find((account) => account.id === spec.github!.accountId) ?? null)
        : null,
      connectedRepositories: spec.repositories,
      members: agents
        .filter((record) => record.spec.group?.groupId === spec.id)
        .map((record) => record.spec.id),
      // Pages and design systems, each with its kind, its parent and its place, so that one tree can show both.
      items: this.host.workspaces.items.artifacts(spec.id, "", true),
      deletedPages: this.host.workspaces.items.deletedPages(spec.id),
      createdAt,
    }));
  }

  group(id: string): GroupView {
    this.host.workspaces.groupSpec(id);
    return this.groups().find((group) => group.id === id)!;
  }

  view(record: AgentRecord): AgentView {
    const live = this.host.live.get(record.spec.id);
    const running = record.state === "running";
    // A job's question waits for the person whether or not the agent is running.
    const asked = running && live ? [...live.permissions.values()] : this.host.jobQuestions(record.spec.id);
    // A request put first to a person who has since left the workspace goes to its Owners.
    const groupId = record.spec.group?.groupId ?? null;
    const permissions = asked.map((permission) =>
      permission.askFirst?.kind === "person" && groupId !== null && this.store.account.roleIn(groupId, permission.askFirst.personId) === undefined
        ? { ...permission, askFirst: ownersOf(this.store.account.members(groupId)) }
        : permission,
    );
    const writing = running && live !== undefined && live.busy.size > 0;
    const waits = running && live !== undefined && waitingSessions(live, Date.now()).length > 0;
    const activity: AgentActivity = permissions.some((permission) => permission.review !== "drafts") ? "awaiting-approval" : writing || waits ? "busy" : "idle";
    const { spec } = record;
    const used = this.host.uses(spec);
    const modelPicks = this.host.modelPicks(spec);
    const left = retiredProgram(spec.harness.id);
    return {
      id: spec.id,
      name: spec.name,
      group: used.group ? { id: used.group.id, name: used.group.name } : null,
      harness: spec.harness,
      ...(left !== null && { retired: { program: left, why: retiredProgramWords(left) } }),
      runtime: spec.runtime,
      settings: spec.settings,
      toolchains: spec.toolchains,
      approvals: spec.approvals,
      autostart: spec.autostart,
      jobsOnly: spec.jobsOnly === true,
      connectors: used.connectors.map((each) => this.connectorView(each.holderId, each.config)),
      ...(this.host.offersClaudeConnectors(spec) && { claudeConnectors: true as const }),
      ...(this.host.offersChatGptConnectors(spec) && { chatgptConnectors: true as const }),
      skills: spec.skills,
      inheritedSkills: used.skills.filter((skill) => skill.inherited).map((skill) => skill.name),
      ecosystems: spec.ecosystems ?? [],
      github: used.github
        ? (this.github.accounts().find((account) => account.id === used.github!.accountId) ?? null)
        : null,
      githubInherited: used.github?.inherited === true,
      repositories: this.host.repositories(spec.id),
      workspacePath: agentPaths(spec.id, this.catervasHome).workspace,
      prTemplate: spec.prTemplate,
      setup: running && live ? live.signInMethods.filter((method) => method.terminal) : [],
      // What is shown as chosen is the agent's own choice where it made one.
      // What is shown as chosen is the agent's own choice where it made one,
      // unless the harness has since changed it by itself in this run.
      // An agent on the Model center chooses its model from the Model center's list, which holds every model of every
      // key and subscription, so the harness's own model choice, which lists one service's models, is not shown.
      ...(modelPicks && { modelPicks }),
      options: record.options.filter((option) => !getAdapter(spec.harness.id)?.hideOptions?.includes(option.id) && !(modelPicks && (option.category === "model" || option.id === "model"))).map((option) => {
        const byHarness = running ? this.host.live.get(spec.id)?.changedByHarness.get(option.id) : undefined;
        const chosen = byHarness ?? spec.settings[option.id];
        const askMode = getAdapter(spec.harness.id)?.askMode;
        const marked =
          askMode?.option === option.id && askMode.neverAsks
            ? {
                ...option,
                choices: option.choices.map((choice) =>
                  askMode.neverAsks!.includes(choice.value) ? { ...choice, neverAsks: true } : choice,
                ),
              }
            : option;
        return typeof chosen === "string" && option.choices.some((c) => c.value === chosen)
          ? { ...marked, value: chosen }
          : marked;
      }),
      // A stopped agent offers the last list too: a message wakes it, and a command is a message.
      commands: running ? this.host.liveState(spec.id).commands : this.store.lastCommands(spec.id),
      canSteer: running && this.host.live.get(spec.id)?.canSteer === true,
      state: record.state,
      activity,
      waitingForResult: activity === "busy" && !writing,
      error: record.error,
      pendingPermissions: permissions,
      chatQuestions: this.host.chatQuestions(record.spec.id),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  sessionView(
    record: AgentRecord,
    session: SessionRecord,
    fromRuns: Map<string, { runId: string; name: string }> = this.store.runSessions(record.spec.id),
    fromCatervas: Set<string> = record.spec.group ? this.store.teamConversations(record.spec.id) : new Set(),
    choices: Record<string, string> = this.store.sessionChoices(record.spec.id, session.id),
  ): SessionView {
    const running = record.state === "running";
    // A thread at rest opens again by itself at its next message, so it shows as open (thread-rest.ts).
    const current = session.epoch === record.epoch || session.epoch === -record.epoch;
    const live = this.host.live.get(record.spec.id);
    const writing = running && live?.busy.has(session.id) === true;
    const waits = running && current && live !== undefined && waitsOnResult(live, session.id, Date.now());
    const working = writing || waits;
    const asked = writing && [...live!.permissions.values()].some((permission) => permission.sessionId === session.id && permission.review !== "drafts");
    const pullRequest = session.remote?.pullRequest ?? null;
    // Only a thread's model and effort are its own; the program's hidden options stay hidden here too.
    const hidden = getAdapter(record.spec.harness.id)?.hideOptions ?? [];
    const reported = running && current ? live?.threadOptions.get(session.id)?.filter((option) => !hidden.includes(option.id)) : undefined;
    const threadOptions = reported && reported.length > 0 ? reported : undefined;
    const model = (threadOptions ?? record.options).find(option => option.category === "model" || option.id === "model");
    const pause = choices[MODEL_CHECK] || ["claude-code", "codex"].includes(record.spec.harness.id)
      ? modelPause(choices, model) : undefined;
    const { [MODEL_CHECK]: _check, ...visible } = choices;
    return {
      status: asked ? "waiting" : working ? "working" : session.title !== null ? "done" : null,
      waitingForResult: waits && !writing,
      pushed: session.remote?.pushed === true,
      pullRequest: pullRequest && { url: pullRequest.url, number: pullRequest.number, state: pullRequest.state },
      id: session.id,
      title: session.title,
      live: running && current,
      resumable: running && !current && this.host.live.get(record.spec.id)?.canResume === true,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt ?? session.createdAt,
      job: fromRuns.get(session.id) ?? null,
      fromCatervas: fromCatervas.has(session.id),
      ...(Object.keys(visible).length > 0 && { choices: visible }),
      ...(pause && { modelPause: pause }),
      ...(threadOptions && { options: threadOptions }),
    };
  }

  connectorView(holderId: string, connector: ConnectorConfig): ConnectorView {
    return {
      ...connector,
      inherited: isGroupId(holderId),
      signedIn:
        connector.kind === "http" && connector.signIn
          ? this.signIn.isSignedIn(holderId, connector.name)
          : null,
      signInLapsed: connector.kind === "http" && this.signIn.hasLapsed(holderId, connector.name),
      missing: connector.secrets.filter(
        (name) => !this.vault.has(secretKey(holderId, connector.name, name)),
      ),
    };
  }
}

/** A request put first to a workspace's Owners. */
function ownersOf(members: MemberView[]): FirstReader {
  return { kind: "owners", people: members.filter((member) => member.role === "owner").map((member) => ({ personId: member.personId, name: member.name })) };
}

/**
 * Whether a conversation still waits on a result. A time limit that has passed is not waited on any more, even
 * before the harness says so, so that a mark never outlives it.
 */
export function waitsOnResult(live: Pick<Live, "waiting">, sessionId: string, now: number): boolean {
  return (live.waiting.get(sessionId) ?? []).some((item) => item.until === null || item.until + (item.kind === "wakeup" ? 2 * 60_000 : 0) > now);
}

/** The conversations that wait on a result. */
export function waitingSessions(live: Pick<Live, "waiting">, now: number): string[] {
  return [...live.waiting.keys()].filter((sessionId) => waitsOnResult(live, sessionId, now));
}
