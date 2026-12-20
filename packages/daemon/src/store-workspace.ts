import { randomBytes } from "node:crypto";
import type { ActivityKind, ActivityPage, WorkspaceActivity } from "@catervas/core";
import { DEFAULT_OWNER } from "@catervas/core";
import fs from "node:fs";
import {
  BoardDoc,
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
  TeamMessageRecord,
  TeamMessageRow,
  TeamStateRecord,
  TeamTaskRecord,
  TeamTaskRow,
  StoredMessageKind,
  StoredTaskState,
} from "./store.js";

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
/** How many entries of each workspace's record of its agents' actions are kept. */
export const ACTIVITY_KEEP = 5000;

export class WorkspaceData {
  /** The person whose change is being saved, while `Store.asPerson` runs it; null for an agent or Catervas itself. */
  acting: { id: string; name: string } | null = null;

  constructor(private readonly db: SqlDatabase) {}

  // The board left Catervas with threads (19 December 2026; board-left.ts). Its rows are read once, for each
  // workspace's page "Board archive", and then its tables are dropped.

  /** Whether the board's tables are still there. */
  boardTablesLeft(): boolean {
    return this.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kanban_cards'`).get() !== undefined;
  }

  /** Everything of a workspace's board that its archive page holds, in order. */
  boardArchiveRows(groupId: string): BoardArchiveRows {
    const columns = this.db.prepare(`SELECT id, name FROM kanban_columns WHERE group_id = ? ORDER BY position, created_at`).all(groupId) as BoardArchiveRows["columns"];
    const cards = this.db
      .prepare(
        `SELECT c.id, c.column_id AS columnId, c.title, c.description, c.assignee, c.due_date AS dueDate, c.created_at AS createdAt,
                (SELECT parent_id FROM kanban_sub_cards s WHERE s.card_id = c.id) AS parentId,
                (SELECT kind FROM kanban_card_asks a WHERE a.card_id = c.id) AS askKind,
                (SELECT answered_at FROM kanban_card_asks a WHERE a.card_id = c.id) AS answeredAt
           FROM kanban_cards c WHERE c.group_id = ? ORDER BY c.position, c.created_at`,
      )
      .all(groupId) as BoardArchiveRows["cards"];
    const comments = this.db
      .prepare(`SELECT m.card_id AS cardId, m.author_name AS author, m.body, m.created_at AS createdAt FROM kanban_comments m JOIN kanban_cards c ON c.id = m.card_id WHERE c.group_id = ? ORDER BY m.created_at`)
      .all(groupId) as BoardArchiveRows["comments"];
    return { columns, cards, comments };
  }

  /** The workspaces whose boards hold at least one card. */
  groupsWithCards(): string[] {
    return (this.db.prepare(`SELECT DISTINCT group_id AS groupId FROM kanban_cards`).all() as { groupId: string }[]).map((row) => row.groupId);
  }

  /** Drop every table and trigger of the board, its epics and the software factory. Safe to run twice. */
  dropBoardTables(): void {
    const names = (kind: "table" | "trigger") =>
      (this.db.prepare(`SELECT name FROM sqlite_master WHERE type = ? AND (name LIKE 'kanban%' OR name LIKE 'factory%' OR name IN ('acceptance_checks', 'card_handovers', 'card_fixed_steps'))`).all(kind) as { name: string }[]).map((row) => row.name);
    this.db.transaction(() => {
      for (const name of names("trigger")) this.db.exec(`DROP TRIGGER IF EXISTS "${name}"`);
      // Children first, so that no reference to a dropped table is left behind.
      const order = ["kanban_comment_people", "kanban_comments", "kanban_card_files", "kanban_card_people", "kanban_card_asks", "kanban_card_extras", "kanban_card_history", "kanban_sub_cards", "kanban_card_waits", "kanban_epics", "kanban_card_areas", "kanban_card_handovers", "kanban_moves", "acceptance_checks", "card_handovers", "card_fixed_steps", "factory_plans"];
      const tables = names("table");
      for (const name of [...order.filter((each) => tables.includes(each)), ...tables.filter((each) => !order.includes(each) && each !== "kanban_cards" && each !== "kanban_columns"), "kanban_cards", "kanban_columns"]) {
        this.db.exec(`DROP TABLE IF EXISTS "${name}"`);
      }
    });
  }

  // Guides of the Context center: the pages marked as guides, by workspace (items.ts gives them).

  /** The guides of a workspace, each page's id with whether it is append-only. */
  guideMarks(groupId: string): Map<string, { appendOnly: boolean }> {
    const rows = this.db.prepare(`SELECT page_id AS id, append_only AS appendOnly FROM context_guides WHERE group_id = ?`).all(groupId) as { id: string; appendOnly: number }[];
    return new Map(rows.map((row) => [row.id, { appendOnly: row.appendOnly === 1 }]));
  }

  /** Whether a page is a guide, and append-only, or null when it is not a guide. */
  guideMark(pageId: string): { appendOnly: boolean } | null {
    const row = this.db.prepare(`SELECT append_only AS appendOnly FROM context_guides WHERE page_id = ?`).get(pageId) as { appendOnly: number } | undefined;
    return row ? { appendOnly: row.appendOnly === 1 } : null;
  }

  /** Mark pages as guides, or as artifacts again with `on` false. A page already marked keeps its append-only mark. */
  markGuides(groupId: string, pageIds: string[], on: boolean): void {
    const add = this.db.prepare(`INSERT OR IGNORE INTO context_guides (page_id, group_id, append_only, marked_at) VALUES (?, ?, 0, ?)`);
    const drop = this.db.prepare(`DELETE FROM context_guides WHERE page_id = ? AND group_id = ?`);
    const now = Date.now();
    for (const id of pageIds) {
      if (on) add.run(id, groupId, now);
      else drop.run(id, groupId);
    }
  }

  /** Set a guide's append-only mark. Gives whether the page is a guide. */
  setGuideAppendOnly(pageId: string, appendOnly: boolean): boolean {
    return this.db.prepare(`UPDATE context_guides SET append_only = ? WHERE page_id = ?`).run(appendOnly ? 1 : 0, pageId).changes > 0;
  }

  // Notices from Catervas that belong to no thread (gap 3 of the threads plan), by workspace.

  workspaceNotices(groupId: string): WorkspaceNotice[] {
    return (this.db.prepare(`SELECT id, title, text, action, created_at AS createdAt FROM workspace_notices WHERE group_id = ? ORDER BY created_at`).all(groupId) as WorkspaceNotice[]);
  }

  /** Keep a notice; one with the same id is replaced, and keeps the time it first came. */
  putWorkspaceNotice(groupId: string, notice: WorkspaceNotice): void {
    this.db
      .prepare(
        `INSERT INTO workspace_notices (group_id, id, title, text, action, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(group_id, id) DO UPDATE SET title = excluded.title, text = excluded.text, action = excluded.action`,
      )
      .run(groupId, notice.id, notice.title, notice.text, notice.action, notice.createdAt);
  }

  /** Remove a notice. Gives whether there was one. */
  removeWorkspaceNotice(groupId: string, id: string): boolean {
    return this.db.prepare(`DELETE FROM workspace_notices WHERE group_id = ? AND id = ?`).run(groupId, id).changes > 0;
  }

  // The Design System app (design-system.ts): a library of design systems in each workspace. The service checks
  // every value; these only keep the rows. Every statement names the workspace, so that one never reaches another's.

  /**
   * A workspace's design systems, in the library's order. Those in the Deleted list are left out unless `withDeleted`
   * asks for them, so that the limit, the names and every tool see only the live ones.
   */
  designSystems(groupId: string, withDeleted = false): DesignSystemRow[] {
    const live = withDeleted ? "" : "AND id NOT IN (SELECT page_id FROM page_deleted)";
    return this.db
      .prepare(`SELECT id, name, position, created_at, created_by FROM design_systems WHERE group_id = ? ${live} ORDER BY position, created_at`)
      .all(groupId) as DesignSystemRow[];
  }

  /**
   * Make or change a design system. Its row among the workspace's artifacts (`workspace_items`, of the kind
   * "design_system") is made with it and gets every new name with it, here and nowhere else, so that the two names
   * never differ. A new one has no place among the artifacts yet: the caller gives it one.
   */
  putDesignSystem(groupId: string, row: DesignSystemRow): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO design_systems (id, group_id, name, position, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, position = excluded.position`,
        )
        .run(row.id, groupId, row.name, row.position, row.created_at, row.created_by);
      const item = this.db.prepare(`SELECT kind FROM workspace_items WHERE id = ?`).get(row.id) as { kind: string } | undefined;
      if (item === undefined) {
        this.db
          .prepare(
            `INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
             VALUES (?, ?, ?, NULL, 'design_system', ?, '', 1, NULL, ?, ?)`,
          )
          .run(row.id, DEFAULT_OWNER, groupId, row.name, row.created_at, row.created_at);
      } else if (item.kind === "design_system") {
        this.db.prepare(`UPDATE workspace_items SET name = ? WHERE id = ? AND group_id = ?`).run(row.name, row.id, groupId);
      } else {
        throw new Error(`The id ${row.id} belongs to a ${item.kind}, not a design system.`);
      }
    });
  }

  /** Remove a design system for good, with its sections, entries, comments and its row among the artifacts. */
  deleteDesignSystem(groupId: string, systemId: string): void {
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM design_systems_comments WHERE group_id = ? AND system_id = ?`).run(groupId, systemId);
      this.db.prepare(`DELETE FROM design_systems_entries WHERE group_id = ? AND system_id = ?`).run(groupId, systemId);
      this.db.prepare(`DELETE FROM design_systems_sections WHERE group_id = ? AND system_id = ?`).run(groupId, systemId);
      this.db.prepare(`DELETE FROM design_systems WHERE group_id = ? AND id = ?`).run(groupId, systemId);
      this.db.prepare(`DELETE FROM workspace_items WHERE group_id = ? AND id = ? AND kind = 'design_system'`).run(groupId, systemId);
    });
  }

  /**
   * What a search reads of a workspace's design systems: the notes and fields of each section, and the name of each
   * item with its description and, for a colour, a type style or an asset, its use. An item's other data, such as an
   * asset's file of up to 3 MB or a component's code, is never read for this.
   */
  designSystemWords(groupId: string): {
    sections: { system_id: string; section: string; notes: string; data: string }[];
    entries: { system_id: string; section: string; name: string; description: string | null; usage: string | null }[];
  } {
    const sections = this.db
      .prepare(`SELECT system_id, section, notes, data FROM design_systems_sections WHERE group_id = ? ORDER BY system_id, section`)
      .all(groupId) as { system_id: string; section: string; notes: string; data: string }[];
    const entries = this.db
      .prepare(
        `SELECT system_id, section, name,
           CASE WHEN json_valid(data) THEN json_extract(data, '$.description') END AS description,
           CASE WHEN json_valid(data) THEN json_extract(data, '$.usage') END AS usage
         FROM design_systems_entries WHERE group_id = ? ORDER BY system_id, section, position, changed_at`,
      )
      .all(groupId) as { system_id: string; section: string; name: string; description: unknown; usage: unknown }[];
    return {
      sections,
      entries: entries.map((row) => ({
        ...row,
        description: typeof row.description === "string" ? row.description : null,
        usage: typeof row.usage === "string" ? row.usage : null,
      })),
    };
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

  /** The text styles of each design system, in their order, for the fonts on the cards of the Artifacts place. */
  designSystemTypography(groupId: string): { system_id: string; data: string }[] {
    return this.db
      .prepare(`SELECT system_id, data FROM design_systems_entries WHERE group_id = ? AND section = 'typography' ORDER BY system_id, position`)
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

  /**
   * Spreadsheets, whiteboards and folders left Catervas (owner, 18 December 2026, Artifacts phase 1), and the owner
   * chose that the ones people have are deleted with no export. This deletes them, with what belongs only to them: who
   * saved a spreadsheet last, the links to it and what agents did with it, and the drawings of jobs. Jobs themselves
   * stay, drawn nowhere. It runs after `convertWorkflows` at every start: a whiteboard that still holds a workflow not
   * yet turned into a job is kept, so that no job is lost, and once nothing is left it deletes nothing. The rows are
   * deleted one table at a time, because a database given to the store may not follow ON DELETE CASCADE. A database
   * kept in a file is copied first, as for every change of this size.
   * The empty tables and the empty column `folder_id` stay until the code that converts old workflows is retired.
   */
  removeSheetsWhiteboardsFolders(file: string | null): { spreadsheets: number; whiteboards: number; folders: number; copy: string | null } {
    const count = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    const sheets = `SELECT id FROM workspace_items WHERE kind = 'spreadsheet'`;
    const boardsLeft = `SELECT id FROM boards WHERE id NOT IN (SELECT board_id FROM workflows)`;
    const spreadsheets = count(`SELECT COUNT(*) AS n FROM workspace_items WHERE kind = 'spreadsheet'`);
    const whiteboards = count(`SELECT COUNT(*) AS n FROM (${boardsLeft})`);
    const folders = count(`SELECT COUNT(*) AS n FROM workspace_folders`);
    const drawings = count(`SELECT COUNT(*) AS n FROM job_drawings WHERE board_id IN (${boardsLeft})`);
    const filed = count(`SELECT COUNT(*) AS n FROM workspace_items WHERE folder_id IS NOT NULL`);
    if (spreadsheets + whiteboards + folders + drawings + filed === 0) return { spreadsheets: 0, whiteboards: 0, folders: 0, copy: null };
    let copy: string | null = null;
    if (file !== null && file !== ":memory:" && fs.existsSync(file)) {
      copy = `${file}.before-sheets-left`;
      if (fs.existsSync(copy)) copy = `${file}.before-sheets-left-${Date.now()}`;
      this.db.prepare(`VACUUM INTO ?`).run(copy);
    }
    this.db.transaction(() => {
      this.db.exec(
        `DELETE FROM item_people WHERE item_id IN (${sheets});
         DELETE FROM page_links WHERE target_id IN (${sheets});
         DELETE FROM workspace_activity_versions WHERE activity_id IN (SELECT id FROM workspace_activity WHERE item_id IN (${sheets}));
         DELETE FROM workspace_activity WHERE item_id IN (${sheets});
         DELETE FROM workspace_items WHERE kind = 'spreadsheet';
         UPDATE workspace_items SET folder_id = NULL WHERE folder_id IS NOT NULL;
         DELETE FROM workspace_folders;
         DELETE FROM job_drawings WHERE board_id IN (${boardsLeft});
         DELETE FROM boards WHERE id IN (${boardsLeft});`,
      );
    });
    return { spreadsheets, whiteboards, folders, copy };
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

  /** The jobs that woke when an email arrived, switched off when email left Catervas, which wait for their note. */
  jobsFromEmail(): { jobId: string; groupId: string }[] {
    return (this.db.prepare(`SELECT job_id, group_id FROM jobs_from_email ORDER BY rowid`).all() as { job_id: string; group_id: string }[]).map((row) => ({
      jobId: row.job_id,
      groupId: row.group_id,
    }));
  }

  /** Forget a job that woke when an email arrived, once it has its note. */
  forgetJobFromEmail(jobId: string): void {
    this.db.prepare(`DELETE FROM jobs_from_email WHERE job_id = ?`).run(jobId);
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

/** A workspace's board as its archive page reads it (board-left.ts). */
export interface BoardArchiveRows {
  columns: { id: string; name: string }[];
  cards: { id: string; columnId: string; title: string; description: string; assignee: string | null; dueDate: string | null; createdAt: number; parentId: string | null; askKind: string | null; answeredAt: number | null }[];
  comments: { cardId: string; author: string; body: string; createdAt: number }[];
}

/** A notice from Catervas on Waiting on you, under "From Catervas". */
export interface WorkspaceNotice {
  id: string;
  title: string;
  text: string;
  /** What its button opens, such as "settings:export", or null for none. */
  action: string | null;
  createdAt: number;
}
