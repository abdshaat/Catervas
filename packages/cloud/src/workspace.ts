import { DecisionsRecorder } from "../../daemon/src/knowledge-base.js";
import {
  EMPTY_BOARD,
  type AgentSpec,
  type BoardDoc,
  type BoardScope,
  type CreateBoardInput,
  type EmailWake,
  type GroupSpec,
  type RenameBoardInput,
  type UpdateGroupInput,
  workspaceColourOf,
} from "@catervas/core";
import { EmailJobs, emailWakeProblem } from "../../daemon/src/email-jobs.js";
import { CatervasError } from "../../daemon/src/errors.js";
import { WorkspaceFiles, type FileBytes } from "../../daemon/src/files.js";
import { WorkspaceItems } from "../../daemon/src/items.js";
import { JobBook, type JobAccessNeed, type ModelChoices } from "../../daemon/src/job-book.js";
import { JobRunner, type JobHost, type JobStatus } from "../../daemon/src/job-runs.js";
import { Kanban, type KanbanPerson } from "../../daemon/src/kanban.js";
import { CardMoves } from "../../daemon/src/kanban-moves.js";
import { LoopBook } from "../../daemon/src/loop-book.js";
import type { BoardView, GroupView } from "../../daemon/src/manager-shared.js";
import { newId } from "../../daemon/src/names.js";
import type { Limits, Usage } from "../../daemon/src/sockets.js";
import type { SqlDatabase } from "../../daemon/src/sql.js";
import { Store } from "../../daemon/src/store.js";
import { Notices } from "../../daemon/src/notices.js";
import type { WakeupsFor } from "../../daemon/src/wakeups.js";
import type { AgentsDoor } from "./agents-door.js";
import type { PlaceKind } from "./accounts.js";
import { cloudJobShelf } from "./ecosystems.js";

/** What changed in a workspace, as an open dashboard is sent it: the same messages as the daemon's live stream. */
export type WorkspaceNews =
  | { type: "groups"; groups: GroupView[] }
  | { type: "board"; board: BoardView }
  | { type: "itemChanged"; groupId: string; id: string; revision: number }
  | { type: "kanban"; groupId: string }
  /** What an agent does with a card changed: an open card and the board's marks read it again (card kcard_0ca36d0a96). */
  | { type: "cardWork"; groupId: string; cardId: string }
  /** An agent did something the workspace's record of its agents' actions keeps: an open Activity tab reads it again. */
  | { type: "activity"; groupId: string }
  /** The workspace's Model center changed: an open Settings page reads it again. */
  | { type: "modelCenter"; groupId: string }
  | { type: "goal"; goal: unknown }
  | { type: "jobs"; jobs: JobStatus[] }
  /** An agent of the workspace changed: awake or asleep, busy, or waiting for a person. */
  | { type: "agent"; agent: unknown }
  /** The people of the workspace changed: someone joined, left, was removed or changed role. The dashboard reads them again. */
  | { type: "people"; groupId: string }
  /** The mail of the workspace's own domains changed: new mail, a domain or an alias. The dashboard reads it again. */
  | { type: "email"; groupId: string }
  /** A notice for one person, such as the warning that most of the spending limit is used. */
  | { type: "notice"; notice: { id: string; personId: string; kind: string; text: string; at: number } };

export interface WorkspaceOptions {
  db: SqlDatabase;
  bytes: FileBytes;
  limits: Limits;
  usage: Usage;
  agents: AgentsDoor;
  /** What the job runner asks of the agents that run jobs. */
  jobHost: JobHost;
  wakeups: WakeupsFor;
  /** The people of the workspace, with their names and roles, as the account database last said. */
  people: () => KanbanPerson[];
  /** Send news to every open dashboard of the workspace. */
  tell: (news: WorkspaceNews) => void;
  /** Keep the object running until work the notices or the jobs started has ended. */
  keepAlive?: (work: Promise<unknown>) => void;
  /** Things made that a call can name by their id alone, whose workspace the account database is to keep. */
  made: (places: { id: string; kind: PlaceKind }[]) => void;
  /** The jobs were made, changed, switched or run, so the time of the next wake-up may have changed. */
  jobsChanged?: () => void;
  /**
   * What a job is given for its runs alone: the models its agent's program offers, and the keys the job holds for
   * its connectors, sealed in the workspace's vault. Left out, a job keeps its agent's model and gets no connectors.
   */
  jobExtras?: JobExtrasHost;
  /**
   * The categories at Ask that runs of a job had to ask about and that its agent would still ask about now, for the
   * line under Runs as on the job's screen. The agent's levels are kept in its own object, which reports them.
   */
  accessNeeds?: (jobId: string, runnerId: string) => JobAccessNeed[];
}

/** The workspace object's part in a job's own model and connectors. */
export interface JobExtrasHost {
  models(agentId: string): ModelChoices;
  /** The names of the keys this job holds for one connector. */
  heldKeys(jobId: string, connector: string): string[];
  setKey(jobId: string, connector: string, key: string, value: string): Promise<void>;
  /** Forget every key a deleted job held. */
  forget(jobId: string): void;
}

/**
 * One workspace, as its object keeps it: the workspace part of the store over the object's own database, and
 * over it the daemon's own pages and spreadsheets, board of cards, pictures, whiteboards, notices and goal.
 * There is one workspace in each store, so a call naming a page, a folder or a whiteboard of another workspace
 * finds nothing here.
 */
export class Workspace {
  readonly store: Store;
  readonly items: WorkspaceItems;
  readonly kanban: Kanban;
  /** Moving board cards to and from other workspaces, whose storage is their own (cloud worker.ts runs the steps). */
  readonly cardMoves: CardMoves;
  readonly files: WorkspaceFiles;
  /** What Catervas tells the workspace's agent: the cards it is given, and the goal the person set. */
  readonly notices: Notices;
  /** The workspace's jobs, and the runner that wakes them on their schedule and takes an agent through their steps. */
  readonly jobs: JobRunner;
  readonly jobBook: JobBook;
  /**
   * The jobs that wake for each email sent to an address of the workspace's own domains (card kcard_41b154077c). The
   * workspace object starts its look when an email's notice arrives, and again by its alarm while emails wait.
   */
  readonly emailJobs: EmailJobs;
  /**
   * The loops on its agents' Loops tabs, kept as jobs of the workspace and run by the same runner. The limits every
   * loop has unless it has its own are kept in this object, so they are the workspace's own: the cloud offers no
   * Settings page to change them yet, so a loop has 20 rounds or 2 hours unless it is given limits of its own.
   */
  readonly loops: LoopBook;
  /** Where the bytes of the workspace's pictures are kept. */
  readonly bytes: FileBytes;
  private readonly agents: AgentsDoor;

  constructor(private readonly options: WorkspaceOptions) {
    this.store = new Store(options.db);
    this.agents = options.agents;
    this.bytes = options.bytes;
    this.files = new WorkspaceFiles(this.store, options.bytes, { limits: options.limits, usage: options.usage });
    this.items = new WorkspaceItems(this.store);
    this.notices = new Notices(
      this.store,
      { ...options.agents, groups: () => this.store.listGroups().map((group) => group.spec) },
      { wakeups: options.wakeups, keepAlive: options.keepAlive },
    );
    this.jobs = new JobRunner(this.store, options.jobHost, { wakeups: options.wakeups, keepAlive: options.keepAlive });
    this.jobBook = new JobBook(this.store, this.jobs, {
      members: (groupId) => options.agents.members(groupId).map(({ id, name, jobsOnly }) => ({ id, name, jobsOnly })),
      agentName: (agentId) => options.agents.agent(agentId)?.spec.name ?? null,
      efforts: () => null,
      // A job may wake for each email sent to an address of the own domains; the cloud has no Outlook mailbox.
      emailWakeProblem: (groupId, wake, runnerId) => this.emailWakeProblem(groupId, wake, runnerId),
      ...(options.accessNeeds && { accessNeeds: options.accessNeeds }),
      ...(options.jobExtras && {
        models: (agentId: string) => options.jobExtras!.models(agentId),
        shelf: () => cloudJobShelf(),
        missingKeys: (jobId: string, name: string) => {
          const wanted = cloudJobShelf().connectors.find((each) => each.name === name)?.secrets ?? [];
          const held = new Set(options.jobExtras!.heldKeys(jobId, name));
          return wanted.filter((key) => !held.has(key));
        },
        forgetKeys: (jobId: string) => options.jobExtras!.forget(jobId),
      }),
      boards: (owner) =>
        "groupId" in owner
          ? this.store.listBoards(owner.groupId).map((entry) => ({ scope: { kind: "board" as const, id: entry.id }, boardId: entry.id, name: entry.name }))
          : [],
      doc: (scope) => this.store.getBoard(scope)?.doc ?? EMPTY_BOARD,
      boardsChanged: (boardIds) => {
        for (const id of new Set(boardIds)) {
          try {
            options.tell({ type: "board", board: this.board({ kind: "board", id }) });
          } catch {
            // That whiteboard was deleted in the meantime.
          }
        }
      },
    });
    this.loops = new LoopBook(this.store, this.jobs, {
      agent: (agentId) => {
        const found = options.agents.agent(agentId);
        return found ? { name: found.spec.name, groupId: this.specOrNull()?.id ?? null } : null;
      },
      members: (groupId) => options.agents.members(groupId).map(({ id }) => id),
      efforts: () => null,
      // The agent is sent the person's words in a conversation of its own, and writes the loop with save_loop.
      converse: async (agentId, title, text) => {
        await options.agents.start(agentId);
        const session = await options.agents.newSession(agentId);
        options.agents.titleSession(agentId, session.id, title);
        void Promise.resolve(options.agents.prompt(agentId, session.id, text, [])).catch(() => undefined);
        return session.id;
      },
    });
    this.jobs.on("jobs", (jobs) => {
      options.tell({ type: "jobs", jobs });
      // A run can be stopped by its id alone, so the account database keeps the workspace of each run that is going.
      const spec = this.specOrNull();
      if (spec) {
        options.made([
          ...this.store.listJobs().map((job) => ({ id: job.id, kind: "job" as const })),
          ...jobs.flatMap((job) => (job.run ? [{ id: job.run.id, kind: "run" as const }] : [])),
        ]);
      }
      options.jobsChanged?.();
    });
    this.kanban = new Kanban(
      this.store,
      (groupId) => options.agents.members(groupId).map(({ id, name, jobsOnly }) => ({ id, name, jobsOnly })),
      {
        rulesIn: () => this.spec().kanban,
        tellAboutCard: (groupId, agentId, words, shown, about) => this.notices.tellAboutCard(groupId, agentId, words, shown, about),
        followCard: (agentId, cardId, conversation) => this.notices.followCard(agentId, cardId, conversation),
      },
      () => options.people(),
    );
    // A card that lands in a column starts the jobs that wake for it, as on a person's computer (card kcard_716c18fa97).
    this.kanban.on("landed", (landing) => this.jobs.onCardLanded(landing));
    // An email sent to an address of the own domains starts the jobs that watch it (card kcard_41b154077c).
    this.emailJobs = new EmailJobs(
      this.store,
      {
        outlookConnected: () => false,
        outlookNewest: async () => [],
        domainNewest: (groupId, address) => {
          if (!this.store.mailAliases(groupId).some((alias) => alias.address === address)) return null;
          return this.store
            .domainEmails(groupId, [address], { limit: 50 })
            .map((each) => ({ id: each.id, from: each.fromEmail, subject: each.subject, at: each.receivedAt }));
        },
        problem: (groupId, wake, runnerId) => this.emailWakeProblem(groupId, wake, runnerId),
      },
      this.jobs,
      this.kanban,
    );
    // Each question answered on Waiting on you goes on the workspace's Decisions page, as on a person's own computer.
    this.kanban.onAnswer(new DecisionsRecorder(this.items));
    this.cardMoves = new CardMoves(
      this.store,
      this.kanban,
      this.files,
      (groupId) => options.agents.members(groupId).map(({ id, name, jobsOnly }) => ({ id, name, jobsOnly })),
      () => options.people(),
    );
    // Only which item changed: a dashboard that has it open reads it again (see the daemon's api.ts).
    this.items.on("item", (item: { groupId: string; id: string; revision: number }) =>
      options.tell({ type: "itemChanged", groupId: item.groupId, id: item.id, revision: item.revision }),
    );
    this.items.on("list", () => this.changed());
    // The dashboard reads the pages of the board it shows again; the board itself is not sent, as it can be large.
    this.kanban.on("changed", (groupId: string) => options.tell({ type: "kanban", groupId }));
    this.notices.on("goal", (goal: unknown) => options.tell({ type: "goal", goal }));
  }

  /** The workspace's settings, or null before it is made. */
  specOrNull(): GroupSpec | null {
    return this.store.listGroups()[0]?.spec ?? null;
  }

  /**
   * Keep the keys one of a job's connectors needs, as the daemon's `PUT /api/jobs/:id/connectors/:name/keys` does.
   * They are the job's own, sealed in the workspace's vault and given to its runs alone. An empty value forgets one.
   */
  async setJobKeys(jobId: string, name: string, values: Record<string, string>): Promise<void> {
    const extras = this.options.jobExtras;
    if (!extras) throw new CatervasError(400, "A job in this deployment cannot be given connectors of its own.");
    const found = cloudJobShelf().connectors.find((each) => each.name === name);
    if (!found) throw new CatervasError(404, `There is no connector called "${name}" on the shelf.`);
    for (const [key, value] of Object.entries(values)) {
      if (!found.secrets.includes(key)) {
        throw new CatervasError(400, `${name} has no key called "${key}". Its keys are: ${found.secrets.join(", ") || "none"}.`);
      }
      await extras.setKey(jobId, name, key, value);
    }
  }

  /** The workspace's agents, for the jobs Catervas runs itself, such as context-cleanup (cloud context.ts). */
  members(groupId: string): AgentSpec[] {
    return this.options.agents.members(groupId);
  }

  spec(): GroupSpec {
    const spec = this.specOrNull();
    if (!spec) throw new CatervasError(404, "There is no such workspace.");
    return spec;
  }

  /** The workspace's id, refusing another's. */
  mustBe(groupId: string): string {
    if (this.specOrNull()?.id !== groupId) throw new CatervasError(404, "There is no such workspace.");
    return groupId;
  }

  /** A page or spreadsheet of this workspace, by its id. */
  item(id: string): string {
    const item = this.store.workspaces.getItem(id);
    if (!item || item.groupId !== this.specOrNull()?.id) throw new CatervasError(404, "There is no such page or spreadsheet.");
    return id;
  }

  /** A folder of this workspace, by its id. */
  folder(id: string): string {
    const folder = this.store.workspaces.getFolder(id);
    if (!folder || folder.groupId !== this.specOrNull()?.id) throw new CatervasError(404, "There is no such folder.");
    return id;
  }

  /** Make the workspace in this object, or keep its settings when it is there. */
  setUp(spec: GroupSpec): GroupView {
    const there = this.specOrNull();
    if (there && there.id !== spec.id) throw new Error(`This object already keeps the workspace ${there.id}.`);
    if (!there) this.store.saveGroup(spec);
    return this.view();
  }

  /** Start the notices and the jobs: whatever they were doing when the object was put away, they carry on. */
  boot(): void {
    this.notices.boot();
    this.jobs.boot();
    // No timer in an object: each email's notice and the object's alarm start the look.
    this.emailJobs.start(null);
  }

  close(): void {
    this.notices.close();
    this.jobs.close();
    this.emailJobs.close();
  }

  /** Why a job cannot wake for this mailbox with this agent, or null when it can: only the own domains are watched here. */
  emailWakeProblem(groupId: string, wake: EmailWake, runnerId: string | null): string | null {
    return emailWakeProblem(this.store, groupId, wake, runnerId, {
      outlookConnected: null,
      agentName: (agentId) => this.options.agents.agent(agentId)?.spec.name ?? null,
    });
  }

  /** Change the workspace's name, its logo, its colour, its goal, or the rules of its board. */
  update(groupId: string, input: UpdateGroupInput): GroupView {
    const spec = this.spec();
    if (input.githubAccountId !== undefined) {
      throw new CatervasError(400, "A GitHub account for a workspace is not offered here yet.");
    }
    let goal = spec.goal;
    if (input.goal !== undefined && input.goal.trim() !== goal.text) {
      const text = input.goal.trim();
      goal = { text, setAt: text === "" ? null : Date.now() };
    }
    const kanban = input.kanban === undefined ? spec.kanban : { ...spec.kanban, ...input.kanban };
    this.store.saveGroup({
      ...spec,
      goal,
      kanban,
      ...(input.name !== undefined && { name: input.name }),
      ...(input.logo !== undefined && { logo: input.logo }),
      ...(input.colour !== undefined && { colour: input.colour }),
    });
    if (goal !== spec.goal) this.notices.onGoalChanged(groupId, spec.goal.text, goal.text);
    // The board shows its rules, so an open board is sent again.
    if (kanban !== spec.kanban) this.kanban.refresh(groupId);
    return this.changed();
  }

  /** The workspace as the dashboard lists it. */
  view(): GroupView {
    const spec = this.spec();
    return {
      id: spec.id,
      name: spec.name,
      logo: spec.logo,
      colour: workspaceColourOf(spec),
      connectors: [],
      skills: spec.skills,
      github: null,
      // A workspace here has no GitHub account yet, so it has no repositories chosen either.
      connectedRepositories: null,
      members: this.agents.members(spec.id).map((agent) => agent.id),
      boards: this.store.listBoards(spec.id).map(({ id, name, workflows }) => ({ id, name, workflows })),
      items: this.items.summaries(spec.id),
      folders: this.items.folders(spec.id),
      deletedPages: this.items.deletedPages(spec.id),
      createdAt: this.store.listGroups()[0]!.createdAt,
    };
  }

  /** Tell open dashboards the workspace changed, and the account database what was made in it. */
  changed(): GroupView {
    const view = this.view();
    this.options.made([
      ...this.store.listItems(view.id, true).map((item) => ({ id: item.id, kind: "item" as const })),
      ...this.store.listFolders(view.id).map((folder) => ({ id: folder.id, kind: "folder" as const })),
      ...view.boards.map((board) => ({ id: board.id, kind: "board" as const })),
    ]);
    this.options.tell({ type: "groups", groups: [view] });
    return view;
  }

  // Whiteboards: as the daemon keeps them in manager-workspaces.ts, for a workspace's own boards.

  board(scope: BoardScope): BoardView {
    const entry = this.boardEntry(scope);
    const saved = this.store.getBoard(scope);
    return {
      scope,
      name: this.spec().name,
      title: entry.name,
      groupId: entry.groupId,
      doc: saved?.doc ?? EMPTY_BOARD,
      version: saved?.version ?? 0,
      updatedAt: saved?.updatedAt ?? null,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  }

  saveBoard(scope: BoardScope, doc: BoardDoc, version: number): BoardView {
    this.boardEntry(scope);
    const current = this.store.getBoard(scope)?.version ?? 0;
    if (version !== current) {
      throw new CatervasError(409, "This board was changed in another tab or window, so your last change was not saved. The newest version is shown now.");
    }
    const saved = this.store.saveBoard(scope, this.spec().ownerId, doc);
    for (const boardId of new Set(saved.movedFrom)) {
      try {
        this.options.tell({ type: "board", board: this.board({ kind: "board", id: boardId }) });
      } catch {
        // That whiteboard was deleted in the meantime.
      }
    }
    const view = this.board(scope);
    this.options.tell({ type: "board", board: view });
    return view;
  }

  createBoard(groupId: string, input: CreateBoardInput): BoardView {
    const spec = this.spec();
    const taken = new Set(this.store.listBoards(groupId).map((entry) => entry.name));
    let name = input.name ?? "Whiteboard";
    for (let count = 2; input.name === undefined && taken.has(name); count++) name = `Whiteboard ${count}`;
    const id = newId("brd");
    this.store.createBoard(id, groupId, spec.ownerId, name);
    this.changed();
    return this.board({ kind: "board", id });
  }

  renameBoard(id: string, input: RenameBoardInput): BoardView {
    this.boardEntry({ kind: "board", id });
    this.store.renameBoard(id, input.name);
    this.changed();
    const view = this.board({ kind: "board", id });
    this.options.tell({ type: "board", board: view });
    return view;
  }

  deleteBoard(id: string): void {
    this.boardEntry({ kind: "board", id });
    this.store.deleteBoard(id);
    this.changed();
  }

  private boardEntry(scope: BoardScope) {
    if (scope.kind !== "board") throw new CatervasError(404, "An agent's own whiteboard is not kept by a workspace.");
    const entry = this.store.boardEntry(scope.id);
    if (!entry || entry.groupId !== this.specOrNull()?.id) throw new CatervasError(404, "This whiteboard has been deleted.");
    return entry;
  }
}
