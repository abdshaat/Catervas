import { pullsOf } from "./remote.js";
import type { ProjectRepository } from "./project-repository.js";
import { MODEL_CHECK, modelPause } from "./thread-model.js";
import {
  agentPaths,
  workspaceColourOf,
  type AgentActivity,
  type HarnessOption,
} from "@catervas/core";
import { getAdapter, retiredProgram, retiredProgramWords } from "@catervas/adapters";
import type { GitHub } from "./github.js";
import type { AgentUses, AgentView, GroupView, Live, OpenChatQuestion, PendingPermission, SessionPullRequest, SessionView } from "./manager-shared.js";
import type { WorkspaceManager } from "./manager-workspaces.js";
import type { AgentRecord, SessionRecord, Store } from "./store.js";
import type { Making } from "./store-agent.js";
import type { WaitingMessageView } from "./waiting-messages.js";

/** What the views read from the rest of the manager. */
/** Claude Code's Auto mode asks a second model of Anthropic about each action, which another address does not answer. */
const OWN_ADDRESS_WARNING = "This agent uses a model address of its own. The mode needs the service of Anthropic, so it possibly does not work here.";

export interface ViewsHost {
  /** What each running agent is doing now, by agent. */
  readonly live: ReadonlyMap<string, Live>;
  liveState(agentId: string): Live;
  /** Everything an agent can use: its own and its workspace's. */
  uses(spec: AgentRecord["spec"]): AgentUses;
  /** The folders in an agent's project folder that are git repositories. */
  repositories(agentId: string): string[];
  /** What the chat says about the repository of an agent whose project folder is empty. */
  projectRepository(agentId: string): ProjectRepository | undefined;
  /** The questions a job's run is waiting on a person for. */
  jobQuestions(agentId: string): PendingPermission[];
  /** The questions an agent asked inside its chats that wait for the person. */
  chatQuestions(agentId: string): OpenChatQuestion[];
  /** A pull request of an agent, with a mark when Catervas cannot learn what became of it. */
  seenPull(agentId: string, pull: SessionPullRequest): SessionPullRequest;
  /** What people wrote while the agent worked, which goes when it is free. */
  waitingMessages(agentId: string): WaitingMessageView[];
  readonly workspaces: WorkspaceManager;
  /** Whether the agent has the tab Claude Connectors. */
  offersClaudeConnectors(spec: AgentRecord["spec"]): boolean;
  /** Whether the agent has the tab ChatGPT Connectors. */
  offersChatGptConnectors(spec: AgentRecord["spec"]): boolean;
  /** Whether a change waits for the agent's next start. `idle` says that nothing goes on in it. */
  restartWaiting(record: AgentRecord, idle: boolean): { itself: boolean } | undefined;
  /** Whether the agent's own settings send its program to a model address of their own. */
  usesOwnAddress(spec: AgentRecord["spec"]): boolean;
}

export interface ManagerViewsOptions {
  store: Store;
  catervasHome: string;
  github: GitHub;
  host: ViewsHost;
}

/**
 * What serves web calls: an agent, a conversation and a workspace as the dashboard is sent them,
 * made from what the agent and workspace parts keep. It changes nothing.
 */
export class ManagerViews {
  private readonly store: Store;
  private readonly catervasHome: string;
  private readonly github: GitHub;
  private readonly host: ViewsHost;

  constructor(options: ManagerViewsOptions) {
    this.store = options.store;
    this.catervasHome = options.catervasHome;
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
    const permissions = running && live ? [...live.permissions.values()] : this.host.jobQuestions(record.spec.id);
    const writing = running && live !== undefined && live.busy.size > 0;
    const waits = running && live !== undefined && waitingSessions(live, Date.now()).length > 0;
    const activity: AgentActivity = permissions.length > 0 ? "awaiting-approval" : writing || waits ? "busy" : "idle";
    const { spec } = record;
    const used = this.host.uses(spec);
    const left = retiredProgram(spec.harness.id);
    const projectRepository = this.host.projectRepository(spec.id);
    const restartWaiting = this.host.restartWaiting(record, activity === "idle");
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
      ...(spec.makesAgents === true && { makesAgents: true as const }),
      ...(spec.made && { made: { by: spec.made.by, at: spec.made.at, purpose: spec.made.purpose } }),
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
      ...(projectRepository && { projectRepository }),
      workspacePath: agentPaths(spec.id, this.catervasHome).workspace,
      prTemplate: spec.prTemplate,
      setup: running && live ? live.signInMethods.filter((method) => method.terminal) : [],
      // What is shown as chosen is the agent's own choice where it made one. A thread shows its own.
      options: record.options.map((option) => {
        const chosen = spec.settings[option.id];
        const marked = this.marked(spec, option);
        return typeof chosen === "string" && option.choices.some((c) => c.value === chosen)
          ? { ...marked, value: chosen }
          : marked;
      }),
      // A stopped agent offers the last list too: a message wakes it, and a command is a message.
      commands: running ? this.host.liveState(spec.id).commands : this.store.lastCommands(spec.id),
      canSteer: running && this.host.live.get(spec.id)?.canSteer === true,
      state: record.state,
      ...(restartWaiting && { restartWaiting }),
      activity,
      waitingForResult: activity === "busy" && !writing,
      error: record.error,
      pendingPermissions: permissions,
      chatQuestions: this.host.chatQuestions(record.spec.id),
      waitingMessages: this.host.waitingMessages(record.spec.id),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  /** A mode's choices with what the person has to know before they pick one. */
  private marked(spec: AgentRecord["spec"], option: HarnessOption): HarnessOption {
    const askMode = getAdapter(spec.harness.id)?.askMode;
    if (askMode?.option !== option.id) return option;
    const own = option.choices.some((choice) => choice.value === "auto") && this.host.usesOwnAddress(spec);
    return {
      ...option,
      choices: option.choices.map((choice) => ({
        ...choice,
        ...(askMode.neverAsks?.includes(choice.value) && { neverAsks: true }),
        ...(own && choice.value === "auto" && { warning: OWN_ADDRESS_WARNING }),
      })),
    };
  }

  sessionView(
    record: AgentRecord,
    session: SessionRecord,
    fromRun: { runId: string; name: string } | null = this.store.runSession(record.spec.id, session.id),
    fromCatervas: Set<string> = record.spec.group ? this.store.teamConversations(record.spec.id) : new Set(),
    choices: Record<string, string> = this.store.sessionChoices(record.spec.id, session.id),
    making: Making | undefined = this.store.makings(record.spec.id).get(session.id),
  ): SessionView {
    const running = record.state === "running";
    // A thread at rest opens again by itself at its next message, so it shows as open (thread-rest.ts).
    const current = session.epoch === record.epoch || session.epoch === -record.epoch;
    const live = this.host.live.get(record.spec.id);
    const writing = running && live?.busy.has(session.id) === true;
    const waits = running && current && live !== undefined && waitsOnResult(live, session.id, Date.now());
    const working = writing || waits;
    const asked = writing && [...live!.permissions.values()].some((permission) => permission.sessionId === session.id);
    const pullRequests = pullsOf(session.remote).map(({ url, number, state }) => this.host.seenPull(record.spec.id, { url, number, state }));
    const reported = running && current ? live?.threadOptions.get(session.id) : undefined;
    const threadOptions = reported && reported.length > 0 ? reported : undefined;
    const model = (threadOptions ?? record.options).find(option => option.category === "model" || option.id === "model");
    const pause = modelPause(choices, model);
    const { [MODEL_CHECK]: _check, ...visible } = choices;
    return {
      status: asked ? "waiting" : working ? "working" : session.title !== null ? "done" : null,
      waitingForResult: waits && !writing,
      pushed: session.remote?.pushed === true,
      pullRequest: pullRequests.at(-1) ?? null,
      ...(pullRequests.length > 1 && { pullRequests }),
      ...(session.remote?.branch && { branch: { name: session.remote.branch.name, url: session.remote.branch.url } }),
      id: session.id,
      title: session.title,
      live: running && current,
      resumable: running && !current && this.host.live.get(record.spec.id)?.canResume === true,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt ?? session.createdAt,
      job: fromRun,
      fromCatervas: fromCatervas.has(session.id),
      // Noted before the message is sent, so a message that was refused left a note and no conversation.
      ...(making && this.store.hasUserMessage(record.spec.id, session.id) && { making: making.kind }),
      ...(Object.keys(visible).length > 0 && { choices: visible }),
      ...(pause && { modelPause: pause }),
      ...(threadOptions && { options: threadOptions.map((option) => this.marked(record.spec, option)) }),
    };
  }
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
