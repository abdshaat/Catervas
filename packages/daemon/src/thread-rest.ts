import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { TooLittleMemory } from "./errors.js";

/**
 * Threads that nobody uses give their memory back. An agent program keeps each thread it opened in memory, with a
 * program of its own for a thread of Claude Code, until the agent stops. So a computer filled up with threads that had
 * finished long ago, and when no memory was left, Linux stopped programs in the middle of their work (measured on
 * 25 December 2026: with 3 GB, the tenth thread stopped the first). A thread at rest is closed in the agent program
 * and picked up again from its record at its next message, as after a restart. Nothing of it is lost, and the person
 * sees no difference.
 */

const MB = 1024 * 1024;

export interface RestTimes {
  /**
   * How long a thread stays open after its last word when there is memory enough. Claude Code's helper shortens a long
   * thread by itself 54 minutes after a reply, before the maker's one-hour cache of it ends, so that the next message
   * costs less. The rest comes after that.
   */
  idleMs: number;
  /** The same for a run of a job, which nobody writes in. */
  jobIdleMs: number;
  /** When memory is short, only a thread quiet for this long rests. */
  shortIdleMs: number;
  /** The same for a thread whose connectors hold something for it, such as an open browser, which ends with the rest. */
  shortHoldingMs: number;
  /** How often Catervas looks. */
  everyMs: number;
  /** How long a thread that has to open waits for memory, before the person is told. */
  waitMs: number;
  /** The time a closed thread's programs get to end, before the memory is measured again. */
  settleMs: number;
  /** When a message that Catervas sends by itself is tried again after it found no memory. */
  retryMs: number;
}

export const REST_TIMES: RestTimes = { idleMs: 65 * 60_000, jobIdleMs: 5 * 60_000, shortIdleMs: 20_000, shortHoldingMs: 10 * 60_000, everyMs: 15_000, waitMs: 30_000, settleMs: 400, retryMs: 15_000 };

/** Memory of the computer in bytes: all of it, and what programs can still take. */
export interface Memory {
  total: number;
  available: number;
}

/** Below this much available memory, quiet threads rest: 15% of the computer's, between 1 GB and 4 GB, at most a third. */
export function restBelow(total: number): number {
  return Math.min(Math.max(total * 0.15, 1024 * MB), 4096 * MB, total / 3);
}
/** Below this much, no thread opens, because the system would stop programs that work. */
export function openAbove(total: number): number {
  return Math.min(400 * MB, total / 8);
}
/** What a thread takes in the first moments after it opens, which the measured memory does not show yet. */
const OPENING_BYTES = 120 * MB;

export interface OpenThread {
  agentId: string;
  sessionId: string;
  lastUsed: number;
  job: boolean;
}

export interface RestHost {
  /** The threads open in an agent program in which nothing goes on. */
  quiet(): OpenThread[];
  /** Close one. False when something goes on in it after all, or, with `gently`, when its connectors hold something. */
  rest(thread: OpenThread, gently: boolean): Promise<boolean>;
}

export class ThreadRest {
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private round: Promise<void> | null = null;
  private opening = 0;
  private readonly queue: (() => void)[] = [];
  /** More at the same time only makes each of them slower. */
  private readonly atOnce = Math.max(4, os.availableParallelism());

  constructor(
    private readonly host: RestHost,
    readonly times: RestTimes = REST_TIMES,
    private readonly memory: () => Promise<Memory | null> = computerMemory,
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    if (this.timer || this.closed) return;
    this.timer = setInterval(() => void this.look(), this.times.everyMs);
    this.timer.unref();
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const next of this.queue.splice(0)) next();
  }

  /** Close the threads whose time has come, and, while memory is short, the ones quiet for longest. */
  look(): Promise<void> {
    this.round ??= this.lookOnce()
      .catch((error: Error) => console.error(`Catervas could not let quiet threads rest: ${error.message}`))
      .finally(() => (this.round = null));
    return this.round;
  }

  private quiet(forMs: number): OpenThread[] {
    const before = this.now() - forMs;
    return this.host.quiet().filter((thread) => thread.lastUsed <= before).sort((a, b) => a.lastUsed - b.lastUsed);
  }

  private async lookOnce(): Promise<void> {
    const now = this.now();
    const threads = this.host.quiet();
    // With no quiet thread there is nothing to release. open() still checks before it starts work.
    if (!threads.length) return;
    for (const thread of threads) {
      if (this.closed) return;
      if (now - thread.lastUsed >= (thread.job ? this.times.jobIdleMs : this.times.idleMs)) await this.host.rest(thread, false);
    }
    await this.free((memory) => memory.available >= restBelow(memory.total));
  }

  /** Close quiet threads, the longest quiet first, until there is memory enough or none is left. Says whether there is. */
  private async free(enough: (memory: Memory) => boolean): Promise<boolean> {
    const tried = new Set<string>();
    while (!this.closed) {
      const memory = await this.memory();
      if (memory === null || enough(memory)) return true;
      const next = this.quiet(this.times.shortIdleMs).find((thread) => !tried.has(thread.sessionId));
      if (!next) return false;
      tried.add(next.sessionId);
      if (await this.host.rest(next, this.now() - next.lastUsed < this.times.shortHoldingMs)) await sleep(this.times.settleMs);
    }
    return true;
  }

  /**
   * Open a thread with `work` once there is a place and memory for it. When the memory does not come free in time, the
   * person is told, and no other thread is harmed.
   */
  async open<T>(work: () => Promise<T>): Promise<T> {
    if (this.opening >= this.atOnce) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.opening++;
    try {
      const deadline = this.now() + this.times.waitMs;
      const enough = (memory: Memory) => memory.available >= openAbove(memory.total) + (this.opening - 1) * Math.min(OPENING_BYTES, memory.total / 32);
      while (!(await this.free(enough))) {
        if (this.closed || this.now() >= deadline) {
          throw new TooLittleMemory(
            "This computer has too little free memory to open this thread now, because other threads still work. Your message was not sent. Send it again when a thread has finished, or close other programs.",
          );
        }
        await sleep(Math.min(1000, this.times.waitMs));
      }
      return await work();
    } finally {
      this.opening--;
      this.queue.shift()?.();
    }
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The computer's memory, or null where the system does not say. */
export async function computerMemory(): Promise<Memory | null> {
  const total = os.totalmem();
  if (process.platform === "linux") {
    try {
      const info = await fs.promises.readFile("/proc/meminfo", "utf8");
      const free = Number(/^MemAvailable:\s+(\d+) kB/m.exec(info)?.[1]) * 1024;
      if (!Number.isFinite(free)) return null;
      return (await limitedMemory(total, free)) ?? { total, available: free };
    } catch {
      return null;
    }
  }
  // macOS counts files it keeps in memory as used, and says apart how much of the memory it can still give, in percent.
  if (process.platform === "darwin") {
    const said = await new Promise<string>((resolve) => execFile("sysctl", ["-n", "kern.memorystatus_level"], (error, out) => resolve(error ? "" : out)));
    const percent = Number.parseInt(said, 10);
    return Number.isFinite(percent) ? { total, available: (total * percent) / 100 } : null;
  }
  return { total, available: os.freemem() };
}

/** The memory of the container that Catervas itself runs in, when that has a limit of its own. */
async function limitedMemory(total: number, free: number): Promise<Memory | null> {
  try {
    const folder = "/sys/fs/cgroup";
    const read = (name: string) => fs.promises.readFile(`${folder}/${name}`, "utf8");
    const limit = Number((await read("memory.max")).trim());
    if (!Number.isFinite(limit) || limit >= total) return null;
    const used = Number((await read("memory.current")).trim());
    // Files kept in memory make room as soon as a program needs it.
    const stat = await read("memory.stat");
    const files = Number(/^inactive_file (\d+)$/m.exec(stat)?.[1] ?? 0) + Number(/^active_file (\d+)$/m.exec(stat)?.[1] ?? 0);
    return { total: limit, available: Math.min(free, limit - used + files) };
  } catch {
    return null;
  }
}
