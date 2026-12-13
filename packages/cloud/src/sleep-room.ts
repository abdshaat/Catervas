import type { SaveKind } from "./agent-files.js";
import type { BoxStats } from "./cloudflare-driver.js";

/**
 * How the saves before a sleep reach the container: a call to the box program with a time limit, and a save of one
 * kind with a time limit. The agent's own container and a conversation's own container give their own.
 */
export interface SleepSaves {
  call(path: string, ms: number): Promise<unknown>;
  save(kind: SaveKind, ms: number): Promise<unknown>;
  /** When the saves must have ended, a second try included. */
  deadline: number;
  /** The longest the first try of one save may take. */
  eachMs: number;
  /** The longest a short call, such as the pause, may take. */
  callMs: number;
}

/**
 * Save the home folder and the whole project before a sleep, and say what went wrong, or null. On 10 December 2026
 * a command filled a container's memory and processor, its saves took longer than their limit, and Sleep failed for
 * hours (card kcard_20487e4db8). So, in this order:
 * 1. The commands in the container's work group are paused: they use no processor, and their files stop changing.
 * 2. Both folders are saved.
 * 3. If a save fails, the commands are ended, and the saves are tried once more. The container's program joins a
 *    save of the same kind that is still going, so a save it went on with after the limit counts.
 * 4. The commands are ended and the swap file is taken away, so that a snapshot does not hold it.
 * The caller stops the container whatever this answers. A container with an older box program, which has no /work,
 * only saves.
 */
export async function saveBeforeSleep(how: SleepSaves): Promise<string | null> {
  const left = () => how.deadline - Date.now();
  const within = (ms: number) => Math.max(Math.min(ms, left()), 1_000);
  await how.call("/work?do=pause", how.callMs).catch(() => undefined);
  const saved = new Set<SaveKind>();
  let problem: string | null = null;
  for (const attempt of [1, 2]) {
    try {
      for (const kind of ["home", "project-full"] satisfies SaveKind[]) {
        if (saved.has(kind)) continue;
        await how.save(kind, attempt === 1 ? within(how.eachMs) : within(left()));
        saved.add(kind);
      }
      problem = null;
      break;
    } catch (error) {
      problem = (error as Error).message;
      if (attempt === 1) await how.call("/work?do=end", how.callMs).catch(() => undefined);
      if (left() <= 1_000) break;
    }
  }
  await how.call("/work?do=end", how.callMs).catch(() => undefined);
  return problem;
}

/** The line in the chat when the files could not be saved before a sleep. `whose` is "The agent's" or "This conversation's". */
export function sleepProblemWords(whose: string, problem: string): string {
  return `${whose} files could not be saved before its container went to sleep (${problem}). Catervas stopped the container anyway, so that it does not stay awake and full. The earlier saves are kept, and the project was saved every 10 minutes while it changed.`;
}

/** The line in the chat when a command kept a container awake with no reply and no message for the background time. */
export function backgroundWords(who: string, commands: BoxStats["commands"], ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const names = commands.slice(0, 2).map((each) => `\`${each.cmd.slice(0, 80)}\``).join(" and ");
  return `Catervas put ${who} to sleep, because a command ran for ${minutes} minutes with no reply and no message: ${names}. What was running inside stopped. A new message wakes it.`;
}

/** The line in the chat when the kernel stopped a command that used all the memory the commands may use. */
export function commandOutOfMemoryWords(stats: BoxStats): string {
  const limit = stats.room?.workLimitBytes;
  const gib = limit ? `${Math.round((limit / 2 ** 30) * 10) / 10} GiB` : "most";
  const swap = stats.room?.swapBytes ? ", and more from a swap file on the disk, which is slower" : "";
  return `A command ran out of memory, so the container stopped it. Commands may use ${gib} of memory${swap}. The agent and Catervas kept running.`;
}
