import fs from "node:fs";
import path from "node:path";
import { dbFile } from "@catervas/core";
import { agentPlace, listAgentFolder, removeLargeAgentPlace } from "@catervas/core/agent-files";
import { DOWNLOADS, UNFINISHED, backupsDir, listBackups } from "./backup.js";
import { CatervasError } from "./errors.js";

/*
 * How much room Catervas takes on this computer, and the deletion of what is old (owner, 22 December 2026). The person
 * sees both in Settings, under Backups.
 *
 * The folder can hold millions of files, so nothing here runs in one piece: measuring and deleting go on beside the
 * work of everybody, a few files at a time, and the page asks how far they are.
 *
 * What is deleted is gone for good. So the list of what goes is made again right before the deletion, by the same rules
 * as the numbers that the person saw, and these never go: the newest backup, pages and other artifacts, keys and
 * sign-ins, project folders, and conversations that wait for the person or hold open work.
 */

/** The ages that the person can choose from, in days. */
export const OLD_DAYS = [30, 60] as const;
export type OldDays = (typeof OLD_DAYS)[number];

/** What takes room, in the order the page shows it. */
export const STORAGE_PARTS = ["backups", "copies", "database", "downloads", "agents", "projects", "other"] as const;
export type StoragePart = (typeof STORAGE_PARTS)[number];

/** What the person can delete once it is old. */
export const OLD_KINDS = ["copies", "backups", "downloads", "conversations"] as const;
export type OldKind = (typeof OLD_KINDS)[number];

export interface OldThings {
  kind: OldKind;
  count: number;
  bytes: number;
  /** Things that are old and stay: the newest backup, or conversations that wait for the person or hold open work. */
  kept: number;
}

export interface StorageView {
  /** Null until it is measured. `at` is when. */
  parts: { part: StoragePart; bytes: number | null }[];
  total: number;
  at: number | null;
  measuring: boolean;
  /** What is old, for each age. Null until it is measured. */
  old: Record<OldDays, OldThings[]> | null;
  cleaning: { days: OldDays; done: number; total: number } | null;
  /**
   * What the last deletion since Catervas started came to. `later` is what the database gives back at the next start,
   * and `reused` is what it keeps for new conversations.
   */
  cleaned: { days: OldDays; bytes: number; things: { kind: OldKind; count: number; bytes: number }[]; failed: number; later: number; reused: number } | null;
  /** Why the last measuring or deletion ended early. */
  problem: string | null;
}

export interface OldConversation {
  agentId: string;
  sessionId: string;
  /** The id that the agent's program gave it, which names the program's own file of it. */
  programId: string;
  lastActiveAt: number;
}

export interface StorageHost {
  /** The conversations that nobody used since a moment. `kept` counts those that must stay all the same. */
  oldConversations(before: number): Promise<{ old: OldConversation[]; kept: number }>;
  /** How many bytes each conversation holds in the database, by agent and conversation id. */
  conversationBytes(): Promise<Map<string, number>>;
  deleteConversation(conversation: OldConversation): Promise<void>;
  /** Give the room of deleted rows back to the disk. Answers what does not go back now. */
  giveBackRoom(): Promise<{ later: number; reused: number }>;
  /** Whether a backup is made now. */
  backingUp(): boolean;
}

const DAY = 24 * 60 * 60 * 1000;
/** How many files are looked at together. Node has four threads for this, and one stays free for the rest of Catervas. */
const AT_ONCE = 3;
/** A copy of the database that an update made before it changed it. */
const COPY = /\.db\.before-[\w-]+$/;

export const conversationKey = (agentId: string, sessionId: string) => `${agentId} ${sessionId}`;

interface Measured {
  bytes: number;
  /** What deleting it frees: a file with a second name elsewhere stays there. */
  frees: number;
  /** When any file in it was last written, put there or read, as far as the disk keeps that. */
  newest: number;
}

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

/**
 * Measure a file or a folder, without following links. A folder that `takes` answers true for is left out. `names`
 * counts the names of each file over several places that go together: the last one of them frees its room.
 */
export async function measure(target: string, seen: Set<string>, signal?: AbortSignal, takes?: (folder: string) => boolean, names?: Map<string, number>): Promise<Measured> {
  const found: Measured = { bytes: 0, frees: 0, newest: 0 };
  const waiting = [target];
  const look = async (file: string): Promise<string[]> => {
    try {
      const stat = await fs.promises.lstat(file);
      if (stat.isDirectory()) {
        if (file !== target && takes?.(file)) return [];
        return (await fs.promises.readdir(file)).map((entry) => path.join(file, entry));
      }
      found.newest = Math.max(found.newest, stat.mtimeMs, stat.ctimeMs, stat.atimeMs);
      const bytes = stat.blocks * 512;
      if (stat.nlink > 1) {
        // One file with several names takes its room one time.
        const id = `${stat.dev}:${stat.ino}`;
        const met = (names?.get(id) ?? 0) + 1;
        names?.set(id, met);
        if (names && met === stat.nlink) found.frees += bytes;
        if (seen.has(id)) return [];
        seen.add(id);
      } else found.frees += bytes;
      found.bytes += bytes;
    } catch (error) {
      // Agents work meanwhile, so a file can be gone. One that cannot be read is left out of the sum.
      if (!["ENOENT", "EACCES", "EPERM", "ENOTDIR"].includes(codeOf(error) ?? "")) throw error;
    }
    return [];
  };
  while (waiting.length > 0) {
    signal?.throwIfAborted();
    for (const inside of await Promise.all(waiting.splice(-AT_ONCE).map(look))) for (const file of inside) waiting.push(file);
  }
  return found;
}

/** Delete a file or a folder, also where its folders do not allow it, as the downloads of Go do not. */
export async function removeWhole(target: string): Promise<void> {
  try {
    await fs.promises.rm(target, { recursive: true, force: true });
  } catch (error) {
    if (codeOf(error) !== "EACCES" && codeOf(error) !== "EPERM") throw error;
    const waiting = [target];
    while (waiting.length > 0) {
      const folder = waiting.pop()!;
      await fs.promises.chmod(folder, 0o700);
      for (const entry of await fs.promises.readdir(folder, { withFileTypes: true })) if (entry.isDirectory()) waiting.push(path.join(folder, entry.name));
    }
    await fs.promises.rm(target, { recursive: true, force: true });
  }
}

async function entriesOf(dir: string): Promise<string[]> {
  return (await fs.promises.readdir(dir).catch(() => [])).map((entry) => path.join(dir, entry));
}

/** The same in the home folder of an agent. The agent can put a link there, and what is outside its home is never listed, so never deleted. */
function entriesInHome(agentHome: string, dir: string): string[] {
  try {
    return listAgentFolder(agentHome, dir).map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

/** Whether a place is really in an agent's home folder, and no link leads out on the way to it. */
function isInHome(agentHome: string, place: string): boolean {
  try {
    return agentPlace(agentHome, place) !== null;
  } catch {
    return false;
  }
}

const RECORD = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.jsonl)?$/i;

/**
 * The files in which an agent's program keeps its conversations, by the program's id for each: Claude Code's
 * `projects/<folder>/<id>.jsonl` with a folder of the same name, and Codex's `sessions/<year>/<month>/<day>/rollout-…-<id>.jsonl`.
 * Anything else in those folders, such as Claude Code's memory, has another kind of name and is never listed.
 */
export async function programRecords(agentHome: string): Promise<Map<string, string[]>> {
  const records = new Map<string, string[]>();
  const keep = (file: string) => {
    const id = RECORD.exec(path.basename(file))?.[1];
    if (id) records.set(id, [...(records.get(id) ?? []), file]);
  };
  const entries = (dir: string) => entriesInHome(agentHome, dir);
  for (const project of entries(path.join(agentHome, ".claude", "projects"))) for (const file of entries(project)) keep(file);
  for (const year of entries(path.join(agentHome, ".codex", "sessions")))
    for (const month of entries(year)) for (const day of entries(month)) for (const file of entries(day)) if (file.endsWith(".jsonl")) keep(file);
  return records;
}

/** One thing that can be deleted, and how. */
interface Item {
  kind: OldKind;
  bytes: number;
  remove(): Promise<void>;
}

export class Storage {
  private view: StorageView = {
    parts: STORAGE_PARTS.map((part) => ({ part, bytes: null })),
    total: 0,
    at: null,
    measuring: false,
    old: null,
    cleaning: null,
    cleaned: null,
    problem: null,
  };
  private work: Promise<void> | null = null;
  private control = new AbortController();

  constructor(
    private readonly home: string,
    private readonly host: StorageHost,
    private readonly now: () => number = Date.now,
  ) {}

  state(): StorageView {
    return this.view;
  }

  cleaning(): boolean {
    return this.view.cleaning !== null;
  }

  /** Measure everything again, or join the measuring that goes on. */
  measure(): StorageView {
    if (!this.work) this.begin(() => this.measureAll());
    return this.view;
  }

  /** Delete what is older than so many days, of the kinds that the person chose. */
  clean(days: OldDays, kinds: readonly OldKind[]): StorageView {
    if (this.view.cleaning) return this.view;
    if (this.host.backingUp()) throw new CatervasError(409, "Catervas makes a backup now. Delete old data when it is finished.");
    // Measuring goes on for long where project folders are large. It gives way, and starts again after the deletion.
    const measuring = this.work;
    this.control.abort();
    this.begin(async () => {
      await measuring;
      await this.cleanOld(days, kinds);
    });
    this.set({ measuring: false, cleaning: { days, done: 0, total: 0 }, cleaned: null });
    return this.view;
  }

  /** Catervas stops. What was deleted is gone, and the rest stays. */
  async close(): Promise<void> {
    this.control.abort();
    await this.work;
  }

  private set(change: Partial<StorageView>): void {
    this.view = { ...this.view, ...change };
  }

  private begin(work: () => Promise<void>): void {
    this.control = new AbortController();
    const { signal } = this.control;
    this.set({ problem: null });
    const mine: Promise<void> = work()
      .catch((error: Error) => {
        if (signal.aborted) return;
        console.error("The work on the stored data ended early:", error);
        this.set({ problem: error.message });
      })
      .finally(() => {
        // Another work can stand in its place by now.
        if (this.work !== mine) return;
        this.work = null;
        this.set({ measuring: false, cleaning: null });
      });
    this.work = mine;
  }

  private agents(): Promise<string[]> {
    return entriesOf(path.join(this.home, "agents"));
  }

  private async measureAll(): Promise<void> {
    this.set({ measuring: true });
    const { signal } = this.control;
    const seen = new Set<string>();
    const sums = Object.fromEntries(STORAGE_PARTS.map((part) => [part, 0])) as Record<StoragePart, number>;
    const add = (part: StoragePart, bytes: number) => void (sums[part] += bytes);
    // A part shows its new number once it is whole. Until then the number of the last time stays.
    const ready = (...parts: StoragePart[]) => {
      const next = this.view.parts.map((each) => (parts.includes(each.part) ? { ...each, bytes: sums[each.part] } : each));
      this.set({ parts: next, total: next.reduce((sum, each) => sum + (each.bytes ?? 0), 0) });
    };

    const agents = path.join(this.home, "agents");
    const database = new Set([dbFile(this.home), `${dbFile(this.home)}-wal`, `${dbFile(this.home)}-shm`]);
    const rest: string[] = [];
    for (const entry of await entriesOf(this.home)) {
      if (database.has(entry)) add("database", (await measure(entry, seen, signal)).bytes);
      else if (COPY.test(entry)) add("copies", (await measure(entry, seen, signal)).bytes);
      else if (entry !== agents && entry !== backupsDir(this.home)) rest.push(entry);
    }
    ready("database", "copies");
    add("backups", (await measure(backupsDir(this.home), seen, signal)).bytes);
    ready("backups");
    for (const agent of await this.agents()) {
      const home = path.join(agent, "home");
      const downloads = new Set(DOWNLOADS.map((place) => path.join(home, place)));
      for (const folder of downloads) if (isInHome(home, folder)) add("downloads", (await measure(folder, seen, signal)).bytes);
      const projects = path.join(agent, "workspace");
      add("agents", (await measure(agent, seen, signal, (folder) => folder === projects || downloads.has(folder))).bytes);
    }
    ready("downloads", "agents");
    for (const entry of rest) add("other", (await measure(entry, seen, signal)).bytes);
    ready("other");
    const old = {} as Record<OldDays, OldThings[]>;
    const plan = this.planner();
    for (const days of OLD_DAYS) {
      old[days] = [];
      for (const kind of OLD_KINDS) {
        const { items, kept } = await plan(kind, days);
        old[days].push({ kind, count: items.length, bytes: items.reduce((sum, item) => sum + item.bytes, 0), kept });
      }
    }
    this.set({ old });
    // Project folders can hold millions of files, and nothing else waits for them.
    for (const agent of await this.agents()) add("projects", (await measure(path.join(agent, "workspace"), seen, signal)).bytes);
    ready("projects");
    this.set({ at: this.now() });
  }

  /**
   * What is old, by the rules of both the numbers on the page and the deletion. What does not depend on the age is read
   * one time for all ages.
   */
  private planner(): (kind: OldKind, days: OldDays) => Promise<{ items: Item[]; kept: number }> {
    const { signal } = this.control;
    let downloads: { home: string; file: string; found: Measured }[] | null = null;
    let sizes: Map<string, number> | null = null;
    const records = new Map<string, Map<string, string[]>>();
    return async (kind, days) => {
      const before = this.now() - days * DAY;
      const items: Item[] = [];
      let kept = 0;
      if (kind === "copies") {
        for (const file of await entriesOf(this.home)) {
          if (!COPY.test(file)) continue;
          const stat = await fs.promises.lstat(file).catch(() => null);
          if (stat?.isFile() && stat.mtimeMs < before) items.push({ kind, bytes: stat.blocks * 512, remove: () => removeWhole(file) });
        }
      } else if (kind === "backups") {
        // Backups share the files that did not change between them, so what one frees depends on the others that go.
        const names = new Map<string, number>();
        for (const [at, backup] of listBackups(this.home).entries()) {
          if (backup.createdAt >= before) continue;
          // However old it is, the newest one is the only way back.
          if (at === 0) {
            kept += 1;
            continue;
          }
          const dir = path.join(backupsDir(this.home), backup.name);
          items.push({
            kind,
            bytes: (await measure(dir, new Set(), signal, undefined, names)).frees,
            remove: async () => {
              // Under the name of an unfinished one, so that a deletion that is cut off never leaves half a backup in the list.
              const leaving = path.join(backupsDir(this.home), `${UNFINISHED}${backup.name}-0`);
              await fs.promises.rename(dir, leaving);
              await removeWhole(leaving);
            },
          });
        }
      } else if (kind === "downloads") {
        if (!downloads) {
          downloads = [];
          for (const agent of await this.agents()) {
            const home = path.join(agent, "home");
            for (const place of DOWNLOADS) for (const file of entriesInHome(home, path.join(home, place))) downloads.push({ home, file, found: await measure(file, new Set(), signal) });
          }
        }
        for (const { home, file, found } of downloads) if (found.newest > 0 && found.newest < before) items.push({ kind, bytes: found.frees, remove: async () => void (await removeLargeAgentPlace(home, file)) });
      } else {
        const conversations = await this.host.oldConversations(before);
        kept = conversations.kept;
        if (conversations.old.length > 0) sizes ??= await this.host.conversationBytes();
        for (const conversation of conversations.old) {
          signal.throwIfAborted();
          const home = path.join(this.home, "agents", conversation.agentId, "home");
          let own = records.get(conversation.agentId);
          if (!own) records.set(conversation.agentId, (own = await programRecords(home)));
          const files = own.get(conversation.programId) ?? [];
          let bytes = sizes?.get(conversationKey(conversation.agentId, conversation.sessionId)) ?? 0;
          for (const file of files) bytes += (await measure(file, new Set(), signal)).frees;
          items.push({
            kind,
            bytes,
            remove: async () => {
              await this.host.deleteConversation(conversation);
              for (const file of files) await removeLargeAgentPlace(home, file);
            },
          });
        }
      }
      return { items, kept };
    };
  }

  private async cleanOld(days: OldDays, kinds: readonly OldKind[]): Promise<void> {
    const { signal } = this.control;
    const plan = this.planner();
    const items: Item[] = [];
    for (const kind of OLD_KINDS) if (kinds.includes(kind)) items.push(...(await plan(kind, days)).items);
    const total = items.reduce((sum, item) => sum + item.bytes, 0);
    const things = OLD_KINDS.filter((kind) => kinds.includes(kind)).map((kind) => ({ kind, count: 0, bytes: 0 }));
    let done = 0;
    let failed = 0;
    this.set({ cleaning: { days, done, total } });
    for (const item of items) {
      signal.throwIfAborted();
      try {
        await item.remove();
        const thing = things.find((each) => each.kind === item.kind)!;
        thing.count += 1;
        thing.bytes += item.bytes;
      } catch (error) {
        failed += 1;
        console.error(`Old data could not be deleted (${item.kind}):`, error);
      }
      done += item.bytes;
      this.set({ cleaning: { days, done, total } });
    }
    const later = things.some((each) => each.kind === "conversations" && each.count > 0) ? await this.host.giveBackRoom() : { later: 0, reused: 0 };
    this.set({ cleaning: null, cleaned: { days, bytes: things.reduce((sum, each) => sum + each.bytes, 0), things, failed, ...later } });
    await this.measureAll();
  }
}
