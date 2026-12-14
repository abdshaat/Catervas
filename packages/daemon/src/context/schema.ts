import type { TableKind } from "../store.js";

/*
 * The tables of the Context center (packages/core/src/context.ts). All four are workspace data. On the installed
 * version each row names its workspace and goes with it when the workspace is deleted. The cloud keeps the same
 * tables in each workspace's own storage, where there is no table of workspaces, so it asks for them without that tie.
 */

/** The statements that make the Context center's tables. Each may run twice. */
export function contextTables(options: { tiedToWorkspaces: boolean }): string {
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
   CREATE INDEX IF NOT EXISTS context_proposals_group ON context_proposals(group_id, state, created_at);`;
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
};
