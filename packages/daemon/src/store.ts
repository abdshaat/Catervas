import { SheetStore } from "./sheet-store.js";
import { PageStore } from "./page-store.js";
import type { SessionRemote } from "./remote.js";
import { openSqliteFile, type SqlDatabase } from "./sql.js";
import { AccountData } from "./store-account.js";
import { AgentData } from "./store-agent.js";
import { WorkspaceData } from "./store-workspace.js";
import { ContextData } from "./context/context-data.js";
import { CONTEXT_TABLES_STEP_SQL, CONTEXT_TABLE_KINDS } from "./context/schema.js";

export { DEFAULT_JOB_EFFORT, newJobId } from "./store-workspace.js";
import {
  AgentSpec,
  BoardDoc,
  Workflow,
  type AgentState,
  type BoardScope,
  type HarnessOption,
  type GoalState,
} from "@catervas/core";

/** A key or long-lived sign-in for a harness, saved once under a name. The key itself is in the vault. */
export interface HarnessAccount {
  id: string;
  harnessId: string;
  label: string;
  createdAt: number;
}

/**
 * Who cut an agent or one of its turns short. The person did it on purpose, so
 * what they stopped stays stopped until they say otherwise. Catervas does it only as
 * a side effect of something else, such as a restart, so it owes the agent a
 * new start and the task a message to carry on. "closing" is Catervas closed by
 * the person with work still going on: the agent stays stopped, and each of its
 * threads waits until the person says to go on.
 */
export type InterruptSource = "person" | "catervas" | "closing";

/** A turn that was cut short, and what the agent is to be told if Catervas owes it a message. */
export interface InterruptedTurn {
  sessionId: string;
  source: InterruptSource;
  message: string | null;
}

export interface AgentRecord {
  spec: AgentSpec;
  state: AgentState;
  /** Why the agent is in the error state, in plain words. */
  error: string | null;
  /** Counts how many times the agent has been started. Sessions belong to one run. */
  epoch: number;
  /** The harness's own options, as last reported when a conversation opened. */
  options: HarnessOption[];
  /** When a person last picked the agent's mode, or null if nobody has. */
  modeChosenAt: number | null;
  /** Who last stopped the agent, until it next starts; null if nobody has since. */
  stoppedBy: "person" | "catervas" | null;
  /** True when it was stopped because the person closed Catervas, for which `stoppedBy` is "person". */
  stoppedByClosing?: boolean;
  /** The start (see `epoch`) that was given the tool a job's run reports through, or null if none was. */
  jobsEpoch: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface SessionRecord {
  id: string;
  agentId: string;
  /** The id the harness itself uses for this conversation. */
  harnessSessionId: string;
  title: string | null;
  epoch: number;
  createdAt: number;
  /** When it was last written in or last replied in. Only the list of an agent's conversations reads it. */
  lastActiveAt?: number;
  /** What it pushed and the pull request it opened. Left out when it did neither. */
  remote?: SessionRemote | null;
}

const SCHEMA = `
CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  spec TEXT NOT NULL,
  state TEXT NOT NULL,
  error TEXT,
  epoch INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE sessions (
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  harness_session_id TEXT NOT NULL,
  title TEXT,
  epoch INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (agent_id, id)
);
CREATE INDEX sessions_harness ON sessions(agent_id, epoch, harness_session_id);
CREATE TABLE events (
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  session_id TEXT,
  ts INTEGER NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (agent_id, seq)
) WITHOUT ROWID;
CREATE INDEX events_session ON events(agent_id, session_id, seq);
`;

// Whiteboards: any number per workspace (a group, in the code) and one per
// agent in no workspace. Kept apart because two steps below create this table.
// The name and created_at columns are added by a later step, never here, so
// that a new database does not get them twice.
const BOARDS_COLUMNS = `(
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
     agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
     doc TEXT NOT NULL,
     version INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     CHECK ((group_id IS NULL) <> (agent_id IS NULL))
   )`;

// Each database remembers how many of these steps it has had, by number. So a
// step, once on main, is never removed or moved, not even by a revert: a
// database that had the old step at that number would skip the new one.
// The data is copied before an update only when this list got longer (before-update.ts). So a release that changes
// saved data at its start in another way, also in vault.enc, needs a step here too, even an empty one ("SELECT 1;").
const MIGRATIONS: string[] = [
  SCHEMA,
  `CREATE TABLE connectors (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     name TEXT NOT NULL UNIQUE,
     config TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );`,
  `CREATE TABLE accounts (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     kind TEXT NOT NULL,
     login TEXT NOT NULL,
     detail TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );`,
  `ALTER TABLE agents ADD COLUMN options TEXT;`,
  `CREATE TABLE discord_channels (
     agent_id TEXT PRIMARY KEY,
     channel_id TEXT NOT NULL
   );`,
  `CREATE TABLE groups (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     name TEXT NOT NULL UNIQUE,
     spec TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );`,
  // Whiteboards: one per workspace (a group, in the code) and one per agent in
  // no workspace. Each belongs to exactly one of the two, and goes with it.
  `CREATE TABLE boards ${BOARDS_COLUMNS};`,
  // Workflows drawn on a board, one row each, so that what runs them never has
  // to read a drawing. Their ids are only unique within one board, because a
  // copied board keeps its ids.
  `CREATE TABLE workflows (
     board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     owner_id TEXT NOT NULL,
     position INTEGER NOT NULL,
     spec TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     PRIMARY KEY (board_id, id)
   );`,
  // A repair. Documents for workspaces were merged on 2026-11-13 as step 7 and
  // then reverted, and whiteboards took step 7 for their own table. A database
  // that had run the documents step counted step 7 as done and never made the
  // whiteboards table, so every whiteboard failed to load. This makes the
  // table on such a database and does nothing on any other.
  `CREATE TABLE IF NOT EXISTS boards ${BOARDS_COLUMNS};`,
  // A workspace can have any number of whiteboards, or none, each with a name.
  // Until now a workspace had one board, which existed before anything was
  // saved on it. This step gives every workspace that had a board a row for
  // it, named "Whiteboard", so that from now on a board exists only while it
  // has a row, and deleting the row deletes the board for good. A workspace
  // whose whiteboard had been removed with the old switch gets no new row; one
  // whose removed board still had a drawing keeps it, as a board again.
  // Existing rows keep their ids, so their workflows stay with them.
  `ALTER TABLE boards ADD COLUMN name TEXT;
   ALTER TABLE boards ADD COLUMN created_at INTEGER;
   INSERT INTO boards (id, owner_id, group_id, agent_id, doc, version, updated_at)
     SELECT 'workspace:' || groups.id, groups.owner_id, groups.id, NULL, '{"items":[],"arrows":[]}', 0, groups.created_at
     FROM groups
     WHERE NOT EXISTS (SELECT 1 FROM boards WHERE boards.group_id = groups.id)
       AND COALESCE(json_extract(groups.spec, '$.whiteboard'), 1) <> 0;
   UPDATE boards SET name = 'Whiteboard', created_at = updated_at WHERE name IS NULL;`,
  // A workspace's documents and spreadsheets. They belong to the workspace, so
  // deleting the workspace deletes them; deleting an agent does not. They were
  // first added as step 7 and removed again, so a database that ran that step
  // already has the table, and this step leaves it as it is.
  `CREATE TABLE IF NOT EXISTS workspace_items (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     name TEXT NOT NULL,
     content TEXT NOT NULL,
     revision INTEGER NOT NULL,
     updated_by TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS workspace_items_group ON workspace_items(group_id, name);`,
  // When a person last picked the agent's mode, so that it is known whether a
  // mode its harness moved a conversation to by itself came before or after.
  `ALTER TABLE agents ADD COLUMN mode_chosen_at INTEGER;`,
  // Folders for a workspace's documents and spreadsheets. A folder may sit
  // inside another; one with no parent is at the top of the workspace. They
  // belong to the workspace, so deleting the workspace deletes them. Each
  // document or spreadsheet says which folder it is in, or none for the top.
  // Deleting a folder moves what it held up into its parent, which Catervas does
  // itself rather than the database, so nothing is lost.
  `CREATE TABLE IF NOT EXISTS workspace_folders (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     parent_id TEXT,
     name TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS workspace_folders_group ON workspace_folders(group_id, parent_id);
   ALTER TABLE workspace_items ADD COLUMN folder_id TEXT;`,
  // Where each workspace stands in the sidebar, which the owner can change by
  // dragging. Workspaces that existed keep the order they had, oldest first.
  // A workspace made later has no position and is listed after the rest
  // until the order is next changed.
  `ALTER TABLE groups ADD COLUMN position INTEGER;
   UPDATE groups SET position = (
     SELECT COUNT(*) FROM groups AS earlier
     WHERE earlier.created_at < groups.created_at
        OR (earlier.created_at = groups.created_at AND earlier.id < groups.id)
   );`,
  // The highest event number an agent has used. Deleting a conversation removes
  // its events, and the numbers after it must not go back to ones already given.
  `ALTER TABLE agents ADD COLUMN seq_floor INTEGER NOT NULL DEFAULT 0;`,
  // What a conversation pushed and the pull request it opened, as JSON.
  `ALTER TABLE sessions ADD COLUMN remote TEXT;`,
  // Who last stopped the agent: the person, or Catervas itself in order to start it
  // again. And the turns that were cut short, with who cut each one short.
  // Both are tables of their own, so that the step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS agent_stops (
     agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
     stopped_by TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS interrupted_turns (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     source TEXT NOT NULL,
     message TEXT,
     PRIMARY KEY (agent_id, session_id)
   );`,
  // The files a workspace keeps: pictures, and the files agents give. The bytes
  // are on disk, in a folder for each workspace, because a database that holds
  // many large pictures is slow to back up and copy; this table says what each
  // file is. They belong to the workspace, so deleting it deletes the rows.
  `CREATE TABLE IF NOT EXISTS workspace_files (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     type TEXT NOT NULL,
     bytes INTEGER NOT NULL,
     width INTEGER,
     height INTEGER,
     added_by TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS workspace_files_group ON workspace_files(group_id, created_at);`,
  // The conversation in which the owner asks one agent to change one design.
  // It is found by these ids and never by its title, which the harness may change.
  `CREATE TABLE IF NOT EXISTS design_conversations (
     item_id TEXT NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     PRIMARY KEY (item_id, agent_id)
   );`,
  // Running jobs. Each workflow says whether it is switched on and when the
  // scheduler last looked at it, so that a wake-up which came while Catervas was
  // off is noticed. Both are kept beside the drawing, not inside it, so that
  // saving a whiteboard never switches a job on or off. A workflow that was
  // there before running was built stays off until its owner switches it on.
  // Each run is a row of its own, holding a copy of the workflow as it was
  // when the run began and how far the run has got, saved after every step.
  // An agent also notes which of its starts was given the tool that a run
  // reports through, so that one started before that is started again first.
  // And it notes how many lines Catervas itself has written into its history
  // since it was last started. The agent's own program numbers what it says
  // by itself, so each of its numbers is moved up by that many, and a line
  // of Catervas's never takes a number the agent is about to use. Everything
  // here is a table of its own, so that the step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS job_switches (
     board_id TEXT NOT NULL,
     workflow_id TEXT NOT NULL,
     owner_id TEXT NOT NULL,
     enabled INTEGER NOT NULL DEFAULT 0,
     checked_at INTEGER,
     PRIMARY KEY (board_id, workflow_id),
     FOREIGN KEY (board_id, workflow_id) REFERENCES workflows(board_id, id) ON DELETE CASCADE
   );
   CREATE TABLE IF NOT EXISTS agent_counters (
     agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
     jobs_epoch INTEGER,
     seq_offset INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE IF NOT EXISTS job_runs (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     board_id TEXT NOT NULL,
     workflow_id TEXT NOT NULL,
     agent_id TEXT,
     name TEXT NOT NULL,
     state TEXT NOT NULL,
     reason TEXT,
     trigger TEXT NOT NULL,
     due_at INTEGER,
     created_at INTEGER NOT NULL,
     started_at INTEGER,
     ended_at INTEGER,
     workflow TEXT NOT NULL,
     progress TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS job_runs_job ON job_runs(board_id, workflow_id, created_at);
   CREATE INDEX IF NOT EXISTS job_runs_state ON job_runs(state);
   CREATE TABLE IF NOT EXISTS job_run_sessions (
     agent_id TEXT NOT NULL,
     session_id TEXT NOT NULL,
     run_id TEXT NOT NULL REFERENCES job_runs(id) ON DELETE CASCADE,
     PRIMARY KEY (agent_id, session_id)
   );`,
  // Until 26 November 2026 the agents of one workspace could write to each other as a team. They no longer
  // do, and these tables carry what Catervas tells the workspace's agent (notices.ts):
  // `team_messages` the notices, `team_conversations` which conversation each card goes to, and
  // `team_state` how the goal stands. What was saved before stays as it was. The rest of this note is how
  // the tables were first meant.
  // Teams: the agents of one workspace write to each other. Every message is a
  // row, so that one which is waiting for its receiver is still there after
  // Catervas has been restarted, and so that the person can read what was
  // said. A task is a piece of work the manager handed out, kept until it is
  // reported. Who a message is from and to is kept by id and by name: the name
  // still reads after the agent has been deleted, which is why these ids are
  // not tied to the agents table. `team_state` holds what changes by itself
  // while a team works: whether it is paused, and how the goal stands.
  // `team_conversations` says in which of its conversations an agent talks to
  // one teammate (or, under an empty peer, to the team in general), so that an
  // answer comes back to the conversation the question was asked from.
  // `agent_team` notes which start of an agent was given the team tools.
  // Everything is a table of its own, so that the step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS team_state (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     paused INTEGER NOT NULL DEFAULT 0,
     paused_reason TEXT,
     goal_state TEXT NOT NULL DEFAULT 'not-started',
     goal_summary TEXT NOT NULL DEFAULT '',
     goal_reported_at INTEGER,
     goal_started_at INTEGER,
     quiet INTEGER NOT NULL DEFAULT 0,
     quiet_notices INTEGER NOT NULL DEFAULT 0,
     counted_from INTEGER NOT NULL DEFAULT 0,
     task_counter INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE IF NOT EXISTS team_tasks (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     number INTEGER NOT NULL,
     title TEXT NOT NULL,
     details TEXT NOT NULL,
     from_id TEXT NOT NULL,
     from_name TEXT NOT NULL,
     to_id TEXT NOT NULL,
     to_name TEXT NOT NULL,
     state TEXT NOT NULL,
     summary TEXT NOT NULL DEFAULT '',
     reminded INTEGER NOT NULL DEFAULT 0,
     to_session TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS team_tasks_group ON team_tasks(group_id, number);
   CREATE TABLE IF NOT EXISTS team_messages (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     from_id TEXT,
     from_name TEXT NOT NULL,
     to_id TEXT NOT NULL,
     to_name TEXT NOT NULL,
     task_id TEXT,
     body TEXT NOT NULL,
     prompt TEXT NOT NULL,
     state TEXT NOT NULL,
     reason TEXT,
     attempts INTEGER NOT NULL DEFAULT 0,
     urgent INTEGER NOT NULL DEFAULT 0,
     from_session TEXT,
     to_session TEXT,
     created_at INTEGER NOT NULL,
     delivered_at INTEGER
   );
   CREATE INDEX IF NOT EXISTS team_messages_group ON team_messages(group_id, id);
   CREATE INDEX IF NOT EXISTS team_messages_waiting ON team_messages(state, to_id);
   CREATE TABLE IF NOT EXISTS team_conversations (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     peer_id TEXT NOT NULL,
     session_id TEXT NOT NULL,
     PRIMARY KEY (agent_id, peer_id)
   );
   CREATE TABLE IF NOT EXISTS agent_team (
     agent_id TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
     epoch INTEGER
   );`,
  // A workspace's board of cards: its columns, its cards and their comments. In
  // the code it is called the kanban board, because "board" already means the
  // whiteboard. Everything belongs to the workspace, so deleting the workspace
  // deletes it. A card given to an agent goes back to nobody when that agent is
  // deleted. Each column and card keeps a stable id and the time of its last
  // change, which a link to an outside board service needs.
  `CREATE TABLE IF NOT EXISTS kanban_columns (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     position INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     updated_by TEXT
   );
   CREATE INDEX IF NOT EXISTS kanban_columns_group ON kanban_columns(group_id, position);
   CREATE TABLE IF NOT EXISTS kanban_cards (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     column_id TEXT NOT NULL REFERENCES kanban_columns(id),
     title TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     assignee TEXT,
     due_date TEXT,
     labels TEXT NOT NULL DEFAULT '[]',
     position INTEGER NOT NULL,
     revision INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL,
     created_by TEXT,
     updated_at INTEGER NOT NULL,
     updated_by TEXT
   );
   CREATE INDEX IF NOT EXISTS kanban_cards_column ON kanban_cards(column_id, position);
   CREATE INDEX IF NOT EXISTS kanban_cards_group ON kanban_cards(group_id);
   CREATE TABLE IF NOT EXISTS kanban_comments (
     id TEXT PRIMARY KEY,
     card_id TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE,
     author TEXT,
     author_name TEXT NOT NULL,
     body TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS kanban_comments_card ON kanban_comments(card_id, created_at);`,
  // The piece of work a teammate's message belongs to, such as "card:kcard_…" or "task:…", so that each
  // card or task has a conversation of its own in the agent it is given to (the owner's request of
  // 2026-11-18). Messages saved before have none, and are delivered as they were. A table of its own, so
  // that the step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS team_message_threads (
     message_id INTEGER PRIMARY KEY REFERENCES team_messages(id) ON DELETE CASCADE,
     thread TEXT NOT NULL
   );`,
  // Pages, which replace documents: each stored as blocks, with every version kept the way Git keeps files
  // (connected pages, stage 1, 2026-11-18; see page-store.ts). A page's blocks as they are now, each a record of
  // its own; each block's content, stored once per workspace under its fingerprint; each version, as a small
  // record with the list of its blocks; and what a page has beyond its name. Existing documents are turned into
  // pages by the changeover, which runs in code once these tables are made.
  `CREATE TABLE IF NOT EXISTS pages (
     id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     emoji TEXT,
     version INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS page_blocks (
     id TEXT PRIMARY KEY,
     page_id TEXT NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
     parent_id TEXT,
     position INTEGER NOT NULL,
     kind TEXT NOT NULL,
     hash TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS page_blocks_page ON page_blocks(page_id, position);
   CREATE TABLE IF NOT EXISTS page_objects (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     hash TEXT NOT NULL,
     data BLOB NOT NULL,
     PRIMARY KEY (group_id, hash)
   );
   CREATE TABLE IF NOT EXISTS page_versions (
     page_id TEXT NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
     number INTEGER NOT NULL,
     made_by TEXT,
     made_at INTEGER NOT NULL,
     touched_at INTEGER NOT NULL,
     name TEXT NOT NULL,
     emoji TEXT,
     whole INTEGER NOT NULL,
     list BLOB NOT NULL,
     PRIMARY KEY (page_id, number)
   );`,
  // There are only pages (connected pages, stage 2, 2026-11-18): the kind "document" becomes "page", pages leave
  // their folders for the top level, and each page may sit inside another. Where a page sits is a table of its
  // own, holding a row only for a page inside another, so that this step can be applied again without harm.
  `UPDATE workspace_items SET kind = 'page' WHERE kind = 'document';
   UPDATE workspace_items SET folder_id = NULL WHERE kind = 'page';
   CREATE TABLE IF NOT EXISTS page_parents (
     page_id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     parent_id TEXT NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE
   );
   CREATE INDEX IF NOT EXISTS page_parents_parent ON page_parents(parent_id);`,
  // The order of the pages at the top level of a workspace, which the owner sets by dragging them in the sidebar
  // (connected pages, stage 2b). A page inside another takes its order from where its block sits in the parent's
  // text, so it needs no row here. A top-level page without a row comes after those with one, by name.
  `CREATE TABLE IF NOT EXISTS page_top_order (
     page_id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     position INTEGER NOT NULL
   );`,
  // Links between pages (connected pages, stage 3): which pages each page links to, kept again on every save of
  // the page that links, for the "Connected" lists. A link is kept against the page it opens, by id, so renaming or
  // moving that page never breaks it. `position` is where the first link to it sits in the text.
  `CREATE TABLE IF NOT EXISTS page_links (
     page_id TEXT NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
     target_id TEXT NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     PRIMARY KEY (page_id, target_id)
   );
   CREATE INDEX IF NOT EXISTS page_links_target ON page_links(target_id);`,
  // Versions shown to the owner, the Deleted list and the "changed since you last looked" mark (connected pages,
  // stage 4). `page_deleted` holds a row for each page in the Deleted list: the page deleted (`root_id`), and each page
  // that went with it, with where the deleted page sat, so that it can go back there. Its page, versions and blocks
  // stay as they were until the owner removes it for good. `page_seen` says, for each person, which version of a page
  // they last saw and which pages were inside it then; the owner is the person "". `page_filed` says who last put each
  // page where it sits, so that a page someone else filed inside another marks that other one. `deleted_seen` says
  // when the owner last looked at a workspace's Deleted list. Every page there is now starts as seen by the owner,
  // so the change marks nothing. Each statement is safe to run twice.
  `CREATE TABLE IF NOT EXISTS page_deleted (
     page_id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     root_id TEXT NOT NULL,
     deleted_at INTEGER NOT NULL,
     deleted_by TEXT,
     parent_id TEXT,
     after_block TEXT
   );
   CREATE INDEX IF NOT EXISTS page_deleted_root ON page_deleted(root_id);
   CREATE TABLE IF NOT EXISTS page_seen (
     page_id TEXT NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
     viewer TEXT NOT NULL,
     version INTEGER NOT NULL,
     inside TEXT NOT NULL,
     seen_at INTEGER NOT NULL,
     PRIMARY KEY (page_id, viewer)
   );
   CREATE TABLE IF NOT EXISTS page_filed (
     page_id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     parent_id TEXT,
     filed_by TEXT,
     filed_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS deleted_seen (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     seen_at INTEGER NOT NULL
   );
   INSERT OR IGNORE INTO page_seen (page_id, viewer, version, inside, seen_at)
     SELECT p.id, '', p.version, (SELECT json_group_array(pp.page_id) FROM page_parents pp WHERE pp.parent_id = p.id), 0 FROM pages p;`,
  // Jobs kept on their own (the owner's request of 2026-11-18): a job no longer lives on a whiteboard. Each job
  // has a row of its own with its own id, owned by a workspace, or by an agent in no workspace, as a job on that
  // agent's own whiteboard was. It holds the job's steps as before (the frame and step places are kept for when it
  // is drawn), how hard its runs think, and its switch. `job_drawings` says on which whiteboard a job is drawn, if
  // it is: deleting the drawing or the whiteboard deletes only that row, and deleting the job deletes its drawing.
  // `job_ids` remembers which job each old workflow became, for the changeover. The changeover itself, which turns
  // every workflow into a job with its switch and its runs, runs in code once these tables are made (see
  // Store.convertWorkflows). A run belongs to its job by `workflow_id`, which holds the job's id from now on; its
  // `board_id` is left empty. Each statement is safe to run twice.
  `CREATE TABLE IF NOT EXISTS jobs (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
     agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
     spec TEXT NOT NULL,
     effort TEXT NOT NULL DEFAULT 'low',
     enabled INTEGER NOT NULL DEFAULT 0,
     checked_at INTEGER,
     version INTEGER NOT NULL DEFAULT 1,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     CHECK ((group_id IS NULL) <> (agent_id IS NULL))
   );
   CREATE INDEX IF NOT EXISTS jobs_group ON jobs(group_id, created_at);
   CREATE INDEX IF NOT EXISTS jobs_agent ON jobs(agent_id, created_at);
   CREATE TABLE IF NOT EXISTS job_drawings (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
     position INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS job_drawings_board ON job_drawings(board_id, position);
   CREATE TABLE IF NOT EXISTS job_ids (
     board_id TEXT NOT NULL,
     workflow_id TEXT NOT NULL,
     job_id TEXT NOT NULL,
     PRIMARY KEY (board_id, workflow_id)
   );
   CREATE INDEX IF NOT EXISTS job_runs_of_job ON job_runs(workflow_id, created_at);`,
  // Times at which the team engine and the job scheduler asked to be woken. Kept, so that a cleared memory,
  // or a host whose only clock is one alarm for each object, still knows when to look again.
  `CREATE TABLE IF NOT EXISTS wakeups (
     scope TEXT NOT NULL,
     key TEXT NOT NULL,
     at INTEGER NOT NULL,
     PRIMARY KEY (scope, key)
   );`,
  // What the team engine knew only while it ran: the replies under way, the messages being handed over
  // and when each team last stirred. Kept, so that a cleared memory loses none of it.
  `CREATE TABLE IF NOT EXISTS team_turns (
     agent_id TEXT NOT NULL,
     session_id TEXT NOT NULL,
     sent INTEGER NOT NULL,
     at INTEGER NOT NULL,
     begun INTEGER NOT NULL,
     PRIMARY KEY (agent_id, session_id)
   );
   CREATE TABLE IF NOT EXISTS team_handovers (
     message_id INTEGER PRIMARY KEY REFERENCES team_messages(id) ON DELETE CASCADE,
     hub TEXT NOT NULL,
     at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS team_stirs (
     group_id TEXT PRIMARY KEY,
     at INTEGER NOT NULL
   );`,
  // The number of each team message an agent has accepted, and the conversation it went into, so that a
  // message handed over a second time, as after a team engine's memory was cleared, is ignored.
  `CREATE TABLE IF NOT EXISTS team_accepted (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     message_id INTEGER NOT NULL,
     session_id TEXT NOT NULL,
     at INTEGER NOT NULL,
     PRIMARY KEY (agent_id, message_id)
   );`,
  // The step number of this one is PEOPLE_STEP below.
  // People in a workspace: a person, the workspaces they belong to and in what role, and the people asked to join
  // who have not signed in yet. The one owner of this Catervas becomes a person and the Owner of every workspace. Rows
  // still name their owner as earlier builds wrote it, such as "local", which is the same one owner.
  `CREATE TABLE IF NOT EXISTS people (
     id TEXT PRIMARY KEY,
     email TEXT UNIQUE,
     name TEXT,
     created_at INTEGER NOT NULL,
     last_seen_at INTEGER
   );
   CREATE TABLE IF NOT EXISTS memberships (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
     role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
     created_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, person_id)
   );
   CREATE INDEX IF NOT EXISTS memberships_by_person ON memberships (person_id);
   CREATE TABLE IF NOT EXISTS invitations (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     email TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
     invited_by TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     UNIQUE (group_id, email)
   );
   INSERT OR IGNORE INTO people (id, email, name, created_at) VALUES ('owner', NULL, NULL, 0);
   INSERT OR IGNORE INTO memberships (group_id, person_id, role, created_at)
     SELECT id, 'owner', 'owner', created_at FROM groups;`,
  // Who changed a connection of a workspace or of an agent, and how: added, removed, its keys, a sign-in.
  `CREATE TABLE IF NOT EXISTS connection_changes (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     group_id TEXT,
     agent_id TEXT,
     connector TEXT NOT NULL,
     change TEXT NOT NULL,
     person_id TEXT NOT NULL,
     person_name TEXT NOT NULL,
     at INTEGER NOT NULL,
     CHECK ((group_id IS NULL) <> (agent_id IS NULL))
   );
   CREATE INDEX IF NOT EXISTS connection_changes_by_group ON connection_changes (group_id, at);
   CREATE INDEX IF NOT EXISTS connection_changes_by_agent ON connection_changes (agent_id, at);`,
  // The person who made a card, who changed it last and who wrote each comment, when a person did. The card's
  // own columns `created_by` and `updated_by` still hold an agent's name, or nothing for a person.
  `CREATE TABLE IF NOT EXISTS kanban_card_people (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     created_by TEXT,
     updated_by TEXT
   );
   CREATE TABLE IF NOT EXISTS kanban_comment_people (
     comment_id TEXT PRIMARY KEY REFERENCES kanban_comments(id) ON DELETE CASCADE,
     person_id TEXT NOT NULL
   );`,
  // Who added each person to a workspace, kept from their invitation when it is accepted. There is no row for
  // whoever made the workspace, nor for those who joined before it was kept. A table of its own rather than a column,
  // so that the step can be made again on a database that has it, as the tests of older databases do.
  `CREATE TABLE IF NOT EXISTS membership_inviters (
     group_id TEXT NOT NULL,
     person_id TEXT NOT NULL,
     invited_by TEXT NOT NULL,
     PRIMARY KEY (group_id, person_id),
     FOREIGN KEY (group_id, person_id) REFERENCES memberships(group_id, person_id) ON DELETE CASCADE
   );`,
  // The person who last saved a page, spreadsheet or design, and who made each version of a page, when a person
  // did. The columns `updated_by` and `made_by` still hold an agent's name, or nothing for a person.
  `CREATE TABLE IF NOT EXISTS item_people (
     item_id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     person_id TEXT NOT NULL,
     name TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS page_version_people (
     page_id TEXT NOT NULL,
     number INTEGER NOT NULL,
     person_id TEXT NOT NULL,
     name TEXT NOT NULL,
     PRIMARY KEY (page_id, number)
   );`,
  // A job's own model, and the connectors and skills it is given for its runs alone, on top of its agent's. A
  // table of its own rather than columns, so that the step can be made again on a database that has it.
  `CREATE TABLE IF NOT EXISTS job_extras (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     model TEXT,
     connectors TEXT NOT NULL DEFAULT '[]',
     skills TEXT NOT NULL DEFAULT '[]'
   );`,
  // A question on a board card for the person: what kind of answer it wants, who asked it and from which
  // conversation, and the answer once it is given. A row with the kind "none" is an ordinary card given to the
  // person, which they marked done on Waiting on you. A table of its own, so that the cards' own table is unchanged.
  `CREATE TABLE IF NOT EXISTS kanban_card_asks (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     choices TEXT NOT NULL DEFAULT '[]',
     multiple INTEGER NOT NULL DEFAULT 0,
     button TEXT,
     asker TEXT,
     asker_name TEXT,
     conversation TEXT,
     answer_text TEXT,
     answer_choices TEXT,
     answered_at INTEGER,
     answered_by TEXT,
     answered_by_name TEXT
   );`,
  // A loop: a job that an agent repeats round after round, from the Loops tab of its chat, until its yes-or-no
  // question is answered no. The row marks the job as a loop and keeps the agent it belongs to and its own limits;
  // a limit left empty follows the default in Settings. Loops are kept out of every list of jobs. `host_settings`
  // keeps Catervas's own choices by name, such as those defaults. `loop_templates` keeps the loops a workspace saved
  // as templates, for its agents to start from (group_id null: those of the agents in no workspace). Tables of their
  // own, as for job_extras.
  `CREATE TABLE IF NOT EXISTS job_loops (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     agent_id TEXT NOT NULL,
     rounds INTEGER,
     minutes INTEGER
   );
   CREATE INDEX IF NOT EXISTS job_loops_agent ON job_loops(agent_id);
   CREATE TABLE IF NOT EXISTS host_settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS loop_templates (
     id TEXT PRIMARY KEY,
     group_id TEXT REFERENCES groups(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     emoji TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     work TEXT NOT NULL,
     go_on TEXT NOT NULL,
     rounds INTEGER,
     minutes INTEGER,
     effort TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS loop_templates_group ON loop_templates(group_id, created_at);`,
  // A workspace's own calendar: its events, which the person and the workspace's agents add, move and remove. An
  // all-day event keeps its first and last day as "YYYY-MM-DD"; any other keeps its start and end as moments, in
  // ISO form in UTC. for_whom is null, "owner" or the id of one of the workspace's agents, and goes back to null when
  // that agent is deleted. made_by and changed_by name the agent, or are null for the person; change_kind says
  // whether the last change only moved the event ("moved") or changed more ("changed"), and is null until then.
  // Everything belongs to the workspace, so deleting the workspace deletes it.
  `CREATE TABLE IF NOT EXISTS calendar_events (
     id TEXT PRIMARY KEY,
     owner_id TEXT NOT NULL,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     all_day INTEGER NOT NULL DEFAULT 0,
     starts_at TEXT NOT NULL,
     ends_at TEXT NOT NULL,
     for_whom TEXT,
     made_by TEXT,
     changed_by TEXT,
     change_kind TEXT,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS calendar_events_group ON calendar_events(group_id);`,
  // A change to a workspace's Outlook or Google calendar that an agent asked for and that waits for the person's
  // yes: the board card the person answers on Waiting on you, the agent that asked, the question as it was put,
  // and the plan of the write as calendar-sources.ts worked it out, as JSON. It goes when the card is answered or
  // deleted. A table of its own, so that the board's tables are unchanged.
  `CREATE TABLE IF NOT EXISTS calendar_pending_writes (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL,
     agent_id TEXT NOT NULL,
     agent_name TEXT NOT NULL,
     question TEXT NOT NULL,
     plan TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );`,
  // What the agents of a workspace did with its Outlook mailbox, so that the Email section of Settings can say it: an email an
  // agent read, a draft it wrote (and the email the draft answers), a draft it sent or asked to send. `message_id`
  // is the email at Microsoft; `draft_id` the draft, for a draft. Only the newest few hundred of each workspace are
  // kept.
  `CREATE TABLE IF NOT EXISTS email_activity (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     message_id TEXT,
     draft_id TEXT,
     agent_id TEXT NOT NULL,
     agent_name TEXT NOT NULL,
     action TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS email_activity_group ON email_activity(group_id, created_at);
   -- An email an agent asked to send, which waits for the person's yes on a board card, as an outside calendar
   -- write does. It goes when the card is answered or deleted.
   CREATE TABLE IF NOT EXISTS email_pending_sends (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL,
     agent_id TEXT NOT NULL,
     agent_name TEXT NOT NULL,
     question TEXT NOT NULL,
     draft_id TEXT NOT NULL,
     message_id TEXT,
     created_at INTEGER NOT NULL
   );`,
  // Sub-cards: a card may sit inside another card of the same workspace, its parent, one level deep. Which card a
  // sub-card sits inside is kept in a table of its own, one row per sub-card, and the database guards the rules,
  // so that no fault in the code can break them: deleting a card deletes its sub-cards; a parent must be a card of
  // the same workspace that is not itself a sub-card; a card that holds sub-cards cannot be put inside another; a
  // card cannot sit inside itself; and when a card moves to another workspace its sub-cards go with it. Cards also
  // gain a start day and a priority, a history of what changed on them, and files attached to them. Everything is
  // a table, an index or a trigger of its own, so that the step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS kanban_sub_cards (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     parent_id TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE
   );
   CREATE INDEX IF NOT EXISTS kanban_sub_cards_parent ON kanban_sub_cards(parent_id);
   CREATE TRIGGER IF NOT EXISTS kanban_sub_card_made BEFORE INSERT ON kanban_sub_cards
   BEGIN
     SELECT RAISE(ABORT, 'A card cannot sit inside itself.') WHERE NEW.parent_id = NEW.card_id;
     SELECT RAISE(ABORT, 'A sub-card must sit inside a card of the same workspace.')
       WHERE NOT EXISTS (SELECT 1 FROM kanban_cards c JOIN kanban_cards p ON p.group_id = c.group_id WHERE c.id = NEW.card_id AND p.id = NEW.parent_id);
     SELECT RAISE(ABORT, 'A sub-card cannot hold sub-cards of its own.')
       WHERE EXISTS (SELECT 1 FROM kanban_sub_cards s WHERE s.card_id = NEW.parent_id);
     SELECT RAISE(ABORT, 'A card that holds sub-cards cannot be put inside another card.')
       WHERE EXISTS (SELECT 1 FROM kanban_sub_cards s WHERE s.parent_id = NEW.card_id);
   END;
   CREATE TRIGGER IF NOT EXISTS kanban_sub_card_changed BEFORE UPDATE ON kanban_sub_cards
   BEGIN
     SELECT RAISE(ABORT, 'A card cannot sit inside itself.') WHERE NEW.parent_id = NEW.card_id;
     SELECT RAISE(ABORT, 'A sub-card must sit inside a card of the same workspace.')
       WHERE NOT EXISTS (SELECT 1 FROM kanban_cards c JOIN kanban_cards p ON p.group_id = c.group_id WHERE c.id = NEW.card_id AND p.id = NEW.parent_id);
     SELECT RAISE(ABORT, 'A sub-card cannot hold sub-cards of its own.')
       WHERE EXISTS (SELECT 1 FROM kanban_sub_cards s WHERE s.card_id = NEW.parent_id);
     SELECT RAISE(ABORT, 'A card that holds sub-cards cannot be put inside another card.')
       WHERE EXISTS (SELECT 1 FROM kanban_sub_cards s WHERE s.parent_id = NEW.card_id);
   END;
   CREATE TRIGGER IF NOT EXISTS kanban_sub_cards_deleted BEFORE DELETE ON kanban_cards
   BEGIN
     DELETE FROM kanban_cards WHERE id IN (SELECT card_id FROM kanban_sub_cards WHERE parent_id = OLD.id);
   END;
   CREATE TRIGGER IF NOT EXISTS kanban_sub_card_stays BEFORE UPDATE OF group_id ON kanban_cards
   WHEN EXISTS (SELECT 1 FROM kanban_sub_cards s JOIN kanban_cards p ON p.id = s.parent_id WHERE s.card_id = NEW.id AND p.group_id <> NEW.group_id)
   BEGIN
     SELECT RAISE(ABORT, 'A sub-card must sit inside a card of the same workspace.');
   END;
   CREATE TRIGGER IF NOT EXISTS kanban_sub_cards_follow AFTER UPDATE OF group_id ON kanban_cards WHEN NEW.group_id <> OLD.group_id
   BEGIN
     UPDATE kanban_cards SET group_id = NEW.group_id WHERE id IN (SELECT card_id FROM kanban_sub_cards WHERE parent_id = NEW.id);
   END;
   CREATE TABLE IF NOT EXISTS kanban_card_extras (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     start_date TEXT,
     priority TEXT
   );
   CREATE TABLE IF NOT EXISTS kanban_card_history (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     card_id TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE,
     what TEXT NOT NULL,
     by_name TEXT,
     by_person TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS kanban_card_history_card ON kanban_card_history(card_id, id);
   CREATE TABLE IF NOT EXISTS kanban_card_files (
     card_id TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE,
     file_id TEXT NOT NULL REFERENCES workspace_files(id) ON DELETE CASCADE,
     added_by TEXT,
     added_by_person TEXT,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (card_id, file_id)
   );`,
  // Cards moved between workspaces: each of the two workspaces keeps a line saying which cards went where, when and
  // by whom. A table of its own, so that the step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS kanban_moves (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     direction TEXT NOT NULL,
     other_group_id TEXT NOT NULL,
     other_name TEXT NOT NULL,
     card_ids TEXT NOT NULL,
     by_person TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS kanban_moves_group ON kanban_moves(group_id, id);`,
  // A workspace's export on a schedule into storage the company owns (workspace-exports.ts): its settings, without
  // the storage's secret key, which the vault keeps, and how its last tries went. A table of its own, so that the
  // step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS workspace_exports (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     settings TEXT NOT NULL,
     set_by TEXT,
     failures INTEGER NOT NULL DEFAULT 0,
     last_attempt_at INTEGER,
     last_success_at INTEGER,
     last_error TEXT,
     last_folder TEXT,
     notice_card TEXT,
     created_at INTEGER NOT NULL
   );`,
  // Jobs that wake for each email that arrives: when each began to watch its folder, so that the emails that were
  // there before are left alone, and every email it has seen, by Outlook's code, so that one email never starts two
  // runs, not even after a restart. Tables of their own, so that the step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS email_job_marks (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     since INTEGER NOT NULL,
     told_at INTEGER
   );
   CREATE TABLE IF NOT EXISTS email_job_mail (
     job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
     message_id TEXT NOT NULL,
     sender TEXT,
     subject TEXT NOT NULL,
     received_at INTEGER NOT NULL,
     state TEXT NOT NULL,
     run_id TEXT,
     seen_at INTEGER NOT NULL,
     PRIMARY KEY (job_id, message_id)
   );
   CREATE INDEX IF NOT EXISTS email_job_mail_waiting ON email_job_mail(job_id, state, received_at);`,
  // When each conversation was last used, kept beside it and set as its messages and replies are saved. Working it
  // out from the events each time the list was read took seconds for an agent with a long history, and Catervas
  // answered nothing else meanwhile. Conversations from before are filled in once, through the conversation index.
  // A table of its own, so that the step can be applied twice safely.
  `CREATE TABLE IF NOT EXISTS session_activity (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     last_active_at INTEGER NOT NULL,
     PRIMARY KEY (agent_id, session_id)
   );
   INSERT OR IGNORE INTO session_activity (agent_id, session_id, last_active_at)
     SELECT agent_id, session_id, ts FROM (
       SELECT sessions.agent_id AS agent_id, sessions.id AS session_id, (
         SELECT events.ts FROM events INDEXED BY events_session
          WHERE events.agent_id = sessions.agent_id AND events.session_id = sessions.id
            AND events.type IN ('message.delta', 'turn.end')
          ORDER BY events.seq DESC LIMIT 1) AS ts
       FROM sessions)
     WHERE ts IS NOT NULL;`,
  // Pages that hold code the editor refuses, such as code inside bold text, are repaired once, by the store, at the
  // first start after this step (see CODE_STYLES_STEP). The step itself changes nothing in the layout.
  `-- Repair pages with code the editor refuses.
   SELECT 1;`,
  // Two indexes for questions that walked an agent's whole history (scaling step 5, 4 December 2026): the newest
  // events of one kind, such as the answered approval requests (recentEventsOfType), and the starts of turns in one
  // conversation, read each time a conversation is opened (historyBefore). At 193,000 events they took 81 ms and
  // 74 ms, growing with the history; with these each reads only the rows it needs.
  `CREATE INDEX IF NOT EXISTS events_type ON events(agent_id, type, seq);
   CREATE INDEX IF NOT EXISTS events_session_type ON events(agent_id, session_id, type, seq);`,
  // A loop's choice of conversations (5 December 2026): "each" opens a new conversation of the same agent for every
  // round, "one" keeps every round in one conversation. A loop with no row here keeps one conversation, as loops made
  // before this step always had; the loop book writes a row for every loop it saves. A table of its own rather than
  // a column of job_loops, so that the step can run again on a database that already has it.
  `CREATE TABLE IF NOT EXISTS job_loop_choices (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     conversations TEXT NOT NULL
   );`,
  // Visibility, the app that shows how Google finds a workspace's site (5 December 2026). Each workspace keeps its own
  // settings and brand, the Search Console sites it chose, each site's daily totals, and the top searches and pages of
  // each week. Only daily totals and top rows are kept, never every row Google has, so that a large site stays small.
  `CREATE TABLE IF NOT EXISTS visibility_settings (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     brand TEXT NOT NULL DEFAULT '{}',
     refresh_time TEXT NOT NULL DEFAULT '06:00',
     connected_by TEXT,
     created_at INTEGER NOT NULL,
     last_attempt_at INTEGER,
     last_success_at INTEGER,
     last_error TEXT,
     ready_card TEXT
   );
   CREATE TABLE IF NOT EXISTS visibility_sites (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     site_url TEXT NOT NULL,
     permission TEXT NOT NULL,
     added_at INTEGER NOT NULL,
     imported_at INTEGER,
     PRIMARY KEY (group_id, site_url)
   );
   CREATE TABLE IF NOT EXISTS visibility_days (
     group_id TEXT NOT NULL,
     site_url TEXT NOT NULL,
     day TEXT NOT NULL,
     clicks REAL NOT NULL,
     impressions REAL NOT NULL,
     position REAL NOT NULL,
     PRIMARY KEY (group_id, site_url, day),
     FOREIGN KEY (group_id, site_url) REFERENCES visibility_sites(group_id, site_url) ON DELETE CASCADE
   );
   CREATE TABLE IF NOT EXISTS visibility_weeks (
     group_id TEXT NOT NULL,
     site_url TEXT NOT NULL,
     week TEXT NOT NULL,
     dimension TEXT NOT NULL,
     key TEXT NOT NULL,
     clicks REAL NOT NULL,
     impressions REAL NOT NULL,
     position REAL NOT NULL,
     PRIMARY KEY (group_id, site_url, week, dimension, key),
     FOREIGN KEY (group_id, site_url) REFERENCES visibility_sites(group_id, site_url) ON DELETE CASCADE
   );`,
  // Visibility's weekly report page: the Monday of the last week it wrote, so that a report the person deleted is
  // not written again, and the page that holds the reports.
  `CREATE TABLE IF NOT EXISTS visibility_reports (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     week TEXT NOT NULL,
     page_id TEXT
   );`,
  // Visibility's leftovers of Phase 1 (5 December 2026). The day and time of a workspace's weekly report, which the
  // person chooses under Visibility's Settings; a workspace with no row keeps Monday at 08:00. And what Google's URL
  // Inspection said about each page that Visibility checked: whether Google has it in its results, and why not.
  `CREATE TABLE IF NOT EXISTS visibility_report_times (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     day INTEGER NOT NULL,
     time TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS visibility_inspections (
     group_id TEXT NOT NULL,
     site_url TEXT NOT NULL,
     page TEXT NOT NULL,
     verdict TEXT NOT NULL,
     coverage TEXT NOT NULL,
     last_crawl TEXT,
     link TEXT,
     checked_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, site_url, page),
     FOREIGN KEY (group_id, site_url) REFERENCES visibility_sites(group_id, site_url) ON DELETE CASCADE
   );`,
  // Visibility's Phase 2 (5 December 2026): asking AI assistants through the workspace's own OpenRouter account. The
  // settings (models, monthly limit, the weekly day and time), the buyer questions, each answer of each week, and
  // what each call cost, so that Visibility stops at the person's monthly limit. The OpenRouter key is in the vault.
  `CREATE TABLE IF NOT EXISTS visibility_ai (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     models TEXT NOT NULL,
     monthly_limit REAL NOT NULL,
     ask_day INTEGER NOT NULL,
     ask_time TEXT NOT NULL,
     key_way TEXT,
     created_at INTEGER NOT NULL,
     last_week TEXT,
     last_run_at INTEGER,
     last_error TEXT,
     stopped TEXT,
     limit_card TEXT
   );
   CREATE TABLE IF NOT EXISTS visibility_questions (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     text TEXT NOT NULL,
     kind TEXT NOT NULL,
     position INTEGER NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS visibility_questions_group ON visibility_questions(group_id, position);
   CREATE TABLE IF NOT EXISTS visibility_answers (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     week TEXT NOT NULL,
     question_id TEXT NOT NULL REFERENCES visibility_questions(id) ON DELETE CASCADE,
     model TEXT NOT NULL,
     asked_at INTEGER NOT NULL,
     text TEXT NOT NULL,
     citations TEXT NOT NULL,
     named TEXT NOT NULL,
     competitors TEXT NOT NULL,
     linked INTEGER NOT NULL,
     recommends TEXT,
     cost REAL NOT NULL,
     PRIMARY KEY (group_id, week, question_id, model)
   );
   CREATE TABLE IF NOT EXISTS visibility_spend (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     at INTEGER NOT NULL,
     cost REAL NOT NULL,
     estimated INTEGER NOT NULL,
     what TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS visibility_spend_group ON visibility_spend(group_id, at);`,
  // What each workspace's agents did, and as which account (5 December 2026): pages and cards they changed, the
  // services they used and their pushes to GitHub. Written when each action happens; the newest few thousand of each
  // workspace are kept.
  `CREATE TABLE IF NOT EXISTS workspace_activity (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     agent_id TEXT NOT NULL,
     agent_name TEXT NOT NULL,
     at INTEGER NOT NULL,
     kind TEXT NOT NULL,
     what TEXT NOT NULL,
     service TEXT,
     account TEXT,
     item_id TEXT,
     link TEXT,
     session_id TEXT
   );
   CREATE INDEX IF NOT EXISTS workspace_activity_group ON workspace_activity(group_id, id);`,
  // What each workspace's agents spent on model use, by month, as the agent programs report it (6 December 2026), and
  // the running total each conversation last reported, to work out each reply's part.
  `CREATE TABLE IF NOT EXISTS workspace_spending (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     agent_id TEXT NOT NULL,
     agent_name TEXT NOT NULL,
     month TEXT NOT NULL,
     usd REAL NOT NULL,
     PRIMARY KEY (group_id, agent_id, month)
   );
   CREATE TABLE IF NOT EXISTS session_costs (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     total REAL NOT NULL,
     PRIMARY KEY (agent_id, session_id)
   );`,
  // Discord with one channel per workspace (owner, 2 December 2026): the channel of each workspace, and the thread
  // each chat started there has, so that a thread keeps its conversation across a restart.
  `CREATE TABLE IF NOT EXISTS discord_workspace_channels (
     group_id TEXT PRIMARY KEY,
     channel_id TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS discord_threads (
     thread_id TEXT PRIMARY KEY,
     agent_id TEXT NOT NULL,
     session_id TEXT NOT NULL
   );`,
  // Up to which event each conversation's old tool output was shortened, and when the conversation had last been used
  // then, so that a use after it makes it due again (owner, 6 December 2026: once a conversation is unused for 30 days,
  // only the start and the end of each long tool output are kept).
  `CREATE TABLE IF NOT EXISTS session_trims (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     through_seq INTEGER NOT NULL,
     last_active_at INTEGER NOT NULL,
     PRIMARY KEY (agent_id, session_id)
   );`,
  // Email with a workspace's own domains, in the person's own Cloudflare account (owner, 5 December 2026). A
  // receiver is the receiving program Catervas placed in one Cloudflare account for one workspace; a domain is one
  // name that receives mail through it; an alias is one address on a domain, with the Cloudflare rule Catervas made
  // for it, and the agents that may read its mail (NULL: every agent of the workspace). Each email that arrived is
  // kept here whole, as Catervas read it, with its raw bytes, under the id the receiving program gave it, so that an
  // email fetched twice is kept once.
  `CREATE TABLE IF NOT EXISTS mail_receivers (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     account_id TEXT NOT NULL,
     account_name TEXT NOT NULL,
     script TEXT NOT NULL,
     url TEXT NOT NULL,
     version INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, account_id)
   );
   CREATE TABLE IF NOT EXISTS mail_domains (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     account_id TEXT NOT NULL,
     zone_id TEXT NOT NULL,
     name TEXT NOT NULL,
     status TEXT NOT NULL,
     note TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE UNIQUE INDEX IF NOT EXISTS mail_domains_name ON mail_domains(group_id, name);
   CREATE TABLE IF NOT EXISTS mail_aliases (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     domain_id TEXT NOT NULL REFERENCES mail_domains(id) ON DELETE CASCADE,
     address TEXT NOT NULL,
     rule_id TEXT NOT NULL,
     readers TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE UNIQUE INDEX IF NOT EXISTS mail_aliases_address ON mail_aliases(group_id, address);
   CREATE TABLE IF NOT EXISTS domain_emails (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     remote_id TEXT NOT NULL,
     address TEXT NOT NULL,
     message_id TEXT,
     from_name TEXT,
     from_email TEXT,
     recipients TEXT NOT NULL,
     subject TEXT NOT NULL,
     sent_at INTEGER,
     received_at INTEGER NOT NULL,
     text TEXT NOT NULL,
     attachments TEXT NOT NULL,
     unread INTEGER NOT NULL,
     raw BLOB NOT NULL
   );
   CREATE UNIQUE INDEX IF NOT EXISTS domain_emails_remote ON domain_emails(group_id, remote_id);
   CREATE INDEX IF NOT EXISTS domain_emails_address ON domain_emails(group_id, address, received_at);`,
  // Visibility's fixes (Phase 3, 6 December 2026): the list is worked out again at each read from the numbers
  // kept, so only a person's choice about a fix is kept here, with the fix as it was then.
  `CREATE TABLE IF NOT EXISTS visibility_fixes (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     kind TEXT NOT NULL,
     site_url TEXT,
     subject TEXT NOT NULL,
     title TEXT NOT NULL,
     why TEXT NOT NULL,
     evidence TEXT NOT NULL,
     state TEXT NOT NULL,
     changed_at INTEGER NOT NULL,
     changed_by TEXT,
     PRIMARY KEY (group_id, id)
   );`,
  // Visibility's drafts (Phase 3, part 2): a person asks the workspace's agent to draft a fix or a blog post, and the
  // agent writes it as a page. Each row is one such request and, once written, its draft. The limits of drafts per
  // day and drafts in waiting are the workspace's own.
  `CREATE TABLE IF NOT EXISTS visibility_drafts (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     fix_id TEXT NOT NULL,
     kind TEXT NOT NULL,
     state TEXT NOT NULL,
     fix TEXT NOT NULL,
     card_id TEXT,
     page_id TEXT,
     title TEXT NOT NULL DEFAULT '',
     description TEXT NOT NULL DEFAULT '',
     slug TEXT NOT NULL DEFAULT '',
     asked_by TEXT,
     asked_at INTEGER NOT NULL,
     written_by TEXT,
     written_at INTEGER,
     changed_by TEXT,
     changed_at INTEGER
   );
   CREATE INDEX IF NOT EXISTS visibility_drafts_group ON visibility_drafts(group_id, asked_at);
   CREATE TABLE IF NOT EXISTS visibility_publishing (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     drafts_per_day INTEGER NOT NULL,
     drafts_waiting INTEGER NOT NULL
   );`,
  // Visibility's Publish (Phase 3, part 3): where a workspace's blog posts go, and each draft's pull request and live
  // address. "way" is "github" or NULL; WordPress comes in part 4. Tables of their own rather than new columns, so
  // that the step can run twice, as the tests of older databases run late steps again.
  `CREATE TABLE IF NOT EXISTS visibility_publish_ways (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     way TEXT,
     repo TEXT,
     folder TEXT,
     base TEXT,
     posts_url TEXT
   );
   CREATE TABLE IF NOT EXISTS visibility_draft_posts (
     draft_id TEXT PRIMARY KEY REFERENCES visibility_drafts(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     pr_repo TEXT,
     pr_number INTEGER,
     pr_url TEXT,
     live_url TEXT,
     published_by TEXT,
     published_at INTEGER,
     checked_at INTEGER,
     note TEXT
   );`,
  // Visibility's Publish to WordPress (Phase 3, part 4): the workspace's WordPress site, and each person's own account
  // on it. The application password itself is in the vault, under the person's name in that workspace.
  `CREATE TABLE IF NOT EXISTS visibility_wordpress_sites (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     site_url TEXT NOT NULL,
     authorization_url TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS visibility_wordpress_people (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     person_id TEXT NOT NULL,
     name TEXT NOT NULL,
     user_login TEXT NOT NULL,
     roles TEXT NOT NULL,
     can_publish INTEGER NOT NULL,
     connected_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, person_id)
   );`,
  // Levels of access on a job's screen (6 December 2026): each category of a connector that a run of the job had to
  // ask the person about, so that the job's screen can say "This job needs Send mail in Gmail, which is at Ask, so a
  // run waits for you there". Only the first time is kept; the level itself is worked out when the job is read.
  `CREATE TABLE IF NOT EXISTS job_access_asks (
     job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
     connector TEXT NOT NULL,
     category TEXT NOT NULL,
     first_at INTEGER NOT NULL,
     PRIMARY KEY (job_id, connector, category)
   );`,
  // The record of a workspace's agents' actions names, for a page an agent changed, the page's version just before the
  // change, so that the person can open it (6 December 2026). A table of its own rather than a
  // column, so that the step makes a table only when it is missing, as every step since the early ones does.
  `CREATE TABLE IF NOT EXISTS workspace_activity_versions (
     activity_id INTEGER PRIMARY KEY REFERENCES workspace_activity(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     version_before INTEGER NOT NULL
   );`,
  // The Design System app under Apps (7 December 2026): one design system for each workspace.
  // A section keeps its notes and, for the Overview and the communication style, its fields; an entry is one colour,
  // text style, component, mockup, asset or other item of a section; a comment sits on an entry or a section.
  `CREATE TABLE IF NOT EXISTS design_system_sections (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     section TEXT NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     data TEXT NOT NULL DEFAULT '{}',
     changed_at INTEGER NOT NULL,
     changed_by TEXT,
     PRIMARY KEY (group_id, section)
   );
   CREATE TABLE IF NOT EXISTS design_system_entries (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     section TEXT NOT NULL,
     name TEXT NOT NULL,
     position REAL NOT NULL,
     data TEXT NOT NULL,
     changed_at INTEGER NOT NULL,
     changed_by TEXT
   );
   CREATE INDEX IF NOT EXISTS design_system_entries_group ON design_system_entries(group_id, section, position);
   CREATE TABLE IF NOT EXISTS design_system_comments (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     target TEXT NOT NULL,
     parent_id TEXT,
     kind TEXT NOT NULL,
     text TEXT NOT NULL,
     x REAL,
     y REAL,
     author TEXT NOT NULL,
     by_agent INTEGER NOT NULL,
     state TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     closed_at INTEGER,
     closed_by TEXT,
     card_id TEXT
   );
   CREATE INDEX IF NOT EXISTS design_system_comments_group ON design_system_comments(group_id, created_at);`,
  // Visibility's agent may publish blog posts without a person's approval where a person switched this on (owner,
  // 7 December 2026). A row means it is on; it names the person who switched it on, whose WordPress account posts.
  `CREATE TABLE IF NOT EXISTS visibility_auto_publish (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     person_id TEXT NOT NULL,
     person_name TEXT NOT NULL,
     on_at INTEGER NOT NULL
   );`,
  // A library of design systems (owner, 7 December 2026): a workspace holds several design
  // systems, each with its own twelve sections. The rows of each live in tables keyed by the design system. What a
  // workspace kept in the tables of the step above becomes its first design system, with an id made from the
  // workspace's, so that the step makes no second copy when it runs again; those tables are then left empty.
  `CREATE TABLE IF NOT EXISTS design_systems (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     position REAL NOT NULL,
     created_at INTEGER NOT NULL,
     created_by TEXT
   );
   CREATE INDEX IF NOT EXISTS design_systems_group ON design_systems(group_id, position);
   CREATE TABLE IF NOT EXISTS design_systems_sections (
     system_id TEXT NOT NULL REFERENCES design_systems(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     section TEXT NOT NULL,
     notes TEXT NOT NULL DEFAULT '',
     data TEXT NOT NULL DEFAULT '{}',
     changed_at INTEGER NOT NULL,
     changed_by TEXT,
     PRIMARY KEY (system_id, section)
   );
   CREATE TABLE IF NOT EXISTS design_systems_entries (
     id TEXT PRIMARY KEY,
     system_id TEXT NOT NULL REFERENCES design_systems(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     section TEXT NOT NULL,
     name TEXT NOT NULL,
     position REAL NOT NULL,
     data TEXT NOT NULL,
     changed_at INTEGER NOT NULL,
     changed_by TEXT
   );
   CREATE INDEX IF NOT EXISTS design_systems_entries_system ON design_systems_entries(system_id, section, position);
   CREATE INDEX IF NOT EXISTS design_systems_entries_group ON design_systems_entries(group_id);
   CREATE TABLE IF NOT EXISTS design_systems_comments (
     id TEXT PRIMARY KEY,
     system_id TEXT NOT NULL REFERENCES design_systems(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     target TEXT NOT NULL,
     parent_id TEXT,
     kind TEXT NOT NULL,
     text TEXT NOT NULL,
     x REAL,
     y REAL,
     author TEXT NOT NULL,
     by_agent INTEGER NOT NULL,
     state TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     closed_at INTEGER,
     closed_by TEXT,
     card_id TEXT
   );
   CREATE INDEX IF NOT EXISTS design_systems_comments_system ON design_systems_comments(system_id, created_at);
   CREATE INDEX IF NOT EXISTS design_systems_comments_group ON design_systems_comments(group_id);
   INSERT OR IGNORE INTO design_systems (id, group_id, name, position, created_at, created_by)
     SELECT 'dsy_' || kept.group_id, kept.group_id,
            COALESCE(NULLIF(TRIM((SELECT json_extract(s.data, '$.name') FROM design_system_sections s WHERE s.group_id = kept.group_id AND s.section = 'overview')), ''), 'Design system'),
            1, MIN(kept.at), NULL
       FROM (SELECT group_id, changed_at AS at FROM design_system_sections
             UNION ALL SELECT group_id, changed_at FROM design_system_entries
             UNION ALL SELECT group_id, created_at FROM design_system_comments) AS kept
      GROUP BY kept.group_id;
   INSERT OR IGNORE INTO design_systems_sections (system_id, group_id, section, notes, data, changed_at, changed_by)
     SELECT 'dsy_' || group_id, group_id, section, notes, data, changed_at, changed_by FROM design_system_sections;
   INSERT OR IGNORE INTO design_systems_entries (id, system_id, group_id, section, name, position, data, changed_at, changed_by)
     SELECT id, 'dsy_' || group_id, group_id, section, name, position, data, changed_at, changed_by FROM design_system_entries;
   INSERT OR IGNORE INTO design_systems_comments (id, system_id, group_id, target, parent_id, kind, text, x, y, author, by_agent, state, created_at, closed_at, closed_by, card_id)
     SELECT id, 'dsy_' || group_id, group_id, target, parent_id, kind, text, x, y, author, by_agent, state, created_at, closed_at, closed_by, card_id FROM design_system_comments;
   DELETE FROM design_system_comments;
   DELETE FROM design_system_entries;
   DELETE FROM design_system_sections;`,
  // Visibility owns the workspace's SEO and AEO jobs, and the agent writes every draft there (owner, 8 December 2026).
  // `visibility_jobs` names the jobs that belong to Visibility: a job made with create_visibility_job, or one the agent
  // gave to Visibility. Deleting the job deletes its row. `visibility_agent_fixes` keeps the fixes the agent added
  // itself (add_visibility_fix), so that a draft or an outreach note it found on its own has a fix to belong to.
  `CREATE TABLE IF NOT EXISTS visibility_jobs (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     added_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS visibility_jobs_group ON visibility_jobs(group_id, added_at);
   CREATE TABLE IF NOT EXISTS visibility_agent_fixes (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     kind TEXT NOT NULL,
     site_url TEXT,
     subject TEXT NOT NULL,
     title TEXT NOT NULL,
     why TEXT NOT NULL,
     added_by TEXT NOT NULL,
     added_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, id)
   );`,
  // Email with a workspace's own domains through the Catervas mail Worker (owner, 8 December 2026), in place of a
  // receiving program in the person's account. A mailbox is the workspace's one mailbox at the Worker, with its tag
  // (its key is in the vault). A destination is the workspace's Catervas address as a forward address of one Cloudflare
  // account: its id there, when the person confirmed it, and the confirmation link Cloudflare sent, until then. The
  // old mail_receivers table stays, so that Catervas can tell a domain set up the earlier way.
  `CREATE TABLE IF NOT EXISTS mail_boxes (
     group_id TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
     tag TEXT NOT NULL,
     address TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS mail_destinations (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     account_id TEXT NOT NULL,
     account_name TEXT NOT NULL,
     destination_id TEXT NOT NULL,
     verified_at TEXT,
     confirm_link TEXT,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, account_id)
   );`,
  // Sub-cards inside sub-cards, for epics (owner, 9 December 2026): a card, its sub-cards and their sub-cards, three
  // levels at most. Each card still stores only its parent. The rules of the step for sub-cards are made again:
  // a parent may now be a sub-card, but the card must not end up inside one of its own sub-cards, and the deepest
  // card under it must stay on the third level or above. Deleting a card and moving it to another workspace must
  // reach every level. SQLite does not run a trigger again from inside itself while `recursive_triggers` is off, as it
  // is here, so the old triggers reached one level only and left a third level behind. A delete now finds every card
  // under the card with one recursive query. A move runs one level at a time, sub-cards and then theirs, because the
  // rule `kanban_sub_card_stays` checks each sub-card against its parent, which must have moved first. Each trigger is
  // dropped and made again, so that the step can be applied twice safely.
  `DROP TRIGGER IF EXISTS kanban_sub_card_made;
   CREATE TRIGGER kanban_sub_card_made BEFORE INSERT ON kanban_sub_cards
   BEGIN
     SELECT RAISE(ABORT, 'A card cannot sit inside itself.') WHERE NEW.parent_id = NEW.card_id;
     SELECT RAISE(ABORT, 'A sub-card must sit inside a card of the same workspace.')
       WHERE NOT EXISTS (SELECT 1 FROM kanban_cards c JOIN kanban_cards p ON p.group_id = c.group_id WHERE c.id = NEW.card_id AND p.id = NEW.parent_id);
     SELECT RAISE(ABORT, 'A card cannot sit inside one of its own sub-cards.')
       WHERE NEW.card_id IN (WITH RECURSIVE up(id) AS (SELECT NEW.parent_id UNION SELECT s.parent_id FROM kanban_sub_cards s JOIN up ON s.card_id = up.id) SELECT id FROM up);
     SELECT RAISE(ABORT, 'Cards go three levels deep at most: a card, its sub-cards and their sub-cards.')
       WHERE (WITH RECURSIVE up(id, n) AS (SELECT NEW.parent_id, 1 UNION ALL SELECT s.parent_id, up.n + 1 FROM kanban_sub_cards s JOIN up ON s.card_id = up.id WHERE up.n < 8) SELECT MAX(n) FROM up)
           + (WITH RECURSIVE down(id, n) AS (SELECT NEW.card_id, 1 UNION ALL SELECT s.card_id, down.n + 1 FROM kanban_sub_cards s JOIN down ON s.parent_id = down.id WHERE down.n < 8) SELECT MAX(n) FROM down) > 3;
   END;
   DROP TRIGGER IF EXISTS kanban_sub_card_changed;
   CREATE TRIGGER kanban_sub_card_changed BEFORE UPDATE ON kanban_sub_cards
   BEGIN
     SELECT RAISE(ABORT, 'A card cannot sit inside itself.') WHERE NEW.parent_id = NEW.card_id;
     SELECT RAISE(ABORT, 'A sub-card must sit inside a card of the same workspace.')
       WHERE NOT EXISTS (SELECT 1 FROM kanban_cards c JOIN kanban_cards p ON p.group_id = c.group_id WHERE c.id = NEW.card_id AND p.id = NEW.parent_id);
     SELECT RAISE(ABORT, 'A card cannot sit inside one of its own sub-cards.')
       WHERE NEW.card_id IN (WITH RECURSIVE up(id) AS (SELECT NEW.parent_id UNION SELECT s.parent_id FROM kanban_sub_cards s JOIN up ON s.card_id = up.id) SELECT id FROM up);
     SELECT RAISE(ABORT, 'Cards go three levels deep at most: a card, its sub-cards and their sub-cards.')
       WHERE (WITH RECURSIVE up(id, n) AS (SELECT NEW.parent_id, 1 UNION ALL SELECT s.parent_id, up.n + 1 FROM kanban_sub_cards s JOIN up ON s.card_id = up.id WHERE up.n < 8) SELECT MAX(n) FROM up)
           + (WITH RECURSIVE down(id, n) AS (SELECT NEW.card_id, 1 UNION ALL SELECT s.card_id, down.n + 1 FROM kanban_sub_cards s JOIN down ON s.parent_id = down.id WHERE down.n < 8) SELECT MAX(n) FROM down) > 3;
   END;
   DROP TRIGGER IF EXISTS kanban_sub_cards_deleted;
   CREATE TRIGGER kanban_sub_cards_deleted BEFORE DELETE ON kanban_cards
   BEGIN
     DELETE FROM kanban_cards WHERE id IN (
       WITH RECURSIVE down(id) AS (SELECT card_id FROM kanban_sub_cards WHERE parent_id = OLD.id UNION SELECT s.card_id FROM kanban_sub_cards s JOIN down ON s.parent_id = down.id)
       SELECT id FROM down
     );
   END;
   DROP TRIGGER IF EXISTS kanban_sub_cards_follow;
   CREATE TRIGGER kanban_sub_cards_follow AFTER UPDATE OF group_id ON kanban_cards WHEN NEW.group_id <> OLD.group_id
   BEGIN
     UPDATE kanban_cards SET group_id = NEW.group_id WHERE id IN (SELECT card_id FROM kanban_sub_cards WHERE parent_id = NEW.id);
     UPDATE kanban_cards SET group_id = NEW.group_id
       WHERE id IN (SELECT b.card_id FROM kanban_sub_cards a JOIN kanban_sub_cards b ON b.parent_id = a.card_id WHERE a.parent_id = NEW.id);
   END;`,
  // Cards that wait for other cards, for epics (owner, 9 December 2026): one row for each card a card waits for. A
  // card is ready when every card it waits for is in the board's finished column. The database refuses a wait for
  // the card itself, a wait for a card of another workspace and a circle of waits, such as A waits for B and B for
  // A. Deleting either card deletes the row.
  `CREATE TABLE IF NOT EXISTS kanban_card_waits (
     card_id TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE,
     waits_for TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE,
     PRIMARY KEY (card_id, waits_for)
   );
   CREATE INDEX IF NOT EXISTS kanban_card_waits_for ON kanban_card_waits(waits_for);
   CREATE TRIGGER IF NOT EXISTS kanban_card_wait_made BEFORE INSERT ON kanban_card_waits
   BEGIN
     SELECT RAISE(ABORT, 'A card cannot wait for itself.') WHERE NEW.waits_for = NEW.card_id;
     SELECT RAISE(ABORT, 'A card can only wait for a card of the same workspace.')
       WHERE NOT EXISTS (SELECT 1 FROM kanban_cards c JOIN kanban_cards w ON w.group_id = c.group_id WHERE c.id = NEW.card_id AND w.id = NEW.waits_for);
     SELECT RAISE(ABORT, 'Cards cannot wait for each other in a circle.')
       WHERE NEW.card_id IN (WITH RECURSIVE ahead(id) AS (SELECT NEW.waits_for UNION SELECT w.waits_for FROM kanban_card_waits w JOIN ahead ON w.card_id = ahead.id) SELECT id FROM ahead);
   END;`,
  // Epics (owner, 9 December 2026): a card of the board that holds a whole project, its parts and their tasks, linked
  // to the page of its spec. Its state is draft until the person starts it, then running, paused or done. One agent
  // does all its work (owner, 9 December 2026); agent_id is that agent once the person chose it. spec_name keeps the
  // page's name, so the card can still say it if the page is deleted. An epic is always a card of the board: the
  // database refuses one that is a sub-card, and refuses to put an epic inside another card.
  `CREATE TABLE IF NOT EXISTS kanban_epics (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     spec_page TEXT,
     spec_name TEXT,
     state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'running', 'paused', 'done')),
     agent_id TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE TRIGGER IF NOT EXISTS kanban_epic_made BEFORE INSERT ON kanban_epics
   BEGIN
     SELECT RAISE(ABORT, 'An epic is a card of the board, not a sub-card.') WHERE EXISTS (SELECT 1 FROM kanban_sub_cards WHERE card_id = NEW.card_id);
   END;
   CREATE TRIGGER IF NOT EXISTS kanban_epic_stays BEFORE INSERT ON kanban_sub_cards
   BEGIN
     SELECT RAISE(ABORT, 'An epic is a card of the board, not a sub-card.') WHERE EXISTS (SELECT 1 FROM kanban_epics WHERE card_id = NEW.card_id);
   END;
   CREATE TRIGGER IF NOT EXISTS kanban_epic_stays_changed BEFORE UPDATE ON kanban_sub_cards
   BEGIN
     SELECT RAISE(ABORT, 'An epic is a card of the board, not a sub-card.') WHERE EXISTS (SELECT 1 FROM kanban_epics WHERE card_id = NEW.card_id);
   END;`,
  // The run of an epic (owner, 9 December 2026). Areas are the folders, files or named pieces of the product a task
  // changes: two tasks of an epic that share an area never run at the same time. A hand-over note is what an agent
  // wrote when it finished a task: what it built, where, how to use it, and the small choices it made. The tasks that
  // waited for it read the note in their first message.
  `CREATE TABLE IF NOT EXISTS kanban_card_areas (
     card_id TEXT NOT NULL REFERENCES kanban_cards(id) ON DELETE CASCADE,
     area TEXT NOT NULL,
     PRIMARY KEY (card_id, area)
   );
   CREATE TABLE IF NOT EXISTS kanban_card_handovers (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     note TEXT NOT NULL,
     by_name TEXT,
     at INTEGER NOT NULL
   );`,
  // Visibility left Catervas (owner, 13 December 2026), and all it kept goes with it, with no copy. Its jobs stay: they
  // are switched off here, and their ids wait in `jobs_from_visibility` until Catervas starts and gives each one to the
  // workspace's first agent with a note (jobs-from-visibility.ts), which needs the list of agents that only code has.
  // The step begins by making `visibility_jobs` as it was, so that it is safe to run twice.
  `CREATE TABLE IF NOT EXISTS visibility_jobs (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     added_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS jobs_from_visibility (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE
   );
   INSERT OR IGNORE INTO jobs_from_visibility (job_id, group_id)
     SELECT job_id, group_id FROM visibility_jobs WHERE job_id IN (SELECT id FROM jobs);
   UPDATE jobs SET enabled = 0 WHERE id IN (SELECT job_id FROM visibility_jobs);
   DELETE FROM wakeups WHERE scope = 'visibility';
   DROP TABLE IF EXISTS visibility_jobs;
   DROP TABLE IF EXISTS visibility_agent_fixes;
   DROP TABLE IF EXISTS visibility_draft_posts;
   DROP TABLE IF EXISTS visibility_drafts;
   DROP TABLE IF EXISTS visibility_auto_publish;
   DROP TABLE IF EXISTS visibility_publish_ways;
   DROP TABLE IF EXISTS visibility_publishing;
   DROP TABLE IF EXISTS visibility_wordpress_people;
   DROP TABLE IF EXISTS visibility_wordpress_sites;
   DROP TABLE IF EXISTS visibility_fixes;
   DROP TABLE IF EXISTS visibility_answers;
   DROP TABLE IF EXISTS visibility_questions;
   DROP TABLE IF EXISTS visibility_spend;
   DROP TABLE IF EXISTS visibility_ai;
   DROP TABLE IF EXISTS visibility_inspections;
   DROP TABLE IF EXISTS visibility_weeks;
   DROP TABLE IF EXISTS visibility_days;
   DROP TABLE IF EXISTS visibility_sites;
   DROP TABLE IF EXISTS visibility_report_times;
   DROP TABLE IF EXISTS visibility_reports;
   DROP TABLE IF EXISTS visibility_settings;`,
  // The Calendar place left Catervas, so its own events and the calendar writes that waited for a yes go, with no
  // copy. The calendar connectors read Outlook and Google themselves and keep nothing here.
  `DROP TABLE IF EXISTS calendar_pending_writes;
   DROP TABLE IF EXISTS calendar_events;`,
  // Slides and creatives left Catervas (owner, 13 December 2026). The conversations in which a person asked an agent
  // about one design go.
  `DROP TABLE IF EXISTS design_conversations;`,
  // The designs themselves go too, with no copy (owner, 13 December 2026: "Remove them completely"), and with them
  // what belongs only to a design: who saved it last, the links to it and what the agents did with it. The rows are
  // deleted one table at a time, because a database given to the store may not follow ON DELETE CASCADE. Pictures a
  // design showed stay in the workspace's files, because nothing tells them apart from files given to the person.
  `DELETE FROM item_people WHERE item_id IN (SELECT id FROM workspace_items WHERE kind = 'design');
   DELETE FROM page_links WHERE target_id IN (SELECT id FROM workspace_items WHERE kind = 'design');
   DELETE FROM workspace_activity_versions WHERE activity_id IN
     (SELECT id FROM workspace_activity WHERE item_id IN (SELECT id FROM workspace_items WHERE kind = 'design'));
   DELETE FROM workspace_activity WHERE item_id IN (SELECT id FROM workspace_items WHERE kind = 'design');
   DELETE FROM workspace_items WHERE kind = 'design';`,
  // The software factory's runs: one row for each run of an agent from an approved spec,
  // holding the validated record as JSON, and a table of the evidence of each run, so that evidence is listed
  // without reading the run. Both are the workspace's own, and a workspace's rows go with it.
  `CREATE TABLE IF NOT EXISTS factory_runs (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     application_id TEXT NOT NULL,
     state TEXT NOT NULL,
     spec_page TEXT,
     spec_revision INTEGER,
     data TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS factory_runs_group ON factory_runs(group_id, application_id, updated_at);
   CREATE TABLE IF NOT EXISTS factory_policies (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     application_id TEXT NOT NULL,
     data TEXT NOT NULL,
     last_check_at INTEGER,
     PRIMARY KEY (group_id, application_id)
   );`,
  // The plan of a software factory epic: the spec's requirements and which task covers which,
  // as the validated record. It goes with its epic.
  // It is kept by the epic's card id, as the other tables of a card are, so that a move carries it with the epic.
  `CREATE TABLE IF NOT EXISTS factory_plans (
     card_id TEXT PRIMARY KEY REFERENCES kanban_cards(id) ON DELETE CASCADE,
     data TEXT NOT NULL
   );`,
  // The Context center: each workspace's context files for its agents, their versions, the items of
  // the memory and the notes, and the changes agents propose. The statements are in context/schema.ts.
  CONTEXT_TABLES_STEP_SQL,
  // The health checks of maintained applications. factory_health holds, for each
  // policy, the job that runs its checks, whether a person stopped them, and the scheduled wake-up of the last check,
  // from which the next check counts the wake-ups that were missed. factory_observations keeps what each check saw
  // and each gap, and only checks that ran are pruned, so that gaps stay; factory_incidents groups failed checks by application, release and symptom, and the unique index
  // keeps one open incident for each, whatever restarts or catch-up runs do.
  `CREATE TABLE IF NOT EXISTS factory_health (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     application_id TEXT NOT NULL,
     job_id TEXT,
     stopped_at INTEGER,
     stopped_by TEXT,
     last_slot_at INTEGER,
     last_success_at INTEGER,
     last_release TEXT,
     PRIMARY KEY (group_id, application_id)
   );
   CREATE UNIQUE INDEX IF NOT EXISTS factory_health_job ON factory_health(job_id);
   CREATE TABLE IF NOT EXISTS factory_observations (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     application_id TEXT NOT NULL,
     outcome TEXT NOT NULL,
     at INTEGER NOT NULL,
     data TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS factory_observations_app ON factory_observations(group_id, application_id, outcome, at);
   CREATE TABLE IF NOT EXISTS factory_incidents (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     application_id TEXT NOT NULL,
     release TEXT NOT NULL,
     symptom TEXT NOT NULL,
     state TEXT NOT NULL,
     last_at INTEGER NOT NULL,
     data TEXT NOT NULL
   );
   CREATE UNIQUE INDEX IF NOT EXISTS factory_incidents_open ON factory_incidents(group_id, application_id, release, symptom) WHERE state = 'open';
   CREATE INDEX IF NOT EXISTS factory_incidents_app ON factory_incidents(group_id, application_id, last_at);`,
  // The repairs of deployed regressions: one row for each repair, and the unique
  // index keeps one repair for each incident, so that a repeated alert or a second start gives the same repair back.
  `CREATE TABLE IF NOT EXISTS factory_repairs (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     application_id TEXT NOT NULL,
     incident_id TEXT NOT NULL,
     state TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     data TEXT NOT NULL
   );
   CREATE UNIQUE INDEX IF NOT EXISTS factory_repairs_incident ON factory_repairs(group_id, incident_id);
   CREATE INDEX IF NOT EXISTS factory_repairs_app ON factory_repairs(group_id, application_id, updated_at);`,
  // The improvements of a maintained application against its policy's targets: one
  // row for each target of each policy revision, so that approving the same policy again gives the same rows back.
  `CREATE TABLE IF NOT EXISTS factory_improvements (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     application_id TEXT NOT NULL,
     target_id TEXT NOT NULL,
     policy_revision INTEGER NOT NULL,
     state TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     data TEXT NOT NULL
   );
   CREATE UNIQUE INDEX IF NOT EXISTS factory_improvements_target ON factory_improvements(group_id, application_id, target_id, policy_revision);
   CREATE INDEX IF NOT EXISTS factory_improvements_app ON factory_improvements(group_id, application_id, updated_at);`,
  // The rollouts of maintained applications to their test environment: one row for
  // each delivered change rolled out, and one for each recovery of a failed rollout, so a second start gives it back.
  `CREATE TABLE IF NOT EXISTS factory_deployments (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     application_id TEXT NOT NULL,
     source_id TEXT NOT NULL,
     state TEXT NOT NULL,
     updated_at INTEGER NOT NULL,
     data TEXT NOT NULL
   );
   CREATE UNIQUE INDEX IF NOT EXISTS factory_deployments_source ON factory_deployments(group_id, source_id);
   CREATE INDEX IF NOT EXISTS factory_deployments_app ON factory_deployments(group_id, application_id, updated_at);`,
  // Email left Catervas (owner, 16 December 2026: "Catervas agents will not be able to read or write emails"), and the
  // owner chose that all it kept goes, with no copy: the mail of the own domains, the Outlook activity, the sends
  // that waited for a yes with their cards, and the jobs' marks. A job that woke when an email arrived stays, switched
  // off, and its id waits in `jobs_from_email` until Catervas starts and takes the email out of its wake-up with a
  // note (email-left.ts). The step makes `email_pending_sends` first, so that it is safe to run twice.
  `CREATE TABLE IF NOT EXISTS jobs_from_email (
     job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE
   );
   INSERT OR IGNORE INTO jobs_from_email (job_id, group_id)
     SELECT id, group_id FROM jobs
     WHERE group_id IS NOT NULL AND json_valid(spec) AND EXISTS (
       SELECT 1 FROM json_each(jobs.spec, '$.steps') AS step
       WHERE json_extract(step.value, '$.kind') = 'wake' AND json_type(step.value, '$.email') = 'object'
     );
   UPDATE jobs SET enabled = 0 WHERE id IN (SELECT job_id FROM jobs_from_email);
   CREATE TABLE IF NOT EXISTS email_pending_sends (card_id TEXT PRIMARY KEY);
   DELETE FROM kanban_cards WHERE id IN (SELECT card_id FROM email_pending_sends);
   DELETE FROM wakeups WHERE scope = 'email-jobs';
   DROP TABLE IF EXISTS email_pending_sends;
   DROP TABLE IF EXISTS email_activity;
   DROP TABLE IF EXISTS email_job_mail;
   DROP TABLE IF EXISTS email_job_marks;
   DROP TABLE IF EXISTS domain_emails;
   DROP TABLE IF EXISTS mail_aliases;
   DROP TABLE IF EXISTS mail_domains;
   DROP TABLE IF EXISTS mail_destinations;
   DROP TABLE IF EXISTS mail_boxes;
   DROP TABLE IF EXISTS mail_receivers;`,
  // Every page stands alone (owner, 18 December 2026): a page's text never shows another page, so that each page
  // exports on its own to Word or PDF. Pages still sit inside other pages, but only as an order: `artifact_order` holds
  // the place of each item among those beside it (inside the same parent, or at the top level), and later other
  // items than pages may be kept in the same order. Until then a page inside another was also a block in its parent's
  // text, and the top level's order was in `page_top_order`, which is no longer written. The changeover itself, which
  // fills `artifact_order` from that order, turns each link between pages into the plain name of its page and empties
  // `page_links`, runs once in code at the first start after this step (see STANDALONE_PAGES_STEP).
  `-- Pages stand alone.
   CREATE TABLE IF NOT EXISTS artifact_order (
     id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     position REAL NOT NULL
   );`,
  // Design systems are artifacts (owner, 18 December 2026, plan "Artifacts"): each design system also has a row in
  // `workspace_items`, of the kind "design_system", with the same id, workspace and name, so that it can sit inside a
  // page or hold pages (`page_parents`), take a place among the artifacts beside it (`artifact_order`), go to the
  // Deleted list (`page_deleted`) and be found by search. Its sections, entries and comments stay where they are, and
  // `design_systems` keeps its name too: the store writes both names together (`putDesignSystem`). The owner is
  // DEFAULT_OWNER, as for every page. Each design system with no place yet gets one at the end of its workspace's top
  // level in code, at every start, after the changeover of pages that standing alone may still run
  // (`PageStore.placeDesignSystems`), so that it never takes a place a page gets from that changeover. Safe to run twice.
  `-- Design systems are artifacts.
   INSERT INTO workspace_items (id, owner_id, group_id, folder_id, kind, name, content, revision, updated_by, created_at, updated_at)
     SELECT d.id, 'owner', d.group_id, NULL, 'design_system', d.name, '', 1, NULL, d.created_at, d.created_at FROM design_systems d
     WHERE NOT EXISTS (SELECT 1 FROM workspace_items i WHERE i.id = d.id);`,
  // Threads (owner, 19 December 2026; design "Threads: settled and unsettled work (design)"): each conversation keeps
  // the person's requests, each with its state and result, and the marks Catervas needs to tell whether the thread is
  // settled: the newest message of the person that no request tool answered yet, and the "Continue" messages in a row.
  // Tables of their own, so that the step is safe to apply twice.
  `CREATE TABLE IF NOT EXISTS thread_requests (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     session_id TEXT NOT NULL,
     words TEXT NOT NULL,
     code INTEGER NOT NULL DEFAULT 0,
     state TEXT NOT NULL DEFAULT 'open',
     result TEXT,
     pull_requests TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL,
     ended_at INTEGER,
     PRIMARY KEY (agent_id, id)
   );
   CREATE INDEX IF NOT EXISTS thread_requests_session ON thread_requests (agent_id, session_id);
   CREATE TABLE IF NOT EXISTS thread_marks (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     person_at INTEGER NOT NULL DEFAULT 0,
     handled_at INTEGER NOT NULL DEFAULT 0,
     nudges INTEGER NOT NULL DEFAULT 0,
     before_threads INTEGER NOT NULL DEFAULT 0,
     from_agent TEXT,
     from_session TEXT,
     reported INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (agent_id, session_id)
   );
   -- Every conversation from before threads counts as settled until the person writes in it again (design).
   INSERT OR IGNORE INTO thread_marks (agent_id, session_id, before_threads) SELECT agent_id, id, 1 FROM sessions;`,
  // Notices from Catervas itself that need the person and belong to no thread (gap 3 of "Threads: plan for the four
  // gaps before the merge"), such as an export that failed three times in a row. Waiting on you lists them under
  // "From Catervas". A table of its own, so that the step is safe to apply twice.
  `CREATE TABLE IF NOT EXISTS workspace_notices (
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     title TEXT NOT NULL,
     text TEXT NOT NULL,
     action TEXT,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, id)
   );`,
  // Each thread's own model and effort (owner, 19 December 2026: one thread on Opus, another on Sonnet). One row per
  // harness option the person chose in that thread, such as Claude Code's "model"; the key `catervas.model` holds a
  // thread's choice from the Model center list. A thread with no row opens on the agent's own choices. A table
  // of its own, so that the step is safe to apply twice.
  `CREATE TABLE IF NOT EXISTS session_choices (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     option_id TEXT NOT NULL,
     value TEXT NOT NULL,
     PRIMARY KEY (agent_id, session_id, option_id)
   );`,
  // Each save creates one snapshot. The artifact row points to the latest by revision.
  `CREATE TABLE IF NOT EXISTS sheet_versions (
     item_id TEXT NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
     number INTEGER NOT NULL,
     name TEXT NOT NULL,
     content TEXT NOT NULL,
     made_at INTEGER NOT NULL,
     made_by TEXT,
     PRIMARY KEY (item_id, number)
   );`,
  // The person settles a thread by hand from Waiting on you (owner, 20 December 2026): the moment they did, until their
  // next message removes the row. A table of its own, so that the step is safe to apply twice.
  `CREATE TABLE IF NOT EXISTS thread_settles (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     session_id TEXT NOT NULL,
     settled_at INTEGER NOT NULL,
     PRIMARY KEY (agent_id, session_id)
   );`,
  // Guides of the Context center (owner, 20 December 2026: every agent-facing page goes to the Context center, not to
  // Artifacts). A guide is a page, kept with its id, versions and text in the page store; a row here marks it as a
  // guide, so that it leaves the Artifacts tree and shows in the Context center. `append_only` refuses each change
  // but an addition at its end, as Decision log needs. A table of its own, so that the step is safe to apply twice.
  `CREATE TABLE IF NOT EXISTS context_guides (
     page_id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
     append_only INTEGER NOT NULL DEFAULT 0,
     marked_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS context_guides_group ON context_guides(group_id);`,
  // Keep review outcomes separate from shared memory. A settled request without one needs review.
  `CREATE TABLE IF NOT EXISTS request_reviews (
     agent_id TEXT NOT NULL,
     request_id TEXT NOT NULL,
     outcome TEXT NOT NULL,
     PRIMARY KEY (agent_id, request_id),
     FOREIGN KEY (agent_id, request_id) REFERENCES thread_requests(agent_id, id) ON DELETE CASCADE
   );`,
  // The artifacts pinned to the top of the Artifacts place and to Home (owner, 22 December 2026: an agent can pin one).
  // Each browser kept its own pins before. A table of its own, so that the step is safe to apply twice.
  `CREATE TABLE IF NOT EXISTS artifact_pins (
     id TEXT PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,
     pinned_at INTEGER NOT NULL
   );`,
  // The tokens each thread draws (owner, 24 December 2026), as usage.ts reads them from the session records of Claude
  // Code: how far each record was read, the sums by day, the requests that are counted, the sub-agents by name, and
  // what each day cost at API prices. The sums stay when a record or its thread is deleted.
  `CREATE TABLE IF NOT EXISTS usage_files (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     file TEXT NOT NULL,
     record_id TEXT NOT NULL,
     read_to INTEGER NOT NULL,
     size INTEGER NOT NULL,
     open_request TEXT,
     open_rows TEXT,
     context INTEGER,
     PRIMARY KEY (agent_id, file)
   );
   CREATE TABLE IF NOT EXISTS usage_days (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     record_id TEXT NOT NULL,
     sub_agent_id TEXT NOT NULL,
     day TEXT NOT NULL,
     model TEXT NOT NULL,
     kind TEXT NOT NULL,
     requests REAL NOT NULL,
     input REAL NOT NULL,
     cache_write REAL NOT NULL,
     cache_read REAL NOT NULL,
     output REAL NOT NULL,
     PRIMARY KEY (agent_id, record_id, sub_agent_id, day, model, kind)
   );
   CREATE TABLE IF NOT EXISTS usage_requests (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     record_id TEXT NOT NULL,
     request_id TEXT NOT NULL,
     PRIMARY KEY (agent_id, record_id, request_id)
   ) WITHOUT ROWID;
   CREATE TABLE IF NOT EXISTS usage_subagents (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     record_id TEXT NOT NULL,
     sub_agent_id TEXT NOT NULL,
     name TEXT,
     model TEXT,
     PRIMARY KEY (agent_id, record_id, sub_agent_id)
   );
   CREATE TABLE IF NOT EXISTS usage_costs (
     agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     day TEXT NOT NULL,
     usd REAL NOT NULL,
     PRIMARY KEY (agent_id, day)
   );`,
  // A browser can lose the reply at any time. Keep one receipt per device action.
  `CREATE TABLE IF NOT EXISTS browser_actions (
    device TEXT NOT NULL,
    action TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    started INTEGER NOT NULL,
    status INTEGER,
    thread TEXT,
    PRIMARY KEY(device, action)
  );
  CREATE INDEX IF NOT EXISTS browser_started ON browser_actions(started);`,
  `CREATE TABLE IF NOT EXISTS browser_work (
    device TEXT NOT NULL,
    action TEXT NOT NULL,
    work TEXT NOT NULL,
    PRIMARY KEY(device, action),
    FOREIGN KEY(device, action) REFERENCES browser_actions(device, action) ON DELETE CASCADE
  );`,
  // The earlier versions of a design system's items and sections (25 December 2026, design-system-versions.ts).
  `CREATE TABLE IF NOT EXISTS design_systems_versions (
    system_id TEXT NOT NULL REFERENCES design_systems(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    target TEXT NOT NULL,
    number INTEGER NOT NULL,
    section TEXT NOT NULL,
    name TEXT NOT NULL,
    position REAL NOT NULL,
    data TEXT NOT NULL,
    made_at INTEGER NOT NULL,
    made_by TEXT,
    ended_at INTEGER NOT NULL,
    ended_by TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (system_id, target, number)
  );
  CREATE INDEX IF NOT EXISTS design_systems_versions_group ON design_systems_versions(group_id);`,
  // The version of each required guide that a thread has read, so that a restart does not ask for it again.
  `CREATE TABLE IF NOT EXISTS session_guides (
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    page_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    PRIMARY KEY (agent_id, session_id, page_id)
  ) WITHOUT ROWID;`,
];

/** How many steps this version knows for the layout of the data. */
export const LAYOUT = MIGRATIONS.length;

/** The number of the step that deleted every design, for its test. */
export const DESIGNS_LEFT_STEP = MIGRATIONS.findIndex((step) => step.includes("DELETE FROM workspace_items WHERE kind = 'design';"));

/** The number of the step that turned each workspace's one design system into the first of a library, for its test. */
export const DESIGN_LIBRARY_STEP = MIGRATIONS.findIndex((step) => step.includes("CREATE TABLE IF NOT EXISTS design_systems ("));

/** The number of the step of the database's layout that made the table of when conversations were last used, for its test. */
export const SESSION_ACTIVITY_STEP = MIGRATIONS.findIndex((step) => step.includes("CREATE TABLE IF NOT EXISTS session_activity ("));

/** The number of the step after which the store repairs, once, the pages that hold code the editor refuses. */
export const CODE_STYLES_STEP = MIGRATIONS.findIndex((step) => step.includes("-- Repair pages with code the editor refuses."));

/** The number of the step that dropped Visibility's tables and kept its jobs for the hand-over, for its test. */
export const VISIBILITY_LEFT_STEP = MIGRATIONS.findIndex((step) => step.includes("CREATE TABLE IF NOT EXISTS jobs_from_visibility ("));

/** The number of the step that deleted the stored mail and kept the email jobs for their note, for its test. */
export const EMAIL_LEFT_STEP = MIGRATIONS.findIndex((step) => step.includes("CREATE TABLE IF NOT EXISTS jobs_from_email ("));

/** The number of the step after which the store makes every page stand alone, once (owner, 18 December 2026). */
export const STANDALONE_PAGES_STEP = MIGRATIONS.findIndex((step) => step.includes("-- Pages stand alone."));

/** The number of the step that gave each design system its row among the workspace's artifacts, for its test. */
export const DESIGN_SYSTEM_ITEMS_STEP = MIGRATIONS.findIndex((step) => step.includes("-- Design systems are artifacts."));
/** The number of the step that made the tables of threads' requests, for its test. */
export const THREADS_STEP = MIGRATIONS.findIndex((step) => step.includes("CREATE TABLE IF NOT EXISTS thread_requests ("));

/** The number of the step of the database's layout that made the people tables, for the tests of a home from before it. */
export const PEOPLE_STEP = MIGRATIONS.findIndex((step) => step.includes("CREATE TABLE IF NOT EXISTS people ("));

/** A whiteboard as it is kept. */
export interface BoardRecord {
  scope: BoardScope;
  doc: BoardDoc;
  /** Goes up by one with every save. */
  version: number;
  updatedAt: number;
}

/** A workspace's whiteboard, as listed under the workspace. */
export interface BoardEntry {
  id: string;
  groupId: string;
  name: string;
  /** How many jobs are drawn on it. */
  workflows: number;
  createdAt: number;
}

export interface AgentRow {
  options: string | null;
  mode_chosen_at: number | null;
  stopped_by: string | null;
  spec: string;
  state: string;
  error: string | null;
  epoch: number;
  jobs_epoch: number | null;
  created_at: number;
  updated_at: number;
}

export interface SessionRow {
  id: string;
  agent_id: string;
  harness_session_id: string;
  title: string | null;
  epoch: number;
  created_at: number;
  remote: string | null;
  /** When its latest message was sent or its latest reply ended, from session_activity; read only by the list. */
  last_active_at?: number | null;
}

export interface EventRow {
  seq: number;
  session_id: string | null;
  ts: number;
  payload: string;
}

/** A page, spreadsheet or design in a workspace, as it is kept. */
export interface ItemRecord {
  id: string;
  groupId: string;
  /** The folder it is in, or null at the top of the workspace. */
  /**
   * Slides and creatives ("design") left on 13 December 2026, and a step of the database's layout deleted them. A
   * design system has a row of the kind "design_system" since 19 December 2026, with no content: its sections stay in
   * the tables of the Design System. Never tell the kind by the id: some pages have ids that start with "doc_", and
   * the first design system of a workspace has the id "dsy_" and the workspace's id.
   */
  kind: "page" | "spreadsheet" | "design_system" | "sheet";
  name: string;
  /** The content as JSON text; its shape depends on the kind. */
  content: string;
  /** Goes up by one at every save. */
  revision: number;
  /** The name of the agent that saved it last, or null when the owner did. */
  updatedBy: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ItemRow {
  id: string;
  group_id: string;
  folder_id: string | null;
  kind: string;
  name: string;
  content: string;
  revision: number;
  updated_by: string | null;
  created_at: number;
  updated_at: number;
}

/** A picture a workspace keeps, as the database lists it. The bytes are on disk. */
export interface FileRecord {
  id: string;
  groupId: string;
  name: string;
  /** What kind of picture it is, such as "image/png". */
  type: string;
  bytes: number;
  /** Its size as a picture, or null where the file does not say. */
  width: number | null;
  height: number | null;
  /** The name of the agent that added it, or null when the owner did. */
  addedBy: string | null;
  createdAt: number;
}

export interface FileRow {
  id: string;
  group_id: string;
  name: string;
  type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  added_by: string | null;
  created_at: number;
}

/** Everything the daemon remembers, in one SQLite file. */
/**
 * How a run of a job stands. "waiting" has not begun: its agent is busy, or
 * another job of the same agent is running. "running" is the agent at work on
 * a step. "asking" waits for a person to answer. The rest are how a run ended:
 * "done" reached an End, "failed" could not go on, "stopped" was ended by a
 * person, a limit or the agent going away, "skipped" never began, and
 * "missed" is a wake-up that came while Catervas was off for too long.
 */
export type JobRunState = "waiting" | "running" | "asking" | "done" | "failed" | "stopped" | "skipped" | "missed";

/**
 * What started a run: its schedule, a wake-up caught up on after Catervas was off, a person pressing Run now, an
 * email that arrived, a card that landed in a column or a pull request comment.
 */
/** How a run began. "email" is only in the history of runs from before email left Catervas (16 December 2026). */
export type JobRunTrigger = "schedule" | "catch-up" | "manual" | "email" | "card" | "pull-request-comment";

/** The card that started a run of a job that wakes each time a card lands in a column. */
export interface JobRunCard {
  id: string;
  title: string;
  column: string;
}

/**
 * The pull request comments that started a run of a job that wakes for such comments: the new
 * comments on one pull request that one look at GitHub found, such as the comments of one review.
 */
export interface JobRunPullRequestComment {
  /** The repository, as "owner/name". */
  repository: string;
  /** The pull request's number. */
  number: number;
  comments: {
    /** The comment's address on github.com. */
    url: string;
    /** Who wrote it, by their GitHub login. */
    author: string;
    /** "conversation" for a comment in the pull request's conversation, "review" for a comment on a line of its changes. */
    kind: "conversation" | "review";
    /** For a comment on a line, the file it is on. */
    path: string | null;
    /** What the comment says, cut to a few thousand characters. */
    body: string;
  }[];
  /** How many more new comments there were than `comments` holds. */
  more: number;
}

/** What the agent reported for one step, or what the person answered. */
export interface JobStepReport {
  pass: number;
  stepId: string;
  label: string;
  result: "done" | "yes" | "no" | "failed" | "approved" | "rejected" | "changes";
  summary: string;
}

/** How far a run has got. Saved after every step, so that a restarted Catervas goes on from the same place. */
export interface JobRunProgress {
  /** For a run started by a card that landed in a column, that card. */
  card?: JobRunCard | null;
  /** For a run started by a pull request comment, that comment. */
  pullRequestComment?: JobRunPullRequestComment | null;
  /** Which pass the run is on, from 1. A Repeat arrow starts the next one. */
  pass: number;
  /** The step being worked on or asked, or null before the first and after the last. */
  stepId: string | null;
  /** The code that the agent must repeat when it reports this step, so that a late report of an earlier one is told apart. */
  code: string | null;
  /** The message sent for this step, sent again if the conversation has to be opened anew. */
  message: string | null;
  stepsInPass: number;
  /** What the agent reported for the current step, not yet acted on. */
  result: { result: "done" | "yes" | "no" | "failed"; summary: string } | null;
  /** Whether the agent has already been reminded to report this step. */
  reminded: boolean;
  /** How many times this step was sent again after the agent or Catervas was restarted. */
  carriedOn: number;
  /** How many times each Ask a person step has sent this pass back for changes. */
  changes: Record<string, number>;
  reports: JobStepReport[];
  /** The conversation of the current pass, once it is open. */
  sessionId: string | null;
  sessionIds: string[];
  /** The question a person is being asked, while the run waits for the answer. */
  questionId: string | null;
  /** The person's answer to it, from the moment it is given until the run has gone on from it. */
  answered?: { exit: "approve" | "reject" | "changes"; note: string } | null;
  /**
   * True while the agent sleeps with a question in the step's conversation waiting for a person, on a host that
   * keeps such a question across sleep. The run waits for the answer rather than send the step again.
   */
  waitingForPerson?: boolean;
  /** True when the run found its agent stopped and started it, so it stops it again afterwards. */
  startedAgent: boolean;
  /** True once the person has used the agent in another conversation during the run. */
  ownerChatted: boolean;
  /** How long the agent has worked in this run, in milliseconds, not counting waiting for a person. */
  workMs: number;
  /** When the run began to wait for its agent to be free. */
  waitingSince: number | null;
  /**
   * When the run began to wait for its agent to find a place to wake, because as many agents were awake as a cap
   * allows, in the cloud. Left out while it does not wait for that.
   */
  placeWaitSince?: number;
  /**
   * True while the run's conversation was opened but its first message waits for a place to wake, in the cloud with a
   * container for each conversation. That message is then sent with the run's opening words, as a new one is.
   */
  firstWaits?: boolean;
  /** True when the run ended because the agent ended its reply twice without reporting the step. */
  noReport?: boolean;
  /** A message of the run that could not go yet, because other threads used the computer's memory. It is sent as it is. */
  unsent?: string;
  /** While the run waits for its agent's usage limit to end: when that is, by the model maker's words. */
  limit?: { until: number };
  /** How many times in a row the current step was refused at a usage limit, with no work of the agent between them. */
  limitRefusals?: number;
  /**
   * How hard the agent thinks in this run: the job's effort when the run was made, where the agent's harness
   * offers it, or null to run as the agent is set. Runs made before efforts could be chosen have none, and
   * were run at low effort.
   */
  effort?: string | null;
  /** The model this run's conversations open with, from the job, or null or absent to use the agent's own. */
  model?: string | null;
  /** The job's own skills, as the run was made with them. Absent for runs made before jobs had them. */
  skills?: string[];
  /** For a run of a loop, its rounds and limits. Absent for a run of an ordinary job. */
  loop?: JobRunLoop;
}

/**
 * How a loop's run stands. Each pass of the run is a round. The run asks the person whether to go on after `rounds`
 * rounds or `workMs` of work since it last asked, whichever comes first, and after a round that could not be done.
 */
export interface JobRunLoop {
  rounds: number;
  workMs: number;
  /** The round, and the work done, at which the stretch since the run last asked began. */
  fromRound: number;
  fromWorkMs: number;
  /** True once the person pressed Stop: the loop ends when the round under way is finished. */
  stopAfterRound: boolean;
  /**
   * Why the loop waits for the person, while it does: it reached its limit, or a step failed. `stepId` is the step
   * it goes on with when the person says so; `midStep` is true when the limit came in the middle of that step, which
   * is then carried on rather than begun again.
   */
  pause: { kind: "limit" | "failed"; stepId: string; midStep: boolean; summary: string } | null;
  /**
   * True when each round opens a new conversation of the agent, as the loop was set when the run was made. Absent or
   * false: every round goes on in the run's one conversation, as for runs made before loops had the choice.
   */
  eachRound?: boolean;
  /** The conversation of each round, in order, when each round has its own. A round opened again after a restart is listed again. */
  roundSessions?: { round: number; sessionId: string }[];
}

export interface JobRunRecord {
  id: string;
  ownerId: string;
  /** The job it is a run of. */
  jobId: string;
  agentId: string | null;
  /** The job's name when the run was made. */
  name: string;
  state: JobRunState;
  /** Why it ended as it did, or what it is waiting for, in a sentence. */
  reason: string | null;
  trigger: JobRunTrigger;
  /** The wake-up this run answers, for a scheduled run. */
  dueAt: number | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** The workflow as it was when the run was made. Changing the drawing does not change a run that is going. */
  workflow: Workflow;
  progress: JobRunProgress;
}

/** What a run is shown from: a whole run, or one that `lastRuns` read without its steps and reports. */
export type ShortRun = Omit<JobRunRecord, "ownerId" | "jobId" | "name" | "workflow" | "progress"> & {
  workflow: Pick<Workflow, "steps">;
  progress: Pick<JobRunProgress, "stepId" | "pass" | "sessionIds" | "reports">;
};

/** Where a job is drawn: on one whiteboard, as the frame its steps are in. */
export interface JobDrawing {
  scope: BoardScope;
  /** The row of the whiteboard. */
  boardId: string;
  /** The whiteboard's name. An agent's own whiteboard is called "Whiteboard". */
  boardName: string;
}

/** A job, as it is kept. It needs no whiteboard: it may be drawn on one, or not. */
export interface JobRow {
  id: string;
  ownerId: string;
  /** The workspace it belongs to, or null for a job of an agent in no workspace. */
  groupId: string | null;
  /** The agent in no workspace it belongs to, which runs it, or null for a workspace's job. */
  agentId: string | null;
  /** Its name, agent, schedule and steps. The frame and step places are where it is drawn, when it is. */
  workflow: Workflow;
  /** How hard the agent thinks in its runs, where the agent's harness offers that choice. */
  effort: string;
  enabled: boolean;
  /** When the scheduler last looked at this job's schedule. */
  checkedAt: number | null;
  /** Goes up by one with every change to its steps, name, agent or effort. */
  version: number;
  createdAt: number;
  updatedAt: number;
  drawing: JobDrawing | null;
  /** The job's own model and skills, used in its runs alone. */
  extras: JobExtras;
  /** When the job is a loop, the agent it belongs to and its own limits; null for an ordinary job. */
  loop: JobLoop | null;
}

/**
 * What makes a job a loop: the agent whose Loops tab it is on, which also runs it, and how many rounds and minutes
 * of work it may do before it asks the person whether to go on. A limit that is null follows the default in Settings.
 */
/** A loop saved as a template, as it is kept. */
export interface LoopTemplateRow {
  id: string;
  groupId: string | null;
  name: string;
  /**
   * The template's symbol, one of LOOP_SYMBOLS, kept in the column `emoji`. Templates saved before 27 November 2026
   * hold an emoji there, which is shown as the symbol of a loop.
   */
  symbol: string;
  description: string;
  work: string;
  goOn: string;
  rounds: number | null;
  minutes: number | null;
  effort: string;
  createdAt: number;
  updatedAt: number;
}

export interface JobLoop {
  agentId: string;
  rounds: number | null;
  minutes: number | null;
  /** Whether each round opens a new conversation of the agent ("each") or every round goes on in one ("one"). */
  conversations: LoopConversations;
}

/** How a loop's rounds use conversations: a new one for each round, or one for all of them. */
export type LoopConversations = "each" | "one";

/**
 * What a job adds to its agent for its runs alone: a model of its own (null to use the agent's), and skills
 * from the shelf, by name, which the run's conversations are given and ordinary chats with the agent are not.
 */
export interface JobExtras {
  model: string | null;
  skills: string[];
}

export const NO_JOB_EXTRAS: JobExtras = { model: null, skills: [] };

export interface JobRunRow {
  id: string;
  owner_id: string;
  board_id: string;
  workflow_id: string;
  agent_id: string | null;
  name: string;
  state: string;
  reason: string | null;
  trigger: string;
  due_at: number | null;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  workflow: string;
  progress: string;
}

export interface JobSqlRow {
  id: string;
  owner_id: string;
  group_id: string | null;
  agent_id: string | null;
  spec: string;
  effort: string;
  enabled: number;
  checked_at: number | null;
  version: number;
  created_at: number;
  updated_at: number;
  board_id: string | null;
  board_name: string | null;
  board_agent: string | null;
  extra_model: string | null;
  extra_skills: string | null;
  loop_agent: string | null;
  loop_rounds: number | null;
  loop_minutes: number | null;
  loop_conversations: string | null;
}

/** A message between teammates, or one Catervas itself sent an agent about its team. */
/** What a saved message is. Only "notice" is still written; the others were sent between the agents of a team. */
export type StoredMessageKind = "message" | "task" | "report" | "notice";

export interface TeamMessageRecord {
  /** Numbered in the order they were sent, across every workspace. */
  id: number;
  groupId: string;
  /** "notice" for what Catervas tells an agent; the others were kept from when agents wrote to each other. */
  kind: StoredMessageKind;
  /** The agent it is from; null when Catervas itself wrote it. */
  fromId: string | null;
  fromName: string;
  toId: string;
  toName: string;
  /** The task it is about, for a task, a report and a reminder about one. */
  taskId: string | null;
  /** What was said, as the person reads it in the feed. */
  body: string;
  /** The whole text the receiving agent is sent: a first line that says who it is from, the body, and what to do with it. */
  prompt: string;
  /**
   * Waiting for its receiver to be free, handed over, or given up on. "noted"
   * is a word on how far a task is: it is kept on the task and shown to the
   * person, and is not handed to anyone as a message.
   */
  state: "waiting" | "delivered" | "failed" | "noted";
  /** True when the sender asked for the receiver's reply to be stopped so that this is read at once. */
  urgent: boolean;
  /** Why it was given up on. */
  reason: string | null;
  /** How many times handing it over has failed. */
  attempts: number;
  /** The sender's conversation it was written from, and the receiver's it was delivered into. */
  fromSession: string | null;
  toSession: string | null;
  /**
   * The piece of work it belongs to, "card:<card id>" or "task:<task id>", which has a conversation of its
   * own in the receiver; null when it names none.
   */
  thread: string | null;
  createdAt: number;
  deliveredAt: number | null;
}

/** What changes by itself while a team works. */
export interface TeamStateRecord {
  groupId: string;
  paused: boolean;
  /** Why Catervas paused it; null when the person did. */
  pausedReason: string | null;
  goalState: GoalState;
  /** What the manager last said about the goal. */
  goalSummary: string;
  goalReportedAt: number | null;
  goalStartedAt: number | null;
  /** True while the team has gone quiet with the goal unfinished: nobody is working and nothing is waiting. */
  quiet: boolean;
  /** How many times the manager has been told so since the goal was handed over. */
  quietNotices: number;
  /** Messages sent before this moment do not count towards the hourly limit: the person resumed the team then. */
  countedFrom: number;
  taskCounter: number;
}

export interface TeamMessageRow {
  id: number;
  group_id: string;
  kind: string;
  from_id: string | null;
  from_name: string;
  to_id: string;
  to_name: string;
  task_id: string | null;
  body: string;
  prompt: string;
  state: string;
  reason: string | null;
  attempts: number;
  urgent: number;
  from_session: string | null;
  to_session: string | null;
  thread: string | null;
  created_at: number;
  delivered_at: number | null;
}

/** Where a table's rows will live once Catervas also runs in the cloud. */
export type TableKind = "account" | "workspace" | "agent";

/**
 * Each table of `catervas.db` and the part of the store that keeps it. On one machine all of them are in one file.
 * In the cloud, account data is in one database shared by every workspace, and each workspace and each agent keeps
 * its own in its own object, so that no statement can read two kinds at once. A test holds the store to this.
 *
 * Some foreign keys still cross two kinds, so that on one machine deleting a row deletes what hangs on it:
 * a workspace's rows go with the workspace, an agent's own whiteboard and jobs go with the agent, and the
 * conversation an agent keeps for a design goes with the design. The cloud host has to do those deletions itself.
 */
export const TABLE_KINDS: Readonly<Record<string, TableKind>> = {
  // Account data.
  accounts: "account",
  connection_changes: "account",
  connectors: "account",
  groups: "account",
  invitations: "account",
  item_people: "workspace",
  page_version_people: "workspace",
  membership_inviters: "account",
  memberships: "account",
  people: "account",
  // Agent data.
  agents: "agent",
  agent_counters: "agent",
  agent_stops: "agent",
  agent_team: "agent",
  discord_channels: "agent",
  discord_threads: "agent",
  events: "agent",
  interrupted_turns: "agent",
  session_activity: "agent",
  session_choices: "agent",
  session_guides: "agent",
  sessions: "agent",
  team_accepted: "agent",
  thread_marks: "agent",
  thread_settles: "agent",
  usage_costs: "agent",
  usage_days: "agent",
  usage_files: "agent",
  usage_requests: "agent",
  usage_subagents: "agent",
  workspace_notices: "workspace",
  context_guides: "workspace",
  thread_requests: "agent",
  request_reviews: "agent",
  team_conversations: "agent",
  // Workspace data.
  artifact_order: "workspace",
  artifact_pins: "workspace",
  browser_actions: "account",
  browser_work: "account",
  boards: "workspace",
  discord_workspace_channels: "workspace",
  deleted_seen: "workspace",
  job_drawings: "workspace",
  job_ids: "workspace",
  job_run_sessions: "workspace",
  job_runs: "workspace",
  job_switches: "workspace",
  jobs: "workspace",
  job_extras: "workspace",
  job_loops: "workspace",
  job_loop_choices: "workspace",
  job_access_asks: "workspace",
  jobs_from_visibility: "workspace",
  jobs_from_email: "workspace",
  loop_templates: "workspace",
  // Catervas's own choices by name, such as the loop limits. Kept with the workspace data, as on one computer it
  // is one database; the cloud host does not offer loops, so its workspaces never read them.
  host_settings: "workspace",
  kanban_card_asks: "workspace",
  kanban_card_extras: "workspace",
  kanban_card_files: "workspace",
  kanban_card_history: "workspace",
  kanban_card_people: "workspace",
  kanban_cards: "workspace",
  kanban_comment_people: "workspace",
  kanban_columns: "workspace",
  kanban_comments: "workspace",
  kanban_moves: "workspace",
  workspace_exports: "workspace",
  workspace_spending: "workspace",
  session_costs: "agent",
  session_trims: "agent",
  workspace_activity: "workspace",
  workspace_activity_versions: "workspace",
  design_system_sections: "workspace",
  design_system_entries: "workspace",
  design_system_comments: "workspace",
  design_systems: "workspace",
  factory_plans: "workspace",
  factory_policies: "workspace",
  factory_runs: "workspace",
  factory_health: "workspace",
  factory_observations: "workspace",
  factory_incidents: "workspace",
  factory_repairs: "workspace",
  factory_improvements: "workspace",
  factory_deployments: "workspace",
  design_systems_sections: "workspace",
  design_systems_entries: "workspace",
  design_systems_comments: "workspace",
  design_systems_versions: "workspace",
  kanban_sub_cards: "workspace",
  kanban_card_waits: "workspace",
  kanban_epics: "workspace",
  kanban_card_areas: "workspace",
  kanban_card_handovers: "workspace",
  page_blocks: "workspace",
  page_deleted: "workspace",
  page_filed: "workspace",
  page_links: "workspace",
  page_objects: "workspace",
  page_parents: "workspace",
  page_seen: "workspace",
  page_top_order: "workspace",
  page_versions: "workspace",
  sheet_versions: "workspace",
  pages: "workspace",
  team_message_threads: "workspace",
  team_messages: "workspace",
  team_state: "workspace",
  team_handovers: "workspace",
  team_stirs: "workspace",
  team_tasks: "workspace",
  team_turns: "workspace",
  wakeups: "workspace",
  workflows: "workspace",
  workspace_files: "workspace",
  workspace_folders: "workspace",
  workspace_items: "workspace",
  // The Context center (context/schema.ts).
  ...CONTEXT_TABLE_KINDS,
};

/** The methods of one part that the store answers too, so that callers need not know which part keeps what. */
type Methods<T> = { [K in keyof T]: T[K] };

/**
 * Everything Catervas keeps in its database, in three parts by where each will live once Catervas also runs in
 * the cloud: account data ({@link AccountData}), workspace data ({@link WorkspaceData} and the pages) and agent
 * data ({@link AgentData}). `TABLE_KINDS` says which part each table belongs to, and no statement reads two
 * parts at once. On one machine the three share one file, and the store answers every method of every part
 * itself, so that callers can go on asking the store.
 */
export interface Store extends Methods<AccountData>, Methods<WorkspaceData>, Methods<AgentData> {}

export class Store {
  private readonly db: SqlDatabase;
  /** Pages, stored as blocks, and their versions. They are workspace data. */
  readonly pages: PageStore;
  readonly sheets: SheetStore;
  /** What belongs to the person and lists their workspaces. */
  readonly account: AccountData;
  /** What each workspace keeps and its agents share. */
  readonly workspaces: WorkspaceData;
  /** What belongs to each agent. */
  readonly agents: AgentData;
  /** Each workspace's Context center: its context files, their versions and proposals. They are workspace data. */
  readonly context: ContextData;

  /**
   * Open the store in a SQLite file on this machine, or in a database given to it. A database given to it is
   * not copied before the changes made once at start, because the store does not know where it is kept.
   */
  constructor(source: string | SqlDatabase) {
    const file = typeof source === "string" ? source : null;
    this.db = typeof source === "string" ? openSqliteFile(source) : source;
    // Apply, in order, every change to the database layout this file has not had yet.
    const version = this.db.layoutVersion();
    for (let next = version; next < MIGRATIONS.length; next++) {
      this.db.exec(MIGRATIONS[next]!);
      this.db.setLayoutVersion(next + 1);
    }
    this.pages = new PageStore(this.db);
    this.sheets = new SheetStore(this.db);
    this.account = new AccountData(this.db);
    this.workspaces = new WorkspaceData(this.db);
    this.agents = new AgentData(this.db);
    this.context = new ContextData(this.db);
    // Documents saved the earlier way are turned into pages, once, with the database copied first.
    const changeover = this.pages.changeover(file);
    if (changeover.converted > 0) {
      console.log(
        `Catervas turned ${changeover.converted} documents into pages${changeover.copy ? `, after copying the database to ${changeover.copy}` : ""}.` +
          (changeover.asPlainLines.length > 0 ? ` These could not be read and were kept as plain lines: ${changeover.asPlainLines.join(", ")}.` : ""),
      );
    }
    // Pages with code the editor refuses, written before 3 December 2026, are repaired once. A page the repair cannot
    // reach is still shown, as the editor then builds it from its Markdown.
    if (version <= CODE_STYLES_STEP) {
      try {
        const repaired = this.pages.repairCodeStyles();
        if (repaired.length > 0) console.log(`Catervas repaired ${repaired.length === 1 ? "1 page" : `${repaired.length} pages`} that could not be shown: ${repaired.join(", ")}.`);
      } catch (error) {
        console.error(`Catervas could not repair the pages that cannot be shown: ${(error as Error).message}`);
      }
    }
    // Workflows kept the old way, on whiteboards, are turned into jobs of their own, once, with the database copied first.
    const jobs = this.workspaces.convertWorkflows(file);
    if (jobs.converted > 0) {
      console.log(
        `Catervas turned ${jobs.converted} workflows on whiteboards into jobs of their own${jobs.copy ? `, after copying the database to ${jobs.copy}` : ""}.`,
      );
    }
    // Spreadsheets, whiteboards and folders left Catervas (owner, 18 December 2026), and the ones people had are deleted,
    // after the workflows above became jobs, so that no job is lost. Once they are gone this deletes nothing.
    const left = this.workspaces.removeSheetsWhiteboardsFolders(file);
    if (left.copy !== null || left.spreadsheets + left.whiteboards + left.folders > 0) {
      console.log(
        `Catervas deleted ${left.spreadsheets} spreadsheets, ${left.whiteboards} whiteboards and ${left.folders} folders, which left Catervas` +
          `${left.copy ? `, after copying the database to ${left.copy}` : ""}.`,
      );
    }
    // Every page stands alone (owner, 18 December 2026): once, with the database copied first, the order of pages is
    // kept in artifact_order and each link between pages becomes the plain name of its page.
    // Should the order fail, nothing of it is kept and the pages are ordered by name; the pages are still shown, and
    // each page stands alone when it is read or saved.
    if (version <= STANDALONE_PAGES_STEP) {
      try {
        const alone = this.pages.standAloneChangeover(file);
        if (alone.changed > 0 || alone.copy !== null) {
          console.log(
            `Catervas made every page stand alone: ${alone.changed === 1 ? "1 page" : `${alone.changed} pages`} lost their links to other pages or the lines of the pages inside` +
              `${alone.copy ? `, after copying the database to ${alone.copy}` : ""}.`,
          );
        }
      } catch (error) {
        console.error(`Catervas could not make every page stand alone: ${(error as Error).message}`);
      }
    }
    // Each design system with no place among the artifacts yet, as those the step of the layout above gave a row, goes
    // to the end of its workspace's top level, in the library's order. Should this fail, it comes after the others, by
    // name, until the next start.
    try {
      this.pages.placeDesignSystems();
    } catch (error) {
      console.error(`Catervas could not give the design systems their places: ${(error as Error).message}`);
    }
  }

  /**
   * Give some of the room of deleted rows back to the disk. Answers how many bytes are still free in the file, and
   * whether another call gives more back: a database from before 22 December 2026 does it at the next start only.
   */
  giveBackRoom(pages: number): { free: number; more: boolean } {
    const number = (name: string) => Object.values(this.db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[0]!;
    const steps = number("auto_vacuum") === 2;
    if (steps) this.db.exec(`PRAGMA incremental_vacuum(${Math.trunc(pages)})`);
    const free = number("freelist_count");
    return { free: free * number("page_size"), more: steps && free > 0 };
  }

  /**
   * Save what `work` changes as one change, which costs the disk far less than one change for each event of a busy
   * agent. What `work` tells others goes out at once. When the computer stops before the change is saved, the
   * runner still has the events, because it forgets one only after Catervas said that it is saved.
   */
  saveTogether(work: () => void): void {
    this.db.transaction(work);
  }

  /** Write what the journal beside the database holds into the database itself, so that the journal gets small again. */
  emptyJournal(): void {
    this.db.prepare(`PRAGMA wal_checkpoint(TRUNCATE)`).get();
  }

  /** The same without a wait for another program that reads the database, such as a backup. Answers whether it was done. */
  emptyJournalNow(): boolean {
    const wait = this.db.prepare(`PRAGMA busy_timeout`).get() as { timeout: number };
    this.db.exec(`PRAGMA busy_timeout = 0`);
    try {
      return (this.db.prepare(`PRAGMA wal_checkpoint(TRUNCATE)`).get() as { busy: number }).busy === 0;
    } finally {
      this.db.exec(`PRAGMA busy_timeout = ${wait.timeout}`);
    }
  }

  close(): void {
    this.db.close();
  }

  /**
   * Run a change made by a person, so that what it saves keeps their name: the item's last saver and, for a
   * page, the version. Everything in it runs at once, with nothing waited for, so no other change is caught up in it.
   */
  asPerson<T>(person: { id: string; name: string } | null, work: () => T): T {
    const before = [this.workspaces.acting, this.pages.acting] as const;
    this.workspaces.acting = person;
    this.pages.acting = person;
    try {
      return work();
    } finally {
      [this.workspaces.acting, this.pages.acting] = before;
    }
  }

  /** Do several changes as one: all of them, or, when one fails, none. */
  inTransaction<T>(work: () => T): T {
    return this.db.transaction(work);
  }

  /** Who owns a workspace or an agent, which a job made for it is owned by too. */
  ownerIdOf(owner: { groupId: string } | { agentId: string }): string {
    const ownerId = "groupId" in owner ? this.account.ownerOfGroup(owner.groupId) : this.agents.ownerOfAgent(owner.agentId);
    if (ownerId === undefined) throw new Error("It has been deleted.");
    return ownerId;
  }

}

// The store answers each method of its parts by handing it to the part that keeps it. Two parts never share a
// method's name, so that a caller cannot reach the wrong part by chance.
for (const [field, part] of [
  ["account", AccountData],
  ["workspaces", WorkspaceData],
  ["agents", AgentData],
] as const) {
  for (const name of Object.getOwnPropertyNames(part.prototype)) {
    if (name === "constructor") continue;
    if (Object.prototype.hasOwnProperty.call(Store.prototype, name)) throw new Error(`Two parts of the store both answer ${name}.`);
    Object.defineProperty(Store.prototype, name, {
      value: function (this: Store, ...args: unknown[]) {
        const target = this[field] as unknown as Record<string, (...args: unknown[]) => unknown>;
        return target[name]!(...args);
      },
      writable: true,
      configurable: true,
    });
  }
}
