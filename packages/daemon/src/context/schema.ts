import type { TableKind } from "../store.js";

/*
 * The tables of the Context center (packages/core/src/context.ts). All are workspace data; context_settings holds
 * the workspace's one setting, "Accept lessons by themselves", as a row that is off until a person switches it on.
 * context_jobs names the jobs Catervas made itself, such as context-cleanup, with the run it started last, which is
 * the proof that a run's proposals come from that job (an agent can make a job of any name). context_faults records
 * each fault once for each conversation that hit it, for the count of faults that repeat. context_learn_runs keeps the
 * conversations each run of context-learn was started with, which its proposals must name as evidence. On the installed
 * version each row names its workspace and goes with it when the workspace is deleted. The cloud keeps the same
 * tables in each workspace's own storage, where there is no table of workspaces, so it asks for them without that tie.
 *
 * acceptance_checks and card_handovers (core acceptance.ts) belong to a board card, not to the workspace: they are
 * kept by the card's id, go with the card when it is deleted, and are packed with it when it moves to another
 * workspace (KANBAN_CARD_TABLES in store-workspace.ts). They name no workspace, because a moved card's rows are
 * copied unchanged; every statement finds the card's workspace through kanban_cards. card_fixed_steps keeps the state of
 * the fixed steps around an agent's work on the card (context/fixed-steps.ts): the last verify run, the failed verify runs
 * since the last pass, whether Catervas stopped the work, the card's pull request, and the judge and the evaluator of
 * its last commits as JSON (core second-check.ts SecondCheck).
 */

/** The statements that make the Context center's tables. Each may run twice. */
export function contextTables(options: { tiedToWorkspaces: boolean }): string {
  const card = options.tiedToWorkspaces ? "card_id TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE" : "card_id TEXT NOT NULL";
  const group = options.tiedToWorkspaces ? "group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE" : "group_id TEXT NOT NULL";
  return `CREATE TABLE IF NOT EXISTS context_files (
     id TEXT PRIMARY KEY,
     ${group},
     kind TEXT NOT NULL,
     name TEXT NOT NULL,
     repository TEXT NOT NULL DEFAULT '',
     text TEXT NOT NULL DEFAULT '',
     structure TEXT,
     version INTEGER NOT NULL,
     describes_commit TEXT,
     old INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL,
     updated_by TEXT NOT NULL
   );
   CREATE UNIQUE INDEX IF NOT EXISTS context_files_name ON context_files(group_id, kind, repository, name);
   CREATE TABLE IF NOT EXISTS context_items (
     id TEXT PRIMARY KEY,
     file_id TEXT NOT NULL REFERENCES context_files(id) ON DELETE CASCADE,
     ${group},
     position INTEGER NOT NULL,
     text TEXT NOT NULL,
     kind TEXT NOT NULL,
     date TEXT NOT NULL,
     source TEXT NOT NULL,
     evidence TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX IF NOT EXISTS context_items_file ON context_items(file_id, position);
   CREATE TABLE IF NOT EXISTS context_versions (
     file_id TEXT NOT NULL REFERENCES context_files(id) ON DELETE CASCADE,
     ${group},
     version INTEGER NOT NULL,
     text TEXT NOT NULL,
     structure TEXT,
     items TEXT,
     saved_at INTEGER NOT NULL,
     saved_by TEXT NOT NULL,
     proposal_id TEXT,
     PRIMARY KEY (file_id, version)
   );
   CREATE TABLE IF NOT EXISTS context_proposals (
     id TEXT PRIMARY KEY,
     ${group},
     file_id TEXT NOT NULL REFERENCES context_files(id) ON DELETE CASCADE,
     action TEXT NOT NULL,
     item TEXT,
     text TEXT NOT NULL DEFAULT '',
     reason TEXT NOT NULL,
     evidence TEXT NOT NULL,
     kind TEXT NOT NULL,
     conversation TEXT,
     source TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'waiting',
     created_at INTEGER NOT NULL,
     decided_at INTEGER,
     decided_by TEXT,
     applied_version INTEGER
   );
   CREATE INDEX IF NOT EXISTS context_proposals_group ON context_proposals(group_id, state, created_at);
   CREATE TABLE IF NOT EXISTS context_settings (
     group_id TEXT PRIMARY KEY${options.tiedToWorkspaces ? " REFERENCES groups(id) ON DELETE CASCADE" : ""},
     accept_lessons INTEGER NOT NULL DEFAULT 0,
     changed_at INTEGER NOT NULL,
     changed_by TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS context_jobs (
     ${group},
     name TEXT NOT NULL,
     job_id TEXT NOT NULL,
     run_id TEXT,
     started_at INTEGER,
     files TEXT NOT NULL DEFAULT '{}',
     PRIMARY KEY (group_id, name)
   );
   CREATE TABLE IF NOT EXISTS context_faults (
     ${group},
     fault TEXT NOT NULL,
     conversation TEXT NOT NULL,
     text TEXT NOT NULL DEFAULT '',
     source TEXT NOT NULL DEFAULT '',
     at INTEGER NOT NULL,
     PRIMARY KEY (group_id, fault, conversation)
   );
   CREATE INDEX IF NOT EXISTS context_faults_at ON context_faults(group_id, at);
   CREATE TABLE IF NOT EXISTS context_learn_runs (
     ${group},
     run_id TEXT NOT NULL,
     conversation TEXT NOT NULL,
     PRIMARY KEY (group_id, run_id, conversation)
   );
   CREATE TABLE IF NOT EXISTS acceptance_checks (
     id TEXT PRIMARY KEY,
     ${card},
     position INTEGER NOT NULL,
     requirement TEXT NOT NULL,
     how_to_check TEXT NOT NULL DEFAULT '',
     state TEXT NOT NULL DEFAULT 'open',
     evidence TEXT NOT NULL DEFAULT '',
     set_by TEXT,
     created_at INTEGER NOT NULL,
     created_by TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS acceptance_checks_card ON acceptance_checks(card_id, position);
   CREATE TABLE IF NOT EXISTS card_handovers (
     ${card.replace("NOT NULL", "PRIMARY KEY")},
     note TEXT NOT NULL,
     last_commit TEXT,
     updated_at INTEGER NOT NULL,
     updated_by TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS card_fixed_steps (
     ${card.replace("NOT NULL", "PRIMARY KEY")},
     verified_commit TEXT,
     verify_passed INTEGER,
     verify_command TEXT,
     verify_failing TEXT NOT NULL DEFAULT '',
     verified_at INTEGER,
     failures INTEGER NOT NULL DEFAULT 0,
     told_commit TEXT,
     stopped_at INTEGER,
     stop_cause TEXT,
     pull_request TEXT,
     pull_request_by TEXT,
     second_check TEXT NOT NULL DEFAULT '{}'
   );`;
}

/** The step of the daemon's database layout that makes the tables. */
export const CONTEXT_TABLES_STEP_SQL = `-- The Context center's tables (epic kcard_00f632befa).
   ${contextTables({ tiedToWorkspaces: true })}`;

/** The part of the store each table belongs to. */
export const CONTEXT_TABLE_KINDS: Readonly<Record<string, TableKind>> = {
  context_files: "workspace",
  context_items: "workspace",
  context_versions: "workspace",
  context_proposals: "workspace",
  context_settings: "workspace",
  context_jobs: "workspace",
  context_faults: "workspace",
  context_learn_runs: "workspace",
  acceptance_checks: "workspace",
  card_handovers: "workspace",
  card_fixed_steps: "workspace",
};
