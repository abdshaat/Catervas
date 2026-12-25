import { SEARCH_CONSOLE, VISIBILITY_SIGN_IN } from "./search-console.js";
import { WorkspaceExports } from "./workspace-exports.js";
import { DesignSystem } from "./design-system.js";
import { exportSourceOf, type ExportSource, type ExportThread } from "./workspace-export.js";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_OWNER,
  NO_GOAL,
  nextWorkspaceColour,
  workspaceColourOf,
  daemonPaths,
  type AgentEvent,
  type AgentSpec,
  type ConnectRepositoriesInput,
  type CreateGroupInput,
  type GroupSpec,
  type ReorderGroupsInput,
  type UpdateGroupInput,
  describeWorkflow,
  type TableBook,
} from "@catervas/core";
import { CatervasError } from "./errors.js";
import { DiskFileBytes, WorkspaceFiles } from "./files.js";
import type { Sockets } from "./sockets.js";
import type { GitHub, RepositoryCheck } from "./github.js";
import { WorkspaceItems } from "./items.js";
import { LoopBook } from "./loop-book.js";
import { JobBook, type JobAccessNeed, type JobOwner, type JobShelf } from "./job-book.js";
import { JobRunner, type CodeResult, type RunThreadWords, type SessionChoices } from "./job-runs.js";
import type { ManagerOptions } from "./manager.js";
import type { GroupView, Holder, RepositoryConnection, WorkspaceRepositories } from "./manager-shared.js";
import type { ManagerViews } from "./manager-views.js";
import { newId } from "./names.js";
import type { ConnectorSignIn, SignInTarget } from "./oauth.js";
import type { AgentRecord, Store } from "./store.js";
import { Notices, chatAgentOf } from "./notices.js";
import { PullRequestCommentWatch } from "./pr-comment-watch.js";
import type { Secrets } from "./vault.js";

/**
 * What a workspace asks of its agents: to start, stop and restart, to begin a conversation, to be sent a message
 * and to say whether they are busy or waiting for a person. Workspace data and its timers live with the workspace
 * and reach an agent only through these, which in the cloud are calls from the workspace's object to the agent's.
 */
export interface WorkspaceAgents {
  /** Every thread of a workspace's agents with its requests, for its export (threads, 19 December 2026). */
  threadsOf?(groupId: string): ExportThread[];
  /** A run's conversation opened or ended, for its one request (job-runs.ts runThread). */
  runThread?(agentId: string, sessionId: string, name: string, moment: "opened" | "done" | "stopped", words?: RunThreadWords): void;
  /** Open a new thread with an agent and send it the first message, starting a stopped agent first; gives the thread's id. */
  startThread?(agentId: string, title: string, text: string): Promise<string>;
  start(agentId: string): Promise<unknown>;
  stop(agentId: string): Promise<unknown>;
  restart(agentId: string): Promise<unknown>;
  /** Resolves once nothing is being done to the agent's lifecycle, such as a start or a stop. */
  settled(agentId: string): Promise<void>;
  /** Whether the agent is being restarted to bring in a new connection. */
  connecting(agentId: string): boolean;
  /** The conversations the agent is replying in right now, none when it is not running. */
  busy(agentId: string): string[];
  /** The conversations that still wait on a result after the reply ended, none when the agent is not running. */
  waiting(agentId: string): string[];
  /** Whether the running agent is waiting for a person to answer one of its questions. */
  asking(agentId: string): boolean;
  /** Whether this question of the agent's is still waiting for an answer. */
  hasQuestion(agentId: string, id: string): boolean;
  newSession(agentId: string, choices?: SessionChoices): Promise<{ id: string }>;
  /** The models the agent's program offers, as its last conversation said, or null while none has said. */
  modelChoices?(agentId: string): { value: string; label: string }[] | null;
  /** The connectors and skills on the shelf, which a job can be given; left out where there is no shelf. */
  jobShelf?(): JobShelf;
  jobMissingKeys?(jobId: string, name: string): string[];
  /** The categories of connectors a job's runs asked about that are still at Ask for the agent that runs it. */
  jobAccessNeeds?(jobId: string, runnerId: string): JobAccessNeed[];
  lendJobSkills?(agentId: string, runId: string, names: string[]): { name: string; path: string; description: string }[];
  takeBackJobSkills?(agentId: string, runId: string): void;
  /** Run a job's Run code step in the agent's own environment, with no conversation; left out where code cannot run yet. */
  runJobCode?(agentId: string, code: string, options: { timeoutMs: number; outputLimit: number; signal: AbortSignal }): Promise<CodeResult>;
  /** Forget every key a deleted job held for its connectors. */
  forgetJobKeys?(jobId: string): void;
  prompt(agentId: string, sessionId: string, text: string): Promise<void>;
  /**
   * Hand the agent notices from Catervas, named by their numbers, as one message in a conversation. The agent
   * keeps the numbers it accepted and ignores a hand-over of only numbers it has accepted before, so that
   * handing the same notices over twice is safe.
   */
  promptNotices(agentId: string, sessionId: string, text: string, messageIds: number[]): Promise<"accepted" | "repeat">;
  /** Of these notices, the ones the agent has already accepted, each with the conversation it went into. */
  acceptedNotices(agentId: string, messageIds: number[]): Map<number, string>;
  endTurn(agentId: string, sessionId: string): Promise<void>;
  /** Add an event to one of the agent's conversations. */
  append(agentId: string, sessionId: string | null, event: AgentEvent): void;
  resolvePermission(agentId: string, id: string, optionId: string): Promise<void>;
  /** Tell the dashboard that the agent changed. */
  changed(agentId: string): void;
  /** The effort levels the agent's harness offers for a job's run, or null when it offers none. */
  effortLevels(agentId: string): { value: string; label: string }[] | null;
}

/** What the workspace part needs from the rest of the manager, besides its agents. */
export interface WorkspaceHost {
  emit(event: "groups", views: GroupView[]): unknown;
  emit(event: "notices", groupId: string): unknown;
  /** The agent with this id, refusing one that does not exist. */
  record(agentId: string): AgentRecord;
  /** Write an agent's git name and sign-in again, after its workspace's GitHub account changed. */
  writeGitIdentity(spec: AgentSpec): void;
  attachConnectorTo(holder: Holder, connectorId: string, secrets: Record<string, string>): Promise<void>;
  detachConnectorFrom(holder: Holder, name: string): void;
  setConnectorKeysOf(holder: Holder, name: string, secrets: Record<string, string>): Promise<void>;
  attachSkillTo(holder: Holder, name: string): void;
  detachSkillFrom(holder: Holder, name: string): void;
  signInConnectorOf(holder: Holder, name: string): SignInTarget;
  /** What web calls are sent. */
  readonly views: ManagerViews;
  changed(agentId: string): void;
}

export interface WorkspaceManagerOptions {
  store: Store;
  catervasHome: string;
  vault: Secrets;
  signIn: ConnectorSignIn;
  github: GitHub;
  host: WorkspaceHost;
  agents: WorkspaceAgents;
  jobs?: ManagerOptions["jobs"];
  notices?: ManagerOptions["notices"];
  /** Whether a workspace may do something, and what happened that costs money. */
  sockets: Pick<Sockets, "limits" | "usage">;
}

/**
 * What belongs to a workspace rather than to one agent: the workspaces themselves, their pages and files, the
 * board of cards, jobs and their schedules, and the goal. Each agent in no workspace has its own jobs, which are
 * kept here too. In the cloud this is the workspace's own object.
 */
export class WorkspaceManager {
  private readonly store: Store;
  private readonly catervasHome: string;
  private readonly vault: Secrets;
  private readonly signIn: ConnectorSignIn;
  private readonly github: GitHub;
  private readonly host: WorkspaceHost;

  /** Running every job: the schedules and the runs. */
  readonly jobs: JobRunner;
  /** The agents' side, as the manager gave it. */
  private readonly agentsHost: WorkspaceAgents;
  /** Every job, kept on its own: made, read, changed, drawn and deleted here. */
  readonly jobBook: JobBook;
  /** The loops on agents' Loops tabs, run by the same runner as the jobs. */
  readonly loops: LoopBook;
  /** What Catervas tells each workspace's agent: the cards it is given, and the goal the person set. */
  readonly notices: Notices;
  /** The pages and spreadsheets of every workspace. */
  readonly items: WorkspaceItems;
  /** Each workspace's export on a schedule into storage the company owns. */
  readonly exports: WorkspaceExports;
  /** Each workspace's Design System: the look and the voice of its project, under Apps. */
  readonly designSystem: DesignSystem;
  /** Looks once a minute for pull request comments that wake a job (card kcard_716c18fa97). */
  readonly pullRequestComments: PullRequestCommentWatch;
  /** The pictures of every workspace. */
  readonly files: WorkspaceFiles;

  constructor(options: WorkspaceManagerOptions) {
    this.store = options.store;
    this.catervasHome = options.catervasHome;
    this.vault = options.vault;
    this.signIn = options.signIn;
    this.github = options.github;
    this.host = options.host;
    const agents = options.agents;
    this.agentsHost = agents;
    this.saveMissingColours();
    this.files = new WorkspaceFiles(this.store, new DiskFileBytes(daemonPaths(this.catervasHome).files), options.sockets);
    this.items = new WorkspaceItems(this.store);
    // The sidebar lists each workspace's pages and spreadsheets.
    this.items.on("list", () => this.host.emit("groups", this.host.views.groups()));
    this.exports = new WorkspaceExports(this.store, this.vault, (groupId) => this.exportSource(groupId));
    this.exports.noticesChanged = (groupId) => this.host.emit("notices", groupId);
    this.designSystem = new DesignSystem(
      this.store,
      agents.startThread ? (agentId, title, text) => agents.startThread!(agentId, title, text) : null,
      (groupId) => {
        const agent = chatAgentOf(this.members(groupId));
        return agent ? { id: agent.id, name: agent.name } : null;
      },
      this.items,
    );
    this.jobs = new JobRunner(
      this.store,
      {
        agent: (agentId) => this.store.getAgent(agentId),
        members: (groupId) => this.members(groupId).map((member) => member.id),
        efforts: (agentId) => agents.effortLevels(agentId),
        start: (agentId) => agents.start(agentId),
        stop: (agentId) => agents.stop(agentId),
        restart: (agentId) => agents.restart(agentId),
        hasJobsTool: (agentId) => {
          const record = this.store.getAgent(agentId);
          return record !== null && record.jobsEpoch === record.epoch;
        },
        settled: (agentId) => agents.settled(agentId),
        unsettled: (agentId) =>
          agents.connecting(agentId) ||
          this.store.interruptedTurns(agentId, "catervas").some((turn) => !this.jobs.owns(agentId, turn.sessionId)),
        restarting: (agentId, sessionId) =>
          this.store.interruptedTurns(agentId, "catervas").some((turn) => turn.sessionId === sessionId),
        busy: (agentId) => agents.busy(agentId),
        newSession: (agentId, choices) => agents.newSession(agentId, choices),
        ...(agents.lendJobSkills && { lendSkills: (agentId: string, runId: string, names: string[]) => agents.lendJobSkills!(agentId, runId, names) }),
        ...(agents.takeBackJobSkills && { takeBackSkills: (agentId: string, runId: string) => agents.takeBackJobSkills!(agentId, runId) }),
        ...(agents.runJobCode && {
          runCode: (agentId: string, code: string, options: { timeoutMs: number; outputLimit: number; signal: AbortSignal }) => agents.runJobCode!(agentId, code, options),
        }),
        titleSession: (agentId, sessionId, title) => {
          this.store.setSessionTitle(agentId, sessionId, title);
          agents.changed(agentId);
        },
        ...(agents.runThread && { runThread: (agentId: string, sessionId: string, name: string, moment: "opened" | "done" | "stopped", words?: RunThreadWords) => agents.runThread!(agentId, sessionId, name, moment, words) }),
        prompt: (agentId, sessionId, text) => agents.prompt(agentId, sessionId, text),
        endTurn: (agentId, sessionId) => agents.endTurn(agentId, sessionId),
        say: (agentId, sessionId, message) => agents.append(agentId, sessionId, { type: "error", message }),
        ask: (agentId, sessionId, id, question, options) =>
          agents.append(agentId, sessionId, { type: "permission.request", id, tool: question, toolKind: "other", options }),
        asking: (agentId, id) => agents.hasQuestion(agentId, id),
        closeQuestion: (agentId, sessionId, id, choice) => {
          if (agents.hasQuestion(agentId, id)) agents.append(agentId, sessionId, { type: "permission.resolved", id, choice });
        },
        resolvePermission: (agentId, id, optionId) => agents.resolvePermission(agentId, id, optionId),
        toolName: (agentId, toolCallId) => {
          for (const stored of this.store.recentEventsOfType(agentId, "tool.call", 40)) {
            if (stored.event.type === "tool.call" && stored.event.id === toolCallId) return stored.event.name;
          }
          return null;
        },
      },
      options.jobs,
    );
    // A comment on a pull request of the workspace's repositories, found by asking GitHub once a minute.
    this.pullRequestComments = new PullRequestCommentWatch({
      watches: () => this.jobs.pullRequestWatches(),
      account: (groupId) => {
        const spec = this.store.listGroups().find((group) => group.spec.id === groupId)?.spec;
        if (!spec?.github) return null;
        const account = this.github.accounts().find((each) => each.id === spec.github!.accountId);
        return account ? { accountId: account.id, login: account.login, repositories: spec.repositories ?? null } : null;
      },
      commentsSince: (accountId, repository, since) => this.github.pullRequestCommentsSince(accountId, repository, since),
      deliver: (groupId, comment) => this.jobs.onPullRequestComment(groupId, comment),
    });
    this.jobBook = new JobBook(
      this.store,
      this.jobs,
      {
        members: (groupId) => this.members(groupId).map(({ id, name, jobsOnly }) => ({ id, name, jobsOnly })),
        agentName: (agentId) => this.store.getAgent(agentId)?.spec.name ?? null,
        efforts: (agentId) => agents.effortLevels(agentId),
        ...(agents.modelChoices && { models: (agentId: string) => agents.modelChoices!(agentId) }),
        ...(agents.jobShelf && { shelf: () => agents.jobShelf!() }),
        ...(agents.jobMissingKeys && { missingKeys: (jobId: string, name: string) => agents.jobMissingKeys!(jobId, name) }),
        ...(agents.jobAccessNeeds && { accessNeeds: (jobId: string, runnerId: string) => agents.jobAccessNeeds!(jobId, runnerId) }),
        ...(agents.forgetJobKeys && { forgetKeys: (jobId: string) => agents.forgetJobKeys!(jobId) }),
        runsCode: agents.runJobCode !== undefined,
        pullRequestRepositories: (groupId: string) => {
          const spec = this.store.listGroups().find((group) => group.spec.id === groupId)?.spec;
          return spec?.github ? (spec.repositories ?? null) : null;
        },
      },
      options.jobs?.now,
    );
    this.loops = new LoopBook(
      this.store,
      this.jobs,
      {
        agent: (agentId) => {
          const record = this.store.getAgent(agentId);
          return record ? { name: record.spec.name, groupId: record.spec.group?.groupId ?? null } : null;
        },
        members: (groupId) => this.members(groupId).map((member) => member.id),
        efforts: (agentId) => agents.effortLevels(agentId),
        converse: async (agentId, title, text) => {
          const record = this.store.getAgent(agentId);
          if (record && record.state !== "running") await agents.start(agentId);
          const session = await agents.newSession(agentId);
          this.store.setSessionTitle(agentId, session.id, title);
          agents.changed(agentId);
          await agents.prompt(agentId, session.id, text);
          return session.id;
        },
      },
      options.jobs?.now,
    );
    this.notices = new Notices(
      this.store,
      {
        groups: () => this.store.listGroups().map((group) => group.spec),
        agent: (agentId) => this.store.getAgent(agentId),
        members: (groupId) => this.members(groupId),
        start: (agentId) => agents.start(agentId),
        settled: (agentId) => agents.settled(agentId),
        unsettled: (agentId) => agents.connecting(agentId) || this.store.interruptedTurns(agentId, "catervas").length > 0,
        busy: (agentId) => agents.busy(agentId),
        usable: (agentId, sessionId) => this.store.getSession(agentId, sessionId) !== null && !this.jobs.owns(agentId, sessionId),
        newSession: (agentId) => agents.newSession(agentId),
        titleSession: (agentId, sessionId, title) => {
          this.store.setSessionTitle(agentId, sessionId, title);
          agents.changed(agentId);
        },
        prompt: (agentId, sessionId, text, messageIds) => agents.promptNotices(agentId, sessionId, text, messageIds),
        accepted: (agentId, messageIds) => agents.acceptedNotices(agentId, messageIds),
      },
      options.notices,
    );
  }

  // ---- groups ------------------------------------------------------------------
  //
  // A group is one set of connections that several agents can use: one GitHub
  // account, one set of connectors with their keys and browser sign-ins, and
  // one set of skills. An agent in a group has these in addition to its own,
  // which stay private to it. Where the agent has its own GitHub account, or
  // its own connector or skill of the same name, its own is the one it uses.
  // Everything else about the agent is its own alone: its home folder, its
  // workspace, its conversations, its harness, and whatever the harness keeps
  // in that home folder, such as scheduled tasks and workflows.
  //
  // An agent is put in a group at the moment it is made, and at no other time.
  // It then stays in that group, or in none, until it is deleted.

  /**
   * Give each workspace made before colours existed a colour of its own, once, in the order the workspaces were made,
   * so that they differ as far as eight colours allow and keep the colour from then on.
   */
  private saveMissingColours(): void {
    const groups = [...this.store.listGroups()].sort((a, b) => a.createdAt - b.createdAt);
    const taken = groups.flatMap((group) => (group.spec.colour ? [group.spec.colour] : []));
    for (const group of groups) {
      if (group.spec.colour) continue;
      const colour = nextWorkspaceColour(taken);
      taken.push(colour);
      this.store.saveGroup({ ...group.spec, colour });
    }
  }

  createGroup(input: CreateGroupInput, ownerId: string = DEFAULT_OWNER): GroupView {
    if (this.store.listGroups().some((group) => group.spec.name === input.name)) {
      throw new CatervasError(409, `A workspace named "${input.name}" already exists.`);
    }
    const spec: GroupSpec = {
      id: newId("grp"),
      // Whoever makes it is its first Owner.
      ownerId,
      name: input.name,
      logo: null,
      // The colour the person chose, or else the one the fewest other workspaces have, so that two only share one
      // once all eight are in use.
      colour: input.colour ?? nextWorkspaceColour(this.store.listGroups().map((group) => workspaceColourOf(group.spec))),
      connectors: [],
      skills: [],
      github: null,
      repositories: null,
      goal: NO_GOAL,
      access: {},
      // A first agent with no program chosen is owed until it is made.
      firstAgent: input.firstAgent && input.agentHarness === undefined ? "pending" : "no",
    };
    this.store.saveGroup(spec);
    return this.groupChanged(spec.id);
  }

  /**
   * Put the workspaces in a new order, as the owner dragged them in the
   * sidebar. The list must name every workspace once, so that an order sent
   * by a tab that has not yet heard of a new or deleted workspace is refused
   * rather than half applied.
   */
  reorderGroups(input: ReorderGroupsInput): GroupView[] {
    const known = this.store.listGroups().map((group) => group.spec.id);
    const asked = new Set(input.ids);
    if (asked.size !== input.ids.length || asked.size !== known.length || known.some((id) => !asked.has(id))) {
      throw new CatervasError(409, "The workspaces changed while you were moving one. The newest list is shown now.");
    }
    this.store.setGroupOrder(input.ids);
    const groups = this.host.views.groups();
    this.host.emit("groups", groups);
    return groups;
  }

  updateGroup(id: string, input: UpdateGroupInput): GroupView {
    const spec = this.groupSpec(id);
    if (input.name !== undefined && input.name !== spec.name) {
      if (this.store.listGroups().some((other) => other.spec.name === input.name)) {
        throw new CatervasError(409, `A workspace named "${input.name}" already exists.`);
      }
    }
    let goal = spec.goal;
    if (input.goal !== undefined && input.goal.trim() !== goal.text) {
      const text = input.goal.trim();
      goal = { text, setAt: text === "" ? null : Date.now() };
    }
    this.store.saveGroup({
      ...spec,
      goal,
      ...(input.continueOpenRequests !== undefined && { continueOpenRequests: input.continueOpenRequests }),
      ...(input.resumeAfterReset !== undefined && { resumeAfterReset: input.resumeAfterReset }),
      ...(input.name !== undefined && { name: input.name }),
      ...(input.logo !== undefined && { logo: input.logo }),
      ...(input.colour !== undefined && { colour: input.colour }),
      ...(input.githubAccountId !== undefined && {
        github:
          input.githubAccountId === null
            ? null
            : { accountId: this.github.account(input.githubAccountId).id },
      }),
    });
    if (input.githubAccountId !== undefined) {
      for (const member of this.members(id)) this.host.writeGitIdentity(member);
    }
    if (goal !== spec.goal) this.notices.onGoalChanged(id, spec.goal.text, goal.text);
    return this.groupChanged(id);
  }

  // ---- the repositories a workspace's agents work on -------------------------
  //
  // The person can choose which of its GitHub account's repositories the
  // workspace's agents work on. Until they choose, the agents may use every one
  // the account reaches, as before the choice existed. Once they have, Catervas
  // hands git the sign-in only for a chosen repository, copies only those into
  // an agent's folder, and tells the agents which they are. This is Catervas's
  // own check, made each time git asks; GitHub's own limit is the repositories
  // the account, or Catervas's GitHub app, was given there.

  /** The repositories chosen for the workspace, each checked with GitHub just now. */
  async repositories(groupId: string): Promise<WorkspaceRepositories> {
    const spec = this.groupSpec(groupId);
    if (spec.github && spec.repositories === null) {
      const granted = await this.github.grantedRepositories(spec.github.accountId);
      if (granted) {
        const view = await this.repositoriesView(spec, granted.map(repositoryConnection));
        return { ...view, fromInstallation: true };
      }
    }
    const checks = spec.github ? await this.checkRepositories(spec.github.accountId, spec.repositories ?? []) : [];
    return this.repositoriesView(spec, checks);
  }

  /**
   * Choose the repositories the workspace's agents work on. Each new one is checked with GitHub first, and only one
   * that the account can see and push to is connected; the others come back with GitHub's reason, so that one
   * repository that cannot be connected does not stop the rest. A repository already connected stays while it is
   * still in the list, even when GitHub refuses it today, so that it is shown with the reason rather than vanishing.
   * When the agents may use every repository and none of the new ones can be connected, nothing changes: a refused
   * first choice must not take every repository away from them.
   */
  async connectRepositories(groupId: string, input: ConnectRepositoriesInput): Promise<WorkspaceRepositories> {
    const spec = this.groupSpec(groupId);
    if (!spec.github) throw new CatervasError(409, "Connect a GitHub account to this workspace first.");
    if (input.repositories === null) {
      this.store.saveGroup({ ...spec, repositories: null });
      this.groupChanged(groupId);
      return this.repositoriesView({ ...spec, repositories: null }, []);
    }
    const asked = uniqueRepositories(input.repositories);
    const checks = await this.checkRepositories(spec.github.accountId, asked);
    const before = new Set((spec.repositories ?? []).map((name) => name.toLowerCase()));
    const kept = checks
      .filter((check) => check.status === "connected" || before.has(check.fullName.toLowerCase()))
      .map((check) => check.fullName);
    const latest = this.groupSpec(groupId);
    if (latest.repositories === null && asked.length > 0 && kept.length === 0) return this.repositoriesView(latest, checks);
    const repositories = uniqueRepositories(kept);
    this.store.saveGroup({ ...latest, repositories });
    // An agent set up by an older Catervas has a git setup that does not say which repository it asks for, and would be
    // refused for every one, so its setup is written again now.
    if (spec.repositories === null) for (const member of this.members(groupId)) this.host.writeGitIdentity(member);
    this.groupChanged(groupId);
    return this.repositoriesView({ ...latest, repositories }, checks);
  }

  /** Ask GitHub about each repository, a few at a time. */
  private async checkRepositories(accountId: string, names: string[]): Promise<RepositoryConnection[]> {
    const checks: RepositoryConnection[] = [];
    for (let start = 0; start < names.length; start += 8) {
      const batch = await Promise.all(
        names.slice(start, start + 8).map(async (name): Promise<RepositoryConnection> => {
          const check = await this.github.checkRepository(accountId, name);
          return repositoryConnection(check);
        }),
      );
      checks.push(...batch);
    }
    return checks;
  }

  private async repositoriesView(spec: GroupSpec, checks: RepositoryConnection[]): Promise<WorkspaceRepositories> {
    const account = spec.github ? (this.github.accounts().find((each) => each.id === spec.github!.accountId) ?? null) : null;
    return {
      account,
      chosen: spec.repositories !== null,
      connected: spec.repositories,
      repositories: checks,
      appSettingsUrl: account ? await this.github.appSettingsUrl(account.id).catch(() => null) : null,
    };
  }

  // ---- jobs of an agent in no workspace -------------------------------------

  /** Who owns the jobs of an agent in no workspace, refusing an agent in a workspace, whose jobs are its workspace's. */
  ownJobsOwner(agentId: string): JobOwner {
    const { spec } = this.host.record(agentId);
    const group = this.groupOf(spec);
    if (group) throw new CatervasError(409, `${spec.name} is in the workspace ${group.name}, so its jobs are the workspace's.`);
    return { agentId };
  }

  /** Delete a group. Only a group with no agents in it can be deleted. */
  deleteGroup(id: string): void {
    const spec = this.groupSpec(id);
    const members = this.members(id);
    if (members.length > 0) {
      const names = members.map((member) => member.name).join(", ");
      throw new CatervasError(
        409,
        `"${spec.name}" still has ${members.length === 1 ? "an agent" : `${members.length} agents`} in it: ${names}. Delete ${members.length === 1 ? "that agent" : "those agents"} first, and then delete the workspace.`,
      );
    }
    this.vault.removePrefix(`agent/${id}/`);
    fs.rmSync(path.join(this.catervasHome, "groups", path.basename(id)), { recursive: true, force: true });
    // The workspace's pictures are no longer listed once it is gone, so bytes left behind by a fault are never shown.
    this.files.removeGroup(id).catch((error: unknown) => console.error(`The pictures of workspace "${id}" could not be deleted: ${(error as Error).message}`));
    this.store.deleteGroup(id);
    this.host.emit("groups", this.host.views.groups());
  }

  async attachGroupConnector(id: string, connectorId: string, secrets: Record<string, string>): Promise<GroupView> {
    await this.host.attachConnectorTo(this.groupHolder(this.groupSpec(id)), connectorId, secrets);
    return this.host.views.group(id);
  }

  detachGroupConnector(id: string, name: string): GroupView {
    this.host.detachConnectorFrom(this.groupHolder(this.groupSpec(id)), name);
    return this.host.views.group(id);
  }

  async setGroupConnectorKeys(id: string, name: string, secrets: Record<string, string>): Promise<GroupView> {
    await this.host.setConnectorKeysOf(this.groupHolder(this.groupSpec(id)), name, secrets);
    return this.host.views.group(id);
  }

  attachGroupSkill(id: string, name: string): GroupView {
    this.host.attachSkillTo(this.groupHolder(this.groupSpec(id)), name);
    return this.host.views.group(id);
  }

  detachGroupSkill(id: string, name: string): GroupView {
    this.host.detachSkillFrom(this.groupHolder(this.groupSpec(id)), name);
    return this.host.views.group(id);
  }

  /** Begin a browser sign-in that every agent in the group will use. Returns the page to open. */
  async beginGroupSignIn(id: string, name: string): Promise<string> {
    const connector = this.host.signInConnectorOf(this.groupHolder(this.groupSpec(id)), name);
    return this.signIn.begin(id, name, connector);
  }

  /** Refuses with the reason when the workspace no longer has this connector. */
  checkSignInConnector(id: string, name: string): void {
    this.host.signInConnectorOf(this.groupHolder(this.groupSpec(id)), name);
  }

  async groupSignOut(id: string, name: string): Promise<GroupView> {
    this.host.signInConnectorOf(this.groupHolder(this.groupSpec(id)), name);
    await this.signIn.signOut(id, name);
    // The old copy Visibility kept of a Search Console sign-in goes too, so that nothing can copy it back.
    if (name === SEARCH_CONSOLE) this.vault.removePrefix(`agent/${id}/connector/${VISIBILITY_SIGN_IN}/`);
    return this.groupChanged(id);
  }

  groupSpec(id: string): GroupSpec {
    const found = this.store.listGroups().find((group) => group.spec.id === id);
    if (!found) throw new CatervasError(404, "There is no workspace with that id.");
    return found.spec;
  }

  groupSkillsDir(id: string): string {
    return path.join(this.catervasHome, "groups", path.basename(id), "skills");
  }

  /** The agents in a group. */
  members(groupId: string): AgentSpec[] {
    return this.store
      .listAgents()
      .map((record) => record.spec)
      .filter((spec) => spec.group?.groupId === groupId);
  }

  /** Tell the dashboard that a group changed, and with it every agent in the group. */
  groupChanged(id: string): GroupView {
    for (const member of this.members(id)) this.host.changed(member.id);
    this.host.emit("groups", this.host.views.groups());
    return this.host.views.group(id);
  }

  private groupHolder(spec: GroupSpec): Holder {
    return {
      id: spec.id,
      name: spec.name,
      connectors: spec.connectors,
      skills: spec.skills,
      github: spec.github,
      skillsDir: this.groupSkillsDir(spec.id),
      save: (patch) => {
        this.store.saveGroup({ ...this.groupSpec(spec.id), ...patch });
        this.groupChanged(spec.id);
      },
    };
  }

  /** The group an agent is in, if any. */
  groupOf(spec: AgentSpec): GroupSpec | null {
    if (!spec.group) return null;
    return this.store.listGroups().find((each) => each.spec.id === spec.group!.groupId)?.spec ?? null;
  }

  /**
   * What a workspace's export is built from: its content, read as the dashboard reads it (`exportSourceOf`, which the
   * cloud's workspace object uses too). Nothing from the vault is read, so no key, password or sign-in can end up in it.
   */
  exportSource(groupId: string): ExportSource {
    const people = this.store.account.members(groupId).map((member) => ({ name: member.name, email: member.email ?? null, role: member.role }));
    const parts = { store: this.store, items: this.items, threads: (id: string) => this.agentsHost.threadsOf?.(id) ?? [], jobBook: this.jobBook, files: this.files };
    return exportSourceOf(parts, groupId, this.groupSpec(groupId).name, people);
  }

}

/** Each repository once, whatever its capitals, in the order first given. GitHub treats names without regard to case. */
export function uniqueRepositories(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

}

function repositoryConnection(check: RepositoryCheck): RepositoryConnection {
  return check.ok
    ? { fullName: check.fullName, status: "connected", private: check.private }
    : { fullName: check.fullName, status: "failed", reason: check.reason };
}
