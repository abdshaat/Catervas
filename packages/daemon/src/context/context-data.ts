import type { AcceptanceCheck, AcceptanceState, ContextItem, ContextItemKind, ContextKind, ContextProposal, ContextProposalAction, ContextProposalState, ContextVersion, Handover, SecondCheck } from "@catervas/core";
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

  // A card's acceptance checks and handover. They are kept by the card, and each statement finds the card's
  // workspace through kanban_cards, so that a card of another workspace is never read or changed through this one.

  /** Whether the card is on this workspace's board. */
  hasCard(groupId: string, cardId: string): boolean {
    return this.db.prepare(`SELECT 1 FROM kanban_cards WHERE id = ? AND group_id = ?`).get(cardId, groupId) !== undefined;
  }

  /** The card's checks, in their order. */
  checks(groupId: string, cardId: string): AcceptanceCheck[] {
    const rows = this.db
      .prepare(
        `SELECT a.* FROM acceptance_checks a JOIN kanban_cards k ON k.id = a.card_id WHERE a.card_id = ? AND k.group_id = ? ORDER BY a.position, a.created_at, a.id`,
      )
      .all(cardId, groupId) as CheckRow[];
    return rows.map((row, index) => checkOf(row, index + 1));
  }

  addCheck(groupId: string, check: { id: string; card: string; requirement: string; howToCheck: string; at: number; by: string }): void {
    this.db
      .prepare(
        `INSERT INTO acceptance_checks (id, card_id, position, requirement, how_to_check, state, evidence, set_by, created_at, created_by, updated_at)
         SELECT ?, k.id, COALESCE((SELECT MAX(position) FROM acceptance_checks WHERE card_id = k.id), 0) + 1, ?, ?, 'open', '', NULL, ?, ?, ?
         FROM kanban_cards k WHERE k.id = ? AND k.group_id = ?`,
      )
      .run(check.id, check.requirement, check.howToCheck, check.at, check.by, check.at, check.card, groupId);
  }

  /** Change one check. Gives whether the card and the check were there. */
  changeCheck(
    groupId: string,
    cardId: string,
    checkId: string,
    change: { requirement: string; howToCheck: string; state: AcceptanceState; evidence: string; setBy: string | null; at: number },
  ): boolean {
    return (
      this.db
        .prepare(
          `UPDATE acceptance_checks SET requirement = ?, how_to_check = ?, state = ?, evidence = ?, set_by = ?, updated_at = ?
           WHERE id = ? AND card_id = ? AND card_id IN (SELECT id FROM kanban_cards WHERE group_id = ?)`,
        )
        .run(change.requirement, change.howToCheck, change.state, change.evidence, change.setBy, change.at, checkId, cardId, groupId).changes > 0
    );
  }

  removeCheck(groupId: string, cardId: string, checkId: string): boolean {
    return (
      this.db
        .prepare(`DELETE FROM acceptance_checks WHERE id = ? AND card_id = ? AND card_id IN (SELECT id FROM kanban_cards WHERE group_id = ?)`)
        .run(checkId, cardId, groupId).changes > 0
    );
  }

  handover(groupId: string, cardId: string): Handover | null {
    const row = this.db
      .prepare(`SELECT h.* FROM card_handovers h JOIN kanban_cards k ON k.id = h.card_id WHERE h.card_id = ? AND k.group_id = ?`)
      .get(cardId, groupId) as { card_id: string; note: string; last_commit: string | null; updated_at: number; updated_by: string } | undefined;
    return row ? { card: row.card_id, note: row.note, lastCommit: row.last_commit, updatedAt: row.updated_at, updatedBy: row.updated_by } : null;
  }

  setHandover(groupId: string, handover: Handover): void {
    this.db
      .prepare(
        `INSERT INTO card_handovers (card_id, note, last_commit, updated_at, updated_by)
         SELECT k.id, ?, ?, ?, ? FROM kanban_cards k WHERE k.id = ? AND k.group_id = ?
         ON CONFLICT(card_id) DO UPDATE SET note = excluded.note, last_commit = excluded.last_commit, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .run(handover.note, handover.lastCommit, handover.updatedAt, handover.updatedBy, handover.card, groupId);
  }

  /** The state of the fixed steps around the card's work (context/fixed-steps.ts), or null before any step ran. */
  fixedSteps(groupId: string, cardId: string): CardFixedSteps | null {
    const row = this.db
      .prepare(`SELECT f.* FROM card_fixed_steps f JOIN kanban_cards k ON k.id = f.card_id WHERE f.card_id = ? AND k.group_id = ?`)
      .get(cardId, groupId) as FixedStepsRow | undefined;
    if (!row) return null;
    return {
      card: row.card_id,
      verifiedCommit: row.verified_commit,
      verifyPassed: row.verify_passed === null ? null : row.verify_passed === 1,
      verifyCommand: row.verify_command,
      verifyFailing: row.verify_failing,
      verifiedAt: row.verified_at,
      failures: row.failures,
      toldCommit: row.told_commit,
      stoppedAt: row.stopped_at,
      stopCause: row.stop_cause,
      pullRequest: row.pull_request,
      pullRequestBy: row.pull_request_by,
      secondCheck: parseSecondCheck(row.second_check),
    };
  }

  /** Every card whose judge or evaluator waits or runs, with its workspace (context/fixed-steps.ts onJobsChanged). */
  checkingCards(): { groupId: string; cardId: string }[] {
    return (
      this.db
        .prepare(
          `SELECT k.group_id, f.card_id FROM card_fixed_steps f JOIN kanban_cards k ON k.id = f.card_id
           WHERE json_extract(f.second_check, '$.judge.state') IN ('waiting', 'running') OR json_extract(f.second_check, '$.evaluator.state') IN ('waiting', 'running')`,
        )
        .all() as { group_id: string; card_id: string }[]
    ).map((row) => ({ groupId: row.group_id, cardId: row.card_id }));
  }

  /** The card of this workspace whose judge or evaluator is this run, or null. */
  cardOfCheckingRun(groupId: string, runId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT f.card_id FROM card_fixed_steps f JOIN kanban_cards k ON k.id = f.card_id
         WHERE k.group_id = ? AND (json_extract(f.second_check, '$.judge.runId') = ? OR json_extract(f.second_check, '$.evaluator.runId') = ?)`,
      )
      .get(groupId, runId, runId) as { card_id: string } | undefined;
    return row?.card_id ?? null;
  }

  /** Keep the state of the fixed steps of a card on this workspace's board. */
  setFixedSteps(groupId: string, state: CardFixedSteps): void {
    this.db
      .prepare(
        `INSERT INTO card_fixed_steps (card_id, verified_commit, verify_passed, verify_command, verify_failing, verified_at, failures, told_commit, stopped_at, stop_cause, pull_request, pull_request_by, second_check)
         SELECT k.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM kanban_cards k WHERE k.id = ? AND k.group_id = ?
         ON CONFLICT(card_id) DO UPDATE SET verified_commit = excluded.verified_commit, verify_passed = excluded.verify_passed,
           verify_command = excluded.verify_command, verify_failing = excluded.verify_failing, verified_at = excluded.verified_at,
           failures = excluded.failures, told_commit = excluded.told_commit, stopped_at = excluded.stopped_at, stop_cause = excluded.stop_cause,
           pull_request = excluded.pull_request, pull_request_by = excluded.pull_request_by, second_check = excluded.second_check`,
      )
      .run(
        state.verifiedCommit,
        state.verifyPassed === null ? null : state.verifyPassed ? 1 : 0,
        state.verifyCommand,
        state.verifyFailing,
        state.verifiedAt,
        state.failures,
        state.toldCommit,
        state.stoppedAt,
        state.stopCause,
        state.pullRequest,
        state.pullRequestBy,
        JSON.stringify(state.secondCheck ?? {}),
        state.card,
        groupId,
      );
  }
}

/** The state of the fixed steps around a card's work. */
export interface CardFixedSteps {
  card: string;
  /** The commit of the last verify run, and whether it passed. Null before the first run. */
  verifiedCommit: string | null;
  verifyPassed: boolean | null;
  verifyCommand: string | null;
  /** The failing lines of the last failed run, at most 4,000 characters. */
  verifyFailing: string;
  verifiedAt: number | null;
  /** Failed verify runs since the last pass: the fault, then each failed repair. */
  failures: number;
  /** The failed commit that Catervas last told Cato about in the card's conversation, or null. */
  toldCommit: string | null;
  /** When Catervas stopped the card's work after the repair limit, and why. */
  stoppedAt: number | null;
  stopCause: string | null;
  /** The address of the card's pull request, and who opened it: "Cato" through open_pull_request, or "Catervas". */
  pullRequest: string | null;
  pullRequestBy: string | null;
  /** The judge and the evaluator of the card's last commits (core second-check.ts). */
  secondCheck: SecondCheck;
}

function parseSecondCheck(text: string | null | undefined): SecondCheck {
  try {
    const value = JSON.parse(text ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as SecondCheck) : {};
  } catch {
    return {};
  }
}

interface FixedStepsRow {
  card_id: string;
  verified_commit: string | null;
  verify_passed: number | null;
  verify_command: string | null;
  verify_failing: string;
  verified_at: number | null;
  failures: number;
  told_commit: string | null;
  stopped_at: number | null;
  stop_cause: string | null;
  pull_request: string | null;
  pull_request_by: string | null;
  second_check: string;
}

interface CheckRow {
  id: string;
  card_id: string;
  position: number;
  requirement: string;
  how_to_check: string;
  state: AcceptanceState;
  evidence: string;
  set_by: string | null;
  created_at: number;
  created_by: string;
  updated_at: number;
}

/** A check as the card's list gives it: its place is counted from 1 in the list's order, so a removal leaves no gap. */
function checkOf(row: CheckRow, position: number): AcceptanceCheck {
  return {
    card: row.card_id,
    id: row.id,
    position,
    requirement: row.requirement,
    howToCheck: row.how_to_check,
    state: row.state,
    evidence: row.evidence,
    setBy: row.set_by,
    createdAt: row.created_at,
    createdBy: row.created_by,
    updatedAt: row.updated_at,
  };
}

/** A job Catervas made itself, as context_jobs keeps it. */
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
  /** The fault's key, which the place that records it gives, such as "verify acme/shop: test billing.test.ts". */
  fault: string;
  /** What the newest conversation saw of it. */
  text: string;
  conversations: number;
  firstAt: number;
  lastAt: number;
}
