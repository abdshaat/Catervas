import {
  shownTitle,
  AgentSpec,
  isCommandText,
  withAutomaticModel,
  type AgentEvent,
  type AgentState,
  type HarnessOption,
  type LinkedPullRequest,
  type NewJobSettings,
  type RequestState,
  type SlashCommand,
  type StoredEvent,
  type ThreadRequest,
} from "@catervas/core";
import { checkedOnce } from "./checked-once.js";
import type { SqlDatabase } from "./sql.js";
import { KEEP_CHARS, shortenValue } from "./history-trim.js";
import type { SessionRemote } from "./remote.js";
import type { WaitingRow } from "./waiting-messages.js";
import type {
  AgentRecord,
  AgentRow,
  EventRow,
  InterruptSource,
  InterruptedTurn,
  SessionRecord,
  SessionRow,
} from "./store.js";

/** What an agent writes in a thread from the person's words, with the settings that the person chose for a job. */
export interface Making {
  kind: "job" | "loop";
  settings: NewJobSettings | null;
}

/** Each agent with who last stopped it, which is kept in a table of its own. */
const AGENTS_WITH_STOPS = `SELECT agents.*, agent_stops.stopped_by AS stopped_by, agent_counters.jobs_epoch AS jobs_epoch
  FROM agents LEFT JOIN agent_stops ON agent_stops.agent_id = agents.id
  LEFT JOIN agent_counters ON agent_counters.agent_id = agents.id`;

const readSpec = checkedOnce((value) => AgentSpec.parse(value));

function toAgent(row: AgentRow): AgentRecord {
  return {
    spec: readSpec(row.spec),
    state: row.state as AgentState,
    error: row.error,
    epoch: row.epoch,
    // Lists saved before the recommended twin was dropped are cleaned as they are read.
    options: row.options ? (JSON.parse(row.options) as HarnessOption[]).map(withAutomaticModel) : [],
    modeChosenAt: row.mode_chosen_at ?? null,
    stoppedBy: row.stopped_by === "closing" ? "person" : row.stopped_by === "person" || row.stopped_by === "catervas" ? row.stopped_by : null,
    ...(row.stopped_by === "closing" && { stoppedByClosing: true }),
    jobsEpoch: row.jobs_epoch ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface WaitingTableRow {
  agent_id: string;
  id: string;
  session_id: string;
  text: string;
  files: string;
  choices: string;
  state: string;
  claimed_seq: number | null;
  problem: string | null;
  created_at: number;
}

function toWaiting(row: WaitingTableRow): WaitingRow {
  return {
    id: row.id,
    agentId: row.agent_id,
    sessionId: row.session_id,
    text: row.text,
    files: JSON.parse(row.files) as WaitingRow["files"],
    choices: JSON.parse(row.choices) as WaitingRow["choices"],
    state: row.state as WaitingRow["state"],
    claimedSeq: row.claimed_seq,
    problem: row.problem,
    at: row.created_at,
  };
}

/** The events that say a conversation was used: a message, or the end of a reply. */
const LAST_ACTIVE_TYPES: ReadonlySet<string> = new Set(["message.delta", "turn.end"]);

function toSession(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    agentId: row.agent_id,
    harnessSessionId: row.harness_session_id,
    title: shownTitle(row.title),
    epoch: row.epoch,
    createdAt: row.created_at,
    ...(row.last_active_at !== undefined && { lastActiveAt: row.last_active_at ?? row.created_at }),
    remote: row.remote ? (JSON.parse(row.remote) as SessionRemote) : null,
  };
}

function toEvent(row: EventRow): StoredEvent {
  return {
    seq: row.seq,
    sessionId: row.session_id,
    ts: row.ts,
    event: JSON.parse(row.payload) as AgentEvent,
  };
}

/** Tokens of one day, one model and one kind of work. A request that worked on two kinds is half a request in each. */
export interface UsageRow {
  day: string;
  model: string;
  kind: string;
  requests: number;
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export interface UsageSum extends Omit<UsageRow, "day"> {
  recordId: string;
  subAgentId: string;
}

/** What was read of one session record. */
export interface UsagePart {
  file: string;
  recordId: string;
  subAgentId: string;
  requests: { id: string; rows: UsageRow[] }[];
  /** The request that is read again next time. */
  open: string | null;
  readTo: number;
  size: number;
  context: number | null;
}

/**
 * Agent data: what belongs to one agent. These are its record and state, its conversations and their events, why
 * it was last stopped and what was cut short, and its Discord channel.
 */
export class AgentData {
  constructor(private readonly db: SqlDatabase) {}

  insertAgent(spec: AgentSpec, state: AgentState): AgentRecord {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO agents (id, owner_id, name, spec, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(spec.id, spec.ownerId, spec.name, JSON.stringify(spec), state, now, now);
    return this.getAgent(spec.id)!;
  }

  updateSpec(spec: AgentSpec): void {
    this.db
      .prepare(`UPDATE agents SET name = ?, spec = ?, updated_at = ? WHERE id = ?`)
      .run(spec.name, JSON.stringify(spec), Date.now(), spec.id);
  }

  setState(id: string, state: AgentState, error: string | null = null): void {
    this.db
      .prepare(`UPDATE agents SET state = ?, error = ?, updated_at = ? WHERE id = ?`)
      .run(state, error, Date.now(), id);
  }

  setStoppedBy(id: string, by: InterruptSource | null): void {
    if (by === null) this.db.prepare(`DELETE FROM agent_stops WHERE agent_id = ?`).run(id);
    else this.db.prepare(`INSERT OR REPLACE INTO agent_stops (agent_id, stopped_by) VALUES (?, ?)`).run(id, by);
  }

  /**
   * Write down that a turn was cut short, and by whom. The person's word wins:
   * a turn the person stopped is not marked as Catervas's afterwards, and the first
   * message Catervas owes a turn is kept.
   */
  noteInterrupted(agentId: string, sessionId: string, source: InterruptSource, message: string | null): void {
    this.db
      .prepare(
        `INSERT OR ${source === "person" ? "REPLACE" : "IGNORE"} INTO interrupted_turns
           (agent_id, session_id, source, message) VALUES (?, ?, ?, ?)`,
      )
      .run(agentId, sessionId, source, message);
  }

  interruptedTurns(agentId: string, source: InterruptSource): InterruptedTurn[] {
    return this.db
      .prepare(
        `SELECT session_id AS sessionId, source, message FROM interrupted_turns
         WHERE agent_id = ? AND source = ? ORDER BY rowid`,
      )
      .all(agentId, source) as InterruptedTurn[];
  }

  /** How a conversation's turn was cut short, when nothing took it up again since. */
  interruptedTurn(agentId: string, sessionId: string): InterruptedTurn | null {
    return (this.db
      .prepare(`SELECT session_id AS sessionId, source, message FROM interrupted_turns WHERE agent_id = ? AND session_id = ?`)
      .get(agentId, sessionId) ?? null) as InterruptedTurn | null;
  }

  /** Forget turns that were cut short: one conversation's, one source's, or all of an agent's. */
  clearInterrupted(agentId: string, only: { sessionId?: string; source?: InterruptSource } = {}): void {
    // Asked at every turn, and nearly always there is nothing to forget: look before writing.
    const any = this.db.prepare(`SELECT 1 FROM interrupted_turns WHERE agent_id = ? LIMIT 1`).get(agentId);
    if (!any) return;
    this.db
      .prepare(
        `DELETE FROM interrupted_turns
         WHERE agent_id = ? AND (? IS NULL OR session_id = ?) AND (? IS NULL OR source = ?)`,
      )
      .run(agentId, only.sessionId ?? null, only.sessionId ?? null, only.source ?? null, only.source ?? null);
  }

  setOptions(id: string, options: HarnessOption[]): void {
    this.db.prepare(`UPDATE agents SET options = ? WHERE id = ?`).run(JSON.stringify(options), id);
  }

  setModeChosenAt(id: string, at: number): void {
    this.db.prepare(`UPDATE agents SET mode_chosen_at = ? WHERE id = ?`).run(at, id);
  }

  bumpEpoch(id: string): number {
    this.db.prepare(`UPDATE agents SET epoch = epoch + 1 WHERE id = ?`).run(id);
    return (this.db.prepare(`SELECT epoch FROM agents WHERE id = ?`).get(id) as { epoch: number })
      .epoch;
  }

  getAgent(id: string): AgentRecord | null {
    const row = this.db.prepare(`${AGENTS_WITH_STOPS} WHERE id = ?`).get(id) as
      | AgentRow
      | undefined;
    return row ? toAgent(row) : null;
  }

  listAgents(): AgentRecord[] {
    return (this.db.prepare(`${AGENTS_WITH_STOPS} ORDER BY created_at`).all() as AgentRow[]).map(
      toAgent,
    );
  }

  /** The agents of one workspace, as `listAgents` orders them. Only a setup that holds the workspace's id is read. */
  agentsIn(groupId: string): AgentRecord[] {
    return (this.db.prepare(`${AGENTS_WITH_STOPS} WHERE instr(agents.spec, ?) > 0 ORDER BY created_at`).all(groupId) as AgentRow[])
      .map(toAgent)
      .filter((record) => record.spec.group?.groupId === groupId);
  }

  deleteAgent(id: string): void {
    this.db.prepare(`DELETE FROM agents WHERE id = ?`).run(id);
  }

  /** How many events Catervas itself has added to the agent's history since the agent was last started. */
  seqOffset(agentId: string): number {
    const row = this.db.prepare(`SELECT seq_offset FROM agent_counters WHERE agent_id = ?`).get(agentId) as { seq_offset: number } | undefined;
    return row?.seq_offset ?? 0;
  }

  setSeqOffset(agentId: string, offset: number): void {
    this.db
      .prepare(`INSERT INTO agent_counters (agent_id, seq_offset) VALUES (?, ?) ON CONFLICT(agent_id) DO UPDATE SET seq_offset = excluded.seq_offset`)
      .run(agentId, offset);
  }

  /** Note that this start of the agent was given the tool a job's run reports through. */
  setJobsEpoch(agentId: string, epoch: number): void {
    this.db
      .prepare(`INSERT INTO agent_counters (agent_id, jobs_epoch) VALUES (?, ?) ON CONFLICT(agent_id) DO UPDATE SET jobs_epoch = excluded.jobs_epoch`)
      .run(agentId, epoch);
  }

  /** The Discord channel that belongs to each agent. */
  discordChannels(): Map<string, string> {
    const rows = this.db.prepare(`SELECT agent_id, channel_id FROM discord_channels`).all() as {
      agent_id: string;
      channel_id: string;
    }[];
    return new Map(rows.map((row) => [row.agent_id, row.channel_id]));
  }

  setDiscordChannel(agentId: string, channelId: string): void {
    this.db
      .prepare(
        `INSERT INTO discord_channels (agent_id, channel_id) VALUES (?, ?)
         ON CONFLICT(agent_id) DO UPDATE SET channel_id = excluded.channel_id`,
      )
      .run(agentId, channelId);
  }

  deleteDiscordChannel(agentId: string): void {
    this.db.prepare(`DELETE FROM discord_channels WHERE agent_id = ?`).run(agentId);
  }

  /** The Discord thread of each chat started in a workspace's channel, with its agent and conversation. */
  discordThreads(): { threadId: string; agentId: string; sessionId: string }[] {
    const rows = this.db.prepare(`SELECT thread_id, agent_id, session_id FROM discord_threads`).all() as {
      thread_id: string;
      agent_id: string;
      session_id: string;
    }[];
    return rows.map((row) => ({ threadId: row.thread_id, agentId: row.agent_id, sessionId: row.session_id }));
  }

  setDiscordThread(threadId: string, agentId: string, sessionId: string): void {
    this.db
      .prepare(
        `INSERT INTO discord_threads (thread_id, agent_id, session_id) VALUES (?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET agent_id = excluded.agent_id, session_id = excluded.session_id`,
      )
      .run(threadId, agentId, sessionId);
  }

  deleteDiscordThreads(agentId: string): void {
    this.db.prepare(`DELETE FROM discord_threads WHERE agent_id = ?`).run(agentId);
  }

  insertSession(session: SessionRecord, ownerId: string): void {
    this.db
      .prepare(
        `INSERT INTO sessions (agent_id, id, owner_id, harness_session_id, title, epoch, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.agentId,
        session.id,
        ownerId,
        session.harnessSessionId,
        session.title,
        session.epoch,
        session.createdAt,
      );
  }

  getSession(agentId: string, id: string): SessionRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM sessions WHERE agent_id = ? AND id = ?`)
      .get(agentId, id) as SessionRow | undefined;
    return row ? toSession(row) : null;
  }

  /** One session as `listSessions` gives it, with the time it was last used. */
  listedSession(agentId: string, id: string): SessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT sessions.*, session_activity.last_active_at FROM sessions
           LEFT JOIN session_activity ON session_activity.agent_id = sessions.agent_id AND session_activity.session_id = sessions.id
         WHERE sessions.agent_id = ? AND sessions.id = ?`,
      )
      .get(agentId, id) as SessionRow | undefined;
    return row ? toSession(row) : null;
  }

  /** Find Catervas's session for the id a harness used during one run of the agent. */
  findSessionByHarnessId(
    agentId: string,
    epoch: number,
    harnessSessionId: string,
  ): SessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM sessions WHERE agent_id = ? AND epoch = ? AND harness_session_id = ?`,
      )
      .get(agentId, epoch, harnessSessionId) as SessionRow | undefined;
    return row ? toSession(row) : null;
  }

  listSessions(agentId: string): SessionRecord[] {
    return (
      this.db
        .prepare(
          `SELECT sessions.*, session_activity.last_active_at FROM sessions
             LEFT JOIN session_activity ON session_activity.agent_id = sessions.agent_id AND session_activity.session_id = sessions.id
           WHERE sessions.agent_id = ? ORDER BY sessions.created_at DESC`,
        )
        .all(agentId) as SessionRow[]
    ).map(toSession);
  }

  /** When a message was last sent or a reply last ended in a conversation, or null when that never happened. */
  lastActiveAt(agentId: string, id: string): number | null {
    const row = this.db.prepare(`SELECT last_active_at AS at FROM session_activity WHERE agent_id = ? AND session_id = ?`).get(agentId, id) as { at: number } | undefined;
    return row?.at ?? null;
  }

  setSessionTitle(agentId: string, id: string, title: string): void {
    this.db
      .prepare(`UPDATE sessions SET title = ? WHERE agent_id = ? AND id = ?`)
      .run(title, agentId, id);
  }

  setSessionRemote(agentId: string, id: string, remote: SessionRemote): void {
    this.db
      .prepare(`UPDATE sessions SET remote = ? WHERE agent_id = ? AND id = ?`)
      .run(JSON.stringify(remote), agentId, id);
  }

  /**
   * How many bytes the events of each conversation of an agent hold, for the events after `after`, a part at a time.
   * Only the lengths are read and not the texts, so that a history of gigabytes is counted quickly. `next` is where
   * the following part starts, or null at the end.
   */
  conversationBytes(agentId: string, after: number, limit: number): { bytes: { sessionId: string; bytes: number }[]; next: number | null } {
    const end = this.db.prepare(`SELECT seq FROM events WHERE agent_id = ? AND seq > ? ORDER BY seq LIMIT 1 OFFSET ?`).get(agentId, after, limit - 1) as { seq: number } | undefined;
    const last = end?.seq ?? Number.MAX_SAFE_INTEGER;
    const bytes = this.db
      .prepare(`SELECT session_id AS sessionId, SUM(octet_length(payload)) AS bytes FROM events WHERE agent_id = ? AND seq > ? AND seq <= ? AND session_id IS NOT NULL GROUP BY session_id`)
      .all(agentId, after, last) as { sessionId: string; bytes: number }[];
    return { bytes, next: end ? end.seq : null };
  }

  /** Whether a conversation holds more events than `count`. */
  hasMoreEvents(agentId: string, sessionId: string, count: number): boolean {
    return this.db.prepare(`SELECT 1 FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? LIMIT 1 OFFSET ?`).get(agentId, sessionId, count) !== undefined;
  }

  /** Delete some of the events of a conversation that is about to be deleted, so that a long one goes in parts. Answers how many went. */
  deleteSomeEvents(agentId: string, sessionId: string, limit: number): number {
    return this.db.transaction(() => {
      // As in deleteSession: the numbers of deleted events are never used again.
      this.db.prepare(`UPDATE agents SET seq_floor = ? WHERE id = ?`).run(this.maxSeq(agentId), agentId);
      return this.db
        .prepare(`DELETE FROM events WHERE agent_id = ? AND seq IN (SELECT seq FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? LIMIT ?)`)
        .run(agentId, agentId, sessionId, limit).changes;
    });
  }

  /** Delete the oldest events of an agent that is about to be deleted, so that a long history goes in parts. Answers whether more can be left. */
  deleteOldestEvents(agentId: string, limit: number): boolean {
    return this.db.transaction(() => {
      const part = this.db
        .prepare(`SELECT COUNT(*) AS count, MAX(seq) AS last FROM (SELECT seq FROM events WHERE agent_id = ? ORDER BY seq LIMIT ?)`)
        .get(agentId, limit) as { count: number; last: number | null };
      if (part.last === null) return false;
      // As in deleteSession: when Catervas stops in the middle, the agent is still there and never uses a number again.
      this.db.prepare(`UPDATE agents SET seq_floor = ? WHERE id = ?`).run(this.maxSeq(agentId), agentId);
      this.db.prepare(`DELETE FROM events WHERE agent_id = ? AND seq <= ?`).run(agentId, part.last);
      return part.count === limit;
    });
  }

  /** Delete a conversation and every event recorded in it. */
  deleteSession(agentId: string, id: string): void {
    this.db.transaction(() => {
      // Keep the highest number used, so that new events never reuse a deleted one's.
      this.db.prepare(`UPDATE agents SET seq_floor = ? WHERE id = ?`).run(this.maxSeq(agentId), agentId);
      this.db.prepare(`DELETE FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM sessions WHERE agent_id = ? AND id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM interrupted_turns WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM session_activity WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM session_costs WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM session_trims WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM thread_requests WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM thread_marks WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM thread_settles WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.db.prepare(`DELETE FROM session_choices WHERE agent_id = ? AND session_id = ?`).run(agentId, id);
      this.forgetGuidesRead(agentId, id);
      this.setMaking(agentId, id, null);
      this.deleteWaitingMessages(agentId, id);
    });
  }

  /** Note that an agent writes a job or a loop in a thread. Null: it is made, or the person does not want it any more. */
  setMaking(agentId: string, sessionId: string, making: Making | null): void {
    if (making === null) this.db.prepare(`DELETE FROM session_making WHERE agent_id = ? AND session_id = ?`).run(agentId, sessionId);
    else {
      this.db
        .prepare(`INSERT OR REPLACE INTO session_making (agent_id, session_id, kind, settings) VALUES (?, ?, ?, ?)`)
        .run(agentId, sessionId, making.kind, making.settings ? JSON.stringify(making.settings) : null);
    }
  }

  /** The threads in which an agent writes a job or a loop that is not made yet, by Catervas's id for the thread. */
  makings(agentId: string): Map<string, Making> {
    const rows = this.db.prepare(`SELECT session_id, kind, settings FROM session_making WHERE agent_id = ?`).all(agentId) as { session_id: string; kind: Making["kind"]; settings: string | null }[];
    return new Map(rows.map((row) => [row.session_id, { kind: row.kind, settings: row.settings === null ? null : (JSON.parse(row.settings) as NewJobSettings) }]));
  }

  /** The guides a thread has read, each with the version it read. */
  guidesRead(agentId: string, sessionId: string): [page: string, version: number][] {
    const rows = this.db
      .prepare(`SELECT page_id, version FROM session_guides WHERE agent_id = ? AND session_id = ?`)
      .all(agentId, sessionId) as { page_id: string; version: number }[];
    return rows.map((row) => [row.page_id, row.version]);
  }

  setGuideRead(agentId: string, sessionId: string, pageId: string, version: number): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO session_guides (agent_id, session_id, page_id, version) VALUES (?, ?, ?, ?)`)
      .run(agentId, sessionId, pageId, version);
  }

  forgetGuidesRead(agentId: string, sessionId: string): void {
    this.db.prepare(`DELETE FROM session_guides WHERE agent_id = ? AND session_id = ?`).run(agentId, sessionId);
  }

  /** The choices a person made in one thread, such as its model, by the harness's option id. Empty for none. */
  sessionChoices(agentId: string, sessionId: string): Record<string, string> {
    const rows = this.db
      .prepare(`SELECT option_id, value FROM session_choices WHERE agent_id = ? AND session_id = ?`)
      .all(agentId, sessionId) as { option_id: string; value: string }[];
    return Object.fromEntries(rows.map((row) => [row.option_id, row.value]));
  }

  /** Every thread's own choices of one agent, by Catervas's id for the thread. */
  allSessionChoices(agentId: string): Map<string, Record<string, string>> {
    const rows = this.db
      .prepare(`SELECT session_id, option_id, value FROM session_choices WHERE agent_id = ?`)
      .all(agentId) as { session_id: string; option_id: string; value: string }[];
    const all = new Map<string, Record<string, string>>();
    for (const row of rows) all.set(row.session_id, { ...all.get(row.session_id), [row.option_id]: row.value });
    return all;
  }

  /** Keep one choice for one thread, in place of an earlier choice of the same option. */
  setSessionChoice(agentId: string, sessionId: string, optionId: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO session_choices (agent_id, session_id, option_id, value) VALUES (?, ?, ?, ?)
         ON CONFLICT (agent_id, session_id, option_id) DO UPDATE SET value = excluded.value`,
      )
      .run(agentId, sessionId, optionId, value);
  }

  // ---- messages that wait for the agent (waiting-messages.ts) ----

  /** What waits for an agent, or in one of its threads, oldest first, with what is on its way. */
  waitingMessages(agentId: string, sessionId?: string): WaitingRow[] {
    const rows = this.db
      .prepare(`SELECT * FROM waiting_messages WHERE agent_id = ? AND state IN ('waiting', 'sending') ${sessionId === undefined ? "" : "AND session_id = ?"} ORDER BY rowid`)
      .all(agentId, ...(sessionId === undefined ? [] : [sessionId])) as WaitingTableRow[];
    return rows.map(toWaiting);
  }

  /** One message, also when it went or was taken back. */
  waitingMessage(agentId: string, id: string): WaitingRow | null {
    const row = this.db.prepare(`SELECT * FROM waiting_messages WHERE agent_id = ? AND id = ?`).get(agentId, id) as WaitingTableRow | undefined;
    return row ? toWaiting(row) : null;
  }

  addWaitingMessage(row: WaitingRow): void {
    this.db
      .prepare(`INSERT INTO waiting_messages (agent_id, id, session_id, text, files, choices, state, claimed_seq, problem, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(row.agentId, row.id, row.sessionId, row.text, JSON.stringify(row.files), JSON.stringify(row.choices), row.state, row.claimedSeq, row.problem, row.at);
  }

  changeWaitingMessage(agentId: string, id: string, change: Partial<Pick<WaitingRow, "state" | "claimedSeq" | "problem" | "choices">>): void {
    const row = this.waitingMessage(agentId, id);
    if (!row) return;
    const next = { ...row, ...change };
    this.db
      .prepare(`UPDATE waiting_messages SET state = ?, claimed_seq = ?, problem = ?, choices = ? WHERE agent_id = ? AND id = ?`)
      .run(next.state, next.claimedSeq, next.problem, JSON.stringify(next.choices), agentId, id);
  }

  /** A message went, or the person took it back. Only its id stays, and a choice that still has to be made. */
  endWaitingMessage(agentId: string, id: string, state: "sent" | "removed", owed: WaitingRow["choices"] = []): void {
    this.db
      .prepare(`UPDATE waiting_messages SET state = ?, text = '', files = '[]', choices = ?, problem = NULL, claimed_seq = NULL WHERE agent_id = ? AND id = ?`)
      .run(state, JSON.stringify(owed), agentId, id);
  }

  /** Choices that the person made for a message that went into work that was going on. */
  choicesOwed(agentId: string, sessionId: string): WaitingRow["choices"] {
    const rows = this.db
      .prepare(`SELECT choices FROM waiting_messages WHERE agent_id = ? AND session_id = ? AND state = 'sent' AND choices <> '[]' ORDER BY rowid`)
      .all(agentId, sessionId) as { choices: string }[];
    return rows.flatMap((row) => JSON.parse(row.choices) as WaitingRow["choices"]);
  }

  clearChoicesOwed(agentId: string, sessionId: string): void {
    this.db.prepare(`UPDATE waiting_messages SET choices = '[]' WHERE agent_id = ? AND session_id = ? AND state = 'sent'`).run(agentId, sessionId);
  }

  threadsWithWaitingMessages(): { agentId: string; sessionId: string }[] {
    return this.db.prepare(`SELECT DISTINCT agent_id AS agentId, session_id AS sessionId FROM waiting_messages WHERE state IN ('waiting', 'sending')`).all() as { agentId: string; sessionId: string }[];
  }

  filesOfWaitingMessages(): string[] {
    const rows = this.db.prepare(`SELECT files FROM waiting_messages WHERE state IN ('waiting', 'sending') AND files <> '[]'`).all() as { files: string }[];
    return rows.flatMap((row) => (JSON.parse(row.files) as WaitingRow["files"]).map((file) => file.id));
  }

  deleteWaitingMessages(agentId: string, sessionId?: string): void {
    if (sessionId === undefined) this.db.prepare(`DELETE FROM waiting_messages WHERE agent_id = ?`).run(agentId);
    else this.db.prepare(`DELETE FROM waiting_messages WHERE agent_id = ? AND session_id = ?`).run(agentId, sessionId);
  }

  /** Forget the messages from before a moment that went or were taken back. */
  forgetWaitingMessages(before: number): void {
    this.db.prepare(`DELETE FROM waiting_messages WHERE state IN ('sent', 'removed') AND created_at < ?`).run(before);
  }

  /** What was written to the agent in a conversation after an event, as it was sent. */
  personWordsAfter(agentId: string, sessionId: string, seq: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT json_extract(payload, '$.text') AS text FROM events INDEXED BY events_session_type
          WHERE agent_id = ? AND session_id = ? AND type = 'message.delta' AND seq > ? AND json_extract(payload, '$.role') = 'user'`,
      )
      .all(agentId, sessionId, seq) as { text: string }[];
    return rows.map((row) => row.text);
  }

  // ---- threads: the person's requests in each conversation, and the marks of whether it is settled ----

  /** A person wrote here but no request was recorded. Exclude deleted sessions and old history. */
  unrecordedThreads(agentId: string): { sessionId: string; personAt: number }[] {
    return this.db.prepare(`SELECT m.session_id AS sessionId, m.person_at AS personAt
      FROM thread_marks m JOIN sessions s ON s.agent_id = m.agent_id AND s.id = m.session_id
      WHERE m.agent_id = ? AND m.person_at > m.handled_at
        AND NOT EXISTS (SELECT 1 FROM thread_requests r WHERE r.agent_id = m.agent_id AND r.session_id = m.session_id)
      ORDER BY m.person_at DESC`).all(agentId) as { sessionId: string; personAt: number }[];
  }

  requestReview(agentId: string, requestId: string): string | undefined {
    const row = this.db.prepare("SELECT outcome FROM request_reviews WHERE agent_id = ? AND request_id = ?")
      .get(agentId, requestId) as { outcome: string } | undefined;
    return row?.outcome;
  }

  setRequestReview(agentId: string, requestId: string, outcome: string | null): void {
    if (outcome === null) {
      this.db.prepare("DELETE FROM request_reviews WHERE agent_id = ? AND request_id = ?").run(agentId, requestId);
    } else {
      this.db.prepare(`INSERT INTO request_reviews (agent_id, request_id, outcome) VALUES (?, ?, ?)
        ON CONFLICT(agent_id, request_id) DO UPDATE SET outcome = excluded.outcome`).run(agentId, requestId, outcome);
    }
  }

  /** The requests of one conversation, oldest first, or of every conversation of the agent when no conversation is named. */
  threadRequests(agentId: string, sessionId?: string): ThreadRequest[] {
    const rows = (
      sessionId === undefined
        ? this.db.prepare(`SELECT * FROM thread_requests WHERE agent_id = ? ORDER BY created_at, rowid`).all(agentId)
        : this.db.prepare(`SELECT * FROM thread_requests WHERE agent_id = ? AND session_id = ? ORDER BY created_at, rowid`).all(agentId, sessionId)
    ) as ThreadRequestRow[];
    return rows.map(toThreadRequest);
  }

  threadRequest(agentId: string, id: string): ThreadRequest | null {
    const row = this.db.prepare(`SELECT * FROM thread_requests WHERE agent_id = ? AND id = ?`).get(agentId, id) as ThreadRequestRow | undefined;
    return row ? toThreadRequest(row) : null;
  }

  insertThreadRequest(request: ThreadRequest): void {
    this.db
      .prepare(
        `INSERT INTO thread_requests (agent_id, id, session_id, words, code, state, result, pull_requests, created_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        request.agentId,
        request.id,
        request.sessionId,
        request.words,
        request.code ? 1 : 0,
        request.state,
        request.result,
        JSON.stringify(request.pullRequests),
        request.createdAt,
        request.endedAt,
      );
  }

  updateThreadRequest(request: ThreadRequest): void {
    this.db
      .prepare(
        `UPDATE thread_requests SET words = ?, code = ?, state = ?, result = ?, pull_requests = ?, ended_at = ? WHERE agent_id = ? AND id = ?`,
      )
      .run(
        request.words,
        request.code ? 1 : 0,
        request.state,
        request.result,
        JSON.stringify(request.pullRequests),
        request.endedAt,
        request.agentId,
        request.id,
      );
  }

  /** The marks of one conversation; zeros when none were written yet. */
  threadMarks(agentId: string, sessionId: string): ThreadMarks {
    // One query: the marks, and the moment the person settled the thread by hand, which has a table of its own.
    const row = this.db
      .prepare(
        `SELECT m.person_at, m.handled_at, m.nudges, m.before_threads, m.from_agent, m.from_session, m.reported, s.settled_at
         FROM (SELECT ? AS agent_id, ? AS session_id) k
         LEFT JOIN thread_marks m ON m.agent_id = k.agent_id AND m.session_id = k.session_id
         LEFT JOIN thread_settles s ON s.agent_id = k.agent_id AND s.session_id = k.session_id`,
      )
      .get(agentId, sessionId) as MarksRow | undefined;
    return toMarks(row);
  }

  /** The marks of every conversation of an agent that has any, in one read, for a list of all its threads. */
  allThreadMarks(agentId: string): Map<string, ThreadMarks> {
    const rows = this.db
      .prepare(
        `SELECT s.id, m.person_at, m.handled_at, m.nudges, m.before_threads, m.from_agent, m.from_session, m.reported, t.settled_at
         FROM sessions s
         LEFT JOIN thread_marks m ON m.agent_id = s.agent_id AND m.session_id = s.id
         LEFT JOIN thread_settles t ON t.agent_id = s.agent_id AND t.session_id = s.id
         WHERE s.agent_id = ?`,
      )
      .all(agentId) as (MarksRow & { id: string })[];
    return new Map(rows.map((row) => [row.id, toMarks(row)]));
  }

  setThreadMarks(agentId: string, sessionId: string, marks: Partial<ThreadMarks>): void {
    const next = { ...this.threadMarks(agentId, sessionId), ...marks };
    this.db
      .prepare(
        `INSERT INTO thread_marks (agent_id, session_id, person_at, handled_at, nudges, before_threads, from_agent, from_session, reported) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(agent_id, session_id) DO UPDATE SET person_at = excluded.person_at, handled_at = excluded.handled_at, nudges = excluded.nudges,
           before_threads = excluded.before_threads, from_agent = excluded.from_agent, from_session = excluded.from_session, reported = excluded.reported`,
      )
      .run(agentId, sessionId, next.personAt, next.handledAt, next.nudges, next.beforeThreads ? 1 : 0, next.from?.agentId ?? null, next.from?.sessionId ?? null, next.reported ? 1 : 0);
    if (marks.personSettledAt === undefined) return;
    if (next.personSettledAt > 0) {
      this.db
        .prepare(`INSERT INTO thread_settles (agent_id, session_id, settled_at) VALUES (?, ?, ?) ON CONFLICT(agent_id, session_id) DO UPDATE SET settled_at = excluded.settled_at`)
        .run(agentId, sessionId, next.personSettledAt);
    } else {
      this.db.prepare(`DELETE FROM thread_settles WHERE agent_id = ? AND session_id = ?`).run(agentId, sessionId);
    }
  }

  /** Every thread of these agents that another agent handed over with hand_to_agent, with its marks. */
  handedThreads(agentIds: readonly string[]): { agentId: string; sessionId: string; reported: boolean }[] {
    if (agentIds.length === 0) return [];
    return (
      this.db
        .prepare(`SELECT agent_id, session_id, reported FROM thread_marks WHERE from_agent IS NOT NULL AND agent_id IN (${agentIds.map(() => "?").join(", ")})`)
        .all(...agentIds) as { agent_id: string; session_id: string; reported: number }[]
    ).map((row) => ({ agentId: row.agent_id, sessionId: row.session_id, reported: row.reported === 1 }));
  }

  /** The threads that opened when this agent handed work over, oldest first, each with the thread that gave it. */
  threadsHandedBy(agentId: string): { fromSession: string; agentId: string; sessionId: string }[] {
    return (
      this.db
        .prepare(
          `SELECT m.from_session, m.agent_id, m.session_id FROM thread_marks m JOIN sessions s ON s.agent_id = m.agent_id AND s.id = m.session_id
           WHERE m.from_agent = ? AND m.from_session IS NOT NULL ORDER BY s.created_at`,
        )
        .all(agentId) as { from_session: string; agent_id: string; session_id: string }[]
    ).map((row) => ({ fromSession: row.from_session, agentId: row.agent_id, sessionId: row.session_id }));
  }

  /**
   * Shorten the long texts in the tool calls of up to `limit` conversations last used before `cutoff`, which were not
   * shortened since that use (owner, 6 December 2026). Messages are not touched. Each conversation is one change, and
   * only its events after the ones shortened before are read. Answers what it did, in characters saved.
   */
  trimToolOutput(cutoff: number, limit: number): { sessions: number; events: number; savedChars: number } {
    const due = this.db
      .prepare(
        `SELECT session_activity.agent_id AS agentId, session_activity.session_id AS sessionId, session_activity.last_active_at AS lastActiveAt,
                session_trims.through_seq AS throughSeq
           FROM session_activity
           LEFT JOIN session_trims ON session_trims.agent_id = session_activity.agent_id AND session_trims.session_id = session_activity.session_id
          WHERE session_activity.last_active_at < ?
            AND (session_trims.last_active_at IS NULL OR session_trims.last_active_at < session_activity.last_active_at)
          LIMIT ?`,
      )
      .all(cutoff, limit) as { agentId: string; sessionId: string; lastActiveAt: number; throughSeq: number | null }[];
    let events = 0;
    let savedChars = 0;
    for (const { agentId, sessionId, lastActiveAt, throughSeq } of due) {
      this.db.transaction(() => {
        const rows = this.db
          .prepare(
            `SELECT seq, payload FROM events INDEXED BY events_session
              WHERE agent_id = ? AND session_id = ? AND seq > ? AND type IN ('tool.call', 'tool.update') AND length(payload) > ?`,
          )
          .all(agentId, sessionId, throughSeq ?? -1, KEEP_CHARS * 2) as { seq: number; payload: string }[];
        const update = this.db.prepare(`UPDATE events SET payload = ? WHERE agent_id = ? AND seq = ?`);
        for (const row of rows) {
          const event = JSON.parse(row.payload) as Record<string, unknown>;
          const shortened = { ...event, ...("input" in event && { input: shortenValue(event.input) }), ...("output" in event && { output: shortenValue(event.output) }) };
          const payload = JSON.stringify(shortened);
          if (payload.length >= row.payload.length) continue;
          update.run(payload, agentId, row.seq);
          events += 1;
          savedChars += row.payload.length - payload.length;
        }
        const last = this.db
          .prepare(`SELECT MAX(seq) AS seq FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ?`)
          .get(agentId, sessionId) as { seq: number | null };
        this.db
          .prepare(
            `INSERT INTO session_trims (agent_id, session_id, through_seq, last_active_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (agent_id, session_id) DO UPDATE SET through_seq = excluded.through_seq, last_active_at = excluded.last_active_at`,
          )
          .run(agentId, sessionId, last.seq ?? throughSeq ?? -1, lastActiveAt);
      });
    }
    return { sessions: due.length, events, savedChars };
  }

  /** Mark a conversation as belonging to the agent's current run, once it has been picked up again. */
  /** Give a thread another conversation of the agent's program. Only for a thread in which nobody wrote yet. */
  setSessionHarnessId(agentId: string, id: string, harnessSessionId: string): void {
    this.db
      .prepare(`UPDATE sessions SET harness_session_id = ? WHERE agent_id = ? AND id = ?`)
      .run(harnessSessionId, agentId, id);
  }

  setSessionEpoch(agentId: string, id: string, epoch: number): void {
    this.db
      .prepare(`UPDATE sessions SET epoch = ? WHERE agent_id = ? AND id = ?`)
      .run(epoch, agentId, id);
  }

  /** Returns false when an event with this number is already stored. */
  insertEvent(agentId: string, stored: StoredEvent): boolean {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO events (agent_id, seq, session_id, ts, type, payload)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        agentId,
        stored.seq,
        stored.sessionId,
        stored.ts,
        stored.event.type,
        JSON.stringify(stored.event),
      );
    // A message or a finished reply marks the conversation as used then. Other events, such as a harness reporting
    // its options when the agent restarts, do not, so a conversation nobody used does not seem used.
    if (result.changes > 0 && stored.sessionId !== null && LAST_ACTIVE_TYPES.has(stored.event.type)) {
      this.db
        .prepare(
          `INSERT INTO session_activity (agent_id, session_id, last_active_at) VALUES (?, ?, ?)
           ON CONFLICT (agent_id, session_id) DO UPDATE SET last_active_at = MAX(last_active_at, excluded.last_active_at)`,
        )
        .run(agentId, stored.sessionId, stored.ts);
    }
    return result.changes > 0;
  }

  /** The highest event number the agent has used, including those of deleted conversations. */
  maxSeq(agentId: string): number {
    const row = this.db
      .prepare(
        `SELECT MAX(COALESCE((SELECT MAX(seq) FROM events WHERE agent_id = ?), 0),
                    COALESCE((SELECT seq_floor FROM agents WHERE id = ?), 0)) AS seq`,
      )
      .get(agentId, agentId) as { seq: number | null };
    return row.seq ?? 0;
  }

  eventsAfter(
    agentId: string,
    after: number,
    limit: number,
    sessionId?: string,
  ): StoredEvent[] {
    const rows =
      sessionId === undefined
        ? this.db
            .prepare(
              `SELECT seq, session_id, ts, payload FROM events
               WHERE agent_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
            )
            .all(agentId, after, limit)
        : this.db
            .prepare(
              `SELECT seq, session_id, ts, payload FROM events INDEXED BY events_session
               WHERE agent_id = ? AND session_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
            )
            .all(agentId, sessionId, after, limit);
    return (rows as EventRow[]).map(toEvent);
  }

  /**
   * The latest part of one conversation that ends before event number `before`
   * (or at its end, when `before` is null): up to `turns` whole turns, fewer
   * when they hold more than `budget` events, but always at least one. A turn
   * is never cut, so what is returned starts with a message from the person and
   * says truthfully whether the agent is still working. `more` says whether
   * the conversation has anything earlier.
   */
  historyBefore(
    agentId: string,
    sessionId: string,
    before: number | null,
    turns: number,
    budget: number,
    reach: number | null = null,
  ): { events: StoredEvent[]; more: boolean } {
    const end = before ?? Number.MAX_SAFE_INTEGER;
    const starts = (
      this.db
        .prepare(
          `SELECT seq FROM events
           WHERE agent_id = ? AND session_id = ? AND seq < ? AND type = 'turn.start'
           ORDER BY seq DESC LIMIT ?`,
        )
        .all(agentId, sessionId, end, turns) as { seq: number }[]
    ).map((row) => row.seq);
    const count = this.db.prepare(
      `SELECT COUNT(*) AS n FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? AND seq >= ? AND seq < ?`,
    );
    // Go back one turn at a time for as long as the events still fit.
    let from = 0;
    let taken = 0;
    for (const start of reach === null ? starts : []) {
      const size = (count.get(agentId, sessionId, start, end) as { n: number }).n;
      if (taken > 0 && size > budget) break;
      from = start;
      taken += 1;
    }
    if (reach !== null) {
      // Everything from the turn that holds the wanted event, in one part, however long.
      from = (
        this.db
          .prepare(`SELECT COALESCE(MAX(seq), 0) AS seq FROM events WHERE agent_id = ? AND session_id = ? AND seq <= ? AND seq < ? AND type = 'turn.start'`)
          .get(agentId, sessionId, reach, end) as { seq: number }
      ).seq;
    }
    if (reach === null ? taken === starts.length && starts.length < turns : from === 0) {
      // The conversation has no earlier turn, so what came before its first one comes too.
      from = 0;
    } else {
      // The person's message is recorded just before the turn it starts.
      const earlier = this.db
        .prepare(
          `SELECT seq, type, payload FROM events INDEXED BY events_session
           WHERE agent_id = ? AND session_id = ? AND seq < ? ORDER BY seq DESC LIMIT 20`,
        )
        .all(agentId, sessionId, from) as { seq: number; type: string; payload: string }[];
      for (const row of earlier) {
        if (row.type !== "message.delta" || (JSON.parse(row.payload) as { role?: string }).role !== "user") break;
        from = row.seq;
      }
    }
    const rows = this.db
      .prepare(
        `SELECT seq, session_id, ts, payload FROM events INDEXED BY events_session
         WHERE agent_id = ? AND session_id = ? AND seq >= ? AND seq < ? ORDER BY seq`,
      )
      .all(agentId, sessionId, from, end) as EventRow[];
    const older = this.db
      .prepare(`SELECT 1 FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? AND seq < ? LIMIT 1`)
      .get(agentId, sessionId, from);
    return { events: rows.map(toEvent), more: older !== undefined };
  }

  /**
   * The next events of one conversation that the message tree reads, after `after` and before `before`, at most
   * `limit` of them. The updates of tool calls, which are the largest, are left in the database.
   */
  messageEvents(agentId: string, sessionId: string, after: number, before: number, limit: number): StoredEvent[] {
    const rows = this.db
      .prepare(
        `SELECT seq, session_id, ts, payload FROM events INDEXED BY events_session
         WHERE agent_id = ? AND session_id = ? AND seq > ? AND seq < ?
           AND type IN ('message.delta', 'turn.start', 'turn.end', 'thought.delta', 'tool.call', 'plan.update', 'permission.request', 'error',
                        'question.asked', 'file.given', 'item.changed')
         ORDER BY seq LIMIT ?`,
      )
      .all(agentId, sessionId, after, before, limit) as EventRow[];
    return rows.map(toEvent);
  }

  /** What was told of one step after its call, in order. A step ends with its turn, so later turns are not read. */
  stepUpdates(agentId: string, sessionId: string, seq: number, id: string): StoredEvent[] {
    const { end } = this.db
      .prepare(`SELECT MIN(seq) AS end FROM events INDEXED BY events_session_type WHERE agent_id = ? AND session_id = ? AND type = 'turn.end' AND seq > ?`)
      .get(agentId, sessionId, seq) as { end: number | null };
    const rows = this.db
      .prepare(
        `SELECT seq, session_id, ts, payload FROM events INDEXED BY events_session_type
         WHERE agent_id = ? AND session_id = ? AND type = 'tool.update' AND seq > ? AND seq < ? AND json_extract(payload, '$.id') = ?
         ORDER BY seq`,
      )
      .all(agentId, sessionId, seq, end ?? Number.MAX_SAFE_INTEGER, id) as EventRow[];
    return rows.map(toEvent);
  }

  /** The next texts of one conversation's messages after `after`, at most `limit` of them, for a search. */
  saidEvents(agentId: string, sessionId: string, after: number, limit: number): StoredEvent[] {
    const rows = this.db
      .prepare(
        `SELECT seq, session_id, ts, payload FROM events INDEXED BY events_session_type
         WHERE agent_id = ? AND session_id = ? AND type = 'message.delta' AND seq > ? ORDER BY seq LIMIT ?`,
      )
      .all(agentId, sessionId, after, limit) as EventRow[];
    return rows.map(toEvent);
  }

  /** The number of the newest text of a conversation's messages, or 0. */
  newestMessage(agentId: string, sessionId: string): number {
    const row = this.db
      .prepare(`SELECT MAX(seq) AS seq FROM events INDEXED BY events_session_type WHERE agent_id = ? AND session_id = ? AND type = 'message.delta'`)
      .get(agentId, sessionId) as { seq: number | null };
    return row.seq ?? 0;
  }

  /** Sessions whose latest turn started but never ended. */
  openTurns(agentId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT session_id,
                MAX(CASE WHEN type = 'turn.start' THEN seq ELSE 0 END) AS started,
                MAX(CASE WHEN type = 'turn.end' THEN seq ELSE 0 END) AS ended
         FROM events
         WHERE agent_id = ? AND session_id IS NOT NULL AND type IN ('turn.start', 'turn.end')
         GROUP BY session_id
         HAVING started > ended`,
      )
      .all(agentId) as { session_id: string }[];
    return rows.map((row) => row.session_id);
  }

  /**
   * The events of one conversation that say what it made and used, for its overview: tool calls and their updates,
   * items changed, files given and the person's messages. A tool's input and answer can be long, such as a whole file
   * written or read, so they are kept only for the calls `keepWhole` picks by the name each call ended with. With
   * `after`, only the events after that number, and `nameOf` gives the name of a call that began before them.
   */
  overviewEvents(
    agentId: string,
    sessionId: string,
    keepWhole: (name: string) => boolean,
    after: { seq: number; nameOf: (callId: string) => string | undefined } = { seq: -1, nameOf: () => undefined },
  ): StoredEvent[] {
    const rows = this.db
      .prepare(
        `SELECT seq, session_id, ts, type,
                CASE WHEN type IN ('tool.call', 'tool.update') THEN json_remove(payload, '$.output', '$.input') ELSE payload END AS payload
         FROM events INDEXED BY events_session
         WHERE agent_id = ? AND session_id = ? AND seq > ?
           AND (type IN ('tool.call', 'tool.update', 'item.changed', 'file.given')
                OR (type = 'message.delta' AND json_extract(payload, '$.role') = 'user'))
         ORDER BY seq`,
      )
      .all(agentId, sessionId, after.seq) as (EventRow & { type: string })[];
    const names = new Map<string, string>();
    const callOf = new Map<number, string>();
    for (const row of rows) {
      if (row.type !== "tool.call" && row.type !== "tool.update") continue;
      const event = JSON.parse(row.payload) as { id: string; name?: string };
      if (event.name !== undefined) names.set(event.id, event.name);
      callOf.set(row.seq, event.id);
    }
    const read = this.db.prepare(`SELECT payload FROM events WHERE agent_id = ? AND seq = ?`);
    return rows.map((row) => {
      const id = callOf.get(row.seq);
      const whole = id !== undefined && keepWhole(names.get(id) ?? after.nameOf(id) ?? "");
      return toEvent(whole ? { ...row, payload: (read.get(agentId, row.seq) as { payload: string }).payload } : row);
    });
  }

  /**
   * The numbers of a conversation's first and last event, null when it has none, and which shortening of its tool
   * output was the last. While the first and the shortening stay, no event of the conversation up to the last changed.
   */
  eventsMark(agentId: string, sessionId: string): { first: number | null; last: number | null; trimmedAt: number | null } {
    return this.db
      .prepare(
        `SELECT (SELECT MIN(seq) FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ?) AS first,
                (SELECT MAX(seq) FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ?) AS last,
                (SELECT last_active_at FROM session_trims WHERE agent_id = ? AND session_id = ?) AS trimmedAt`,
      )
      .get(agentId, sessionId, agentId, sessionId, agentId, sessionId) as { first: number | null; last: number | null; trimmedAt: number | null };
  }

  /** The most recent events of one type, newest first. */
  recentEventsOfType(agentId: string, type: AgentEvent["type"], limit: number): StoredEvent[] {
    return (
      this.db
        .prepare(
          // The index is named, because without statistics SQLite walks the agent's whole history by its key instead:
          // 10 ms at 200,000 events when nothing matches, against 0.01 ms through the index.
          `SELECT seq, session_id, ts, payload FROM events INDEXED BY events_type
           WHERE agent_id = ? AND type = ? ORDER BY seq DESC LIMIT ?`,
        )
        .all(agentId, type, limit) as EventRow[]
    ).map(toEvent);
  }

  /**
   * The tool calls of a part of a conversation whose text opens a pull request, each with all its events, oldest first.
   * `next` is where the next part begins, or null at the end. A part is small, so that a long history never holds up the
   * rest of Catervas.
   */
  openingCalls(agentId: string, sessionId: string, after: number, part = 1000): { events: StoredEvent[]; next: number | null } {
    const { last, n } = this.db
      .prepare(
        `SELECT MAX(seq) AS last, COUNT(*) AS n FROM
           (SELECT seq FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? AND seq > ? ORDER BY seq LIMIT ?)`,
      )
      .get(agentId, sessionId, after, part) as { last: number | null; n: number };
    if (last === null) return { events: [], next: null };
    const calls = this.db
      .prepare(
        `SELECT DISTINCT json_extract(payload, '$.id') AS id FROM events INDEXED BY events_session
          WHERE agent_id = ? AND session_id = ? AND seq > ? AND seq <= ? AND type IN ('tool.call', 'tool.update')
            AND (instr(payload, 'pr create') > 0 OR instr(payload, 'pr new') > 0 OR instr(payload, 'create_pull_request') > 0 OR instr(payload, '/pulls') > 0)`,
      )
      .all(agentId, sessionId, after, last) as { id: string }[];
    if (calls.length === 0) return { events: [], next: n < part ? null : last };
    // A call can begin before this part and end after it.
    const { first } = this.db
      .prepare(
        `SELECT MIN(seq) AS first FROM
           (SELECT seq FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? AND seq <= ? ORDER BY seq DESC LIMIT ?)`,
      )
      .get(agentId, sessionId, after, part) as { first: number | null };
    const { end } = this.db
      .prepare(
        `SELECT MAX(seq) AS end FROM
           (SELECT seq FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? AND seq > ? ORDER BY seq LIMIT ?)`,
      )
      .get(agentId, sessionId, last, part) as { end: number | null };
    const events = (
      this.db
        .prepare(
          `SELECT seq, session_id, ts, payload FROM events INDEXED BY events_session
            WHERE agent_id = ? AND session_id = ? AND seq >= ? AND seq <= ? AND type IN ('tool.call', 'tool.update')
              AND json_extract(payload, '$.id') IN (${calls.map(() => "?").join(", ")}) ORDER BY seq`,
        )
        .all(agentId, sessionId, first ?? after, end ?? last, ...calls.map((call) => call.id)) as EventRow[]
    ).map(toEvent);
    return { events, next: n < part ? null : last };
  }

  /**
   * Take a conversation's running total of what its model use cost, as its program just reported it, and answer the
   * part that is new since the last report. A total below the last one means the program started counting again, as
   * after a restart, so the whole total is new.
   */
  takeSessionCost(agentId: string, sessionId: string, total: number): number {
    const row = this.db.prepare(`SELECT total FROM session_costs WHERE agent_id = ? AND session_id = ?`).get(agentId, sessionId) as { total: number } | undefined;
    const before = row?.total ?? 0;
    this.db
      .prepare(`INSERT INTO session_costs (agent_id, session_id, total) VALUES (?, ?, ?) ON CONFLICT(agent_id, session_id) DO UPDATE SET total = excluded.total`)
      .run(agentId, sessionId, total);
    return total >= before ? total - before : total;
  }

  /** How long each of an agent's session records was when it was last read to its end, and where to read on. A record that was read in part only has the size -1. */
  usageFiles(agentId: string): Map<string, { size: number; readTo: number }> {
    const rows = this.db.prepare(`SELECT file, size, read_to FROM usage_files WHERE agent_id = ?`).all(agentId) as { file: string; size: number; read_to: number }[];
    return new Map(rows.map((row) => [row.file, { size: row.size, readTo: row.read_to }]));
  }

  /**
   * Add the requests of a part of a session record to the sums. A request counts one time for a thread, also when a
   * sub-agent's record repeats it. The last request of the part before was counted without its later lines, so its
   * numbers are taken out first, and this part holds it again.
   */
  addUsage(agentId: string, part: UsagePart): void {
    this.db.transaction(() => {
      const add = this.db.prepare(
        `INSERT INTO usage_days (agent_id, record_id, sub_agent_id, day, model, kind, requests, input, cache_write, cache_read, output) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(agent_id, record_id, sub_agent_id, day, model, kind) DO UPDATE SET
           requests = requests + excluded.requests, input = input + excluded.input, cache_write = cache_write + excluded.cache_write,
           cache_read = cache_read + excluded.cache_read, output = output + excluded.output`,
      );
      const count = (rows: UsageRow[], sign: 1 | -1) => {
        for (const row of rows) {
          add.run(agentId, part.recordId, part.subAgentId, row.day, row.model, row.kind, sign * row.requests, sign * row.input, sign * row.cacheWrite, sign * row.cacheRead, sign * row.output);
        }
      };
      const before = this.db.prepare(`SELECT open_request, open_rows FROM usage_files WHERE agent_id = ? AND file = ?`).get(agentId, part.file) as
        | { open_request: string | null; open_rows: string | null }
        | undefined;
      if (before?.open_request && before.open_rows) {
        count(JSON.parse(before.open_rows) as UsageRow[], -1);
        this.db.prepare(`DELETE FROM usage_requests WHERE agent_id = ? AND record_id = ? AND request_id = ?`).run(agentId, part.recordId, before.open_request);
      }
      const know = this.db.prepare(`INSERT OR IGNORE INTO usage_requests (agent_id, record_id, request_id) VALUES (?, ?, ?)`);
      let open: UsageRow[] | null = null;
      for (const request of part.requests) {
        if (know.run(agentId, part.recordId, request.id).changes === 0) continue;
        count(request.rows, 1);
        if (request.id === part.open) open = request.rows;
      }
      this.db
        .prepare(
          `INSERT INTO usage_files (agent_id, file, record_id, read_to, size, open_request, open_rows, context) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(agent_id, file) DO UPDATE SET read_to = excluded.read_to, size = excluded.size, open_request = excluded.open_request,
             open_rows = excluded.open_rows, context = COALESCE(excluded.context, context)`,
        )
        .run(agentId, part.file, part.recordId, part.readTo, part.size, open ? part.open : null, open ? JSON.stringify(open) : null, part.context);
    });
  }

  setUsageSubAgent(agentId: string, recordId: string, subAgentId: string, name: string | null, model: string | null): void {
    this.db
      .prepare(
        `INSERT INTO usage_subagents (agent_id, record_id, sub_agent_id, name, model) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(agent_id, record_id, sub_agent_id) DO UPDATE SET name = excluded.name, model = excluded.model`,
      )
      .run(agentId, recordId, subAgentId, name, model);
  }

  usageSubAgents(agentId: string, recordId: string): Map<string, { name: string | null; model: string | null }> {
    const rows = this.db.prepare(`SELECT sub_agent_id, name, model FROM usage_subagents WHERE agent_id = ? AND record_id = ?`).all(agentId, recordId) as {
      sub_agent_id: string;
      name: string | null;
      model: string | null;
    }[];
    return new Map(rows.map((row) => [row.sub_agent_id, { name: row.name, model: row.model }]));
  }

  /** An agent's sums from a day on, by thread, sub-agent, model and kind of work. */
  usageSums(agentId: string, from: string, recordId?: string): UsageSum[] {
    return this.db
      .prepare(
        `SELECT record_id AS recordId, sub_agent_id AS subAgentId, model, kind, SUM(requests) AS requests, SUM(input) AS input,
           SUM(cache_write) AS cacheWrite, SUM(cache_read) AS cacheRead, SUM(output) AS output
         FROM usage_days WHERE agent_id = ? AND day >= ?${recordId === undefined ? "" : " AND record_id = ?"} GROUP BY record_id, sub_agent_id, model, kind`,
      )
      .all(...[agentId, from, ...(recordId === undefined ? [] : [recordId])]) as UsageSum[];
  }

  /** The first day with counted tokens of an agent. */
  usageSince(agentId: string): string | null {
    return (this.db.prepare(`SELECT MIN(day) AS day FROM usage_days WHERE agent_id = ?`).get(agentId) as { day: string | null }).day;
  }

  /** How many tokens the last request of a thread sent, which is its context now. */
  usageContext(agentId: string, recordId: string): number | null {
    const row = this.db.prepare(`SELECT MAX(context) AS context FROM usage_files WHERE agent_id = ? AND record_id = ?`).get(agentId, recordId) as { context: number | null };
    return row.context;
  }

  /** Add what a reply cost at API prices to its day. */
  addUsageCost(agentId: string, day: string, usd: number): void {
    this.db.prepare(`INSERT INTO usage_costs (agent_id, day, usd) VALUES (?, ?, ?) ON CONFLICT(agent_id, day) DO UPDATE SET usd = usd + excluded.usd`).run(agentId, day, usd);
  }

  /** What an agent cost at API prices from a day on, and the first day that Catervas noted. */
  usageCost(agentId: string, from: string): { usd: number; since: string | null } {
    const row = this.db
      .prepare(`SELECT COALESCE(SUM(CASE WHEN day >= ? THEN usd ELSE 0 END), 0) AS usd, MIN(day) AS since FROM usage_costs WHERE agent_id = ?`)
      .get(from, agentId) as { usd: number; since: string | null };
    return row;
  }

  teamConversation(agentId: string, peerId: string): string | null {
    const row = this.db
      .prepare(`SELECT session_id FROM team_conversations WHERE agent_id = ? AND peer_id = ?`)
      .get(agentId, peerId) as { session_id: string } | undefined;
    return row?.session_id ?? null;
  }

  /** Whether the agent program is known to have made a title of its own for a conversation. */
  hasOwnTitle(agentId: string, sessionId: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 FROM events INDEXED BY events_session_type WHERE agent_id = ? AND session_id = ? AND type = 'title.update' AND json_extract(payload, '$.own') = 1 LIMIT 1`)
      .get(agentId, sessionId);
    return row !== undefined;
  }

  /** How the newest reply in a conversation ended, or null when none ended yet. */
  lastTurnEnd(agentId: string, sessionId: string): StoredEvent | null {
    const row = this.db
      .prepare(`SELECT seq, session_id, ts, payload FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? AND type = 'turn.end' ORDER BY seq DESC LIMIT 1`)
      .get(agentId, sessionId) as EventRow | undefined;
    return row ? toEvent(row) : null;
  }

  /** The number of the last reply started in a conversation, or 0 when none was. */
  lastTurnStart(agentId: string, sessionId: string): number {
    const row = this.db
      .prepare(`SELECT seq FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? AND type = 'turn.start' ORDER BY seq DESC LIMIT 1`)
      .get(agentId, sessionId) as { seq: number } | undefined;
    return row?.seq ?? 0;
  }

  /** Whether the agent used a tool in the last reply started in a conversation, which is a sign that it worked. */
  usedToolInLastTurn(agentId: string, sessionId: string): boolean {
    return (
      this.db
        .prepare(`SELECT 1 FROM events INDEXED BY events_session WHERE agent_id = ? AND session_id = ? AND type = 'tool.call' AND seq > ? LIMIT 1`)
        .get(agentId, sessionId, this.lastTurnStart(agentId, sessionId)) !== undefined
    );
  }

  setTeamConversation(agentId: string, peerId: string, sessionId: string): void {
    this.db
      .prepare(
        `INSERT INTO team_conversations (agent_id, peer_id, session_id) VALUES (?, ?, ?)
         ON CONFLICT(agent_id, peer_id) DO UPDATE SET session_id = excluded.session_id`,
      )
      .run(agentId, peerId, sessionId);
  }

  /** Forget a conversation that can no longer be written in. */
  dropTeamConversation(agentId: string, sessionId: string): void {
    this.db.prepare(`DELETE FROM team_conversations WHERE agent_id = ? AND session_id = ?`).run(agentId, sessionId);
  }

  /** The conversations of an agent that the team's messages are delivered into. */
  teamConversations(agentId: string): Set<string> {
    const rows = this.db.prepare(`SELECT session_id FROM team_conversations WHERE agent_id = ?`).all(agentId) as { session_id: string }[];
    return new Set(rows.map((row) => row.session_id));
  }

  /** Whether the agent ever finished a reply, which it can do only when it has a model, wherever its sign-in is. */
  hasFinishedReply(agentId: string): boolean {
    return (
      this.db
        .prepare(`SELECT 1 FROM events INDEXED BY events_type WHERE agent_id = ? AND type = 'turn.end' AND json_extract(payload, '$.reason') = 'done' LIMIT 1`)
        .get(agentId) !== undefined
    );
  }

  /**
   * Whether the person wrote in a conversation after the event with this number, which closes the cards of questions
   * asked before. A message that keeps them open, such as the answers from another card, does not count.
   */
  userMessageAfter(agentId: string, sessionId: string, seq: number): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM events INDEXED BY events_session_type
            WHERE agent_id = ? AND session_id = ? AND type = 'message.delta' AND seq > ? AND json_extract(payload, '$.role') = 'user'
              AND json_extract(payload, '$.keepsQuestions') IS NULL LIMIT 1`,
        )
        .get(agentId, sessionId, seq) !== undefined
    );
  }

  /** The newest message written to the agent in a conversation, as it was sent, or null when none was (Context center). */
  lastUserMessage(agentId: string, sessionId: string): string | null {
    const row = this.db
      .prepare(
        `SELECT payload FROM events INDEXED BY events_session_type
          WHERE agent_id = ? AND session_id = ? AND type = 'message.delta' AND json_extract(payload, '$.role') = 'user'
         ORDER BY seq DESC LIMIT 1`,
      )
      .get(agentId, sessionId) as { payload: string } | undefined;
    if (!row) return null;
    const text = (JSON.parse(row.payload) as { text?: unknown }).text;
    return typeof text === "string" ? text : null;
  }

  /**
   * Whether anything has yet been said to the agent in a conversation. A command to its program, such as /model, does
   * not count, because it carries none of the notes that Catervas adds to the first message.
   */
  hasUserMessage(agentId: string, sessionId: string): boolean {
    const said = (slash: "LIKE" | "NOT LIKE", limit: string) =>
      this.db
        .prepare(
          `SELECT json_extract(payload, '$.text') AS text FROM events INDEXED BY events_session_type
            WHERE agent_id = ? AND session_id = ? AND type = 'message.delta' AND json_extract(payload, '$.role') = 'user'
              AND ltrim(json_extract(payload, '$.text')) ${slash} '/%' ${limit}`,
        )
        .all(agentId, sessionId) as { text: string }[];
    // Nearly every conversation has a message that starts with no slash, so the few that do are read only without one.
    return said("NOT LIKE", "LIMIT 1").length > 0 || said("LIKE", "").some((each) => !isCommandText(each.text));
  }

  /** Whether a message that the person wrote reached the agent, in any thread that is still kept. */
  hasHeardPerson(agentId: string): boolean {
    const threads = this.db.prepare(`SELECT session_id AS id FROM thread_marks WHERE agent_id = ? AND person_at > 0 ORDER BY person_at`).all(agentId) as { id: string }[];
    return threads.some(({ id }) => this.hasUserMessage(agentId, id));
  }

  /** The commands that the agent's program last listed, or none when it never listed any. */
  lastCommands(agentId: string): SlashCommand[] {
    const event = this.recentEventsOfType(agentId, "commands.update", 1)[0]?.event;
    return event?.type === "commands.update" ? event.commands : [];
  }

  /** Whether anything was sent in a conversation as a message, a command to the agent's program included. */
  hasAnyUserMessage(agentId: string, sessionId: string): boolean {
    const found = this.db
      .prepare(
        `SELECT 1 FROM events INDEXED BY events_session_type
          WHERE agent_id = ? AND session_id = ? AND type = 'message.delta' AND json_extract(payload, '$.role') = 'user' LIMIT 1`,
      )
      .get(agentId, sessionId);
    return found !== undefined;
  }

  /** Who owns an agent, or `undefined` when there is none by that id. */
  ownerOfAgent(agentId: string): string | undefined {
    return (this.db.prepare(`SELECT owner_id FROM agents WHERE id = ?`).get(agentId) as { owner_id: string } | undefined)?.owner_id;
  }

  // ---- team messages the agent accepted ----------------------------------

  /** Of these team messages, the ones the agent has already accepted, each with the conversation it went into. */
  acceptedTeamMessages(agentId: string, messageIds: number[]): Map<number, string> {
    const found = new Map<number, string>();
    const read = this.db.prepare(`SELECT session_id FROM team_accepted WHERE agent_id = ? AND message_id = ?`);
    for (const id of messageIds) {
      const row = read.get(agentId, id) as { session_id: string } | undefined;
      if (row) found.set(id, row.session_id);
    }
    return found;
  }

  /** Note that the agent accepted these team messages into a conversation. Only the newest few hundred are kept. */
  acceptTeamMessages(agentId: string, messageIds: number[], sessionId: string, at: number, keep = 500): void {
    const insert = this.db.prepare(`INSERT OR IGNORE INTO team_accepted (agent_id, message_id, session_id, at) VALUES (?, ?, ?, ?)`);
    for (const id of messageIds) insert.run(agentId, id, sessionId, at);
    this.db
      .prepare(
        `DELETE FROM team_accepted WHERE agent_id = ? AND message_id NOT IN (
           SELECT message_id FROM team_accepted WHERE agent_id = ? ORDER BY message_id DESC LIMIT ?
         )`,
      )
      .run(agentId, agentId, keep);
  }
}

/** The marks Catervas keeps for each thread. Times are in milliseconds; zero when it never happened. */
export interface ThreadMarks {
  /** When the person last sent a message in the thread. */
  personAt: number;
  /** When the agent last answered the person's message with a request tool or with no_new_request. */
  handledAt: number;
  /** The "Continue" messages Catervas sent in a row without progress. */
  nudges: number;
  /** The conversation was there before threads: with no request and no new message of the person, it counts as settled. */
  beforeThreads: boolean;
  /** The thread of another agent that handed this thread over with hand_to_agent, or null. */
  from: { agentId: string; sessionId: string } | null;
  /** Catervas already told that thread the result of this one. */
  reported: boolean;
  /** When the person settled the thread by hand from Waiting on you, or zero. Their next message sets it to zero again. */
  personSettledAt: number;
}

interface MarksRow {
  person_at: number | null;
  handled_at: number | null;
  nudges: number | null;
  before_threads: number | null;
  from_agent: string | null;
  from_session: string | null;
  reported: number | null;
  settled_at: number | null;
}

function toMarks(row: MarksRow | undefined): ThreadMarks {
  return {
    personAt: row?.person_at ?? 0,
    handledAt: row?.handled_at ?? 0,
    nudges: row?.nudges ?? 0,
    beforeThreads: row?.before_threads === 1,
    from: row?.from_agent && row.from_session ? { agentId: row.from_agent, sessionId: row.from_session } : null,
    reported: row?.reported === 1,
    personSettledAt: row?.settled_at ?? 0,
  };
}

interface ThreadRequestRow {
  agent_id: string;
  id: string;
  session_id: string;
  words: string;
  code: number;
  state: string;
  result: string | null;
  pull_requests: string;
  created_at: number;
  ended_at: number | null;
}

function toThreadRequest(row: ThreadRequestRow): ThreadRequest {
  let pullRequests: LinkedPullRequest[] = [];
  try {
    const parsed = JSON.parse(row.pull_requests) as unknown;
    if (Array.isArray(parsed)) pullRequests = parsed as LinkedPullRequest[];
  } catch {
    // A damaged list reads as none, so that the request still shows.
  }
  const state: RequestState = row.state === "merge" || row.state === "settled" || row.state === "closed" ? row.state : "open";
  return {
    id: row.id,
    agentId: row.agent_id,
    sessionId: row.session_id,
    words: row.words,
    code: row.code === 1,
    state,
    result: row.result,
    pullRequests,
    createdAt: row.created_at,
    endedAt: row.ended_at,
  };
}
