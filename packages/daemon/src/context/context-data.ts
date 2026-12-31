import type { ContextItem, ContextItemKind, ContextKind, ContextProposal, ContextProposalAction, ContextProposalState, ContextVersion } from "@catervas/core";
import type { SqlDatabase } from "../sql.js";

/*
 * The rows of the Context center (schema.ts). The service (context-center.ts) checks every value; these only keep
 * the rows. Every statement names the workspace, so that a file, a version or a proposal of one workspace is never
 * read or changed through another's. Nothing here reads two kinds of data: every table is workspace data.
 */

export interface ContextFileRow {
  id: string;
  group_id: string;
  kind: ContextKind;
  name: string;
  repository: string;
  text: string;
  structure: string | null;
  version: number;
  describes_commit: string | null;
  old: number;
  updated_at: number;
  updated_by: string;
}

interface ItemRow {
  id: string;
  text: string;
  kind: ContextItemKind;
  date: string;
  source: string;
  evidence: string;
}

interface VersionRow {
  file_id: string;
  version: number;
  text: string;
  structure: string | null;
  items: string | null;
  saved_at: number;
  saved_by: string;
  proposal_id: string | null;
}

interface ProposalRow {
  id: string;
  group_id: string;
  file_id: string;
  action: ContextProposalAction;
  item: string | null;
  text: string;
  reason: string;
  evidence: string;
  kind: ContextItemKind;
  conversation: string | null;
  source: string;
  state: ContextProposalState;
  created_at: number;
  decided_at: number | null;
  decided_by: string | null;
  applied_version: number | null;
}

/** What one save writes: the file's new text and, for a list kind, its items, as the next version. */
export interface ContextSave {
  text: string;
  structure: string | null;
  items: ContextItem[] | null;
  describesCommit: string | null;
  old: boolean;
  at: number;
  by: string;
  proposalId: string | null;
}

const proposalOf = (row: ProposalRow): ContextProposal => ({
  id: row.id,
  workspace: row.group_id,
  fileId: row.file_id,
  action: row.action,
  item: row.item,
  text: row.text,
  reason: row.reason,
  evidence: row.evidence,
  kind: row.kind,
  conversation: row.conversation,
  source: row.source,
  state: row.state,
  createdAt: row.created_at,
  decidedAt: row.decided_at,
  decidedBy: row.decided_by,
  appliedVersion: row.applied_version,
});

export class ContextData {
  constructor(private readonly db: SqlDatabase) {}

  /** Do several changes as one: all of them, or, when one fails, none. */
  inTransaction<T>(work: () => T): T {
    return this.db.transaction(work);
  }

  files(groupId: string): ContextFileRow[] {
    return this.db.prepare(`SELECT * FROM context_files WHERE group_id = ? ORDER BY kind, repository, name`).all(groupId) as ContextFileRow[];
  }

  file(groupId: string, fileId: string): ContextFileRow | undefined {
    return this.db.prepare(`SELECT * FROM context_files WHERE group_id = ? AND id = ?`).get(groupId, fileId) as ContextFileRow | undefined;
  }

  fileByName(groupId: string, kind: ContextKind, repository: string, name: string): ContextFileRow | undefined {
    return this.db.prepare(`SELECT * FROM context_files WHERE group_id = ? AND kind = ? AND repository = ? AND name = ?`).get(groupId, kind, repository, name) as
      | ContextFileRow
      | undefined;
  }

  /** The items of a file, in order. */
  items(groupId: string, fileId: string): ContextItem[] {
    return this.db
      .prepare(`SELECT id, text, kind, date, source, evidence FROM context_items WHERE group_id = ? AND file_id = ? ORDER BY position`)
      .all(groupId, fileId) as ItemRow[];
  }

  /** Make a file, with its first version. */
  createFile(groupId: string, file: { id: string; kind: ContextKind; name: string; repository: string }, save: ContextSave): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO context_files (id, group_id, kind, name, repository, text, structure, version, describes_commit, old, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        )
        .run(file.id, groupId, file.kind, file.name, file.repository, save.text, save.structure, save.describesCommit, save.old ? 1 : 0, save.at, save.by);
      this.writeItems(groupId, file.id, save.items);
      this.writeVersion(groupId, file.id, 1, save);
    });
  }

  /**
   * Save the next version of a file. It is refused, and changes nothing, when the file's version is no longer
   * `expected`, so that two saves at once never make the same version. Gives back the new version, or null.
   */
  saveFile(groupId: string, fileId: string, expected: number, save: ContextSave): number | null {
    return this.db.transaction(() => {
      const next = expected + 1;
      const changed = this.db
        .prepare(
          `UPDATE context_files SET text = ?, structure = ?, version = ?, describes_commit = ?, old = ?, updated_at = ?, updated_by = ?
           WHERE group_id = ? AND id = ? AND version = ?`,
        )
        .run(save.text, save.structure, next, save.describesCommit, save.old ? 1 : 0, save.at, save.by, groupId, fileId, expected);
      if (changed.changes === 0) return null;
      this.writeItems(groupId, fileId, save.items);
      this.writeVersion(groupId, fileId, next, save);
      return next;
    });
  }

  /** Mark a code map file as old, or as current again, with no new version: the mark is the program's, not the text's. */
  markOld(groupId: string, fileId: string, old: boolean): void {
    this.db.prepare(`UPDATE context_files SET old = ? WHERE group_id = ? AND id = ?`).run(old ? 1 : 0, groupId, fileId);
  }

  /** Give a code map file to another repository, with no new version: its text says nothing about the repository's name. */
  moveFile(groupId: string, fileId: string, repository: string): void {
    this.db.prepare(`UPDATE context_files SET repository = ? WHERE group_id = ? AND id = ?`).run(repository, groupId, fileId);
  }

  private writeItems(groupId: string, fileId: string, items: ContextItem[] | null): void {
    if (items === null) return;
    this.db.prepare(`DELETE FROM context_items WHERE group_id = ? AND file_id = ?`).run(groupId, fileId);
    const insert = this.db.prepare(`INSERT INTO context_items (id, file_id, group_id, position, text, kind, date, source, evidence) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    items.forEach((item, position) => insert.run(item.id, fileId, groupId, position, item.text, item.kind, item.date, item.source, item.evidence));
  }

  private writeVersion(groupId: string, fileId: string, version: number, save: ContextSave): void {
    this.db
      .prepare(`INSERT INTO context_versions (file_id, group_id, version, text, structure, items, saved_at, saved_by, proposal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(fileId, groupId, version, save.text, save.structure, save.items === null ? null : JSON.stringify(save.items), save.at, save.by, save.proposalId);
  }

  /** Every version of a file, newest first. */
  versions(groupId: string, fileId: string): ContextVersion[] {
    const rows = this.db.prepare(`SELECT * FROM context_versions WHERE group_id = ? AND file_id = ? ORDER BY version DESC`).all(groupId, fileId) as VersionRow[];
    return rows.map((row) => ({
      fileId: row.file_id,
      version: row.version,
      text: row.text,
      structure: row.structure,
      items: row.items === null ? null : (JSON.parse(row.items) as ContextItem[]),
      savedAt: row.saved_at,
      savedBy: row.saved_by,
      proposalId: row.proposal_id,
    }));
  }

  // Proposals.

  addProposal(proposal: ContextProposal): void {
    this.db
      .prepare(
        `INSERT INTO context_proposals (id, group_id, file_id, action, item, text, reason, evidence, kind, conversation, source, state, created_at, decided_at, decided_by, applied_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        proposal.id,
        proposal.workspace,
        proposal.fileId,
        proposal.action,
        proposal.item,
        proposal.text,
        proposal.reason,
        proposal.evidence,
        proposal.kind,
        proposal.conversation,
        proposal.source,
        proposal.state,
        proposal.createdAt,
        proposal.decidedAt,
        proposal.decidedBy,
        proposal.appliedVersion,
      );
  }

  proposals(groupId: string, state?: ContextProposalState): ContextProposal[] {
    const rows = (
      state
        ? this.db.prepare(`SELECT * FROM context_proposals WHERE group_id = ? AND state = ? ORDER BY created_at, rowid`).all(groupId, state)
        : this.db.prepare(`SELECT * FROM context_proposals WHERE group_id = ? ORDER BY created_at, rowid`).all(groupId)
    ) as ProposalRow[];
    return rows.map(proposalOf);
  }

  proposal(groupId: string, proposalId: string): ContextProposal | undefined {
    const row = this.db.prepare(`SELECT * FROM context_proposals WHERE group_id = ? AND id = ?`).get(groupId, proposalId) as ProposalRow | undefined;
    return row && proposalOf(row);
  }

  /** Decide a waiting proposal. False when it was no longer waiting, so that it is decided only once. */
  decideProposal(groupId: string, proposalId: string, decision: { state: "approved" | "refused"; at: number; by: string; text?: string; appliedVersion: number | null }): boolean {
    const changed = this.db
      .prepare(
        `UPDATE context_proposals SET state = ?, decided_at = ?, decided_by = ?, applied_version = ?, text = COALESCE(?, text)
         WHERE group_id = ? AND id = ? AND state = 'waiting'`,
      )
      .run(decision.state, decision.at, decision.by, decision.appliedVersion, decision.text ?? null, groupId, proposalId);
    return changed.changes > 0;
  }

  // The workspace's setting.

  /** Whether "Accept lessons by themselves" is on, with who changed it last; null when nobody ever changed it (off). */
  settings(groupId: string): { acceptLessons: boolean; changedAt: number; changedBy: string } | null {
    const row = this.db.prepare(`SELECT accept_lessons, changed_at, changed_by FROM context_settings WHERE group_id = ?`).get(groupId) as
      | { accept_lessons: number; changed_at: number; changed_by: string }
      | undefined;
    return row ? { acceptLessons: row.accept_lessons === 1, changedAt: row.changed_at, changedBy: row.changed_by } : null;
  }

  setSettings(groupId: string, settings: { acceptLessons: boolean; at: number; by: string }): void {
    this.db
      .prepare(
        `INSERT INTO context_settings (group_id, accept_lessons, changed_at, changed_by) VALUES (?, ?, ?, ?)
         ON CONFLICT(group_id) DO UPDATE SET accept_lessons = excluded.accept_lessons, changed_at = excluded.changed_at, changed_by = excluded.changed_by`,
      )
      .run(groupId, settings.acceptLessons ? 1 : 0, settings.at, settings.by);
  }

  // The jobs Catervas made itself.

  /** The job Catervas made under this name for the workspace, with the run it started last, or null. */
  contextJob(groupId: string, name: string): ContextJobRow | null {
    const row = this.db.prepare(`SELECT name, job_id, run_id, started_at, files FROM context_jobs WHERE group_id = ? AND name = ?`).get(groupId, name) as
      | { name: string; job_id: string; run_id: string | null; started_at: number | null; files: string }
      | undefined;
    return row ? { name: row.name, jobId: row.job_id, runId: row.run_id, startedAt: row.started_at, files: JSON.parse(row.files) as Record<string, number> } : null;
  }

  /** The name of the job Catervas made whose run it started last is this run, or null. */
  contextJobOfRun(groupId: string, runId: string): string | null {
    const row = this.db.prepare(`SELECT name FROM context_jobs WHERE group_id = ? AND run_id = ?`).get(groupId, runId) as { name: string } | undefined;
    return row?.name ?? null;
  }

  /** Keep the job Catervas made under this name. A job made again replaces the old one, and its last run is forgotten. */
  setContextJob(groupId: string, name: string, jobId: string): void {
    this.db
      .prepare(
        `INSERT INTO context_jobs (group_id, name, job_id) VALUES (?, ?, ?)
         ON CONFLICT(group_id, name) DO UPDATE SET job_id = excluded.job_id, run_id = NULL, started_at = NULL, files = '{}'`,
      )
      .run(groupId, name, jobId);
  }

  /** Record the run Catervas started of its job, with the size of each file the run works on, as it started. */
  contextJobStarted(groupId: string, name: string, run: { runId: string; at: number; files: Record<string, number> }): void {
    this.db
      .prepare(`UPDATE context_jobs SET run_id = ?, started_at = ?, files = ? WHERE group_id = ? AND name = ?`)
      .run(run.runId, run.at, JSON.stringify(run.files), groupId, name);
  }

  // What a build of the code map keeps beside its files.

  /** Keep which code file of a repository uses which, as JSON, in place of what an earlier build kept. */
  setCode(groupId: string, repository: string, commit: string, graph: string): void {
    this.db.prepare(`INSERT OR REPLACE INTO context_code (group_id, repository, describes_commit, graph) VALUES (?, ?, ?, ?)`).run(groupId, repository, commit, graph);
  }

  /** The repositories of a workspace with their kept graph, each with the commit it describes. */
  codeCommits(groupId: string): { repository: string; commit: string }[] {
    return this.db.prepare(`SELECT repository, describes_commit AS "commit" FROM context_code WHERE group_id = ? ORDER BY repository`).all(groupId) as { repository: string; commit: string }[];
  }

  code(groupId: string, repository: string): string | null {
    return (this.db.prepare(`SELECT graph FROM context_code WHERE group_id = ? AND repository = ?`).get(groupId, repository) as { graph: string } | undefined)?.graph ?? null;
  }

  /** Give what was kept of one repository to another name of it. */
  moveCode(groupId: string, from: string, to: string): void {
    for (const table of ["context_code", "context_guide_names"]) this.db.prepare(`UPDATE OR REPLACE ${table} SET repository = ? WHERE group_id = ? AND repository = ?`).run(to, groupId, from);
  }

  setGuideNames(groupId: string, pageId: string, repository: string, names: { found: string[]; gone: string[] }): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO context_guide_names (page_id, group_id, repository, found, gone) VALUES (?, ?, ?, ?, ?)`)
      .run(pageId, groupId, repository, JSON.stringify(names.found), JSON.stringify(names.gone));
  }

  guideNames(groupId: string): { pageId: string; repository: string; found: string[]; gone: string[] }[] {
    const rows = this.db.prepare(`SELECT page_id, repository, found, gone FROM context_guide_names WHERE group_id = ?`).all(groupId) as { page_id: string; repository: string; found: string; gone: string }[];
    return rows.map((row) => ({ pageId: row.page_id, repository: row.repository, found: JSON.parse(row.found) as string[], gone: JSON.parse(row.gone) as string[] }));
  }

  // Faults that repeat.

  /** Record that a conversation hit a fault. False when this conversation already hit it, which counts once. */
  recordFault(groupId: string, fault: { fault: string; conversation: string; text: string; source: string; at: number }): boolean {
    const changed = this.db
      .prepare(`INSERT OR IGNORE INTO context_faults (group_id, fault, conversation, text, source, at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(groupId, fault.fault, fault.conversation, fault.text, fault.source, fault.at);
    return changed.changes > 0;
  }

  /** Each record of a fault made at or after `since`, oldest first: one row for each fault and conversation. */
  faultRecords(groupId: string, since: number): ContextFaultRecord[] {
    return this.db
      .prepare(`SELECT fault, conversation, text, source, at FROM context_faults WHERE group_id = ? AND at >= ? ORDER BY at, conversation, fault`)
      .all(groupId, since) as ContextFaultRecord[];
  }

  // The runs of context-learn.

  /** Keep the conversations a run of context-learn was started with. */
  setLearnRun(groupId: string, runId: string, conversations: readonly string[]): void {
    const insert = this.db.prepare(`INSERT OR IGNORE INTO context_learn_runs (group_id, run_id, conversation) VALUES (?, ?, ?)`);
    for (const conversation of conversations) insert.run(groupId, runId, conversation);
  }

  /** The conversations a run of context-learn was started with, or none for another run. */
  learnRun(groupId: string, runId: string): string[] {
    return (this.db.prepare(`SELECT conversation FROM context_learn_runs WHERE group_id = ? AND run_id = ? ORDER BY conversation`).all(groupId, runId) as { conversation: string }[]).map(
      (row) => row.conversation,
    );
  }

  /** Each fault of the workspace, with how many conversations hit it, the newest first. */
  faults(groupId: string): ContextFaultRow[] {
    const rows = this.db
      .prepare(
        `SELECT fault, COUNT(*) AS conversations, MIN(at) AS first_at, MAX(at) AS last_at,
           (SELECT text FROM context_faults AS newest WHERE newest.group_id = context_faults.group_id AND newest.fault = context_faults.fault ORDER BY at DESC LIMIT 1) AS text
         FROM context_faults WHERE group_id = ? GROUP BY fault ORDER BY last_at DESC, fault`,
      )
      .all(groupId) as { fault: string; conversations: number; first_at: number; last_at: number; text: string }[];
    return rows.map((row) => ({ fault: row.fault, text: row.text, conversations: row.conversations, firstAt: row.first_at, lastAt: row.last_at }));
  }
}

export interface ContextJobRow {
  name: string;
  jobId: string;
  /** The run Catervas started last, or null before the first. */
  runId: string | null;
  startedAt: number | null;
  /** The characters of each file the last run works on, by the file's id, as the run started. */
  files: Record<string, number>;
}

/** One conversation that hit one fault, as context_faults keeps it. */
export interface ContextFaultRecord {
  fault: string;
  conversation: string;
  text: string;
  source: string;
  at: number;
}

/** One fault, with the conversations that hit it. */
export interface ContextFaultRow {
  /** The fault's key, which the place that records it gives, such as "verify catervas/shop: test billing.test.ts". */
  fault: string;
  /** What the newest conversation saw of it. */
  text: string;
  conversations: number;
  firstAt: number;
  lastAt: number;
}
