import fs from "node:fs";
import path from "node:path";
import type { WaitingItem } from "@catervas/core";

/**
 * What a conversation is still waiting on after the agent's reply ended: a
 * command it left running in the background, a watch on a condition, a
 * wake-up it set for itself, or a helper agent it started. The harness takes
 * up the conversation again by itself when one of them ends, so while any is
 * left the agent is still at work there, though no reply is being written.
 *
 * Claude Code names each one in the result of the tool that started it. It
 * does not say over ACP version 1 when one ends: it only starts a turn of its
 * own. The end is read from Claude Code's record of the conversation, where it
 * writes a notice with the task's id and how it ended before that turn.
 */

/** How long after its time a wake-up that never led to a turn is still counted. */
const WAKEUP_GRACE_MS = 2 * 60_000;

/** The most of a record read at one look; a longer stretch is read in pieces of this size. */
const READ_PIECE_BYTES = 4 * 1024 * 1024;

/** `unfinished` names the subagents that ended now without finishing. Undefined when none ended, or nobody knows how. */
export type WaitingEmit = (sessionId: string, items: WaitingItem[], unfinished?: string[]) => void;

interface SessionWaits {
  items: Map<string, WaitingItem>;
  /** A turn the harness started by itself, outside any message from Catervas, is under way. */
  ownTurn: boolean;
  timer: NodeJS.Timeout | null;
  /** Ends a turn of its own of a program that never says when such a turn is over. */
  quiet: NodeJS.Timeout | null;
  /**
   * Commands that possibly still run although the conversation does not wait on them, and since when: one that a
   * subagent started, or one from before the person stopped the reply. They end when the conversation is closed.
   */
  left: Map<string, number>;
}

/** After this long, a command whose end was never told does not keep its conversation open any more. */
export const LEFT_MS = 6 * 60 * 60_000;

export class WaitingTracker {
  private readonly sessions = new Map<string, SessionWaits>();
  /** Where each conversation's record was found. */
  private readonly records = new Map<string, string | null>();
  /**
   * How far each record has been read for notices, in bytes. Each look reads everything written since the last
   * one, so that a notice is never missed however much the harness writes after it before its turn ends.
   */
  private readonly readUpTo = new Map<string, number>();

  constructor(
    private readonly emit: WaitingEmit,
    /** The folder holding Claude Code's records of conversations, one folder per project; null when unknown. */
    private readonly recordsDir: string | null,
    private readonly now: () => number = Date.now,
  ) {}

  /** What the conversation waits on now. */
  list(sessionId: string): WaitingItem[] {
    const waits = this.sessions.get(sessionId);
    if (!waits) return [];
    const items = [...waits.items.values()];
    return waits.ownTurn ? [{ kind: "own-turn", id: "own-turn", until: null }, ...items] : items;
  }

  /**
   * A tool's result came, with the harness's own details of it. A tool that
   * left something running is noted; TaskStop and a stopped wake-up end one.
   */
  toolResult(sessionId: string, toolName: string | null, response: unknown, input: unknown): void {
    if (!response || typeof response !== "object") return;
    const result = response as Record<string, unknown>;
    const waits = this.get(sessionId);
    const before = this.key(sessionId);
    const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
    // The notice for anything started now is written after this point, so the record is read from here on.
    this.markRecord(sessionId);
    if (toolName === "ScheduleWakeup") {
      // A conversation has one wake-up at a time: a new one takes the place of the last.
      for (const [id, item] of waits.items) if (item.kind === "wakeup") waits.items.delete(id);
      const at = typeof result.scheduledFor === "number" ? result.scheduledFor : null;
      const stopped = (input as { stop?: unknown } | null)?.stop === true;
      if (at !== null && !stopped) waits.items.set("wakeup", { kind: "wakeup", id: "wakeup", until: at });
    } else if (toolName === "TaskStop" || toolName === "KillShell") {
      const id = text(result.task_id) ?? text(result.taskId) ?? text(result.shell_id);
      if (id !== null) {
        waits.items.delete(id);
        waits.left.delete(id);
      }
    } else if (text(result.backgroundTaskId) !== null) {
      const id = text(result.backgroundTaskId)!;
      waits.items.set(id, { kind: "command", id, until: null });
    } else if (result.isAsync === true && text(result.agentId) !== null) {
      const id = text(result.agentId)!;
      waits.items.set(id, { kind: "agent", id, until: null });
    } else if (text(result.taskId) !== null) {
      // A Monitor's watch, or a workflow: a task of the tool call that goes on after it.
      const id = text(result.taskId)!;
      const timeout = typeof result.timeoutMs === "number" && result.persistent !== true ? result.timeoutMs : null;
      waits.items.set(id, {
        kind: toolName === "Monitor" ? "watch" : "agent",
        id,
        until: timeout === null ? null : this.now() + timeout,
      });
    }
    this.changed(sessionId, before);
  }

  /** A command runs on in the background, and the conversation does not wait on it. */
  left(sessionId: string, id: string): void {
    this.markRecord(sessionId);
    this.get(sessionId).left.set(id, this.now());
  }

  /**
   * The program left a command running when its turn ended, and says by itself when the command ends. Codex and
   * Antigravity CLI do: the tool call stays open, and gets its final status when the command is over.
   */
  commandLeft(sessionId: string, id: string): void {
    const before = this.key(sessionId);
    this.get(sessionId).items.set(id, { kind: "command", id, until: null });
    this.changed(sessionId, before);
  }

  /** The program said that a command it had left running is over. */
  ended(sessionId: string, id: string): void {
    const waits = this.sessions.get(sessionId);
    if (!waits) return;
    const before = this.key(sessionId);
    waits.items.delete(id);
    waits.left.delete(id);
    this.changed(sessionId, before);
  }

  /** Whether anything that the conversation started possibly still runs, so that closing it would end that. */
  running(sessionId: string): boolean {
    if (this.list(sessionId).length > 0) return true;
    const waits = this.sessions.get(sessionId);
    if (!waits || waits.left.size === 0) return false;
    for (const { id } of this.endedTasks(sessionId)) waits.left.delete(id);
    for (const [id, since] of waits.left) if (this.now() - since >= LEFT_MS) waits.left.delete(id);
    return waits.left.size > 0;
  }

  /** A helper agent handed its report back. */
  handedBack(sessionId: string, agentId: string): void {
    const waits = this.sessions.get(sessionId);
    if (!waits?.items.has(agentId)) return;
    const before = this.key(sessionId);
    waits.items.delete(agentId);
    this.changed(sessionId, before, []);
  }

  /**
   * The harness said or did something in a conversation where no message from
   * Catervas is being answered: it has started a turn of its own, as it does
   * when something it waited on ends. A wake-up whose time has come is used up by it.
   *
   * Claude Code says what such a turn cost when it is over. Antigravity CLI says nothing, so with `endsAfter` the
   * turn counts as over when the program did nothing more for that many milliseconds.
   */
  activity(sessionId: string, prompted: boolean, endsAfter: number | null = null): void {
    if (prompted) return;
    const waits = this.get(sessionId);
    if (endsAfter !== null) {
      if (waits.quiet) clearTimeout(waits.quiet);
      waits.quiet = setTimeout(() => this.cycleEnded(sessionId), endsAfter);
      waits.quiet.unref?.();
    }
    if (waits.ownTurn) return;
    const before = this.key(sessionId);
    waits.ownTurn = true;
    const wakeup = waits.items.get("wakeup");
    if (wakeup?.until != null && wakeup.until <= this.now() + 5_000) waits.items.delete("wakeup");
    this.changed(sessionId, before);
  }

  /**
   * A model turn ended, whether Catervas asked for it or the harness began it.
   * What ended before it is read from the conversation's record.
   */
  cycleEnded(sessionId: string, harnessSessionId: string = sessionId): void {
    const waits = this.sessions.get(sessionId);
    if (!waits) return;
    const before = this.key(sessionId);
    waits.ownTurn = false;
    this.notQuiet(waits);
    let unfinished: string[] | undefined;
    if (waits.left.size > 0 || [...waits.items.values()].some((item) => item.kind !== "wakeup")) {
      for (const { id, finished } of this.endedTasks(harnessSessionId)) {
        if (waits.items.get(id)?.kind === "agent") unfinished = [...(unfinished ?? []), ...(finished ? [] : [id])];
        waits.items.delete(id);
        waits.left.delete(id);
      }
    }
    this.changed(sessionId, before, unfinished);
  }

  /** The person stopped the conversation: whatever it waited on is no longer shown. */
  clear(sessionId: string): void {
    const waits = this.sessions.get(sessionId);
    if (!waits) return;
    const before = this.key(sessionId);
    for (const { kind, id } of waits.items.values()) if (kind === "command" || kind === "watch") waits.left.set(id, this.now());
    waits.items.clear();
    waits.ownTurn = false;
    this.notQuiet(waits);
    this.changed(sessionId, before);
  }

  private notQuiet(waits: SessionWaits): void {
    if (waits.quiet) clearTimeout(waits.quiet);
    waits.quiet = null;
  }

  private get(sessionId: string): SessionWaits {
    let waits = this.sessions.get(sessionId);
    if (!waits) {
      waits = { items: new Map(), ownTurn: false, timer: null, quiet: null, left: new Map() };
      this.sessions.set(sessionId, waits);
    }
    return waits;
  }

  private key(sessionId: string): string {
    return JSON.stringify(this.list(sessionId));
  }

  private changed(sessionId: string, before: string, unfinished?: string[]): void {
    const waits = this.sessions.get(sessionId);
    if (!waits) return;
    this.dropExpired(waits);
    this.arm(sessionId, waits);
    if (this.key(sessionId) !== before) this.emit(sessionId, this.list(sessionId), unfinished);
  }

  /** A watch past its time limit has ended, and a wake-up long past its time will not come. */
  private dropExpired(waits: SessionWaits): void {
    const now = this.now();
    for (const [id, item] of waits.items) {
      if (item.until === null) continue;
      const limit = item.kind === "wakeup" ? item.until + WAKEUP_GRACE_MS : item.until;
      if (limit <= now) waits.items.delete(id);
    }
  }

  /** Look again when the soonest time limit passes, so that a mark never outlives it. */
  private arm(sessionId: string, waits: SessionWaits): void {
    if (waits.timer) clearTimeout(waits.timer);
    waits.timer = null;
    const limits = [...waits.items.values()]
      .filter((item) => item.until !== null)
      .map((item) => (item.kind === "wakeup" ? item.until! + WAKEUP_GRACE_MS : item.until!));
    if (limits.length === 0) return;
    const wait = Math.max(0, Math.min(...limits) - this.now()) + 50;
    waits.timer = setTimeout(() => {
      waits.timer = null;
      this.changed(sessionId, this.key(sessionId));
    }, Math.min(wait, 2_147_483_647));
    waits.timer.unref?.();
  }

  /** Note where the record ends now, the first time something is waited on in the conversation. */
  private markRecord(harnessSessionId: string): void {
    const file = this.recordOf(harnessSessionId);
    if (file === null || this.readUpTo.has(file)) return;
    try {
      this.readUpTo.set(file, fs.statSync(file).size);
    } catch {
      // Not readable now; it is read from its start once it is.
    }
  }

  /**
   * The tasks the record says have ended, among what was written since the last look. A line still
   * being written is left for the next look, so that a notice is never cut in two.
   */
  private endedTasks(harnessSessionId: string): EndedTask[] {
    const file = this.recordOf(harnessSessionId);
    if (file === null) return [];
    const ended: EndedTask[] = [];
    try {
      const size = fs.statSync(file).size;
      let from = this.readUpTo.get(file) ?? 0;
      // A record that became shorter was written anew, and is read from its start.
      if (from > size) from = 0;
      const handle = fs.openSync(file, "r");
      try {
        while (from < size) {
          const buffer = Buffer.alloc(Math.min(READ_PIECE_BYTES, size - from));
          const read = fs.readSync(handle, buffer, 0, buffer.length, from);
          if (read === 0) break;
          const lastLine = buffer.lastIndexOf(0x0a, read - 1);
          // A line longer than a whole piece is read in pieces.
          const upTo = lastLine >= 0 ? lastLine + 1 : from + read >= size ? 0 : read;
          if (upTo === 0) break;
          ended.push(...endedTasksIn(buffer.subarray(0, upTo).toString("utf8")));
          from += upTo;
        }
      } finally {
        fs.closeSync(handle);
      }
      this.readUpTo.set(file, from);
    } catch {
      return ended;
    }
    return ended;
  }

  private recordOf(harnessSessionId: string): string | null {
    if (this.recordsDir === null) return null;
    const known = this.records.get(harnessSessionId);
    if (known && fs.existsSync(known)) return known;
    let found: string | null = null;
    try {
      for (const project of fs.readdirSync(this.recordsDir)) {
        const file = path.join(this.recordsDir, project, `${harnessSessionId}.jsonl`);
        if (fs.existsSync(file)) {
          found = file;
          break;
        }
      }
    } catch {
      found = null;
    }
    this.records.set(harnessSessionId, found);
    return found;
  }
}

/**
 * The tasks that a conversation's record says have ended. Claude Code writes
 * a notice such as `<task-notification><task-id>b5w…</task-id>…<status>completed</status>`
 * when one ends. A notice without a status comes while the task still runs,
 * such as one event of a watch, and is passed over. The record keeps text
 * inside JSON, so a line break in it reads as the two characters `\n`.
 */
export function endedTaskIds(text: string): string[] {
  return endedTasksIn(text).map((task) => task.id);
}

/** A task that ended. One that failed or was stopped did not finish its work. */
interface EndedTask {
  id: string;
  finished: boolean;
}

function endedTasksIn(text: string): EndedTask[] {
  const ended: EndedTask[] = [];
  const notice = /<task-notification>(?:\s|\\n)*<task-id>([^<]+)<\/task-id>([^]*?)<\/task-notification>/g;
  for (const match of text.matchAll(notice)) {
    const head = match[2]!.split("<result>", 1)[0]!;
    const status = /<status>([^<]+)<\/status>/.exec(head)?.[1]!.trim();
    if (status) ended.push({ id: match[1]!.trim(), finished: !/^(?:failed|killed|stopped|error|cancelled)$/i.test(status) });
  }
  return ended;
}
