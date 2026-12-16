import { randomBytes } from "node:crypto";
import { FactoryPlan } from "./factory/plan.js";
import type { ActivityKind, ActivityPage, WorkspaceActivity } from "@catervas/core";
import fs from "node:fs";
import {
  BoardDoc,
  FactoryError,
  FactoryRun,
  HealthObservation,
  Incident,
  Repair,
  RepairError,
  Improvement,
  ImprovementError,
  Deployment,
  MaintenancePolicy,
  Workflow,
  type BoardScope,
  type GoalState,
} from "@catervas/core";
import type { SqlDatabase, SqlValue } from "./sql.js";
import type { ExportRecord, ExportSettings } from "./workspace-exports.js";
import type { DesignCommentRow, DesignEntryRow, DesignSectionRow, DesignSystemRow } from "./design-system.js";
import type {
  BoardEntry,
  BoardRecord,
  EmailActivityRecord,
  PendingEmailSendRecord,
  FileRecord,
  FileRow,
  FolderRecord,
  FolderRow,
  ItemRecord,
  ItemRow,
  JobExtras,
  JobLoop,
  LoopTemplateRow,
  JobRow,
  JobRunProgress,
  JobRunRecord,
  JobRunRow,
  JobRunState,
  JobRunTrigger,
  JobSqlRow,
  KanbanAskKind,
  KanbanAskRecord,
  KanbanCardRecord,
  KanbanCardRow,
  EmailJobMailRecord,
  KanbanCardFileRecord,
  KanbanHistoryRecord,
  KanbanPriority,
  KanbanMoveRecord,
  KanbanPackRows,
  KanbanColumnRecord,
  KanbanCommentRecord,
  TeamMessageRecord,
  TeamMessageRow,
  TeamStateRecord,
  TeamTaskRecord,
  TeamTaskRow,
  StoredMessageKind,
  StoredTaskState,
} from "./store.js";

interface EmailJobMailRow {
  job_id: string;
  message_id: string;
  sender: string | null;
  subject: string;
  received_at: number;
  state: string;
  run_id: string | null;
  seen_at: number;
}

function toEmailJobMail(row: EmailJobMailRow): EmailJobMailRecord {
  return {
    jobId: row.job_id,
    messageId: row.message_id,
    from: row.sender,
    subject: row.subject,
    receivedAt: row.received_at,
    state: row.state === "started" || row.state === "skipped" ? row.state : "waiting",
    runId: row.run_id,
    seenAt: row.seen_at,
  };
}

interface WorkspaceExportRow {
  group_id: string;
  settings: string;
  set_by: string | null;
  failures: number;
  last_attempt_at: number | null;
  last_success_at: number | null;
  last_error: string | null;
  last_folder: string | null;
  notice_card: string | null;
  created_at: number;
}

function toWorkspaceExport(row: WorkspaceExportRow): ExportRecord {
  return {
    groupId: row.group_id,
    settings: JSON.parse(row.settings) as ExportSettings,
    setBy: row.set_by,
    failures: row.failures,
    lastAttemptAt: row.last_attempt_at,
    lastSuccessAt: row.last_success_at,
    lastError: row.last_error,
    lastFolder: row.last_folder,
    noticeCard: row.notice_card,
    createdAt: row.created_at,
  };
}

function toKanbanCard(row: KanbanCardRow): KanbanCardRecord {
  let labels: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.labels);
    if (Array.isArray(parsed)) labels = parsed.filter((label): label is string => typeof label === "string");
  } catch {
    // A label list that cannot be read is shown as none, never as a fault.
  }
  return {
    id: row.id,
    groupId: row.group_id,
    columnId: row.column_id,
    title: row.title,
    description: row.description,
    assignee: row.assignee,
    dueDate: row.due_date,
    labels,
    position: row.position,
    revision: row.revision,
    createdAt: row.created_at,
    createdBy: row.created_by,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    createdByPerson: row.created_by_person ?? null,
    updatedByPerson: row.updated_by_person ?? null,
    parentId: row.parent_id ?? null,
    startDate: row.start_date ?? null,
    priority: KANBAN_PRIORITIES.includes(row.priority as KanbanPriority) ? (row.priority as KanbanPriority) : null,
  };
}

const KANBAN_PRIORITIES: readonly string[] = ["urgent", "high", "normal", "low"];

/** A card with what its other tables keep about it, as toKanbanCard reads it; `k` is the card and `s` its parent. */
const KANBAN_CARD_SELECT = `SELECT k.*, p.created_by AS created_by_person, p.updated_by AS updated_by_person, s.parent_id AS parent_id, x.start_date AS start_date, x.priority AS priority FROM kanban_cards k LEFT JOIN kanban_card_people p ON p.card_id = k.id LEFT JOIN kanban_sub_cards s ON s.card_id = k.id LEFT JOIN kanban_card_extras x ON x.card_id = k.id`;

/**
 * Which cards of the board to read, as the board's search and its "whose cards" choice narrow them. Each word is
 * found, ignoring capitals, in a card's title, description or labels, or else in the name of whoever holds it:
 * `holders` lists how cards keep those holders ("owner", an agent's id, "person:<id>"). `heldBy` keeps the cards
 * held by one of these; "agents" keeps the cards given to an agent; null keeps every card.
 */
export interface KanbanMatch {
  words: { text: string; holders: string[] }[];
  heldBy: string[] | "agents" | null;
}

export const NO_KANBAN_MATCH: KanbanMatch = { words: [], heldBy: null };

function kanbanMatchSql(match: KanbanMatch): { sql: string; values: SqlValue[] } {
  let sql = "";
  const values: SqlValue[] = [];
  for (const word of match.words) {
    const like = `%${word.text.toLowerCase().replace(/[\\%_]/g, (mark) => `\\${mark}`)}%`;
    const held = word.holders.length > 0 ? ` OR k.assignee IN (${word.holders.map(() => "?").join(", ")})` : "";
    sql += ` AND (lower(k.title || ' ' || k.description || ' ' || k.labels) LIKE ? ESCAPE '\\'${held})`;
    values.push(like, ...word.holders);
  }
  if (match.heldBy === "agents") sql += ` AND k.assignee IS NOT NULL AND k.assignee <> 'owner' AND k.assignee NOT LIKE 'person:%'`;
  else if (match.heldBy !== null) {
    sql += match.heldBy.length > 0 ? ` AND k.assignee IN (${match.heldBy.map(() => "?").join(", ")})` : " AND 0";
    values.push(...match.heldBy);
  }
  return { sql, values };
}

/**
 * Run a query over a list of ids a few at a time, and join the rows. The cloud's database takes at most 100 values
 * in one query, so a long list is never sent whole.
 */
function inChunks<T>(ids: string[], query: (ids: string[], marks: string) => T[]): T[] {
  const rows: T[] = [];
  for (let at = 0; at < ids.length; at += 90) {
    const some = ids.slice(at, at + 90);
    rows.push(...query(some, some.map(() => "?").join(", ")));
  }
  return rows;
}

/**
 * The tables that hold something of one card, by its id in "card_id", apart from its comments and files, which are
 * packed on their own. A card whose row in email_pending_sends waits is never moved.
 */
export const KANBAN_CARD_TABLES = ["kanban_card_people", "kanban_card_asks", "kanban_card_extras", "kanban_card_history", "kanban_sub_cards", "kanban_card_waits", "kanban_epics", "kanban_card_areas", "kanban_card_handovers", "factory_plans", "acceptance_checks", "card_handovers", "card_fixed_steps"] as const;

/** Every table a packed card's rows are written into. */
const KANBAN_PACK_TABLES: ReadonlySet<string> = new Set<string>(["kanban_cards", "kanban_comments", "kanban_comment_people", "kanban_card_files", ...KANBAN_CARD_TABLES]);

/** Where an epic stands: made and not started, running, paused by the person, or finished. */
export type KanbanEpicState = "draft" | "running" | "paused" | "done";

/** A card that is an epic: the page of its spec, its state and the one agent that does its work. */
export interface KanbanEpicRecord {
  cardId: string;
  specPage: string | null;
  specName: string | null;
  state: KanbanEpicState;
  agentId: string | null;
  createdAt: number;
}

interface KanbanEpicRow {
  card_id: string;
  spec_page: string | null;
  spec_name: string | null;
  state: string;
  agent_id: string | null;
  created_at: number;
}

interface KanbanAskRow {
  card_id: string;
  kind: string;
  choices: string;
  multiple: number;
  button: string | null;
  asker: string | null;
  asker_name: string | null;
  conversation: string | null;
  answer_text: string | null;
  answer_choices: string | null;
  answered_at: number | null;
  answered_by: string | null;
  answered_by_name: string | null;
}

/** A list of text kept as JSON; anything that cannot be read is an empty list. */
function textList(json: string | null): string[] {
  if (json === null) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((each): each is string => typeof each === "string") : [];
  } catch {
    return [];
  }
}

function toKanbanAsk(row: KanbanAskRow): KanbanAskRecord {
  return {
    cardId: row.card_id,
    kind: row.kind as KanbanAskKind,
    choices: textList(row.choices),
    multiple: row.multiple === 1,
    button: row.button,
    asker: row.asker,
    askerName: row.asker_name,
    conversation: row.conversation,
    answer:
      row.answered_at === null
        ? null
        : { text: row.answer_text ?? "", choices: textList(row.answer_choices), at: row.answered_at, personId: row.answered_by, personName: row.answered_by_name },
  };
}

/**
 * The row a board is kept in. A workspace's board is named by its row id
 * itself; an agent's own board by "agent:" and the agent's id.
 */
function boardId(scope: BoardScope): string {
  return scope.kind === "board" ? scope.id : `agent:${scope.id}`;
}

function toFile(row: FileRow): FileRecord {
  return {
    id: row.id,
    groupId: row.group_id,
    name: row.name,
    type: row.type,
    bytes: row.bytes,
    width: row.width,
    height: row.height,
    addedBy: row.added_by,
    createdAt: row.created_at,
  };
}

function toFolder(row: FolderRow): FolderRecord {
  return { id: row.id, groupId: row.group_id, parentId: row.parent_id, name: row.name, createdAt: row.created_at };
}

function toItem(row: ItemRow): ItemRecord {
  return {
    id: row.id,
    groupId: row.group_id,
    folderId: row.folder_id ?? null,
    kind: row.kind as ItemRecord["kind"],
    name: row.name,
    content: row.content,
    revision: row.revision,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The job's effort when nothing else is chosen: runs are routine work nobody reads along with. */
export const DEFAULT_JOB_EFFORT = "low";

function toRun(row: JobRunRow): JobRunRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    jobId: row.workflow_id,
    agentId: row.agent_id,
    name: row.name,
    state: row.state as JobRunState,
    reason: row.reason,
    trigger: row.trigger as JobRunTrigger,
    dueAt: row.due_at,
    createdAt: row.created_at,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    workflow: Workflow.parse(JSON.parse(row.workflow)),
    progress: JSON.parse(row.progress) as JobRunProgress,
  };
}

const JOB_COLUMNS = `SELECT jobs.id, jobs.owner_id, jobs.group_id, jobs.agent_id, jobs.spec, jobs.effort, jobs.enabled,
          jobs.checked_at, jobs.version, jobs.created_at, jobs.updated_at,
          job_drawings.board_id AS board_id, boards.name AS board_name, boards.agent_id AS board_agent,
          job_extras.model AS extra_model, job_extras.connectors AS extra_connectors, job_extras.skills AS extra_skills,
          job_loops.agent_id AS loop_agent, job_loops.rounds AS loop_rounds, job_loops.minutes AS loop_minutes, job_loop_choices.conversations AS loop_conversations
   FROM jobs LEFT JOIN job_drawings ON job_drawings.job_id = jobs.id
   LEFT JOIN boards ON boards.id = job_drawings.board_id
   LEFT JOIN job_extras ON job_extras.job_id = jobs.id
   LEFT JOIN job_loops ON job_loops.job_id = jobs.id
   LEFT JOIN job_loop_choices ON job_loop_choices.job_id = jobs.id`;

function toJob(row: JobSqlRow): JobRow {
  return {
    id: row.id,
    ownerId: row.owner_id,
    groupId: row.group_id,
    agentId: row.agent_id,
    workflow: Workflow.parse({ ...JSON.parse(row.spec), id: row.id }),
    effort: row.effort,
    enabled: row.enabled === 1,
    checkedAt: row.checked_at,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    drawing:
      row.board_id === null
        ? null
        : {
            scope: row.board_agent !== null ? { kind: "agent", id: row.board_agent } : { kind: "board", id: row.board_id },
            boardId: row.board_id,
            boardName: row.board_agent !== null ? "Whiteboard" : (row.board_name ?? "Whiteboard"),
          },
    extras: {
      model: row.extra_model ?? null,
      connectors: row.extra_connectors ? (JSON.parse(row.extra_connectors) as string[]) : [],
      skills: row.extra_skills ? (JSON.parse(row.extra_skills) as string[]) : [],
    },
    loop: row.loop_agent === null ? null : { agentId: row.loop_agent, rounds: row.loop_rounds, minutes: row.loop_minutes, conversations: row.loop_conversations === "each" ? "each" : "one" },
  };
}

interface LoopTemplateSqlRow {
  id: string;
  group_id: string | null;
  name: string;
  emoji: string;
  description: string;
  work: string;
  go_on: string;
  rounds: number | null;
  minutes: number | null;
  effort: string;
  created_at: number;
  updated_at: number;
}

function toLoopTemplate(row: LoopTemplateSqlRow): LoopTemplateRow {
  return {
    id: row.id,
    groupId: row.group_id,
    name: row.name,
    symbol: row.emoji,
    description: row.description,
    work: row.work,
    goOn: row.go_on,
    rounds: row.rounds,
    minutes: row.minutes,
    effort: row.effort,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A new id for a job, like those the whiteboard and the job tools give a workflow's frame. */
export function newJobId(): string {
  return `w_${Date.now().toString(36)}${randomBytes(5).toString("hex")}`;
}

function toTeamMessage(row: TeamMessageRow): TeamMessageRecord {
  return {
    id: row.id,
    groupId: row.group_id,
    kind: row.kind as StoredMessageKind,
    fromId: row.from_id,
    fromName: row.from_name,
    toId: row.to_id,
    toName: row.to_name,
    taskId: row.task_id,
    body: row.body,
    prompt: row.prompt,
    state: row.state as TeamMessageRecord["state"],
    reason: row.reason,
    attempts: row.attempts,
    urgent: row.urgent === 1,
    fromSession: row.from_session,
    toSession: row.to_session,
    thread: row.thread ?? null,
    createdAt: row.created_at,
    deliveredAt: row.delivered_at,
  };
}

function toTeamTask(row: TeamTaskRow): TeamTaskRecord {
  return {
    id: row.id,
    groupId: row.group_id,
    number: row.number,
    title: row.title,
    details: row.details,
    fromId: row.from_id,
    fromName: row.from_name,
    toId: row.to_id,
    toName: row.to_name,
    state: row.state as StoredTaskState,
    summary: row.summary,
    reminded: row.reminded,
    toSession: row.to_session,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Workspace data: what one workspace keeps and its agents share. These are its whiteboards, jobs and their runs,
 * pictures and uploads, pages, spreadsheets and folders, the board of cards and the team's messages, tasks and
 * state. An agent in no workspace keeps its own whiteboard and jobs here too. On one machine it is kept in
 * `catervas.db` with the rest; in the cloud each workspace keeps its own in its own object.
 * See "Where the data lives" in section 16 of the page "Plan" in the Catervas workspace.
 */
/** The most of what agents did with a workspace's mailbox that is kept. */
const EMAIL_ACTIVITY_KEPT = 500;

/** How many entries of each workspace's record of its agents' actions are kept. */
export const ACTIVITY_KEEP = 5000;

export class WorkspaceData {
  /** The person whose change is being saved, while `Store.asPerson` runs it; null for an agent or Catervas itself. */
  acting: { id: string; name: string } | null = null;

  constructor(private readonly db: SqlDatabase) {}

  // The software factory's runs and policies (card kcard_a1c469168f). A run is kept as the validated record, and
  // every statement names the workspace, so that one never reaches another's run.

  /** Keep a run, new or changed. The record is validated on the way in, and it must belong to the workspace. */
  saveFactoryRun(groupId: string, run: FactoryRun): void {
    const checked = FactoryRun.parse(run);
    if (checked.workspaceId !== groupId) throw new FactoryError("The run belongs to another workspace.");
    this.db
      .prepare(
        `INSERT INTO factory_runs (id, group_id, application_id, state, spec_page, spec_revision, data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET state = excluded.state, spec_page = excluded.spec_page, spec_revision = excluded.spec_revision,
           data = excluded.data, updated_at = excluded.updated_at
         WHERE factory_runs.group_id = excluded.group_id`,
      )
      .run(
        checked.id,
        groupId,
        checked.applicationId,
        checked.state,
        checked.approval?.specPage ?? null,
        checked.approval?.specRevision ?? null,
        JSON.stringify(checked),
        checked.createdAt,
        checked.updatedAt,
      );
  }

  factoryRun(groupId: string, runId: string): FactoryRun | null {
    const row = this.db.prepare(`SELECT data FROM factory_runs WHERE group_id = ? AND id = ?`).get(groupId, runId) as { data: string } | undefined;
    return row ? FactoryRun.parse(JSON.parse(row.data)) : null;
  }

  /** A workspace's runs, newest first, optionally of one application. */
  factoryRuns(groupId: string, applicationId?: string): FactoryRun[] {
    const rows = (
      applicationId === undefined
        ? this.db.prepare(`SELECT data FROM factory_runs WHERE group_id = ? ORDER BY updated_at DESC, id`).all(groupId)
        : this.db.prepare(`SELECT data FROM factory_runs WHERE group_id = ? AND application_id = ? ORDER BY updated_at DESC, id`).all(groupId, applicationId)
    ) as { data: string }[];
    return rows.map((row) => FactoryRun.parse(JSON.parse(row.data)));
  }

  /**
   * Change one run as a single step that nothing else can interleave: read it, let `change` return the new record,
   * save it. A change that throws saves nothing. This is how an operation is recorded once, also across a restart.
   */
  changeFactoryRun(groupId: string, runId: string, change: (run: FactoryRun) => FactoryRun): FactoryRun {
    let result!: FactoryRun;
    this.db.transaction(() => {
      const run = this.factoryRun(groupId, runId);
      if (!run) throw new FactoryError(`There is no run ${runId} in this workspace.`);
      result = change(run);
      if (result.id !== run.id || result.workspaceId !== run.workspaceId || result.applicationId !== run.applicationId) {
        throw new FactoryError("A run keeps its id, workspace and application.");
      }
      this.saveFactoryRun(groupId, result);
    });
    return result;
  }

  /** Keep the plan of a software factory epic, validated. It belongs to the workspace the epic is in. */
  saveFactoryPlan(groupId: string, epicId: string, plan: FactoryPlan): void {
    const checked = FactoryPlan.parse(plan);
    const card = this.db.prepare(`SELECT 1 FROM kanban_cards WHERE id = ? AND group_id = ?`).get(epicId, groupId);
    if (!card) throw new FactoryError("There is no such epic in this workspace.");
    this.db.prepare(`INSERT INTO factory_plans (card_id, data) VALUES (?, ?) ON CONFLICT(card_id) DO UPDATE SET data = excluded.data`).run(epicId, JSON.stringify(checked));
  }

  /** The plan of an epic of this workspace, or null for an epic made without requirements. */
  factoryPlan(groupId: string, epicId: string): FactoryPlan | null {
    const row = this.db
      .prepare(`SELECT p.data FROM factory_plans p JOIN kanban_cards c ON c.id = p.card_id WHERE p.card_id = ? AND c.group_id = ?`)
      .get(epicId, groupId) as { data: string } | undefined;
    return row ? FactoryPlan.parse(JSON.parse(row.data)) : null;
  }

  /** The runs that have not reached a final state, which Catervas takes up again after a restart. */
  unfinishedFactoryRuns(groupId: string): FactoryRun[] {
    return this.factoryRuns(groupId).filter((run) => !["delivered", "failed", "cancelled"].includes(run.state));
  }

  saveMaintenancePolicy(groupId: string, policy: MaintenancePolicy): void {
    const checked = MaintenancePolicy.parse(policy);
    if (checked.workspaceId !== groupId) throw new FactoryError("The policy belongs to another workspace.");
    this.db
      .prepare(
        `INSERT INTO factory_policies (group_id, application_id, data) VALUES (?, ?, ?)
         ON CONFLICT(group_id, application_id) DO UPDATE SET data = excluded.data`,
      )
      .run(groupId, checked.applicationId, JSON.stringify(checked));
  }

  maintenancePolicy(groupId: string, applicationId: string): MaintenancePolicy | null {
    const row = this.db.prepare(`SELECT data FROM factory_policies WHERE group_id = ? AND application_id = ?`).get(groupId, applicationId) as { data: string } | undefined;
    return row ? MaintenancePolicy.parse(JSON.parse(row.data)) : null;
  }

  /** The workspace's maintenance policies, each with the time of its last successful health check. */
  maintenancePolicies(groupId: string): { policy: MaintenancePolicy; lastCheckAt: number | null }[] {
    const rows = this.db.prepare(`SELECT data, last_check_at FROM factory_policies WHERE group_id = ? ORDER BY application_id`).all(groupId) as { data: string; last_check_at: number | null }[];
    return rows.map((row) => ({ policy: MaintenancePolicy.parse(JSON.parse(row.data)), lastCheckAt: row.last_check_at ?? null }));
  }

  /** When the last successful health check ran, for catching up on checks missed while Catervas was down. */
  lastFactoryCheck(groupId: string, applicationId: string): number | null {
    const row = this.db.prepare(`SELECT last_check_at FROM factory_policies WHERE group_id = ? AND application_id = ?`).get(groupId, applicationId) as { last_check_at: number | null } | undefined;
    return row?.last_check_at ?? null;
  }

  setLastFactoryCheck(groupId: string, applicationId: string, at: number): void {
    this.db.prepare(`UPDATE factory_policies SET last_check_at = ? WHERE group_id = ? AND application_id = ?`).run(at, groupId, applicationId);
  }

  /** Every maintenance policy of every workspace this store keeps, for the jobs that run their health checks. */
  allMaintenancePolicies(): { groupId: string; policy: MaintenancePolicy }[] {
    const rows = this.db.prepare(`SELECT group_id, data FROM factory_policies ORDER BY group_id, application_id`).all() as { group_id: string; data: string }[];
    return rows.map((row) => ({ groupId: row.group_id, policy: MaintenancePolicy.parse(JSON.parse(row.data)) }));
  }

  // Health checks of maintained applications (factory/health.ts, card kcard_1fe3900834).

  healthState(groupId: string, applicationId: string): HealthState | null {
    const row = this.db.prepare(`SELECT * FROM factory_health WHERE group_id = ? AND application_id = ?`).get(groupId, applicationId) as HealthRow | undefined;
    return row ? toHealthState(row) : null;
  }

  /** The application whose health checks a job runs, or null when the job runs none. */
  healthOfJob(jobId: string): HealthState | null {
    const row = this.db.prepare(`SELECT * FROM factory_health WHERE job_id = ?`).get(jobId) as HealthRow | undefined;
    return row ? toHealthState(row) : null;
  }

  /** Change the health state of one application; what is left out stays as it was. */
  saveHealthState(groupId: string, applicationId: string, change: Partial<Omit<HealthState, "groupId" | "applicationId">>): void {
    const now = this.healthState(groupId, applicationId) ?? {
      groupId,
      applicationId,
      jobId: null,
      stoppedAt: null,
      stoppedBy: null,
      lastSlotAt: null,
      lastSuccessAt: null,
      lastRelease: null,
    };
    const next = { ...now, ...change };
    this.db
      .prepare(
        `INSERT INTO factory_health (group_id, application_id, job_id, stopped_at, stopped_by, last_slot_at, last_success_at, last_release)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(group_id, application_id) DO UPDATE SET job_id = excluded.job_id, stopped_at = excluded.stopped_at,
           stopped_by = excluded.stopped_by, last_slot_at = excluded.last_slot_at, last_success_at = excluded.last_success_at,
           last_release = excluded.last_release`,
      )
      .run(groupId, applicationId, next.jobId, next.stoppedAt, next.stoppedBy, next.lastSlotAt, next.lastSuccessAt, next.lastRelease);
  }

  /**
   * Keep what one health check saw, or one gap. Only the newest `keep` checks that ran are kept for an application,
   * and the newest `keep` gaps, so that a gap stays in the record however many checks run after it.
   */
  addObservation(groupId: string, observation: HealthObservation, keep = 500): void {
    const checked = HealthObservation.parse(observation);
    if (checked.workspaceId !== groupId) throw new FactoryError("The observation belongs to another workspace.");
    const gap = checked.outcome === "missed";
    this.db
      .prepare(`INSERT INTO factory_observations (id, group_id, application_id, outcome, at, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
      .run(checked.id, groupId, checked.applicationId, checked.outcome, checked.at, JSON.stringify(checked));
    const kind = gap ? `outcome = 'missed'` : `outcome != 'missed'`;
    this.db
      .prepare(
        `DELETE FROM factory_observations WHERE group_id = ? AND application_id = ? AND ${kind} AND id NOT IN
           (SELECT id FROM factory_observations WHERE group_id = ? AND application_id = ? AND ${kind} ORDER BY at DESC, id DESC LIMIT ?)`,
      )
      .run(groupId, checked.applicationId, groupId, checked.applicationId, keep);
  }

  /** An application's health checks and gaps, newest first: `"checks"` only the checks that ran, `"gaps"` only the gaps. */
  observations(groupId: string, applicationId: string, limit = 50, only?: "checks" | "gaps"): HealthObservation[] {
    const kind = only === "gaps" ? ` AND outcome = 'missed'` : only === "checks" ? ` AND outcome != 'missed'` : "";
    const rows = this.db
      .prepare(`SELECT data FROM factory_observations WHERE group_id = ? AND application_id = ?${kind} ORDER BY at DESC, id DESC LIMIT ?`)
      .all(groupId, applicationId, limit) as { data: string }[];
    return rows.map((row) => HealthObservation.parse(JSON.parse(row.data)));
  }

  /**
   * Join a failed check to the open incident of its application, release and symptom, or open a new incident when
   * there is none. Says which incident it joined and whether it was new.
   */
  noteIncident(groupId: string, failure: { id: string; applicationId: string; release: string; symptom: string; at: number; summary: string }): { incident: Incident; opened: boolean } {
    return this.db.transaction(() => {
      const row = this.db
        .prepare(`SELECT data FROM factory_incidents WHERE group_id = ? AND application_id = ? AND release = ? AND symptom = ? AND state = 'open'`)
        .get(groupId, failure.applicationId, failure.release, failure.symptom) as { data: string } | undefined;
      if (row) {
        const was = Incident.parse(JSON.parse(row.data));
        const incident = Incident.parse({ ...was, lastAt: Math.max(was.lastAt, failure.at), count: was.count + 1, summary: failure.summary });
        this.db.prepare(`UPDATE factory_incidents SET last_at = ?, data = ? WHERE id = ?`).run(incident.lastAt, JSON.stringify(incident), incident.id);
        return { incident, opened: false };
      }
      const incident = Incident.parse({
        id: failure.id,
        workspaceId: groupId,
        applicationId: failure.applicationId,
        release: failure.release,
        symptom: failure.symptom,
        state: "open",
        firstAt: failure.at,
        lastAt: failure.at,
        count: 1,
        summary: failure.summary,
        recoveredAt: null,
      });
      this.db
        .prepare(`INSERT INTO factory_incidents (id, group_id, application_id, release, symptom, state, last_at, data) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`)
        .run(incident.id, groupId, incident.applicationId, incident.release, incident.symptom, incident.lastAt, JSON.stringify(incident));
      return { incident, opened: true };
    });
  }

  /**
   * Close the open incidents of an application whose symptom `recovers` accepts, as recovered, after a passed check.
   * Says how many it closed.
   */
  recoverIncidents(groupId: string, applicationId: string, at: number, recovers: (symptom: string) => boolean = () => true): number {
    return this.db.transaction(() => {
      const rows = this.db.prepare(`SELECT data FROM factory_incidents WHERE group_id = ? AND application_id = ? AND state = 'open'`).all(groupId, applicationId) as { data: string }[];
      let closed = 0;
      for (const row of rows) {
        const was = Incident.parse(JSON.parse(row.data));
        if (!recovers(was.symptom)) continue;
        const incident = Incident.parse({ ...was, state: "recovered", recoveredAt: at });
        this.db.prepare(`UPDATE factory_incidents SET state = 'recovered', data = ? WHERE id = ?`).run(JSON.stringify(incident), incident.id);
        closed += 1;
      }
      return closed;
    });
  }

  /** An application's incidents, open ones first, then the newest. */
  incidents(groupId: string, applicationId: string, limit = 20): Incident[] {
    const rows = this.db
      .prepare(`SELECT data FROM factory_incidents WHERE group_id = ? AND application_id = ? ORDER BY state = 'open' DESC, last_at DESC LIMIT ?`)
      .all(groupId, applicationId, limit) as { data: string }[];
    return rows.map((row) => Incident.parse(JSON.parse(row.data)));
  }

  /** One incident of the workspace, or null when there is none of that id. */
  incident(groupId: string, incidentId: string): Incident | null {
    const row = this.db.prepare(`SELECT data FROM factory_incidents WHERE group_id = ? AND id = ?`).get(groupId, incidentId) as { data: string } | undefined;
    return row ? Incident.parse(JSON.parse(row.data)) : null;
  }

  // The repairs of deployed regressions (factory/repair.ts, card kcard_488bb74605). The service checks every rule;
  // these keep the rows, validated, and every statement names the workspace.

  /** Keep a new repair, unless the incident already has one: then that one comes back and nothing changes. */
  addRepair(groupId: string, repair: Repair): { repair: Repair; added: boolean } {
    const checked = Repair.parse(repair);
    return this.db.transaction(() => {
      const kept = this.repairOfIncident(groupId, checked.incidentId);
      if (kept) return { repair: kept, added: false };
      this.db
        .prepare(`INSERT INTO factory_repairs (id, group_id, application_id, incident_id, state, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(checked.id, groupId, checked.applicationId, checked.incidentId, checked.state, checked.updatedAt, JSON.stringify(checked));
      return { repair: checked, added: true };
    });
  }

  repair(groupId: string, repairId: string): Repair | null {
    const row = this.db.prepare(`SELECT data FROM factory_repairs WHERE group_id = ? AND id = ?`).get(groupId, repairId) as { data: string } | undefined;
    return row ? Repair.parse(JSON.parse(row.data)) : null;
  }

  repairOfIncident(groupId: string, incidentId: string): Repair | null {
    const row = this.db.prepare(`SELECT data FROM factory_repairs WHERE group_id = ? AND incident_id = ?`).get(groupId, incidentId) as { data: string } | undefined;
    return row ? Repair.parse(JSON.parse(row.data)) : null;
  }

  /** An application's repairs, newest first. */
  repairs(groupId: string, applicationId: string, limit = 50): Repair[] {
    const rows = this.db
      .prepare(`SELECT data FROM factory_repairs WHERE group_id = ? AND application_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?`)
      .all(groupId, applicationId, limit) as { data: string }[];
    return rows.map((row) => Repair.parse(JSON.parse(row.data)));
  }

  /** Change one repair in a single step, so that two calls at once never lose a result. */
  changeRepair(groupId: string, repairId: string, change: (repair: Repair) => Repair): Repair {
    return this.db.transaction(() => {
      const was = this.repair(groupId, repairId);
      if (!was) throw new RepairError(`There is no repair ${repairId} in this workspace.`);
      const next = Repair.parse(change(was));
      if (next.id !== was.id || next.workspaceId !== was.workspaceId || next.applicationId !== was.applicationId || next.incidentId !== was.incidentId) {
        throw new RepairError("A repair keeps its id, workspace, application and incident.");
      }
      this.db.prepare(`UPDATE factory_repairs SET state = ?, updated_at = ?, data = ? WHERE id = ? AND group_id = ?`).run(next.state, next.updatedAt, JSON.stringify(next), next.id, groupId);
      return next;
    });
  }

  // The improvements against a policy's targets (factory/improvement.ts, card kcard_9871f621fb). The service checks
  // every rule; these keep the rows, validated, and every statement names the workspace.

  /** Keep a new improvement, unless its target already has one under that policy revision: then that one comes back. */
  addImprovement(groupId: string, improvement: Improvement): { improvement: Improvement; added: boolean } {
    const checked = Improvement.parse(improvement);
    return this.db.transaction(() => {
      const row = this.db
        .prepare(`SELECT data FROM factory_improvements WHERE group_id = ? AND application_id = ? AND target_id = ? AND policy_revision = ?`)
        .get(groupId, checked.applicationId, checked.target.id, checked.policyRevision) as { data: string } | undefined;
      if (row) return { improvement: Improvement.parse(JSON.parse(row.data)), added: false };
      this.db
        .prepare(`INSERT INTO factory_improvements (id, group_id, application_id, target_id, policy_revision, state, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(checked.id, groupId, checked.applicationId, checked.target.id, checked.policyRevision, checked.state, checked.updatedAt, JSON.stringify(checked));
      return { improvement: checked, added: true };
    });
  }

  improvement(groupId: string, improvementId: string): Improvement | null {
    const row = this.db.prepare(`SELECT data FROM factory_improvements WHERE group_id = ? AND id = ?`).get(groupId, improvementId) as { data: string } | undefined;
    return row ? Improvement.parse(JSON.parse(row.data)) : null;
  }

  /** An application's improvements, newest first. */
  improvements(groupId: string, applicationId: string, limit = 50): Improvement[] {
    const rows = this.db
      .prepare(`SELECT data FROM factory_improvements WHERE group_id = ? AND application_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?`)
      .all(groupId, applicationId, limit) as { data: string }[];
    return rows.map((row) => Improvement.parse(JSON.parse(row.data)));
  }

  /** Change one improvement in a single step, so that two calls at once never lose a result. */
  changeImprovement(groupId: string, improvementId: string, change: (improvement: Improvement) => Improvement): Improvement {
    return this.db.transaction(() => {
      const was = this.improvement(groupId, improvementId);
      if (!was) throw new ImprovementError(`There is no improvement ${improvementId} in this workspace.`);
      const next = Improvement.parse(change(was));
      if (next.id !== was.id || next.workspaceId !== was.workspaceId || next.applicationId !== was.applicationId || next.target.id !== was.target.id || next.policyRevision !== was.policyRevision) {
        throw new ImprovementError("An improvement keeps its id, workspace, application, target and policy revision.");
      }
      this.db.prepare(`UPDATE factory_improvements SET state = ?, updated_at = ?, data = ? WHERE id = ? AND group_id = ?`).run(next.state, next.updatedAt, JSON.stringify(next), next.id, groupId);
      return next;
    });
  }

  // The rollouts of maintained applications to their test environment (factory/deployment.ts, card kcard_37a2fcc3ec).
  // The service checks every rule; these keep the rows, validated, and every statement names the workspace.

  /**
   * Keep a new rollout, unless its source already has one (a delivered change rolls out once, and a failed rollout
   * has one recovery): then that one comes back and nothing changes.
   */
  addDeployment(groupId: string, deployment: Deployment): { deployment: Deployment; added: boolean } {
    const checked = Deployment.parse(deployment);
    if (checked.workspaceId !== groupId) throw new FactoryError("The rollout belongs to another workspace.");
    const sourceId = checked.source ? `${checked.source.kind}:${checked.source.id}` : `recovery:${checked.recovers ?? checked.id}`;
    return this.db.transaction(() => {
      const row = this.db.prepare(`SELECT data FROM factory_deployments WHERE group_id = ? AND source_id = ?`).get(groupId, sourceId) as { data: string } | undefined;
      if (row) return { deployment: Deployment.parse(JSON.parse(row.data)), added: false };
      this.db
        .prepare(`INSERT INTO factory_deployments (id, group_id, application_id, source_id, state, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(checked.id, groupId, checked.applicationId, sourceId, checked.state, checked.updatedAt, JSON.stringify(checked));
      return { deployment: checked, added: true };
    });
  }

  deployment(groupId: string, deploymentId: string): Deployment | null {
    const row = this.db.prepare(`SELECT data FROM factory_deployments WHERE group_id = ? AND id = ?`).get(groupId, deploymentId) as { data: string } | undefined;
    return row ? Deployment.parse(JSON.parse(row.data)) : null;
  }

  /** An application's rollouts, newest first. */
  deployments(groupId: string, applicationId: string, limit = 50): Deployment[] {
    const rows = this.db
      .prepare(`SELECT data FROM factory_deployments WHERE group_id = ? AND application_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?`)
      .all(groupId, applicationId, limit) as { data: string }[];
    return rows.map((row) => Deployment.parse(JSON.parse(row.data)));
  }

  /** Change one rollout in a single step, so that two verifications at once never lose a result. */
  changeDeployment(groupId: string, deploymentId: string, change: (deployment: Deployment) => Deployment): Deployment {
    return this.db.transaction(() => {
      const was = this.deployment(groupId, deploymentId);
      if (!was) throw new FactoryError(`There is no rollout ${deploymentId} in this workspace.`);
      const next = Deployment.parse(change(was));
      if (next.id !== was.id || next.workspaceId !== was.workspaceId || next.applicationId !== was.applicationId || next.commit !== was.commit || next.purpose !== was.purpose) {
        throw new FactoryError("A rollout keeps its id, workspace, application, commit and purpose.");
      }
      this.db.prepare(`UPDATE factory_deployments SET state = ?, updated_at = ?, data = ? WHERE id = ? AND group_id = ?`).run(next.state, next.updatedAt, JSON.stringify(next), next.id, groupId);
      return next;
    });
  }

  // The Design System app (design-system.ts): a library of design systems in each workspace. The service checks
  // every value; these only keep the rows. Every statement names the workspace, so that one never reaches another's.

  designSystems(groupId: string): DesignSystemRow[] {
    return this.db.prepare(`SELECT id, name, position, created_at, created_by FROM design_systems WHERE group_id = ? ORDER BY position, created_at`).all(groupId) as DesignSystemRow[];
  }

  putDesignSystem(groupId: string, row: DesignSystemRow): void {
    this.db
      .prepare(
        `INSERT INTO design_systems (id, group_id, name, position, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, position = excluded.position`,
      )
      .run(row.id, groupId, row.name, row.position, row.created_at, row.created_by);
  }

  deleteDesignSystem(groupId: string, systemId: string): void {
    this.db.prepare(`DELETE FROM design_systems_comments WHERE group_id = ? AND system_id = ?`).run(groupId, systemId);
    this.db.prepare(`DELETE FROM design_systems_entries WHERE group_id = ? AND system_id = ?`).run(groupId, systemId);
    this.db.prepare(`DELETE FROM design_systems_sections WHERE group_id = ? AND system_id = ?`).run(groupId, systemId);
    this.db.prepare(`DELETE FROM design_systems WHERE group_id = ? AND id = ?`).run(groupId, systemId);
  }

  /** For the library's cards: how many items each section of each design system holds, and when each last changed. */
  designSystemCounts(groupId: string): { system_id: string; section: string; count: number; changed_at: number }[] {
    return this.db
      .prepare(
        `SELECT system_id, section, COUNT(*) AS count, MAX(changed_at) AS changed_at FROM design_systems_entries WHERE group_id = ? GROUP BY system_id, section
         UNION ALL
         SELECT system_id, section, -1 AS count, changed_at FROM design_systems_sections WHERE group_id = ? AND (notes <> '' OR data <> '{}')`,
      )
      .all(groupId, groupId) as { system_id: string; section: string; count: number; changed_at: number }[];
  }

  /** For the library's cards: the colours of each design system, in their order, without the big rows of other sections. */
  designSystemColours(groupId: string): { system_id: string; data: string }[] {
    return this.db
      .prepare(`SELECT system_id, data FROM design_systems_entries WHERE group_id = ? AND section = 'colours' ORDER BY system_id, position`)
      .all(groupId) as { system_id: string; data: string }[];
  }

  designSystemOverviews(groupId: string): { system_id: string; data: string }[] {
    return this.db.prepare(`SELECT system_id, data FROM design_systems_sections WHERE group_id = ? AND section = 'overview'`).all(groupId) as { system_id: string; data: string }[];
  }

  /** The open comments of each design system, for the library's cards. */
  designSystemOpenComments(groupId: string): { system_id: string; count: number }[] {
    return this.db
      .prepare(`SELECT system_id, COUNT(*) AS count FROM design_systems_comments WHERE group_id = ? AND parent_id IS NULL AND state = 'open' GROUP BY system_id`)
      .all(groupId) as { system_id: string; count: number }[];
  }

  /** The design system an entry or a comment is in, or null when it is not in this workspace. */
  designSystemOfEntry(groupId: string, entryId: string): string | null {
    const row = this.db.prepare(`SELECT system_id FROM design_systems_entries WHERE group_id = ? AND id = ?`).get(groupId, entryId) as { system_id: string } | undefined;
    return row?.system_id ?? null;
  }

  designSystemOfComment(groupId: string, commentId: string): string | null {
    const row = this.db.prepare(`SELECT system_id FROM design_systems_comments WHERE group_id = ? AND id = ?`).get(groupId, commentId) as { system_id: string } | undefined;
    return row?.system_id ?? null;
  }

  designSystemSections(groupId: string, systemId: string): DesignSectionRow[] {
    return this.db
      .prepare(`SELECT section, notes, data, changed_at, changed_by FROM design_systems_sections WHERE group_id = ? AND system_id = ?`)
      .all(groupId, systemId) as DesignSectionRow[];
  }

  putDesignSystemSection(groupId: string, systemId: string, row: DesignSectionRow): void {
    this.db
      .prepare(
        `INSERT INTO design_systems_sections (system_id, group_id, section, notes, data, changed_at, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(system_id, section) DO UPDATE SET notes = excluded.notes, data = excluded.data, changed_at = excluded.changed_at, changed_by = excluded.changed_by`,
      )
      .run(systemId, groupId, row.section, row.notes, row.data, row.changed_at, row.changed_by);
  }

  designSystemEntries(groupId: string, systemId: string): DesignEntryRow[] {
    return this.db
      .prepare(
        `SELECT id, section, name, position, data, changed_at, changed_by FROM design_systems_entries WHERE group_id = ? AND system_id = ? ORDER BY section, position, changed_at`,
      )
      .all(groupId, systemId) as DesignEntryRow[];
  }

  putDesignSystemEntry(groupId: string, systemId: string, row: DesignEntryRow): void {
    this.db
      .prepare(
        `INSERT INTO design_systems_entries (id, system_id, group_id, section, name, position, data, changed_at, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, position = excluded.position, data = excluded.data, changed_at = excluded.changed_at, changed_by = excluded.changed_by`,
      )
      .run(row.id, systemId, groupId, row.section, row.name, row.position, row.data, row.changed_at, row.changed_by);
  }

  deleteDesignSystemEntry(groupId: string, systemId: string, id: string): void {
    this.db.prepare(`DELETE FROM design_systems_comments WHERE group_id = ? AND system_id = ? AND target = ?`).run(groupId, systemId, id);
    this.db.prepare(`DELETE FROM design_systems_entries WHERE group_id = ? AND system_id = ? AND id = ?`).run(groupId, systemId, id);
  }

  designSystemComments(groupId: string, systemId: string): DesignCommentRow[] {
    return this.db
      .prepare(
        `SELECT id, target, parent_id, kind, text, x, y, author, by_agent, state, created_at, closed_at, closed_by, card_id FROM design_systems_comments WHERE group_id = ? AND system_id = ? ORDER BY created_at`,
      )
      .all(groupId, systemId) as DesignCommentRow[];
  }

  putDesignSystemComment(groupId: string, systemId: string, row: DesignCommentRow): void {
    this.db
      .prepare(
        `INSERT INTO design_systems_comments (id, system_id, group_id, target, parent_id, kind, text, x, y, author, by_agent, state, created_at, closed_at, closed_by, card_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET text = excluded.text, state = excluded.state, closed_at = excluded.closed_at, closed_by = excluded.closed_by, card_id = excluded.card_id`,
      )
      .run(
        row.id,
        systemId,
        groupId,
        row.target,
        row.parent_id,
        row.kind,
        row.text,
        row.x,
        row.y,
        row.author,
        row.by_agent,
        row.state,
        row.created_at,
        row.closed_at,
        row.closed_by,
        row.card_id,
      );
  }

  deleteDesignSystemComment(groupId: string, systemId: string, id: string): void {
    this.db.prepare(`DELETE FROM design_systems_comments WHERE group_id = ? AND system_id = ? AND (id = ? OR parent_id = ?)`).run(groupId, systemId, id, id);
  }

  /** The person who last saved an item, when a person did. */
  itemPerson(itemId: string): { id: string; name: string } | null {
    const row = this.db.prepare(`SELECT person_id, name FROM item_people WHERE item_id = ?`).get(itemId) as { person_id: string; name: string } | undefined;
    return row ? { id: row.person_id, name: row.name } : null;
  }

  /** Every job, as the scheduler reads them, oldest first. Loops are not jobs to anyone but their agent, and are left out. */
  listJobs(): JobRow[] {
    return (this.db.prepare(`${JOB_COLUMNS} WHERE job_loops.job_id IS NULL ORDER BY jobs.created_at, jobs.rowid`).all() as JobSqlRow[]).map(toJob);
  }

  /** The jobs of one workspace, or of one agent in no workspace, oldest first. Loops are left out. */
  jobsOf(owner: { groupId: string } | { agentId: string }): JobRow[] {
    const [column, value] = "groupId" in owner ? ["group_id", owner.groupId] : ["agent_id", owner.agentId];
    return (
      this.db.prepare(`${JOB_COLUMNS} WHERE jobs.${column} = ? AND job_loops.job_id IS NULL ORDER BY jobs.created_at, jobs.rowid`).all(value) as JobSqlRow[]
    ).map(toJob);
  }

  /** The loops on an agent's Loops tab, oldest first. */
  loopsOf(agentId: string): JobRow[] {
    return (
      this.db.prepare(`${JOB_COLUMNS} WHERE job_loops.agent_id = ? ORDER BY jobs.created_at, jobs.rowid`).all(agentId) as JobSqlRow[]
    ).map(toJob);
  }

  /** Mark a job as a loop of an agent, or change its own limits. */
  writeJobLoop(id: string, loop: JobLoop): void {
    this.db
      .prepare(
        `INSERT INTO job_loops (job_id, agent_id, rounds, minutes) VALUES (?, ?, ?, ?)
         ON CONFLICT(job_id) DO UPDATE SET agent_id = excluded.agent_id, rounds = excluded.rounds, minutes = excluded.minutes`,
      )
      .run(id, loop.agentId, loop.rounds, loop.minutes);
    this.db
      .prepare(
        `INSERT INTO job_loop_choices (job_id, conversations) VALUES (?, ?)
         ON CONFLICT(job_id) DO UPDATE SET conversations = excluded.conversations`,
      )
      .run(id, loop.conversations);
  }

  /** Delete the loops of an agent that is being deleted. Those of an agent in no workspace go with the agent anyway. */
  deleteLoopsOf(agentId: string): void {
    this.db.prepare(`DELETE FROM jobs WHERE id IN (SELECT job_id FROM job_loops WHERE agent_id = ?)`).run(agentId);
  }

  /** The loop templates a workspace saved, or those of the agents in no workspace for null, oldest first. */
  loopTemplatesOf(groupId: string | null): LoopTemplateRow[] {
    const rows = (
      groupId === null
        ? this.db.prepare(`SELECT * FROM loop_templates WHERE group_id IS NULL ORDER BY created_at, rowid`).all()
        : this.db.prepare(`SELECT * FROM loop_templates WHERE group_id = ? ORDER BY created_at, rowid`).all(groupId)
    ) as LoopTemplateSqlRow[];
    return rows.map(toLoopTemplate);
  }

  getLoopTemplate(id: string): LoopTemplateRow | null {
    const row = this.db.prepare(`SELECT * FROM loop_templates WHERE id = ?`).get(id) as LoopTemplateSqlRow | undefined;
    return row ? toLoopTemplate(row) : null;
  }

  insertLoopTemplate(row: LoopTemplateRow): void {
    this.db
      .prepare(
        `INSERT INTO loop_templates (id, group_id, name, emoji, description, work, go_on, rounds, minutes, effort, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.groupId, row.name, row.symbol, row.description, row.work, row.goOn, row.rounds, row.minutes, row.effort, row.createdAt, row.updatedAt);
  }

  /** Change a template's name, symbol and description; what it fills in stays as it was saved. The symbol is kept in the column `emoji`. */
  updateLoopTemplateDetails(id: string, details: { name: string; symbol: string; description: string }, now: number): void {
    this.db.prepare(`UPDATE loop_templates SET name = ?, emoji = ?, description = ?, updated_at = ? WHERE id = ?`).run(details.name, details.symbol, details.description, now, id);
  }

  deleteLoopTemplate(id: string): void {
    this.db.prepare(`DELETE FROM loop_templates WHERE id = ?`).run(id);
  }

  /** One of Catervas's own settings, as it was saved, or null when it never was. */
  hostSetting(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM host_settings WHERE key = ?`).get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setHostSetting(key: string, value: string): void {
    this.db.prepare(`INSERT INTO host_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  }

  getJob(id: string): JobRow | null {
    const row = this.db.prepare(`${JOB_COLUMNS} WHERE jobs.id = ?`).get(id) as JobSqlRow | undefined;
    return row ? toJob(row) : null;
  }

  /** Whether any job has this id. */
  jobIdTaken(id: string): boolean {
    return this.db.prepare(`SELECT 1 FROM jobs WHERE id = ?`).get(id) !== undefined;
  }

  /** Keep a new job. It is drawn nowhere until drawJob says where. */
  insertJob(job: {
    id: string;
    ownerId: string;
    owner: { groupId: string } | { agentId: string };
    workflow: Workflow;
    effort: string;
    enabled: boolean;
    now: number;
    extras?: JobExtras;
  }): void {
    const groupId = "groupId" in job.owner ? job.owner.groupId : null;
    const agentId = "agentId" in job.owner ? job.owner.agentId : null;
    this.db
      .prepare(
        `INSERT INTO jobs (id, owner_id, group_id, agent_id, spec, effort, enabled, checked_at, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        job.id,
        job.ownerId,
        groupId,
        agentId,
        JSON.stringify({ ...job.workflow, id: job.id }),
        job.effort,
        job.enabled ? 1 : 0,
        job.enabled ? job.now : null,
        job.now,
        job.now,
      );
    if (job.extras) this.writeJobExtras(job.id, job.extras);
  }

  /**
   * Change a job's steps, name and agent, or its effort. A job that is drawn changes on its whiteboard with
   * it, so the whiteboard's version goes up too, and a tab holding the older drawing cannot save over it.
   */
  updateJob(id: string, change: { workflow?: Workflow; effort?: string; extras?: JobExtras }, now: number): void {
    this.db.transaction(() => {
      const row = this.db.prepare(`SELECT spec, effort FROM jobs WHERE id = ?`).get(id) as { spec: string; effort: string } | undefined;
      if (!row) return;
      const spec = change.workflow ? JSON.stringify({ ...change.workflow, id }) : row.spec;
      const effort = change.effort ?? row.effort;
      const extrasChanged = change.extras !== undefined && this.writeJobExtras(id, change.extras);
      if (spec === row.spec && effort === row.effort && !extrasChanged) return;
      this.db.prepare(`UPDATE jobs SET spec = ?, effort = ?, version = version + 1, updated_at = ? WHERE id = ?`).run(spec, effort, now, id);
      if (spec !== row.spec) this.touchBoardOf(id, now);
    });
  }

  /** Keep a job's own model, connectors and skills. Says whether they changed. A job with none keeps no row. */
  writeJobExtras(id: string, extras: JobExtras): boolean {
    const row = this.db.prepare(`SELECT model, connectors, skills FROM job_extras WHERE job_id = ?`).get(id) as
      | { model: string | null; connectors: string; skills: string }
      | undefined;
    const connectors = JSON.stringify(extras.connectors);
    const skills = JSON.stringify(extras.skills);
    const empty = extras.model === null && extras.connectors.length === 0 && extras.skills.length === 0;
    if (!row) {
      if (empty) return false;
      this.db.prepare(`INSERT INTO job_extras (job_id, model, connectors, skills) VALUES (?, ?, ?, ?)`).run(id, extras.model, connectors, skills);
      return true;
    }
    if (row.model === extras.model && row.connectors === connectors && row.skills === skills) return false;
    if (empty) this.db.prepare(`DELETE FROM job_extras WHERE job_id = ?`).run(id);
    else this.db.prepare(`UPDATE job_extras SET model = ?, connectors = ?, skills = ? WHERE job_id = ?`).run(extras.model, connectors, skills, id);
    return true;
  }

  /** Delete a job for good, and its drawing with it. Its past runs are kept, as they were for a deleted workflow. */
  deleteJob(id: string, now: number): void {
    this.db.transaction(() => {
      this.touchBoardOf(id, now);
      this.db.prepare(`DELETE FROM jobs WHERE id = ?`).run(id);
    });
  }

  /**
   * Draw a job on a whiteboard, after what is drawn there already, with its frame where `workflow` puts it.
   * A job is drawn on one whiteboard at most, so one drawn elsewhere moves. An agent's own whiteboard gets its
   * row here when it has none yet.
   */
  drawJob(id: string, scope: BoardScope, workflow: Workflow, now: number): void {
    const board = boardId(scope);
    this.db.transaction(() => {
      const job = this.db.prepare(`SELECT owner_id FROM jobs WHERE id = ?`).get(id) as { owner_id: string } | undefined;
      if (!job) return;
      if (scope.kind === "agent") this.ensureAgentBoard(scope.id, job.owner_id, now);
      this.touchBoardOf(id, now);
      this.db.prepare(`UPDATE jobs SET spec = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify({ ...workflow, id }), now, id);
      const drawn = this.db.prepare(`SELECT board_id FROM job_drawings WHERE job_id = ?`).get(id) as { board_id: string } | undefined;
      if (drawn?.board_id === board) return;
      const last = this.db.prepare(`SELECT MAX(position) AS position FROM job_drawings WHERE board_id = ?`).get(board) as { position: number | null };
      this.db
        .prepare(
          `INSERT INTO job_drawings (job_id, board_id, position) VALUES (?, ?, ?)
           ON CONFLICT(job_id) DO UPDATE SET board_id = excluded.board_id, position = excluded.position`,
        )
        .run(id, board, (last.position ?? -1) + 1);
      this.touchBoardOf(id, now);
    });
  }

  /** Take a job's drawing off its whiteboard. The job itself stays as it is, and goes on running. */
  removeDrawing(id: string, now: number): void {
    this.db.transaction(() => {
      this.touchBoardOf(id, now);
      this.db.prepare(`DELETE FROM job_drawings WHERE job_id = ?`).run(id);
    });
  }

  /** Move up the version of the whiteboard a job is drawn on, because what it shows has changed. */
  private touchBoardOf(jobId: string, now: number): void {
    this.db
      .prepare(`UPDATE boards SET version = version + 1, updated_at = ? WHERE id = (SELECT board_id FROM job_drawings WHERE job_id = ?)`)
      .run(now, jobId);
  }

  private ensureAgentBoard(agentId: string, ownerId: string, now: number): void {
    this.db
      .prepare(
        `INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at, name, created_at)
         VALUES (?, ?, NULL, ?, '{"items":[],"arrows":[]}', 0, ?, 'Whiteboard', ?) ON CONFLICT(id) DO NOTHING`,
      )
      .run(boardId({ kind: "agent", id: agentId }), ownerId, agentId, now, now);
  }

  /** Switch a job on or off. Switching it on starts its schedule from `now`, so nothing from before is caught up on. */
  setJobEnabled(id: string, enabled: boolean, now: number): boolean {
    return (
      this.db.prepare(`UPDATE jobs SET enabled = ?, checked_at = ? WHERE id = ?`).run(enabled ? 1 : 0, enabled ? now : null, id).changes > 0
    );
  }

  setJobChecked(id: string, at: number): void {
    this.db.prepare(`UPDATE jobs SET checked_at = ? WHERE id = ?`).run(at, id);
  }

  /**
   * The changeover to jobs kept on their own. Every workflow still kept the old way, on a whiteboard, becomes a
   * job: with its id, unless another job already has it (a copied whiteboard kept its ids), its name, agent,
   * schedule and steps, its switch and the moment the scheduler last looked at it, so that a wake-up which was
   * due is neither lost nor run twice, and every run it had. Its drawing stays where it was, as the job's
   * drawing. Each job gets low effort, which every run used until now. The database is copied first. This
   * does nothing once there are no workflows left the old way, so it is safe at every start.
   */
  convertWorkflows(file: string | null): { converted: number; copy: string | null } {
    const waiting = this.db
      .prepare(
        `SELECT workflows.board_id, workflows.id, workflows.owner_id, workflows.position, workflows.spec, workflows.updated_at,
           boards.group_id, boards.agent_id, job_switches.enabled, job_switches.checked_at
         FROM workflows JOIN boards ON boards.id = workflows.board_id
         LEFT JOIN job_switches ON job_switches.board_id = workflows.board_id AND job_switches.workflow_id = workflows.id
         ORDER BY boards.created_at, boards.rowid, workflows.position`,
      )
      .all() as {
      board_id: string;
      id: string;
      owner_id: string;
      position: number;
      spec: string;
      updated_at: number;
      group_id: string | null;
      agent_id: string | null;
      enabled: number | null;
      checked_at: number | null;
    }[];
    if (waiting.length === 0) return { converted: 0, copy: null };
    let copy: string | null = null;
    if (file !== null && file !== ":memory:" && fs.existsSync(file)) {
      copy = `${file}.before-own-jobs`;
      if (fs.existsSync(copy)) copy = `${file}.before-own-jobs-${Date.now()}`;
      this.db.prepare(`VACUUM INTO ?`).run(copy);
    }
    this.db.transaction(() => {
      const mapped = this.db.prepare(`SELECT job_id FROM job_ids WHERE board_id = ? AND workflow_id = ?`);
      for (const row of waiting) {
        let jobId = (mapped.get(row.board_id, row.id) as { job_id: string } | undefined)?.job_id;
        if (jobId === undefined || this.jobIdTaken(jobId)) {
          jobId = this.jobIdTaken(row.id) ? newJobId() : row.id;
          while (this.jobIdTaken(jobId)) jobId = newJobId();
        }
        const spec = JSON.parse(row.spec) as Record<string, unknown>;
        this.db
          .prepare(
            `INSERT INTO jobs (id, owner_id, group_id, agent_id, spec, effort, enabled, checked_at, version, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          )
          .run(
            jobId,
            row.owner_id,
            row.group_id,
            row.agent_id,
            JSON.stringify({ ...spec, id: jobId }),
            DEFAULT_JOB_EFFORT,
            row.enabled ?? 0,
            row.checked_at,
            row.updated_at,
            row.updated_at,
          );
        this.db.prepare(`INSERT INTO job_drawings (job_id, board_id, position) VALUES (?, ?, ?)`).run(jobId, row.board_id, row.position);
        this.db.prepare(`INSERT OR REPLACE INTO job_ids (board_id, workflow_id, job_id) VALUES (?, ?, ?)`).run(row.board_id, row.id, jobId);
        this.db.prepare(`UPDATE job_runs SET workflow_id = ?, board_id = '' WHERE board_id = ? AND workflow_id = ?`).run(jobId, row.board_id, row.id);
        // Its switch goes with it, by the cascade from the workflow's row.
        this.db.prepare(`DELETE FROM workflows WHERE board_id = ? AND id = ?`).run(row.board_id, row.id);
      }
    });
    return { converted: waiting.length, copy };
  }

  /** Note that a run of a job had to ask the person about a category of a connector. Only the first time is kept. */
  noteJobAccessAsk(jobId: string, connector: string, category: string, at: number): void {
    this.db
      .prepare(`INSERT INTO job_access_asks (job_id, connector, category, first_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(jobId, connector, category, at);
  }

  /** The categories of connectors that runs of a job had to ask about, oldest first. */
  jobAccessAsks(jobId: string): { connector: string; category: string }[] {
    return this.db
      .prepare(`SELECT connector, category FROM job_access_asks WHERE job_id = ? ORDER BY first_at, connector, category`)
      .all(jobId) as { connector: string; category: string }[];
  }

  /** When a job that wakes for each email began to watch its mailbox, and when its person was last told of its hourly limit. */
  emailJobMark(jobId: string): { since: number; toldAt: number | null } | undefined {
    const row = this.db.prepare(`SELECT since, told_at FROM email_job_marks WHERE job_id = ?`).get(jobId) as { since: number; told_at: number | null } | undefined;
    return row ? { since: row.since, toldAt: row.told_at } : undefined;
  }

  setEmailJobMark(jobId: string, since: number): void {
    this.db.prepare(`INSERT INTO email_job_marks (job_id, since) VALUES (?, ?) ON CONFLICT(job_id) DO UPDATE SET since = excluded.since`).run(jobId, since);
  }

  /** Forget when a job began to watch, as when it is switched off, so that it starts afresh when switched on again. */
  clearEmailJobMark(jobId: string): void {
    this.db.prepare(`DELETE FROM email_job_marks WHERE job_id = ?`).run(jobId);
  }

  /** A waiting email starts no run after all, as when the job's agent may no longer read its mailbox. */
  skipEmailJobMail(jobId: string, messageId: string, at: number): void {
    this.db.prepare(`UPDATE email_job_mail SET state = 'skipped', seen_at = ? WHERE job_id = ? AND message_id = ? AND state = 'waiting'`).run(at, jobId, messageId);
  }

  noteEmailJobTold(jobId: string, at: number): void {
    this.db.prepare(`UPDATE email_job_marks SET told_at = ? WHERE job_id = ?`).run(at, jobId);
  }

  /** Note an email a job has seen. An email it saw before is left as it was; answers whether this one is new. */
  noteEmailJobMail(mail: Omit<EmailJobMailRecord, "runId">): boolean {
    return (
      this.db
        .prepare(
          `INSERT INTO email_job_mail (job_id, message_id, sender, subject, received_at, state, run_id, seen_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
           ON CONFLICT(job_id, message_id) DO NOTHING`,
        )
        .run(mail.jobId, mail.messageId, mail.from, mail.subject, mail.receivedAt, mail.state, mail.seenAt).changes > 0
    );
  }

  /** The emails a job has seen that wait for their run, oldest first. */
  waitingEmailJobMail(jobId: string): EmailJobMailRecord[] {
    return (this.db.prepare(`SELECT * FROM email_job_mail WHERE job_id = ? AND state = 'waiting' ORDER BY received_at, message_id`).all(jobId) as EmailJobMailRow[]).map(toEmailJobMail);
  }

  /** How many runs a job's emails started since a moment. */
  emailJobRunsSince(jobId: string, since: number): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM email_job_mail WHERE job_id = ? AND state = 'started' AND seen_at >= ?`).get(jobId, since) as { n: number }).n;
  }

  /** When the runs that a job's emails started since a moment began, oldest first, to learn when its hourly limit frees a place. */
  emailJobRunTimesSince(jobId: string, since: number): number[] {
    return (this.db.prepare(`SELECT seen_at FROM email_job_mail WHERE job_id = ? AND state = 'started' AND seen_at >= ? ORDER BY seen_at`).all(jobId, since) as { seen_at: number }[]).map(
      (row) => row.seen_at,
    );
  }

  /** An email's run began. `at` counts towards the job's hourly limit. */
  startEmailJobMail(jobId: string, messageId: string, runId: string, at: number): void {
    this.db.prepare(`UPDATE email_job_mail SET state = 'started', run_id = ?, seen_at = ? WHERE job_id = ? AND message_id = ?`).run(runId, at, jobId, messageId);
  }

  insertRun(run: JobRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO job_runs (id, owner_id, board_id, workflow_id, agent_id, name, state, reason, trigger, due_at,
           created_at, started_at, ended_at, workflow, progress)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.ownerId,
        "",
        run.jobId,
        run.agentId,
        run.name,
        run.state,
        run.reason,
        run.trigger,
        run.dueAt,
        run.createdAt,
        run.startedAt,
        run.endedAt,
        JSON.stringify(run.workflow),
        JSON.stringify(run.progress),
      );
  }

  /** Save how a run stands. The workflow copy it was made with never changes. */
  saveRun(run: JobRunRecord): void {
    this.db
      .prepare(`UPDATE job_runs SET state = ?, reason = ?, started_at = ?, ended_at = ?, progress = ? WHERE id = ?`)
      .run(run.state, run.reason, run.startedAt, run.endedAt, JSON.stringify(run.progress), run.id);
  }

  getRun(id: string): JobRunRecord | null {
    const row = this.db.prepare(`SELECT * FROM job_runs WHERE id = ?`).get(id) as JobRunRow | undefined;
    return row ? toRun(row) : null;
  }

  /** Runs that have not ended, oldest first. */
  activeRuns(): JobRunRecord[] {
    return (
      this.db
        .prepare(`SELECT * FROM job_runs WHERE state IN ('waiting', 'running', 'asking') ORDER BY created_at, rowid`)
        .all() as JobRunRow[]
    ).map(toRun);
  }

  /** The runs of one job, newest first. */
  runsOfJob(jobId: string, limit: number): JobRunRecord[] {
    return (
      this.db
        .prepare(`SELECT * FROM job_runs WHERE workflow_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`)
        .all(jobId, limit) as JobRunRow[]
    ).map(toRun);
  }

  /** Keep only the newest runs of one job, so that the history of a daily job does not grow for ever. */
  trimRuns(jobId: string, keep: number): void {
    this.db
      .prepare(
        `DELETE FROM job_runs WHERE workflow_id = ? AND state NOT IN ('waiting', 'running', 'asking')
           AND id NOT IN (SELECT id FROM job_runs WHERE workflow_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
      )
      .run(jobId, jobId, keep);
  }

  /** Note that a conversation was opened by a run. */
  addRunSession(agentId: string, sessionId: string, runId: string): void {
    this.db.prepare(`INSERT OR REPLACE INTO job_run_sessions (agent_id, session_id, run_id) VALUES (?, ?, ?)`).run(agentId, sessionId, runId);
  }

  /**
   * The connectors a run gave one of its conversations, as the run keeps them, or null for a conversation no run
   * opened or a run given none. They are read again when the conversation is picked up after Catervas restarted.
   */
  runSessionConnectors(agentId: string, sessionId: string): { jobId: string; names: string[] } | null {
    const row = this.db
      .prepare(
        `SELECT job_runs.workflow_id AS job_id, json_extract(job_runs.progress, '$.connectors') AS connectors FROM job_run_sessions
         JOIN job_runs ON job_runs.id = job_run_sessions.run_id WHERE job_run_sessions.agent_id = ? AND job_run_sessions.session_id = ?`,
      )
      .get(agentId, sessionId) as { job_id: string; connectors: string | null } | undefined;
    if (!row || row.connectors === null) return null;
    const names = JSON.parse(row.connectors) as unknown;
    if (!Array.isArray(names) || names.length === 0) return null;
    return { jobId: row.job_id, names: names.filter((name): name is string => typeof name === "string") };
  }

  /**
   * The conversations of an agent that runs opened, each with the name of its job and the effort the run was
   * made with: null to run as the agent is set, or undefined for a run from before efforts could be chosen.
   */
  runSessions(agentId: string): Map<string, { runId: string; name: string; effort: string | null | undefined }> {
    const rows = this.db
      .prepare(
        `SELECT job_run_sessions.session_id, job_runs.id, job_runs.name, json_type(job_runs.progress, '$.effort') AS kind,
           json_extract(job_runs.progress, '$.effort') AS effort FROM job_run_sessions
         JOIN job_runs ON job_runs.id = job_run_sessions.run_id WHERE job_run_sessions.agent_id = ?`,
      )
      .all(agentId) as { session_id: string; id: string; name: string; kind: string | null; effort: string | null }[];
    return new Map(
      rows.map((row) => [row.session_id, { runId: row.id, name: row.name, effort: row.kind === null ? undefined : row.effort }]),
    );
  }

  /** A workspace's whiteboards, oldest first. */
  listBoards(groupId?: string): BoardEntry[] {
    const rows = this.db
      .prepare(
        `SELECT boards.id, boards.group_id, boards.name, boards.created_at,
           (SELECT COUNT(*) FROM job_drawings WHERE job_drawings.board_id = boards.id) AS workflows
         FROM boards WHERE boards.group_id IS NOT NULL ${groupId === undefined ? "" : "AND boards.group_id = ?"}
         ORDER BY boards.created_at, boards.id`,
      )
      .all(...(groupId === undefined ? [] : [groupId])) as {
      id: string;
      group_id: string;
      name: string;
      created_at: number;
      workflows: number;
    }[];
    return rows.map((row) => ({
      id: row.id,
      groupId: row.group_id,
      name: row.name,
      workflows: row.workflows,
      createdAt: row.created_at,
    }));
  }

  /** One of a workspace's whiteboards, or null if there is none with that id. */
  boardEntry(id: string): BoardEntry | null {
    return this.listBoards().find((entry) => entry.id === id) ?? null;
  }

  /** Make a new, empty whiteboard in a workspace. */
  createBoard(id: string, groupId: string, ownerId: string, name: string): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at, name, created_at)
         VALUES (?, ?, ?, NULL, '{"items":[],"arrows":[]}', 0, ?, ?, ?)`,
      )
      .run(id, ownerId, groupId, now, name, now);
  }

  renameBoard(id: string, name: string): void {
    this.db.prepare(`UPDATE boards SET name = ? WHERE id = ? AND group_id IS NOT NULL`).run(name, id);
  }

  /** Delete one of a workspace's whiteboards for good. The jobs drawn on it stay, no longer drawn anywhere. */
  deleteBoard(id: string): void {
    this.db.prepare(`DELETE FROM boards WHERE id = ? AND group_id IS NOT NULL`).run(id);
  }

  /** A whiteboard, with its workflows, or null if there is no row for it. */
  getBoard(scope: BoardScope): BoardRecord | null {
    const id = boardId(scope);
    const row = this.db
      .prepare(`SELECT doc, version, updated_at FROM boards WHERE id = ?`)
      .get(id) as { doc: string; version: number; updated_at: number } | undefined;
    if (!row) return null;
    const workflows = (
      this.db
        .prepare(
          `SELECT jobs.id, jobs.spec FROM job_drawings JOIN jobs ON jobs.id = job_drawings.job_id
           WHERE job_drawings.board_id = ? ORDER BY job_drawings.position, jobs.rowid`,
        )
        .all(id) as { id: string; spec: string }[]
    ).map((each) => ({ ...(JSON.parse(each.spec) as object), id: each.id }));
    return {
      scope,
      doc: BoardDoc.parse({ ...JSON.parse(row.doc), workflows }),
      version: row.version,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Save a whiteboard, replacing what was there. The notes, shapes and arrows
   * are kept as one document. Each workflow on it is the drawing of a job:
   * the job is changed to what is drawn, or made, switched off, when it is
   * new. A job that is no longer drawn here only loses its drawing: it is
   * neither deleted nor switched off. A workflow whose id belongs to a job of
   * another workspace or agent, as on a copied whiteboard, becomes a new job
   * with an id of its own. Gives back the boards that lost a drawing because
   * a job drawn there is now drawn here, and the jobs that were changed or made.
   *
   * An agent's own board gets its row on its first save. A workspace's board
   * is never made by saving, only by createBoard, so that a save sent late by
   * another tab cannot bring back a board that was just deleted.
   */
  saveBoard(scope: BoardScope, ownerId: string, doc: BoardDoc): BoardRecord & { movedFrom: string[]; jobs: string[] } {
    const now = Date.now();
    const id = boardId(scope);
    const { workflows, ...drawing } = doc;
    const movedFrom: string[] = [];
    const jobs: string[] = [];
    this.db.transaction(() => {
      let groupId: string | null = null;
      if (scope.kind === "board") {
        const changed = this.db
          .prepare(`UPDATE boards SET doc = ?, version = version + 1, updated_at = ? WHERE id = ? AND group_id IS NOT NULL`)
          .run(JSON.stringify(drawing), now, id).changes;
        if (changed === 0) throw new Error(`There is no whiteboard ${id}.`);
        groupId = (this.db.prepare(`SELECT group_id FROM boards WHERE id = ?`).get(id) as { group_id: string }).group_id;
      } else {
        this.db
          .prepare(
            `INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at, name, created_at)
             VALUES (?, ?, NULL, ?, ?, 1, ?, 'Whiteboard', ?)
             ON CONFLICT(id) DO UPDATE SET doc = excluded.doc, version = boards.version + 1,
               updated_at = excluded.updated_at`,
          )
          .run(id, ownerId, scope.id, JSON.stringify(drawing), now, now);
      }
      const owner = groupId !== null ? { groupId } : { agentId: scope.id };
      const before = new Set(
        (this.db.prepare(`SELECT job_id FROM job_drawings WHERE board_id = ?`).all(id) as { job_id: string }[]).map((row) => row.job_id),
      );
      const kept = new Set<string>();
      const find = this.db.prepare(`SELECT group_id, agent_id, spec FROM jobs WHERE id = ?`);
      const drawnOn = this.db.prepare(`SELECT board_id FROM job_drawings WHERE job_id = ?`);
      const place = this.db.prepare(
        `INSERT INTO job_drawings (job_id, board_id, position) VALUES (?, ?, ?)
         ON CONFLICT(job_id) DO UPDATE SET board_id = excluded.board_id, position = excluded.position`,
      );
      workflows.forEach((workflow, position) => {
        let jobId = workflow.id;
        const existing = find.get(jobId) as { group_id: string | null; agent_id: string | null; spec: string } | undefined;
        const ours =
          existing !== undefined && ("groupId" in owner ? existing.group_id === owner.groupId : existing.agent_id === owner.agentId);
        if (existing !== undefined && !ours) {
          do jobId = newJobId();
          while (this.jobIdTaken(jobId));
        }
        const spec = JSON.stringify({ ...workflow, id: jobId });
        if (ours) {
          if (existing!.spec !== spec) {
            this.db.prepare(`UPDATE jobs SET spec = ?, version = version + 1, updated_at = ? WHERE id = ?`).run(spec, now, jobId);
            jobs.push(jobId);
          }
          const other = (drawnOn.get(jobId) as { board_id: string } | undefined)?.board_id;
          if (other !== undefined && other !== id) {
            movedFrom.push(other);
            this.db.prepare(`UPDATE boards SET version = version + 1, updated_at = ? WHERE id = ?`).run(now, other);
          }
        } else {
          this.insertJob({ id: jobId, ownerId, owner, workflow: { ...workflow, id: jobId }, effort: DEFAULT_JOB_EFFORT, enabled: false, now });
          jobs.push(jobId);
        }
        place.run(jobId, id, position);
        kept.add(jobId);
      });
      const undraw = this.db.prepare(`DELETE FROM job_drawings WHERE job_id = ? AND board_id = ?`);
      for (const jobId of before) if (!kept.has(jobId)) undraw.run(jobId, id);
    });
    return { ...this.getBoard(scope)!, movedFrom, jobs };
  }

  /** A workspace's pictures, oldest first. */
  listFiles(groupId: string): FileRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM workspace_files WHERE group_id = ? ORDER BY created_at, rowid`)
      .all(groupId) as FileRow[];
    return rows.map(toFile);
  }

  getFile(id: string): FileRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM workspace_files WHERE id = ?`).get(id) as FileRow | undefined;
    return row && toFile(row);
  }

  /** Forget a file's line. Its bytes are removed by whoever keeps them. */
  deleteFile(id: string): void {
    this.db.prepare(`DELETE FROM workspace_files WHERE id = ?`).run(id);
  }

  insertFile(file: Omit<FileRecord, "createdAt">, ownerId: string): FileRecord {
    this.db
      .prepare(
        `INSERT INTO workspace_files (id, owner_id, group_id, name, type, bytes, width, height, added_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(file.id, ownerId, file.groupId, file.name, file.type, file.bytes, file.width, file.height, file.addedBy, Date.now());
    return this.getFile(file.id)!;
  }

  listKanbanColumns(groupId: string): KanbanColumnRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, group_id, name, position, created_at, updated_at, updated_by
         FROM kanban_columns WHERE group_id = ? ORDER BY position, created_at`,
      )
      .all(groupId) as { id: string; group_id: string; name: string; position: number; created_at: number; updated_at: number; updated_by: string | null }[];
    return rows.map((row) => ({
      id: row.id,
      groupId: row.group_id,
      name: row.name,
      position: row.position,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by,
    }));
  }

  getKanbanColumn(id: string): KanbanColumnRecord | undefined {
    const row = this.db.prepare(`SELECT group_id FROM kanban_columns WHERE id = ?`).get(id) as { group_id: string } | undefined;
    return row ? this.listKanbanColumns(row.group_id).find((column) => column.id === id) : undefined;
  }

  /** Make columns at the right of the board, in the order given, in one step. */
  insertKanbanColumns(groupId: string, columns: { id: string; name: string }[], by: string | null, ownerId: string): void {
    const now = Date.now();
    const start = (this.db.prepare(`SELECT COUNT(*) AS n FROM kanban_columns WHERE group_id = ?`).get(groupId) as { n: number }).n;
    const insert = this.db.prepare(
      `INSERT INTO kanban_columns (id, owner_id, group_id, name, position, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.transaction(() => {
      columns.forEach((column, index) => insert.run(column.id, ownerId, groupId, column.name, start + index, now, now, by));
    });
  }

  renameKanbanColumn(id: string, name: string, by: string | null): void {
    this.db.prepare(`UPDATE kanban_columns SET name = ?, updated_at = ?, updated_by = ? WHERE id = ?`).run(name, Date.now(), by, id);
  }

  /** Put a workspace's columns in this order, from the left. Every column of the workspace must be named. */
  orderKanbanColumns(groupId: string, ids: string[], by: string | null): void {
    const now = Date.now();
    const place = this.db.prepare(
      `UPDATE kanban_columns SET position = ?, updated_at = ?, updated_by = ? WHERE id = ? AND group_id = ? AND position <> ?`,
    );
    this.db.transaction(() => ids.forEach((id, position) => place.run(position, now, by, id, groupId, position)));
  }

  /** Delete a column after moving its cards to the bottom of another, in one step. */
  deleteKanbanColumn(id: string, moveTo: string, by: string | null): void {
    const now = Date.now();
    this.db.transaction(() => {
      const moving = this.kanbanSiblings(id, null).map((card) => ({ id: card }));
      let next = this.kanbanSiblings(moveTo, null).length;
      const move = this.db.prepare(
        `UPDATE kanban_cards SET column_id = ?, position = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ?`,
      );
      for (const card of moving) move.run(moveTo, next++, now, by, card.id);
      // Sub-cards in the column go to the same column, and keep their places among their parent's sub-cards.
      this.db
        .prepare(
          `UPDATE kanban_cards SET column_id = ?, revision = revision + 1, updated_at = ?, updated_by = ?
             WHERE column_id = ? AND EXISTS (SELECT 1 FROM kanban_sub_cards s WHERE s.card_id = kanban_cards.id)`,
        )
        .run(moveTo, now, by, id);
      const groupId = (this.db.prepare(`SELECT group_id FROM kanban_columns WHERE id = ?`).get(id) as { group_id: string }).group_id;
      this.db.prepare(`DELETE FROM kanban_columns WHERE id = ?`).run(id);
      const left = this.db.prepare(`SELECT id FROM kanban_columns WHERE group_id = ? ORDER BY position, created_at`).all(groupId) as { id: string }[];
      const place = this.db.prepare(`UPDATE kanban_columns SET position = ? WHERE id = ?`);
      left.forEach((column, position) => place.run(position, column.id));
    });
  }

  listKanbanCards(groupId: string): KanbanCardRecord[] {
    const rows = this.db
      .prepare(`SELECT k.*, p.created_by AS created_by_person, p.updated_by AS updated_by_person, s.parent_id AS parent_id, x.start_date AS start_date, x.priority AS priority FROM kanban_cards k LEFT JOIN kanban_card_people p ON p.card_id = k.id LEFT JOIN kanban_sub_cards s ON s.card_id = k.id LEFT JOIN kanban_card_extras x ON x.card_id = k.id WHERE k.group_id = ? ORDER BY k.column_id, k.position, k.created_at`)
      .all(groupId) as KanbanCardRow[];
    return rows.map(toKanbanCard);
  }

  getKanbanCard(id: string): KanbanCardRecord | undefined {
    const row = this.db.prepare(`SELECT k.*, p.created_by AS created_by_person, p.updated_by AS updated_by_person, s.parent_id AS parent_id, x.start_date AS start_date, x.priority AS priority FROM kanban_cards k LEFT JOIN kanban_card_people p ON p.card_id = k.id LEFT JOIN kanban_sub_cards s ON s.card_id = k.id LEFT JOIN kanban_card_extras x ON x.card_id = k.id WHERE k.id = ?`).get(id) as KanbanCardRow | undefined;
    return row ? toKanbanCard(row) : undefined;
  }

  /** How many comments each card of a workspace has, by the card's id. */
  countKanbanComments(groupId: string): Map<string, number> {
    const rows = this.db
      .prepare(
        `SELECT c.card_id AS card, COUNT(*) AS n FROM kanban_comments c
         JOIN kanban_cards k ON k.id = c.card_id WHERE k.group_id = ? GROUP BY c.card_id`,
      )
      .all(groupId) as { card: string; n: number }[];
    return new Map(rows.map((row) => [row.card, row.n]));
  }

  /**
   * One page of a column's cards of the board, sub-cards left out, newest first, read from the database so that
   * the rest of the column is never loaded. `match` narrows the cards as the board's search and its "whose cards"
   * choice do (kanbanMatchSql).
   */
  listKanbanColumnPage(columnId: string, offset: number, limit: number, match: KanbanMatch = NO_KANBAN_MATCH): KanbanCardRecord[] {
    const where = kanbanMatchSql(match);
    return (
      this.db
        .prepare(
          `${KANBAN_CARD_SELECT} WHERE k.column_id = ? AND s.parent_id IS NULL${where.sql} ORDER BY k.created_at DESC, k.rowid DESC LIMIT ? OFFSET ?`,
        )
        .all(columnId, ...where.values, limit, offset) as KanbanCardRow[]
    ).map(toKanbanCard);
  }

  /** How many cards of the board each column holds, sub-cards left out, by the column's id; with `match`, those that match. */
  countKanbanTopCards(groupId: string, match: KanbanMatch = NO_KANBAN_MATCH): Map<string, number> {
    const where = kanbanMatchSql(match);
    const rows = this.db
      .prepare(
        `SELECT k.column_id AS col, COUNT(*) AS n FROM kanban_cards k LEFT JOIN kanban_sub_cards s ON s.card_id = k.id
         WHERE k.group_id = ? AND s.parent_id IS NULL${where.sql} GROUP BY k.column_id`,
      )
      .all(groupId, ...where.values) as { col: string; n: number }[];
    return new Map(rows.map((row) => [row.col, row.n]));
  }

  /** How many cards a workspace's board holds, sub-cards included. */
  countKanbanCards(groupId: string): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM kanban_cards WHERE group_id = ?`).get(groupId) as { n: number }).n;
  }

  /** Whether a card holds sub-cards. */
  kanbanHasSubCards(cardId: string): boolean {
    return this.db.prepare(`SELECT 1 AS one FROM kanban_sub_cards WHERE parent_id = ? LIMIT 1`).get(cardId) !== undefined;
  }

  /** A card's level: 1 for a card of the board, 2 for its sub-card, 3 for a sub-card of that. */
  kanbanCardLevel(cardId: string): number {
    const row = this.db
      .prepare(
        `WITH RECURSIVE up(id, n) AS (SELECT ?, 1 UNION ALL SELECT s.parent_id, up.n + 1 FROM kanban_sub_cards s JOIN up ON s.card_id = up.id WHERE up.n < 8)
         SELECT MAX(n) AS n FROM up`,
      )
      .get(cardId) as { n: number };
    return row.n;
  }

  /** Every card under a card, at every level, its sub-cards first. */
  kanbanCardsUnder(cardId: string): string[] {
    return (
      this.db
        .prepare(
          `WITH RECURSIVE down(id, n) AS (SELECT card_id, 1 FROM kanban_sub_cards WHERE parent_id = ? UNION ALL SELECT s.card_id, down.n + 1 FROM kanban_sub_cards s JOIN down ON s.parent_id = down.id WHERE down.n < 8)
           SELECT id FROM down ORDER BY n`,
        )
        .all(cardId) as { id: string }[]
    ).map((row) => row.id);
  }

  /** How many levels a card and the cards under it take: 1 for a card with no sub-cards, 2 when its sub-cards hold none, and so on. */
  kanbanCardDepth(cardId: string): number {
    const row = this.db
      .prepare(
        `WITH RECURSIVE down(id, n) AS (SELECT ?, 1 UNION ALL SELECT s.card_id, down.n + 1 FROM kanban_sub_cards s JOIN down ON s.parent_id = down.id WHERE down.n < 8)
         SELECT MAX(n) AS n FROM down`,
      )
      .get(cardId) as { n: number };
    return row.n;
  }

  /** Make a card an epic, in its first state, draft. */
  insertKanbanEpic(cardId: string, specPage: string | null, specName: string | null): void {
    this.db.prepare(`INSERT INTO kanban_epics (card_id, spec_page, spec_name, state, agent_id, created_at) VALUES (?, ?, ?, 'draft', NULL, ?)`).run(cardId, specPage, specName, Date.now());
  }

  /** For some cards, the epic each is, when it is one. */
  listKanbanEpics(cardIds: string[]): Map<string, KanbanEpicRecord> {
    const epics = new Map<string, KanbanEpicRecord>();
    for (const row of inChunks(cardIds, (ids, marks) => this.db.prepare(`SELECT * FROM kanban_epics WHERE card_id IN (${marks})`).all(...ids) as KanbanEpicRow[])) {
      epics.set(row.card_id, { cardId: row.card_id, specPage: row.spec_page, specName: row.spec_name, state: row.state as KanbanEpicState, agentId: row.agent_id, createdAt: row.created_at });
    }
    return epics;
  }

  /** Change an epic's state, and with `agentId`, the agent that does its work. */
  setKanbanEpicState(cardId: string, state: KanbanEpicState, agentId?: string | null): void {
    if (agentId === undefined) this.db.prepare(`UPDATE kanban_epics SET state = ? WHERE card_id = ?`).run(state, cardId);
    else this.db.prepare(`UPDATE kanban_epics SET state = ?, agent_id = ? WHERE card_id = ?`).run(state, agentId, cardId);
  }

  /** For some cards, the areas each changes, in their order. */
  listKanbanAreas(cardIds: string[]): Map<string, string[]> {
    const areas = new Map<string, string[]>();
    for (const row of inChunks(cardIds, (ids, marks) => this.db.prepare(`SELECT card_id, area FROM kanban_card_areas WHERE card_id IN (${marks}) ORDER BY rowid`).all(...ids) as { card_id: string; area: string }[])) {
      areas.set(row.card_id, [...(areas.get(row.card_id) ?? []), row.area]);
    }
    return areas;
  }

  /** Replace the areas a card changes. */
  setKanbanAreas(cardId: string, areas: string[]): void {
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM kanban_card_areas WHERE card_id = ?`).run(cardId);
      for (const area of areas) this.db.prepare(`INSERT OR IGNORE INTO kanban_card_areas (card_id, area) VALUES (?, ?)`).run(cardId, area);
    });
  }

  /** For some cards, the hand-over note each has. */
  listKanbanHandovers(cardIds: string[]): Map<string, { note: string; by: string | null; at: number }> {
    const notes = new Map<string, { note: string; by: string | null; at: number }>();
    for (const row of inChunks(cardIds, (ids, marks) => this.db.prepare(`SELECT * FROM kanban_card_handovers WHERE card_id IN (${marks})`).all(...ids) as { card_id: string; note: string; by_name: string | null; at: number }[])) {
      notes.set(row.card_id, { note: row.note, by: row.by_name, at: row.at });
    }
    return notes;
  }

  /** Keep a card's hand-over note, in place of an earlier one. */
  setKanbanHandover(cardId: string, note: string, by: string | null): void {
    this.db
      .prepare(`INSERT INTO kanban_card_handovers (card_id, note, by_name, at) VALUES (?, ?, ?, ?) ON CONFLICT(card_id) DO UPDATE SET note = excluded.note, by_name = excluded.by_name, at = excluded.at`)
      .run(cardId, note, by, Date.now());
  }

  /** For some cards, the cards each waits for, with their title and column, in the order they were added. */
  listKanbanWaits(cardIds: string[]): Map<string, { id: string; title: string; columnId: string }[]> {
    const waits = new Map<string, { id: string; title: string; columnId: string }[]>();
    for (const row of inChunks(cardIds, (ids, marks) =>
      this.db
        .prepare(`SELECT w.card_id AS card, k.id, k.title, k.column_id AS col FROM kanban_card_waits w JOIN kanban_cards k ON k.id = w.waits_for WHERE w.card_id IN (${marks}) ORDER BY w.rowid`)
        .all(...ids) as { card: string; id: string; title: string; col: string }[],
    )) {
      const list = waits.get(row.card) ?? [];
      list.push({ id: row.id, title: row.title, columnId: row.col });
      waits.set(row.card, list);
    }
    return waits;
  }

  /** The cards that wait for any of some cards. */
  listKanbanWaiters(cardIds: string[]): { cardId: string; waitsFor: string }[] {
    return inChunks(cardIds, (ids, marks) =>
      this.db.prepare(`SELECT card_id AS cardId, waits_for AS waitsFor FROM kanban_card_waits WHERE waits_for IN (${marks})`).all(...ids) as { cardId: string; waitsFor: string }[],
    );
  }

  /** Replace the cards a card waits for. */
  setKanbanWaits(cardId: string, waitsFor: string[]): void {
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM kanban_card_waits WHERE card_id = ?`).run(cardId);
      for (const id of waitsFor) this.db.prepare(`INSERT INTO kanban_card_waits (card_id, waits_for) VALUES (?, ?)`).run(cardId, id);
    });
  }

  /** The sub-cards of some cards, in their order. */
  listKanbanSubCardsOf(parentIds: string[]): KanbanCardRecord[] {
    return inChunks(parentIds, (ids, marks) =>
      this.db
        .prepare(`${KANBAN_CARD_SELECT} WHERE s.parent_id IN (${marks}) ORDER BY k.position, k.created_at`)
        .all(...ids) as KanbanCardRow[],
    ).map(toKanbanCard);
  }

  /**
   * For some cards, what their faces show beside their own fields: how many comments and files each has, its
   * question, and for a card holding sub-cards, how many it holds and how many are in `finishedColumnId`.
   */
  kanbanCardFacts(cardIds: string[], finishedColumnId: string | null): {
    comments: Map<string, number>;
    files: Map<string, number>;
    asks: Map<string, KanbanAskRecord>;
    subCards: Map<string, { total: number; done: number }>;
  } {
    const comments = new Map<string, number>();
    const files = new Map<string, number>();
    const asks = new Map<string, KanbanAskRecord>();
    const subCards = new Map<string, { total: number; done: number }>();
    for (const row of inChunks(cardIds, (ids, marks) => this.db.prepare(`SELECT card_id AS card, COUNT(*) AS n FROM kanban_comments WHERE card_id IN (${marks}) GROUP BY card_id`).all(...ids) as { card: string; n: number }[])) {
      comments.set(row.card, row.n);
    }
    for (const row of inChunks(cardIds, (ids, marks) => this.db.prepare(`SELECT card_id AS card, COUNT(*) AS n FROM kanban_card_files WHERE card_id IN (${marks}) GROUP BY card_id`).all(...ids) as { card: string; n: number }[])) {
      files.set(row.card, row.n);
    }
    for (const row of inChunks(cardIds, (ids, marks) => this.db.prepare(`SELECT * FROM kanban_card_asks WHERE card_id IN (${marks})`).all(...ids) as KanbanAskRow[])) {
      asks.set(row.card_id, toKanbanAsk(row));
    }
    for (const row of inChunks(cardIds, (ids, marks) =>
      this.db
        .prepare(
          `SELECT s.parent_id AS card, COUNT(*) AS n, SUM(CASE WHEN k.column_id = ? THEN 1 ELSE 0 END) AS done
           FROM kanban_sub_cards s JOIN kanban_cards k ON k.id = s.card_id WHERE s.parent_id IN (${marks}) GROUP BY s.parent_id`,
        )
        .all(finishedColumnId ?? "", ...ids) as { card: string; n: number; done: number | null }[],
    )) {
      subCards.set(row.card, { total: row.n, done: row.done ?? 0 });
    }
    return { comments, files, asks, subCards };
  }

  /**
   * The cards of a board given to an agent, outside the finished column, with the agent's id: the cards whose tile can
   * show what the agent does with them (card kcard_669f08a4a7).
   */
  listKanbanAgentCards(groupId: string, finishedColumnId: string | null): { cardId: string; agentId: string }[] {
    return this.db
      .prepare(
        `SELECT id AS cardId, assignee AS agentId FROM kanban_cards
         WHERE group_id = ? AND column_id <> ? AND assignee IS NOT NULL AND assignee <> 'owner' AND assignee NOT LIKE 'person:%'`,
      )
      .all(groupId, finishedColumnId ?? "") as { cardId: string; agentId: string }[];
  }

  /**
   * The cards of a workspace, sub-cards included, that are given to the Owners or to a person, outside
   * `finishedColumnId`, and not yet answered or marked done: the cards Waiting on you can show.
   */
  listKanbanCardsForPeople(groupId: string, finishedColumnId: string | null): KanbanCardRecord[] {
    return (
      this.db
        .prepare(
          `${KANBAN_CARD_SELECT} LEFT JOIN kanban_card_asks a ON a.card_id = k.id
           WHERE k.group_id = ? AND (k.assignee = 'owner' OR k.assignee LIKE 'person:%') AND k.column_id <> ? AND a.answered_at IS NULL
           ORDER BY k.created_at DESC, k.rowid DESC`,
        )
        .all(groupId, finishedColumnId ?? "") as KanbanCardRow[]
    ).map(toKanbanCard);
  }

  /**
   * Make a card at a place in its column, moving the cards below it down by one. A sub-card is placed among its
   * parent's sub-cards instead, and the database refuses a parent that breaks the rules of sub-cards.
   */
  insertKanbanCard(
    card: Omit<KanbanCardRecord, "position" | "revision" | "createdAt" | "updatedAt" | "updatedBy">,
    index: number | null,
    ownerId: string,
  ): KanbanCardRecord {
    const now = Date.now();
    const parentId = card.parentId ?? null;
    this.db.transaction(() => {
      const count = this.kanbanSiblings(card.columnId, parentId).length;
      const at = index === null ? count : Math.max(0, Math.min(index, count));
      const shift = this.db.prepare(`UPDATE kanban_cards SET position = position + 1 WHERE id = ? AND position >= ?`);
      for (const other of this.kanbanSiblings(card.columnId, parentId)) shift.run(other, at);
      this.db
        .prepare(
          `INSERT INTO kanban_cards
             (id, owner_id, group_id, column_id, title, description, assignee, due_date, labels, position, revision, created_at, created_by, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        )
        .run(
          card.id,
          ownerId,
          card.groupId,
          card.columnId,
          card.title,
          card.description,
          card.assignee,
          card.dueDate,
          JSON.stringify(card.labels),
          at,
          now,
          card.createdBy,
          now,
          card.createdBy,
        );
      if (parentId !== null) this.db.prepare(`INSERT INTO kanban_sub_cards (card_id, parent_id) VALUES (?, ?)`).run(card.id, parentId);
      if (card.startDate || card.priority) this.saveKanbanExtras(card.id, card.startDate ?? null, card.priority ?? null);
    });
    return this.getKanbanCard(card.id)!;
  }

  /** A card's place from the top of its column, among the column's cards of the board other than `leaving`. */
  kanbanPlaceInColumn(card: Pick<KanbanCardRecord, "id" | "columnId">, leaving: string): number {
    return this.kanbanSiblings(card.columnId, null)
      .filter((id) => id !== leaving)
      .indexOf(card.id);
  }

  /** The cards that share a place with a card, in order: the board's cards of a column, or a parent's sub-cards. */
  private kanbanSiblings(columnId: string, parentId: string | null): string[] {
    const rows =
      parentId === null
        ? this.db
            .prepare(`SELECT k.id FROM kanban_cards k WHERE k.column_id = ? AND NOT EXISTS (SELECT 1 FROM kanban_sub_cards s WHERE s.card_id = k.id) ORDER BY k.position, k.created_at`)
            .all(columnId)
        : this.db.prepare(`SELECT k.id FROM kanban_cards k JOIN kanban_sub_cards s ON s.card_id = k.id WHERE s.parent_id = ? ORDER BY k.position, k.created_at`).all(parentId);
    return (rows as { id: string }[]).map((row) => row.id);
  }

  /** Keep a card's start day and priority. */
  private saveKanbanExtras(cardId: string, startDate: string | null, priority: KanbanPriority | null): void {
    this.db
      .prepare(
        `INSERT INTO kanban_card_extras (card_id, start_date, priority) VALUES (?, ?, ?)
         ON CONFLICT(card_id) DO UPDATE SET start_date = excluded.start_date, priority = excluded.priority`,
      )
      .run(cardId, startDate, priority);
  }

  /** Change a card's own fields. Its place is changed by moveKanbanCard, and its parent by setKanbanParent. */
  updateKanbanCard(
    id: string,
    change: Pick<KanbanCardRecord, "title" | "description" | "assignee" | "dueDate" | "labels"> & Partial<Pick<KanbanCardRecord, "startDate" | "priority">>,
    by: string | null,
  ): void {
    const card = this.getKanbanCard(id);
    if (!card) return;
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE kanban_cards SET title = ?, description = ?, assignee = ?, due_date = ?, labels = ?,
             revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ?`,
        )
        .run(change.title, change.description, change.assignee, change.dueDate, JSON.stringify(change.labels), Date.now(), by, id);
      const startDate = change.startDate === undefined ? (card.startDate ?? null) : change.startDate;
      const priority = change.priority === undefined ? (card.priority ?? null) : change.priority;
      if (startDate !== (card.startDate ?? null) || priority !== (card.priority ?? null)) this.saveKanbanExtras(id, startDate, priority);
    });
  }

  /**
   * Move a card to a place in a column, which may be its own. The cards it
   * leaves and the cards it joins are numbered again from 0, in one step, so
   * that no two cards of a column ever share a place. A sub-card only changes
   * column: its place is among its parent's sub-cards, which stays.
   */
  moveKanbanCard(id: string, columnId: string, index: number, by: string | null): void {
    const now = Date.now();
    this.db.transaction(() => {
      const card = this.getKanbanCard(id)!;
      if (card.parentId) {
        this.db
          .prepare(`UPDATE kanban_cards SET column_id = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ?`)
          .run(columnId, now, by, id);
        return;
      }
      const order = (column: string) => this.kanbanSiblings(column, null).filter((other) => other !== id);
      const place = this.db.prepare(`UPDATE kanban_cards SET position = ? WHERE id = ? AND position <> ?`);
      if (card.columnId !== columnId) order(card.columnId).forEach((other, position) => place.run(position, other, position));
      const joined = order(columnId);
      const at = Math.max(0, Math.min(index, joined.length));
      joined.splice(at, 0, id);
      joined.forEach((other, position) => {
        if (other !== id) place.run(position, other, position);
      });
      this.db
        .prepare(
          `UPDATE kanban_cards SET column_id = ?, position = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ?`,
        )
        .run(columnId, at, now, by, id);
    });
  }

  /**
   * Put a card inside another, at the end of its sub-cards, or with null take a sub-card out to the bottom of its
   * column on the board. The places it leaves are numbered again. The database refuses a parent that breaks the
   * rules of sub-cards, and then nothing changes.
   */
  setKanbanParent(id: string, parentId: string | null, by: string | null): void {
    const now = Date.now();
    this.db.transaction(() => {
      const card = this.getKanbanCard(id)!;
      const before = card.parentId ?? null;
      if (before === parentId) return;
      const left = this.kanbanSiblings(card.columnId, before).filter((other) => other !== id);
      const at = this.kanbanSiblings(card.columnId, parentId).filter((other) => other !== id).length;
      if (parentId === null) this.db.prepare(`DELETE FROM kanban_sub_cards WHERE card_id = ?`).run(id);
      else this.db.prepare(`INSERT INTO kanban_sub_cards (card_id, parent_id) VALUES (?, ?) ON CONFLICT(card_id) DO UPDATE SET parent_id = excluded.parent_id`).run(id, parentId);
      this.db.prepare(`UPDATE kanban_cards SET position = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ?`).run(at, now, by, id);
      const place = this.db.prepare(`UPDATE kanban_cards SET position = ? WHERE id = ? AND position <> ?`);
      left.forEach((other, position) => place.run(position, other, position));
    });
  }

  /** Delete a card. Its sub-cards go with it, as the database's rule says, and the places it leaves are numbered again. */
  deleteKanbanCard(id: string): void {
    this.db.transaction(() => {
      const card = this.getKanbanCard(id);
      if (!card) return;
      this.db.prepare(`DELETE FROM kanban_cards WHERE id = ?`).run(id);
      const place = this.db.prepare(`UPDATE kanban_cards SET position = ? WHERE id = ? AND position <> ?`);
      this.kanbanSiblings(card.columnId, card.parentId ?? null).forEach((other, position) => place.run(position, other, position));
    });
  }

  /** Write a line of a card's history. */
  /** Add what an agent of a workspace spent on model use to its month, as "YYYY-MM". */
  addSpending(groupId: string, agent: { id: string; name: string }, month: string, usd: number): void {
    this.db
      .prepare(
        `INSERT INTO workspace_spending (group_id, agent_id, agent_name, month, usd) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(group_id, agent_id, month) DO UPDATE SET usd = usd + excluded.usd, agent_name = excluded.agent_name`,
      )
      .run(groupId, agent.id, agent.name, month, usd);
  }

  /** What a workspace's agents spent on model use, by month and agent, newest month first, for the last `months` months. */
  spending(groupId: string, months: number): { month: string; agentId: string; agentName: string; usd: number }[] {
    const rows = this.db
      .prepare(`SELECT month, agent_id, agent_name, usd FROM workspace_spending WHERE group_id = ? ORDER BY month DESC, usd DESC`)
      .all(groupId) as { month: string; agent_id: string; agent_name: string; usd: number }[];
    const kept = [...new Set(rows.map((row) => row.month))].slice(0, months);
    return rows.filter((row) => kept.includes(row.month)).map((row) => ({ month: row.month, agentId: row.agent_id, agentName: row.agent_name, usd: row.usd }));
  }

  /** Note one thing an agent of a workspace did. Only the newest `keep` of each workspace are kept. */
  addActivity(entry: Omit<WorkspaceActivity, "id">, groupId: string, keep = ACTIVITY_KEEP): void {
    const made = this.db
      .prepare(
        `INSERT INTO workspace_activity (group_id, agent_id, agent_name, at, kind, what, service, account, item_id, link, session_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(groupId, entry.agent.id, entry.agent.name, entry.at, entry.kind, entry.what, entry.service, entry.account, entry.itemId, entry.link, entry.sessionId);
    if (entry.versionBefore !== null && entry.versionBefore !== undefined) {
      this.db
        .prepare(`INSERT INTO workspace_activity_versions (activity_id, group_id, version_before) VALUES (?, ?, ?)`)
        .run(Number(made.lastInsertRowid), groupId, entry.versionBefore);
    }
    // Trimmed now and then rather than at each entry: one entry in a hundred looks for older ones to drop.
    if (Number(made.lastInsertRowid) % 100 === 0) {
      const cut = this.db.prepare(`SELECT id FROM workspace_activity WHERE group_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?`).get(groupId, keep) as { id: number } | undefined;
      if (cut) {
        this.db.prepare(`DELETE FROM workspace_activity_versions WHERE group_id = ? AND activity_id <= ?`).run(groupId, cut.id);
        this.db.prepare(`DELETE FROM workspace_activity WHERE group_id = ? AND id <= ?`).run(groupId, cut.id);
      }
    }
  }

  /** A workspace's record of its agents' actions, newest first, before an entry's id when one is given. */
  activity(groupId: string, before: number | null, limit: number): ActivityPage {
    const rows = this.db
      .prepare(
        `SELECT a.id, a.agent_id, a.agent_name, a.at, a.kind, a.what, a.service, a.account, a.item_id, v.version_before, a.link, a.session_id
           FROM workspace_activity a
           LEFT JOIN workspace_activity_versions v ON v.activity_id = a.id
          WHERE a.group_id = ? AND a.id < ? ORDER BY a.id DESC LIMIT ?`,
      )
      .all(groupId, before ?? Number.MAX_SAFE_INTEGER, limit + 1) as {
      id: number; agent_id: string; agent_name: string; at: number; kind: ActivityKind; what: string;
      service: string | null; account: string | null; item_id: string | null; version_before: number | null; link: string | null; session_id: string | null;
    }[];
    return {
      entries: rows.slice(0, limit).map((row) => ({
        id: row.id,
        at: row.at,
        agent: { id: row.agent_id, name: row.agent_name },
        kind: row.kind,
        what: row.what,
        service: row.service,
        account: row.account,
        itemId: row.item_id,
        versionBefore: row.version_before,
        link: row.link,
        sessionId: row.session_id,
      })),
      more: rows.length > limit,
    };
  }

  addKanbanHistory(cardId: string, what: string, byName: string | null, byPerson: string | null): void {
    this.db.prepare(`INSERT INTO kanban_card_history (card_id, what, by_name, by_person, created_at) VALUES (?, ?, ?, ?, ?)`).run(cardId, what, byName, byPerson, Date.now());
  }

  /** A card's history, oldest first. */
  listKanbanHistory(cardId: string): KanbanHistoryRecord[] {
    const rows = this.db.prepare(`SELECT * FROM kanban_card_history WHERE card_id = ? ORDER BY id`).all(cardId) as {
      id: number;
      card_id: string;
      what: string;
      by_name: string | null;
      by_person: string | null;
      created_at: number;
    }[];
    return rows.map((row) => ({ id: row.id, cardId: row.card_id, what: row.what, byName: row.by_name, byPerson: row.by_person, createdAt: row.created_at }));
  }

  /** Attach a file of the workspace to a card. Attaching it twice keeps the first. */
  attachKanbanFile(cardId: string, fileId: string, by: string | null, person: string | null): void {
    this.db
      .prepare(`INSERT INTO kanban_card_files (card_id, file_id, added_by, added_by_person, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(card_id, file_id) DO NOTHING`)
      .run(cardId, fileId, by, person, Date.now());
  }

  /** Take a file off a card. The file itself stays in the workspace. Says whether it was on the card. */
  detachKanbanFile(cardId: string, fileId: string): boolean {
    return this.db.prepare(`DELETE FROM kanban_card_files WHERE card_id = ? AND file_id = ?`).run(cardId, fileId).changes > 0;
  }

  /** The files attached to a card, oldest first. */
  listKanbanFiles(cardId: string): KanbanCardFileRecord[] {
    const rows = this.db
      .prepare(
        `SELECT a.card_id, a.file_id, a.added_by, a.added_by_person, a.created_at, f.name, f.type, f.bytes
           FROM kanban_card_files a JOIN workspace_files f ON f.id = a.file_id WHERE a.card_id = ? ORDER BY a.created_at, a.file_id`,
      )
      .all(cardId) as {
      card_id: string;
      file_id: string;
      added_by: string | null;
      added_by_person: string | null;
      created_at: number;
      name: string;
      type: string;
      bytes: number;
    }[];
    return rows.map((row) => ({
      cardId: row.card_id,
      fileId: row.file_id,
      name: row.name,
      type: row.type,
      bytes: row.bytes,
      addedBy: row.added_by,
      addedByPerson: row.added_by_person,
      createdAt: row.created_at,
    }));
  }

  /** How many files each card of a workspace has, by the card's id. */
  countKanbanFiles(groupId: string): Map<string, number> {
    const rows = this.db
      .prepare(`SELECT a.card_id AS card, COUNT(*) AS n FROM kanban_card_files a JOIN kanban_cards k ON k.id = a.card_id WHERE k.group_id = ? GROUP BY a.card_id`)
      .all(groupId) as { card: string; n: number }[];
    return new Map(rows.map((row) => [row.card, row.n]));
  }

  /**
   * Everything kept about some cards, row by row, for a card that moves to another workspace or is exported: the
   * cards themselves and every table that holds something of a card. Files are listed with what each file is; their
   * bytes are copied by whoever moves the cards. A table that holds something of a card and is not packed here is
   * found by a test (kanban-moves.test.ts), so that nothing is left behind by a move.
   */
  packKanbanRows(cardIds: string[]): KanbanPackRows {
    const rows: KanbanPackRows = { cards: [], comments: [], commentPeople: [], files: [], fileInfo: [] };
    for (const table of KANBAN_CARD_TABLES) rows[table] = [];
    if (cardIds.length === 0) return rows;
    const marks = cardIds.map(() => "?").join(", ");
    rows.cards = this.db.prepare(`SELECT * FROM kanban_cards WHERE id IN (${marks})`).all(...cardIds) as Record<string, unknown>[];
    rows.comments = this.db.prepare(`SELECT * FROM kanban_comments WHERE card_id IN (${marks}) ORDER BY created_at, id`).all(...cardIds) as Record<string, unknown>[];
    rows.commentPeople = this.db
      .prepare(`SELECT p.* FROM kanban_comment_people p JOIN kanban_comments c ON c.id = p.comment_id WHERE c.card_id IN (${marks})`)
      .all(...cardIds) as Record<string, unknown>[];
    for (const table of KANBAN_CARD_TABLES) {
      rows[table] = this.db.prepare(`SELECT * FROM ${table} WHERE card_id IN (${marks})`).all(...cardIds) as Record<string, unknown>[];
    }
    rows.files = this.db.prepare(`SELECT * FROM kanban_card_files WHERE card_id IN (${marks})`).all(...cardIds) as Record<string, unknown>[];
    rows.fileInfo = this.db
      .prepare(`SELECT DISTINCT f.* FROM workspace_files f JOIN kanban_card_files a ON a.file_id = f.id WHERE a.card_id IN (${marks})`)
      .all(...cardIds) as Record<string, unknown>[];
    return rows;
  }

  /**
   * Write packed cards into a workspace, as `packKanbanRows` gave them, with the changes the move makes to each card
   * (its workspace, column, place and person). A card already in this database is skipped with everything of it, so
   * that a move run again after it stopped never makes a second copy. Answers the ids of the cards written.
   */
  unpackKanbanRows(rows: KanbanPackRows, change: (card: Record<string, unknown>) => Record<string, unknown>, fileIds: Map<string, string>): string[] {
    const written: string[] = [];
    this.db.transaction(() => {
      const there = this.db.prepare(`SELECT 1 FROM kanban_cards WHERE id = ?`);
      const fresh = new Set<string>();
      for (const card of rows.cards) if (!there.get(card.id as string)) fresh.add(card.id as string);
      // Parents first, so that a sub-card's row can name a card that is there.
      const ordered = rows.cards.filter((card) => fresh.has(card.id as string));
      for (const card of ordered) this.insertRow("kanban_cards", change(card));
      for (const comment of rows.comments) if (fresh.has(comment.card_id as string)) this.insertRow("kanban_comments", comment);
      const commentCards = new Map(rows.comments.map((comment) => [comment.id as string, comment.card_id as string]));
      for (const person of rows.commentPeople) if (fresh.has(commentCards.get(person.comment_id as string) ?? "")) this.insertRow("kanban_comment_people", person);
      for (const table of KANBAN_CARD_TABLES) {
        const list = rows[table] ?? [];
        // The sub-card and wait rows go last, once every card they name is written.
        if (table === "kanban_sub_cards" || table === "kanban_card_waits") continue;
        for (const row of list) {
          if (!fresh.has(row.card_id as string)) continue;
          const { id: _id, ...rest } = row;
          // An epic's agent stays in its own workspace, so a moved epic has none, and one that ran waits paused.
          const epic = table === "kanban_epics" ? { ...row, agent_id: null, state: row.state === "running" ? "paused" : row.state } : row;
          this.insertRow(table, table === "kanban_card_history" ? rest : epic);
        }
      }
      for (const row of rows.kanban_sub_cards ?? []) {
        if (fresh.has(row.card_id as string) && fresh.has(row.parent_id as string)) this.insertRow("kanban_sub_cards", row);
      }
      for (const row of rows.kanban_card_waits ?? []) {
        if (fresh.has(row.card_id as string) && fresh.has(row.waits_for as string)) this.insertRow("kanban_card_waits", row);
      }
      for (const row of rows.files) {
        const file = fileIds.get(row.file_id as string);
        if (fresh.has(row.card_id as string) && file) this.insertRow("kanban_card_files", { ...row, file_id: file });
      }
      written.push(...fresh);
    });
    return written;
  }

  /**
   * Insert a row of one of the board's tables, by the names of its columns. The rows come from `packKanbanRows`, in
   * this database or another workspace's, so the table must be one of the board's and each name a plain word.
   */
  private insertRow(table: string, row: Record<string, unknown>): void {
    if (!KANBAN_PACK_TABLES.has(table)) throw new Error(`"${table}" is not a table of the board.`);
    const names = Object.keys(row).filter((name) => /^[a-z_]+$/.test(name));
    this.db.prepare(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...names.map((name) => row[name] as SqlValue));
  }

  /** Every card of a workspace's board, by id, with the card each sub-card sits inside. */
  kanbanCardIds(groupId: string): { id: string; parentId: string | null }[] {
    return (
      this.db.prepare(`SELECT k.id, s.parent_id FROM kanban_cards k LEFT JOIN kanban_sub_cards s ON s.card_id = k.id WHERE k.group_id = ?`).all(groupId) as {
        id: string;
        parent_id: string | null;
      }[]
    ).map((row) => ({ id: row.id, parentId: row.parent_id }));
  }

  /** Whether a card has an email waiting for the person's yes. */
  kanbanCardWaitsToAct(cardId: string): boolean {
    return this.db.prepare(`SELECT 1 FROM email_pending_sends WHERE card_id = ?`).get(cardId) !== undefined;
  }

  /** Keep the record of cards moved into or out of a workspace. */
  noteKanbanMove(move: Omit<KanbanMoveRecord, "id">): void {
    this.db
      .prepare(`INSERT INTO kanban_moves (group_id, direction, other_group_id, other_name, card_ids, by_person, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(move.groupId, move.direction, move.otherGroupId, move.otherName, JSON.stringify(move.cardIds), move.byPerson, move.createdAt);
  }

  /** A workspace's record of cards moved in and out, newest first. */
  listKanbanMoves(groupId: string): KanbanMoveRecord[] {
    const rows = this.db.prepare(`SELECT * FROM kanban_moves WHERE group_id = ? ORDER BY id DESC`).all(groupId) as {
      id: number;
      group_id: string;
      direction: "in" | "out";
      other_group_id: string;
      other_name: string;
      card_ids: string;
      by_person: string | null;
      created_at: number;
    }[];
    return rows.map((row) => ({
      id: row.id,
      groupId: row.group_id,
      direction: row.direction,
      otherGroupId: row.other_group_id,
      otherName: row.other_name,
      cardIds: JSON.parse(row.card_ids) as string[],
      byPerson: row.by_person,
      createdAt: row.created_at,
    }));
  }

  getWorkspaceExport(groupId: string): ExportRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM workspace_exports WHERE group_id = ?`).get(groupId) as WorkspaceExportRow | undefined;
    return row ? toWorkspaceExport(row) : undefined;
  }

  listWorkspaceExports(): ExportRecord[] {
    return (this.db.prepare(`SELECT * FROM workspace_exports ORDER BY created_at`).all() as WorkspaceExportRow[]).map(toWorkspaceExport);
  }

  /** Keep a workspace's export settings, made now or changed. */
  saveWorkspaceExport(groupId: string, settings: ExportSettings, setBy: string | null, at: number): void {
    this.db
      .prepare(
        `INSERT INTO workspace_exports (group_id, settings, set_by, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(group_id) DO UPDATE SET settings = excluded.settings, set_by = excluded.set_by`,
      )
      .run(groupId, JSON.stringify(settings), setBy, at);
  }

  deleteWorkspaceExport(groupId: string): void {
    this.db.prepare(`DELETE FROM workspace_exports WHERE group_id = ?`).run(groupId);
  }

  /** How a try went: a success clears the failures, a failure counts one more. */
  noteWorkspaceExport(groupId: string, result: { at: number; ok: boolean; error: string | null; folder: string | null }): void {
    if (result.ok) {
      this.db
        .prepare(`UPDATE workspace_exports SET failures = 0, last_attempt_at = ?, last_success_at = ?, last_error = NULL, last_folder = ? WHERE group_id = ?`)
        .run(result.at, result.at, result.folder, groupId);
    } else {
      this.db.prepare(`UPDATE workspace_exports SET failures = failures + 1, last_attempt_at = ?, last_error = ? WHERE group_id = ?`).run(result.at, result.error, groupId);
    }
  }

  setWorkspaceExportNotice(groupId: string, cardId: string | null): void {
    this.db.prepare(`UPDATE workspace_exports SET notice_card = ? WHERE group_id = ?`).run(cardId, groupId);
  }

  /** The jobs that belonged to Visibility and wait to be given to their workspace's first agent, oldest first. */
  jobsFromVisibility(): { jobId: string; groupId: string }[] {
    return (this.db.prepare(`SELECT job_id, group_id FROM jobs_from_visibility ORDER BY rowid`).all() as { job_id: string; group_id: string }[]).map((row) => ({
      jobId: row.job_id,
      groupId: row.group_id,
    }));
  }

  /** Forget a job that belonged to Visibility once it is handed over. */
  forgetJobFromVisibility(jobId: string): void {
    this.db.prepare(`DELETE FROM jobs_from_visibility WHERE job_id = ?`).run(jobId);
  }

  /** Keep the person who made a change to a card, or forget the last one when an agent made it. */
  noteKanbanPerson(cardId: string, personId: string | null, created = false): void {
    this.db
      .prepare(
        `INSERT INTO kanban_card_people (card_id, created_by, updated_by) VALUES (?, ?, ?)
         ON CONFLICT(card_id) DO UPDATE SET updated_by = excluded.updated_by${created ? ", created_by = excluded.created_by" : ""}`,
      )
      .run(cardId, created ? personId : null, personId);
  }

  /** The questions on a workspace's cards, by card. */
  listKanbanAsks(groupId: string): Map<string, KanbanAskRecord> {
    const rows = this.db
      .prepare(`SELECT a.* FROM kanban_card_asks a JOIN kanban_cards k ON k.id = a.card_id WHERE k.group_id = ?`)
      .all(groupId) as KanbanAskRow[];
    return new Map(rows.map((row) => [row.card_id, toKanbanAsk(row)]));
  }

  getKanbanAsk(cardId: string): KanbanAskRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM kanban_card_asks WHERE card_id = ?`).get(cardId) as KanbanAskRow | undefined;
    return row ? toKanbanAsk(row) : undefined;
  }

  /** Put a question on a card, or replace the one it has, with no answer yet. */
  saveKanbanAsk(ask: Omit<KanbanAskRecord, "answer">): void {
    this.db
      .prepare(
        `INSERT INTO kanban_card_asks (card_id, kind, choices, multiple, button, asker, asker_name, conversation) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(card_id) DO UPDATE SET kind = excluded.kind, choices = excluded.choices, multiple = excluded.multiple, button = excluded.button,
           asker = excluded.asker, asker_name = excluded.asker_name, conversation = excluded.conversation,
           answer_text = NULL, answer_choices = NULL, answered_at = NULL, answered_by = NULL, answered_by_name = NULL`,
      )
      .run(ask.cardId, ask.kind, JSON.stringify(ask.choices), ask.multiple ? 1 : 0, ask.button, ask.asker, ask.askerName, ask.conversation);
  }

  /**
   * Keep the answer to a card's question. Only a question not yet answered takes one, so that two people answering
   * at once do not both count: true when this answer was kept.
   */
  answerKanbanAsk(cardId: string, answer: { text: string; choices: string[]; personId: string | null; personName: string | null }, at = Date.now()): boolean {
    const result = this.db
      .prepare(
        `UPDATE kanban_card_asks SET answer_text = ?, answer_choices = ?, answered_at = ?, answered_by = ?, answered_by_name = ? WHERE card_id = ? AND answered_at IS NULL`,
      )
      .run(answer.text, JSON.stringify(answer.choices), at, answer.personId, answer.personName, cardId);
    return Number(result.changes) > 0;
  }

  /** A card's question and answer are forgotten, as when the card is given to someone else or moved back to work. */
  deleteKanbanAsk(cardId: string): void {
    this.db.prepare(`DELETE FROM kanban_card_asks WHERE card_id = ?`).run(cardId);
  }

  /** The cards of a workspace given to one person, as the board keeps them. */
  kanbanCardsGivenTo(groupId: string, assignee: string): KanbanCardRecord[] {
    return (this.db.prepare(`SELECT k.*, p.created_by AS created_by_person, p.updated_by AS updated_by_person, s.parent_id AS parent_id, x.start_date AS start_date, x.priority AS priority FROM kanban_cards k LEFT JOIN kanban_card_people p ON p.card_id = k.id LEFT JOIN kanban_sub_cards s ON s.card_id = k.id LEFT JOIN kanban_card_extras x ON x.card_id = k.id WHERE k.group_id = ? AND k.assignee = ?`).all(groupId, assignee) as KanbanCardRow[]).map(toKanbanCard);
  }

  /** Cards given to an agent go back to nobody, as when the agent is deleted. Returns the workspaces touched. */
  unassignKanbanCards(agentId: string): string[] {
    const groups = this.db.prepare(`SELECT DISTINCT group_id FROM kanban_cards WHERE assignee = ?`).all(agentId) as { group_id: string }[];
    this.db
      .prepare(`UPDATE kanban_cards SET assignee = NULL, revision = revision + 1, updated_at = ? WHERE assignee = ?`)
      .run(Date.now(), agentId);
    return groups.map((row) => row.group_id);
  }

  /** Note something an agent did with the workspace's mailbox, keeping only the newest. */
  addEmailActivity(entry: Omit<EmailActivityRecord, "createdAt">): void {
    this.db
      .prepare(`INSERT INTO email_activity (group_id, message_id, draft_id, agent_id, agent_name, action, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(entry.groupId, entry.messageId, entry.draftId, entry.agentId, entry.agentName, entry.action, Date.now());
    this.db
      .prepare(
        `DELETE FROM email_activity WHERE group_id = ? AND id NOT IN (SELECT id FROM email_activity WHERE group_id = ? ORDER BY id DESC LIMIT ?)`,
      )
      .run(entry.groupId, entry.groupId, EMAIL_ACTIVITY_KEPT);
  }

  /** What agents did with a workspace's mailbox, newest first. */
  listEmailActivity(groupId: string): EmailActivityRecord[] {
    const rows = this.db.prepare(`SELECT * FROM email_activity WHERE group_id = ? ORDER BY id DESC`).all(groupId) as Array<{
      group_id: string;
      message_id: string | null;
      draft_id: string | null;
      agent_id: string;
      agent_name: string;
      action: EmailActivityRecord["action"];
      created_at: number;
    }>;
    return rows.map((row) => ({
      groupId: row.group_id,
      messageId: row.message_id,
      draftId: row.draft_id,
      agentId: row.agent_id,
      agentName: row.agent_name,
      action: row.action,
      createdAt: row.created_at,
    }));
  }

  /** Forget a workspace's mailbox activity, as when its mailbox is disconnected. */
  clearEmailActivity(groupId: string): void {
    this.db.prepare(`DELETE FROM email_activity WHERE group_id = ?`).run(groupId);
  }

  /* ---------- Email with a workspace's own domains (domain-mail.ts) ---------- */

  mailReceivers(groupId: string): MailReceiverRow[] {
    return (this.db.prepare(`SELECT * FROM mail_receivers WHERE group_id = ? ORDER BY created_at`).all(groupId) as MailReceiverSql[]).map(toReceiver);
  }

  /** The workspace's mailbox at the Catervas mail Worker, or null before its first domain. */
  mailBox(groupId: string): MailBoxRow | null {
    const row = this.db.prepare(`SELECT * FROM mail_boxes WHERE group_id = ?`).get(groupId) as MailBoxSql | undefined;
    return row ? toMailBox(row) : null;
  }

  /** Every workspace's mailbox, which Catervas connects to when it starts. */
  allMailBoxes(): MailBoxRow[] {
    return (this.db.prepare(`SELECT * FROM mail_boxes ORDER BY created_at`).all() as MailBoxSql[]).map(toMailBox);
  }

  saveMailBox(row: MailBoxRow): void {
    this.db
      .prepare(`INSERT INTO mail_boxes (group_id, tag, address, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (group_id) DO UPDATE SET tag = excluded.tag, address = excluded.address`)
      .run(row.groupId, row.tag, row.address, row.createdAt);
  }

  deleteMailBox(groupId: string): void {
    this.db.prepare(`DELETE FROM mail_boxes WHERE group_id = ?`).run(groupId);
  }

  mailDestinations(groupId: string): MailDestinationRow[] {
    return (this.db.prepare(`SELECT * FROM mail_destinations WHERE group_id = ? ORDER BY created_at`).all(groupId) as MailDestinationSql[]).map(toMailDestination);
  }

  saveMailDestination(row: MailDestinationRow): void {
    this.db
      .prepare(
        `INSERT INTO mail_destinations (group_id, account_id, account_name, destination_id, verified_at, confirm_link, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (group_id, account_id) DO UPDATE SET account_name = excluded.account_name, destination_id = excluded.destination_id,
           verified_at = excluded.verified_at, confirm_link = excluded.confirm_link`,
      )
      .run(row.groupId, row.accountId, row.accountName, row.destinationId, row.verifiedAt, row.confirmLink, row.createdAt);
  }

  deleteMailDestination(groupId: string, accountId: string): void {
    this.db.prepare(`DELETE FROM mail_destinations WHERE group_id = ? AND account_id = ?`).run(groupId, accountId);
  }

  deleteMailReceiver(groupId: string, accountId: string): void {
    this.db.prepare(`DELETE FROM mail_receivers WHERE group_id = ? AND account_id = ?`).run(groupId, accountId);
  }

  mailDomains(groupId: string): MailDomainRow[] {
    return (this.db.prepare(`SELECT * FROM mail_domains WHERE group_id = ? ORDER BY name`).all(groupId) as MailDomainSql[]).map(toMailDomain);
  }

  addMailDomain(row: MailDomainRow): void {
    this.db
      .prepare(`INSERT INTO mail_domains (id, group_id, account_id, zone_id, name, status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(row.id, row.groupId, row.accountId, row.zoneId, row.name, row.status, row.note, row.createdAt);
  }

  setMailDomainStatus(id: string, status: MailDomainRow["status"], note: string | null): void {
    this.db.prepare(`UPDATE mail_domains SET status = ?, note = ? WHERE id = ?`).run(status, note, id);
  }

  deleteMailDomain(id: string): void {
    this.db.prepare(`DELETE FROM mail_domains WHERE id = ?`).run(id);
  }

  mailAliases(groupId: string): MailAliasRow[] {
    return (this.db.prepare(`SELECT * FROM mail_aliases WHERE group_id = ? ORDER BY address`).all(groupId) as MailAliasSql[]).map(toMailAlias);
  }

  addMailAlias(row: MailAliasRow): void {
    this.db
      .prepare(`INSERT INTO mail_aliases (id, group_id, domain_id, address, rule_id, readers, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(row.id, row.groupId, row.domainId, row.address, row.ruleId, row.readers === null ? null : JSON.stringify(row.readers), row.createdAt);
  }

  setMailAliasReaders(id: string, readers: string[] | null): void {
    this.db.prepare(`UPDATE mail_aliases SET readers = ? WHERE id = ?`).run(readers === null ? null : JSON.stringify(readers), id);
  }

  deleteMailAlias(id: string): void {
    this.db.prepare(`DELETE FROM mail_aliases WHERE id = ?`).run(id);
  }

  /** Keep an email that arrived. False when it was kept before, as when it is fetched twice. */
  addDomainEmail(row: DomainEmailRow & { raw: Uint8Array }): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO domain_emails (id, group_id, remote_id, address, message_id, from_name, from_email, recipients, subject, sent_at, received_at, text, attachments, unread, raw)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.groupId,
        row.remoteId,
        row.address,
        row.messageId,
        row.fromName,
        row.fromEmail,
        JSON.stringify(row.recipients),
        row.subject,
        row.sentAt,
        row.receivedAt,
        row.text,
        JSON.stringify(row.attachments),
        row.unread ? 1 : 0,
        Buffer.from(row.raw),
      );
    return Number(result.changes) > 0;
  }

  /** The emails of some addresses, newest first, a page at a time. */
  domainEmails(groupId: string, addresses: string[], options: { limit: number; before?: number; search?: string }): DomainEmailRow[] {
    if (addresses.length === 0) return [];
    const marks = addresses.map(() => "?").join(", ");
    const search = options.search?.trim() ? `%${options.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
    const rows = this.db
      .prepare(
        `SELECT ${DOMAIN_EMAIL_COLUMNS} FROM domain_emails WHERE group_id = ? AND address IN (${marks})
         ${options.before !== undefined ? "AND received_at < ?" : ""}
         ${search ? "AND (subject LIKE ? ESCAPE '\\' OR from_email LIKE ? ESCAPE '\\' OR from_name LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\')" : ""}
         ORDER BY received_at DESC LIMIT ?`,
      )
      .all(groupId, ...addresses, ...(options.before !== undefined ? [options.before] : []), ...(search ? [search, search, search, search] : []), options.limit) as DomainEmailSql[];
    return rows.map(toDomainEmail);
  }

  domainEmail(groupId: string, id: string): DomainEmailRow | null {
    const row = this.db.prepare(`SELECT ${DOMAIN_EMAIL_COLUMNS} FROM domain_emails WHERE group_id = ? AND id = ?`).get(groupId, id) as DomainEmailSql | undefined;
    return row ? toDomainEmail(row) : null;
  }

  /** How many emails, and how many unread, each address of a workspace holds. */
  domainEmailCounts(groupId: string): Array<{ address: string; total: number; unread: number }> {
    return this.db
      .prepare(`SELECT address, COUNT(*) AS total, SUM(unread) AS unread FROM domain_emails WHERE group_id = ? GROUP BY address`)
      .all(groupId)
      .map((row) => {
        const each = row as { address: string; total: number; unread: number | null };
        return { address: each.address, total: Number(each.total), unread: Number(each.unread ?? 0) };
      });
  }

  deleteDomainEmailsOf(groupId: string, address: string): void {
    this.db.prepare(`DELETE FROM domain_emails WHERE group_id = ? AND address = ?`).run(groupId, address);
  }

  /** Keep an email an agent asked to send, which waits for the person's answer on a card. */
  savePendingEmailSend(send: Omit<PendingEmailSendRecord, "createdAt">): void {
    this.db
      .prepare(`INSERT INTO email_pending_sends (card_id, group_id, agent_id, agent_name, question, draft_id, message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(send.cardId, send.groupId, send.agentId, send.agentName, send.question, send.draftId, send.messageId, Date.now());
  }

  getPendingEmailSend(cardId: string): PendingEmailSendRecord | undefined {
    return this.listPendingEmailSends(null).find((each) => each.cardId === cardId);
  }

  /** The emails waiting for the person's yes, of one workspace or, with null, of every workspace; newest first. */
  listPendingEmailSends(groupId: string | null): PendingEmailSendRecord[] {
    const rows = (
      groupId === null
        ? this.db.prepare(`SELECT * FROM email_pending_sends ORDER BY created_at DESC`).all()
        : this.db.prepare(`SELECT * FROM email_pending_sends WHERE group_id = ? ORDER BY created_at DESC`).all(groupId)
    ) as Array<{ card_id: string; group_id: string; agent_id: string; agent_name: string; question: string; draft_id: string; message_id: string | null; created_at: number }>;
    return rows.map((row) => ({
      cardId: row.card_id,
      groupId: row.group_id,
      agentId: row.agent_id,
      agentName: row.agent_name,
      question: row.question,
      draftId: row.draft_id,
      messageId: row.message_id,
      createdAt: row.created_at,
    }));
  }

  /** Take a waiting send away, as it is answered. True when it was still there, so that one answer takes it. */
  takePendingEmailSend(cardId: string): boolean {
    return Number(this.db.prepare(`DELETE FROM email_pending_sends WHERE card_id = ?`).run(cardId).changes) > 0;
  }

  listKanbanComments(cardId: string): KanbanCommentRecord[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.card_id, c.author, c.author_name, c.body, c.created_at, p.person_id AS author_person
         FROM kanban_comments c LEFT JOIN kanban_comment_people p ON p.comment_id = c.id WHERE c.card_id = ? ORDER BY c.created_at, c.rowid`,
      )
      .all(cardId) as { id: string; card_id: string; author: string | null; author_name: string; body: string; created_at: number; author_person: string | null }[];
    return rows.map((row) => ({
      id: row.id,
      cardId: row.card_id,
      author: row.author,
      authorName: row.author_name,
      body: row.body,
      createdAt: row.created_at,
      authorPerson: row.author_person,
    }));
  }

  /** Add a comment, and count it as a change to the card. */
  insertKanbanComment(comment: Omit<KanbanCommentRecord, "createdAt">, by: string | null): KanbanCommentRecord {
    const now = Date.now();
    this.db.transaction(() => {
      this.db
        .prepare(`INSERT INTO kanban_comments (id, card_id, author, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(comment.id, comment.cardId, comment.author, comment.authorName, comment.body, now);
      this.db.prepare(`UPDATE kanban_cards SET updated_at = ?, updated_by = ? WHERE id = ?`).run(now, by, comment.cardId);
      if (comment.authorPerson) {
        this.db.prepare(`INSERT INTO kanban_comment_people (comment_id, person_id) VALUES (?, ?)`).run(comment.id, comment.authorPerson);
      }
      this.noteKanbanPerson(comment.cardId, comment.authorPerson ?? null);
    });
    return { ...comment, createdAt: now };
  }

  /**
   * A workspace's items, by name. A page in the Deleted list is left out unless `withDeleted` asks for it, so that
   * nothing finds a deleted page by its name or path by chance.
   */
  listItems(groupId?: string, withDeleted = false): ItemRecord[] {
    const live = withDeleted ? "" : `${groupId === undefined ? "WHERE" : "AND"} id NOT IN (SELECT page_id FROM page_deleted)`;
    const rows = (
      groupId === undefined
        ? this.db.prepare(`SELECT * FROM workspace_items ${live} ORDER BY name COLLATE NOCASE`).all()
        : this.db
            .prepare(`SELECT * FROM workspace_items WHERE group_id = ? ${live} ORDER BY name COLLATE NOCASE`)
            .all(groupId)
    ) as ItemRow[];
    return rows.map(toItem);
  }

  getItem(id: string): ItemRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM workspace_items WHERE id = ?`).get(id) as ItemRow | undefined;
    return row && toItem(row);
  }

  insertItem(item: Omit<ItemRecord, "revision" | "createdAt" | "updatedAt">, ownerId: string): ItemRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO workspace_items
           (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      )
      .run(item.id, ownerId, item.groupId, item.folderId, item.kind, item.name, item.content, item.updatedBy, now, now);
    return this.getItem(item.id)!;
  }

  /**
   * Put an item in another folder, or at the top with null. Its revision does
   * not change, so an editor that has it open can still save.
   */
  moveItem(id: string, folderId: string | null): void {
    this.db.prepare(`UPDATE workspace_items SET folder_id = ? WHERE id = ?`).run(folderId, id);
  }

  /** A workspace's folders, by name; or every workspace's when none is named. */
  listFolders(groupId?: string): FolderRecord[] {
    const rows = (
      groupId === undefined
        ? this.db.prepare(`SELECT * FROM workspace_folders ORDER BY name COLLATE NOCASE`).all()
        : this.db
            .prepare(`SELECT * FROM workspace_folders WHERE group_id = ? ORDER BY name COLLATE NOCASE`)
            .all(groupId)
    ) as FolderRow[];
    return rows.map(toFolder);
  }

  getFolder(id: string): FolderRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM workspace_folders WHERE id = ?`).get(id) as FolderRow | undefined;
    return row && toFolder(row);
  }

  insertFolder(folder: Omit<FolderRecord, "createdAt">, ownerId: string): FolderRecord {
    this.db
      .prepare(
        `INSERT INTO workspace_folders (id, owner_id, group_id, parent_id, name, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(folder.id, ownerId, folder.groupId, folder.parentId, folder.name, Date.now());
    return this.getFolder(folder.id)!;
  }

  updateFolder(id: string, name: string, parentId: string | null): void {
    this.db.prepare(`UPDATE workspace_folders SET name = ?, parent_id = ? WHERE id = ?`).run(name, parentId, id);
  }

  /**
   * Delete a folder, after first moving what it held into its parent, all at
   * once so that nothing is ever left pointing at a folder that is gone.
   * `renames` gives new names for folders that would otherwise share a name
   * with one already in the parent.
   */
  deleteFolder(id: string, parentId: string | null, renames: Map<string, string>): void {
    this.db.transaction(() => {
      const rename = this.db.prepare(`UPDATE workspace_folders SET name = ? WHERE id = ?`);
      for (const [childId, name] of renames) rename.run(name, childId);
      this.db.prepare(`UPDATE workspace_folders SET parent_id = ? WHERE parent_id = ?`).run(parentId, id);
      this.db.prepare(`UPDATE workspace_items SET folder_id = ? WHERE folder_id = ?`).run(parentId, id);
      this.db.prepare(`DELETE FROM workspace_folders WHERE id = ?`).run(id);
    });
  }

  /**
   * Save new content. When `baseRevision` is given and the stored revision is
   * not that one, nothing is saved and undefined is returned.
   */
  saveItemContent(
    id: string,
    content: string,
    updatedBy: string | null,
    baseRevision?: number,
  ): ItemRecord | undefined {
    const result =
      baseRevision === undefined
        ? this.db
            .prepare(
              `UPDATE workspace_items SET content = ?, revision = revision + 1, updated_by = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(content, updatedBy, Date.now(), id)
        : this.db
            .prepare(
              `UPDATE workspace_items SET content = ?, revision = revision + 1, updated_by = ?, updated_at = ?
               WHERE id = ? AND revision = ?`,
            )
            .run(content, updatedBy, Date.now(), id, baseRevision);
    if (result.changes === 0) return undefined;
    // Who saved it, when a person did; an agent's save forgets the person who saved before.
    if (updatedBy === null && this.acting) {
      this.db
        .prepare(`INSERT INTO item_people (item_id, person_id, name) VALUES (?, ?, ?) ON CONFLICT(item_id) DO UPDATE SET person_id = excluded.person_id, name = excluded.name`)
        .run(id, this.acting.id, this.acting.name);
    } else {
      this.db.prepare(`DELETE FROM item_people WHERE item_id = ?`).run(id);
    }
    return this.getItem(id);
  }

  renameItem(id: string, name: string): void {
    this.db.prepare(`UPDATE workspace_items SET name = ? WHERE id = ?`).run(name, id);
  }

  deleteItem(id: string): void {
    this.db.prepare(`DELETE FROM workspace_items WHERE id = ?`).run(id);
  }

  /** How a workspace's team stands. A workspace nothing has happened in yet stands as a new one does. */
  teamState(groupId: string): TeamStateRecord {
    const row = this.db.prepare(`SELECT * FROM team_state WHERE group_id = ?`).get(groupId) as
      | {
          paused: number;
          paused_reason: string | null;
          goal_state: string;
          goal_summary: string;
          goal_reported_at: number | null;
          goal_started_at: number | null;
          quiet: number;
          quiet_notices: number;
          counted_from: number;
          task_counter: number;
        }
      | undefined;
    return {
      groupId,
      paused: row?.paused === 1,
      pausedReason: row?.paused_reason ?? null,
      goalState: (row?.goal_state ?? "not-started") as GoalState,
      goalSummary: row?.goal_summary ?? "",
      goalReportedAt: row?.goal_reported_at ?? null,
      goalStartedAt: row?.goal_started_at ?? null,
      quiet: row?.quiet === 1,
      quietNotices: row?.quiet_notices ?? 0,
      countedFrom: row?.counted_from ?? 0,
      taskCounter: row?.task_counter ?? 0,
    };
  }

  saveTeamState(state: TeamStateRecord): void {
    this.db
      .prepare(
        `INSERT INTO team_state (group_id, paused, paused_reason, goal_state, goal_summary, goal_reported_at, goal_started_at, quiet, quiet_notices, counted_from, task_counter)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(group_id) DO UPDATE SET paused = excluded.paused, paused_reason = excluded.paused_reason,
           goal_state = excluded.goal_state, goal_summary = excluded.goal_summary, goal_reported_at = excluded.goal_reported_at,
           goal_started_at = excluded.goal_started_at, quiet = excluded.quiet, quiet_notices = excluded.quiet_notices,
           counted_from = excluded.counted_from, task_counter = excluded.task_counter`,
      )
      .run(
        state.groupId,
        state.paused ? 1 : 0,
        state.pausedReason,
        state.goalState,
        state.goalSummary,
        state.goalReportedAt,
        state.goalStartedAt,
        state.quiet ? 1 : 0,
        state.quietNotices,
        state.countedFrom,
        state.taskCounter,
      );
  }

  insertTeamMessage(
    message: Omit<TeamMessageRecord, "id" | "state" | "reason" | "attempts" | "toSession" | "deliveredAt" | "thread"> & { thread?: string | null },
    ownerId: string,
  ): TeamMessageRecord {
    const result = this.db
      .prepare(
        `INSERT INTO team_messages (owner_id, group_id, kind, from_id, from_name, to_id, to_name, task_id, body, prompt, state, urgent, from_session, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
      )
      .run(
        ownerId,
        message.groupId,
        message.kind,
        message.fromId,
        message.fromName,
        message.toId,
        message.toName,
        message.taskId,
        message.body,
        message.prompt,
        message.urgent ? 1 : 0,
        message.fromSession,
        message.createdAt,
      );
    const id = Number(result.lastInsertRowid);
    if (message.thread) this.db.prepare(`INSERT INTO team_message_threads (message_id, thread) VALUES (?, ?)`).run(id, message.thread);
    return this.teamMessage(id)!;
  }

  /** The last message one agent sent another before the message given, or null. */
  lastTeamMessage(fromId: string, toId: string, before: number): TeamMessageRecord | null {
    const row = this.db
      .prepare(`SELECT team_messages.*, (SELECT thread FROM team_message_threads WHERE message_id = team_messages.id) AS thread FROM team_messages WHERE from_id = ? AND to_id = ? AND id < ? AND state != 'failed' ORDER BY id DESC LIMIT 1`)
      .get(fromId, toId, before) as TeamMessageRow | undefined;
    return row ? toTeamMessage(row) : null;
  }

  teamMessage(id: number): TeamMessageRecord | null {
    const row = this.db.prepare(`SELECT team_messages.*, (SELECT thread FROM team_message_threads WHERE message_id = team_messages.id) AS thread FROM team_messages WHERE id = ?`).get(id) as TeamMessageRow | undefined;
    return row ? toTeamMessage(row) : null;
  }

  /** The messages still waiting for one agent, oldest first. */
  waitingTeamMessages(agentId: string): TeamMessageRecord[] {
    return (
      this.db.prepare(`SELECT team_messages.*, (SELECT thread FROM team_message_threads WHERE message_id = team_messages.id) AS thread FROM team_messages WHERE state = 'waiting' AND to_id = ? ORDER BY id`).all(agentId) as TeamMessageRow[]
    ).map(toTeamMessage);
  }

  /** Every agent that has a message waiting for it. */
  agentsWithWaitingTeamMessages(): string[] {
    return (this.db.prepare(`SELECT DISTINCT to_id FROM team_messages WHERE state = 'waiting'`).all() as { to_id: string }[]).map(
      (row) => row.to_id,
    );
  }

  /** How many messages wait for each agent of a workspace. */
  waitingTeamCounts(groupId: string): Map<string, number> {
    const rows = this.db
      .prepare(`SELECT to_id, COUNT(*) AS count FROM team_messages WHERE group_id = ? AND state = 'waiting' GROUP BY to_id`)
      .all(groupId) as { to_id: string; count: number }[];
    return new Map(rows.map((row) => [row.to_id, row.count]));
  }

  setTeamMessageDelivered(id: number, sessionId: string, at: number): void {
    this.db.prepare(`UPDATE team_messages SET state = 'delivered', to_session = ?, delivered_at = ? WHERE id = ?`).run(sessionId, at, id);
  }

  /** Keep a message for the person to read without handing it to anyone. */
  setTeamMessageNoted(id: number, at: number): void {
    this.db.prepare(`UPDATE team_messages SET state = 'noted', delivered_at = ? WHERE id = ?`).run(at, id);
  }

  setTeamMessageFailed(id: number, reason: string): void {
    this.db.prepare(`UPDATE team_messages SET state = 'failed', reason = ? WHERE id = ?`).run(reason, id);
  }

  bumpTeamMessageAttempts(id: number): number {
    this.db.prepare(`UPDATE team_messages SET attempts = attempts + 1 WHERE id = ?`).run(id);
    return (this.db.prepare(`SELECT attempts FROM team_messages WHERE id = ?`).get(id) as { attempts: number } | undefined)?.attempts ?? 0;
  }

  /** The newest messages of a workspace, newest first. */
  recentTeamMessages(groupId: string, limit: number, before?: number): TeamMessageRecord[] {
    return (
      this.db
        .prepare(`SELECT team_messages.*, (SELECT thread FROM team_message_threads WHERE message_id = team_messages.id) AS thread FROM team_messages WHERE group_id = ? AND id < ? ORDER BY id DESC LIMIT ?`)
        .all(groupId, before ?? Number.MAX_SAFE_INTEGER, limit) as TeamMessageRow[]
    ).map(toTeamMessage);
  }

  /** One page of a workspace's messages, newest first, after skipping the newer ones. */
  teamMessagesPage(groupId: string, skip: number, limit: number): TeamMessageRecord[] {
    return (
      this.db.prepare(`SELECT team_messages.*, (SELECT thread FROM team_message_threads WHERE message_id = team_messages.id) AS thread FROM team_messages WHERE group_id = ? ORDER BY id DESC LIMIT ? OFFSET ?`).all(groupId, limit, skip) as TeamMessageRow[]
    ).map(toTeamMessage);
  }

  /** How many messages the agents of a workspace have sent each other since a moment, not counting Catervas's own. */
  teamMessagesSince(groupId: string, since: number): number {
    return (
      this.db
        .prepare(`SELECT COUNT(*) AS count FROM team_messages WHERE group_id = ? AND from_id IS NOT NULL AND created_at >= ?`)
        .get(groupId, since) as { count: number }
    ).count;
  }

  countTeamMessages(groupId: string): number {
    return (this.db.prepare(`SELECT COUNT(*) AS count FROM team_messages WHERE group_id = ?`).get(groupId) as { count: number }).count;
  }

  /** Keep only the newest messages of a workspace. One that is still waiting is never removed. */
  trimTeamMessages(groupId: string, keep: number): void {
    this.db
      .prepare(
        `DELETE FROM team_messages WHERE group_id = ? AND state <> 'waiting' AND id NOT IN (
           SELECT id FROM team_messages WHERE group_id = ? ORDER BY id DESC LIMIT ?
         )`,
      )
      .run(groupId, groupId, keep);
  }

  insertTeamTask(task: TeamTaskRecord, ownerId: string): void {
    this.db
      .prepare(
        `INSERT INTO team_tasks (id, owner_id, group_id, number, title, details, from_id, from_name, to_id, to_name, state, summary, reminded, to_session, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        task.id,
        ownerId,
        task.groupId,
        task.number,
        task.title,
        task.details,
        task.fromId,
        task.fromName,
        task.toId,
        task.toName,
        task.state,
        task.summary,
        task.reminded,
        task.toSession,
        task.createdAt,
        task.updatedAt,
      );
  }

  saveTeamTask(task: TeamTaskRecord): void {
    this.db
      .prepare(`UPDATE team_tasks SET state = ?, summary = ?, reminded = ?, to_session = ?, updated_at = ? WHERE id = ?`)
      .run(task.state, task.summary, task.reminded, task.toSession, task.updatedAt, task.id);
  }

  /** Move the tasks an agent holds from a conversation that is gone to another, or to none. */
  moveTeamTasks(agentId: string, fromSession: string, toSession: string | null): void {
    this.db.prepare(`UPDATE team_tasks SET to_session = ? WHERE to_id = ? AND to_session = ?`).run(toSession, agentId, fromSession);
  }

  teamTask(id: string): TeamTaskRecord | null {
    const row = this.db.prepare(`SELECT * FROM team_tasks WHERE id = ?`).get(id) as TeamTaskRow | undefined;
    return row ? toTeamTask(row) : null;
  }

  /** A workspace's tasks, newest first. */
  teamTasks(groupId: string, limit = 500): TeamTaskRecord[] {
    return (
      this.db.prepare(`SELECT * FROM team_tasks WHERE group_id = ? ORDER BY number DESC LIMIT ?`).all(groupId, limit) as TeamTaskRow[]
    ).map(toTeamTask);
  }

  // ---- wake-ups ----------------------------------------------------------

  /** Ask to be woken at a time, under a key of one scope. An earlier time for the same key is replaced. */
  setWakeup(scope: string, key: string, at: number): void {
    this.db.prepare(`INSERT INTO wakeups (scope, key, at) VALUES (?, ?, ?) ON CONFLICT (scope, key) DO UPDATE SET at = excluded.at`).run(scope, key, at);
  }

  clearWakeup(scope: string, key: string): void {
    this.db.prepare(`DELETE FROM wakeups WHERE scope = ? AND key = ?`).run(scope, key);
  }

  /** The wake-ups of one scope, soonest first. */
  wakeups(scope: string): { key: string; at: number }[] {
    return this.db.prepare(`SELECT key, at FROM wakeups WHERE scope = ? ORDER BY at, key`).all(scope) as { key: string; at: number }[];
  }

  // ---- what the team engine would otherwise keep only in memory -----------

  /** The replies under way that the team engine is following, each by its agent and conversation. */
  teamTurns(): { agentId: string; sessionId: string; sent: number; at: number; begun: boolean }[] {
    return (
      this.db.prepare(`SELECT agent_id, session_id, sent, at, begun FROM team_turns ORDER BY at`).all() as {
        agent_id: string;
        session_id: string;
        sent: number;
        at: number;
        begun: number;
      }[]
    ).map((row) => ({ agentId: row.agent_id, sessionId: row.session_id, sent: row.sent, at: row.at, begun: row.begun === 1 }));
  }

  teamTurn(agentId: string, sessionId: string): { sent: number; at: number; begun: boolean } | null {
    const row = this.db.prepare(`SELECT sent, at, begun FROM team_turns WHERE agent_id = ? AND session_id = ?`).get(agentId, sessionId) as
      | { sent: number; at: number; begun: number }
      | undefined;
    return row ? { sent: row.sent, at: row.at, begun: row.begun === 1 } : null;
  }

  saveTeamTurn(agentId: string, sessionId: string, turn: { sent: number; at: number; begun: boolean }): void {
    this.db
      .prepare(
        `INSERT INTO team_turns (agent_id, session_id, sent, at, begun) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (agent_id, session_id) DO UPDATE SET sent = excluded.sent, at = excluded.at, begun = excluded.begun`,
      )
      .run(agentId, sessionId, turn.sent, turn.at, turn.begun ? 1 : 0);
  }

  dropTeamTurn(agentId: string, sessionId: string): void {
    this.db.prepare(`DELETE FROM team_turns WHERE agent_id = ? AND session_id = ?`).run(agentId, sessionId);
  }

  dropTeamTurnsOf(agentId: string): void {
    this.db.prepare(`DELETE FROM team_turns WHERE agent_id = ?`).run(agentId);
  }

  /** Note that a message is being handed over by one running team engine, named by `hub`. */
  setTeamHandover(messageId: number, hub: string, at: number): void {
    this.db
      .prepare(`INSERT INTO team_handovers (message_id, hub, at) VALUES (?, ?, ?) ON CONFLICT (message_id) DO UPDATE SET hub = excluded.hub, at = excluded.at`)
      .run(messageId, hub, at);
  }

  /** Which running team engine is handing a message over, if any is. */
  teamHandover(messageId: number): string | null {
    return (this.db.prepare(`SELECT hub FROM team_handovers WHERE message_id = ?`).get(messageId) as { hub: string } | undefined)?.hub ?? null;
  }

  clearTeamHandover(messageId: number): void {
    this.db.prepare(`DELETE FROM team_handovers WHERE message_id = ?`).run(messageId);
  }

  /** When something last happened in a team, or null if nothing has been noted. */
  teamStir(groupId: string): number | null {
    return (this.db.prepare(`SELECT at FROM team_stirs WHERE group_id = ?`).get(groupId) as { at: number } | undefined)?.at ?? null;
  }

  setTeamStir(groupId: string, at: number): void {
    this.db.prepare(`INSERT INTO team_stirs (group_id, at) VALUES (?, ?) ON CONFLICT (group_id) DO UPDATE SET at = excluded.at`).run(groupId, at);
  }

  /** The Discord channel of each workspace, by the workspace's id. */
  discordWorkspaceChannels(): Map<string, string> {
    const rows = this.db.prepare(`SELECT group_id, channel_id FROM discord_workspace_channels`).all() as {
      group_id: string;
      channel_id: string;
    }[];
    return new Map(rows.map((row) => [row.group_id, row.channel_id]));
  }

  setDiscordWorkspaceChannel(groupId: string, channelId: string): void {
    this.db
      .prepare(
        `INSERT INTO discord_workspace_channels (group_id, channel_id) VALUES (?, ?)
         ON CONFLICT(group_id) DO UPDATE SET channel_id = excluded.channel_id`,
      )
      .run(groupId, channelId);
  }
}

/* ---------- Rows of email with a workspace's own domains ---------- */

export interface MailReceiverRow {
  groupId: string;
  accountId: string;
  accountName: string;
  script: string;
  url: string;
  version: number;
  createdAt: number;
}
interface MailReceiverSql {
  group_id: string;
  account_id: string;
  account_name: string;
  script: string;
  url: string;
  version: number;
  created_at: number;
}
const toReceiver = (row: MailReceiverSql): MailReceiverRow => ({
  groupId: row.group_id,
  accountId: row.account_id,
  accountName: row.account_name,
  script: row.script,
  url: row.url,
  version: Number(row.version),
  createdAt: row.created_at,
});

export interface MailBoxRow {
  groupId: string;
  tag: string;
  /** The workspace's Catervas address, such as in+<tag>@in.catervas.com. */
  address: string;
  createdAt: number;
}
interface MailBoxSql {
  group_id: string;
  tag: string;
  address: string;
  created_at: number;
}
const toMailBox = (row: MailBoxSql): MailBoxRow => ({ groupId: row.group_id, tag: row.tag, address: row.address, createdAt: row.created_at });

export interface MailDestinationRow {
  groupId: string;
  accountId: string;
  accountName: string;
  destinationId: string;
  verifiedAt: string | null;
  confirmLink: string | null;
  createdAt: number;
}
interface MailDestinationSql {
  group_id: string;
  account_id: string;
  account_name: string;
  destination_id: string;
  verified_at: string | null;
  confirm_link: string | null;
  created_at: number;
}
const toMailDestination = (row: MailDestinationSql): MailDestinationRow => ({
  groupId: row.group_id,
  accountId: row.account_id,
  accountName: row.account_name,
  destinationId: row.destination_id,
  verifiedAt: row.verified_at,
  confirmLink: row.confirm_link,
  createdAt: row.created_at,
});

export interface MailDomainRow {
  id: string;
  groupId: string;
  accountId: string;
  zoneId: string;
  name: string;
  status: "setting-up" | "ready" | "problem";
  note: string | null;
  createdAt: number;
}
interface MailDomainSql {
  id: string;
  group_id: string;
  account_id: string;
  zone_id: string;
  name: string;
  status: string;
  note: string | null;
  created_at: number;
}
const toMailDomain = (row: MailDomainSql): MailDomainRow => ({
  id: row.id,
  groupId: row.group_id,
  accountId: row.account_id,
  zoneId: row.zone_id,
  name: row.name,
  status: row.status === "ready" || row.status === "problem" ? row.status : "setting-up",
  note: row.note,
  createdAt: row.created_at,
});

export interface MailAliasRow {
  id: string;
  groupId: string;
  domainId: string;
  address: string;
  ruleId: string;
  /** The agents that may read this alias's mail; null for every agent of the workspace. */
  readers: string[] | null;
  createdAt: number;
}
interface MailAliasSql {
  id: string;
  group_id: string;
  domain_id: string;
  address: string;
  rule_id: string;
  readers: string | null;
  created_at: number;
}
const toMailAlias = (row: MailAliasSql): MailAliasRow => {
  let readers: string[] | null = null;
  if (row.readers !== null) {
    try {
      const parsed = JSON.parse(row.readers) as unknown;
      readers = Array.isArray(parsed) ? parsed.filter((each): each is string => typeof each === "string") : [];
    } catch {
      readers = [];
    }
  }
  return { id: row.id, groupId: row.group_id, domainId: row.domain_id, address: row.address, ruleId: row.rule_id, readers, createdAt: row.created_at };
};

export interface DomainEmailRow {
  id: string;
  groupId: string;
  remoteId: string;
  address: string;
  messageId: string | null;
  fromName: string | null;
  fromEmail: string | null;
  recipients: { to: Array<{ name: string | null; email: string }>; cc: Array<{ name: string | null; email: string }> };
  subject: string;
  sentAt: number | null;
  receivedAt: number;
  text: string;
  attachments: Array<{ name: string; type: string; size: number }>;
  unread: boolean;
}
const DOMAIN_EMAIL_COLUMNS =
  "id, group_id, remote_id, address, message_id, from_name, from_email, recipients, subject, sent_at, received_at, text, attachments, unread";
interface DomainEmailSql {
  id: string;
  group_id: string;
  remote_id: string;
  address: string;
  message_id: string | null;
  from_name: string | null;
  from_email: string | null;
  recipients: string;
  subject: string;
  sent_at: number | null;
  received_at: number;
  text: string;
  attachments: string;
  unread: number;
}
const parseJson = <T>(text: string, fallback: T): T => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};
const toDomainEmail = (row: DomainEmailSql): DomainEmailRow => ({
  id: row.id,
  groupId: row.group_id,
  remoteId: row.remote_id,
  address: row.address,
  messageId: row.message_id,
  fromName: row.from_name,
  fromEmail: row.from_email,
  recipients: parseJson(row.recipients, { to: [], cc: [] }),
  subject: row.subject,
  sentAt: row.sent_at,
  receivedAt: row.received_at,
  text: row.text,
  attachments: parseJson(row.attachments, []),
  unread: Number(row.unread) === 1,
});


/** The health checks of one maintained application: the job that runs them, Stop, and the last check. */
export interface HealthState {
  groupId: string;
  applicationId: string;
  jobId: string | null;
  /** When a person stopped the checks, or null while they run. */
  stoppedAt: number | null;
  stoppedBy: string | null;
  /** The scheduled wake-up of the last check that ran, from which the next check counts the missed ones. */
  lastSlotAt: number | null;
  lastSuccessAt: number | null;
  /** The release the last check that got an answer saw. */
  lastRelease: string | null;
}

interface HealthRow {
  group_id: string;
  application_id: string;
  job_id: string | null;
  stopped_at: number | null;
  stopped_by: string | null;
  last_slot_at: number | null;
  last_success_at: number | null;
  last_release: string | null;
}

function toHealthState(row: HealthRow): HealthState {
  return {
    groupId: row.group_id,
    applicationId: row.application_id,
    jobId: row.job_id,
    stoppedAt: row.stopped_at,
    stoppedBy: row.stopped_by,
    lastSlotAt: row.last_slot_at,
    lastSuccessAt: row.last_success_at,
    lastRelease: row.last_release,
  };
}
