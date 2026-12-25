import { spawn, type ChildProcess } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { askerNow } from "./asker.js";

/*
 * Work on a text or a page that is not trusted, in a program of its own beside Catervas, with a limit of time and of
 * memory. When the work takes too much, that program ends and Catervas goes on. A thread of Catervas is not enough
 * here: one that fills its memory in one step ends the whole program.
 */

/** The work took too much time or memory, or its answer is too large. */
export class TooMuch extends Error {}
/** The same asker already waits for as much work as it can. */
export class TooMany extends Error {}
/** The module with the work is not there. */
export class NoModule extends Error {}

export interface AsideOptions {
  /** The built module, and the name of its function. */
  module: URL;
  work: string;
  ms: number;
  /** In megabytes. */
  memory: number;
  /** The largest answer, in characters or bytes. */
  most: number;
  /** True for work that leaves much memory behind: the program then ends after each answer. */
  once?: boolean;
  /** How much work of one asker (asker.ts) can wait. */
  waiting: number;
}

/** A thread of that program, which hears the time also while the work runs. It ends the program when Catervas is gone. */
const WATCH = `setInterval(() => {
  try { if (process.ppid === ${process.pid}) { process.kill(${process.pid}, 0); return; } } catch {}
  process.kill(process.pid, "SIGKILL");
}, 2000);`;

const programOf = ({ module, work, most }: AsideOptions) => `
new (require("node:worker_threads").Worker)(${JSON.stringify(WATCH)}, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 16 } }).unref();
const made = import(${JSON.stringify(pathToFileURL(fileURLToPath(module)).href)});
made.catch(() => undefined);
process.on("disconnect", () => process.exit(0));
process.on("message", async (given) => {
  let work;
  try { work = (await made)[${JSON.stringify(work)}]; } catch (error) { return process.send({ missing: String(error && error.message || error).slice(0, 500) }); }
  try {
    const value = await work(...given);
    process.send(value.length > ${most} ? { tooMuch: true } : { value });
  } catch (error) { process.send({ problem: String(error && error.message || error).slice(0, 2000) }); }
});`;

type Answer = { value: unknown } | { problem: string } | { missing: string } | { tooMuch: true };

/** One such program. It does one piece of work at a time, in turns for each asker, and starts again when it ended. */
export class Aside {
  private program: ChildProcess | null = null;
  /** The waiting work of each asker. The one whose turn is next comes first. */
  private readonly waiting = new Map<string, (() => Promise<void>)[]>();
  private busy = false;
  constructor(private readonly options: AsideOptions) {}

  /** Do the work. `given` makes what the work gets when its turn comes, so that nothing large waits in memory. */
  run<T>(given: () => unknown[] | Promise<unknown[]>): Promise<T> {
    const asker = askerNow();
    const own = this.waiting.get(asker) ?? [];
    if (own.length >= this.options.waiting) return Promise.reject(new TooMany());
    return new Promise<T>((resolve, reject) => {
      own.push(async () => {
        try {
          resolve((await this.ask(await given())) as T);
        } catch (error) {
          reject(error as Error);
        }
      });
      this.waiting.set(asker, own);
      void this.next();
    });
  }

  private async next(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    for (let first = this.waiting.entries().next().value; first; first = this.waiting.entries().next().value) {
      const [asker, own] = first;
      const work = own.shift()!;
      this.waiting.delete(asker);
      // After its turn, an asker goes to the end.
      if (own.length > 0) this.waiting.set(asker, own);
      await work();
    }
    this.busy = false;
  }

  private start(): ChildProcess {
    const child = spawn(process.execPath, [`--max-old-space-size=${this.options.memory}`, "-e", programOf(this.options)], {
      // Nothing of Catervas's own surroundings, except what Windows needs to start a program.
      env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {},
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      serialization: "advanced",
      windowsHide: true,
    });
    // One that ends can still tell of its error, and nobody else listens to it.
    child.on("error", () => undefined);
    // One that something else ended between two pieces of work is not asked again.
    child.on("exit", () => {
      if (this.program === child) this.program = null;
    });
    return child;
  }

  private ask(given: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const asked = (this.program ??= this.start());
      const finish = (work: () => void, ended = false) => {
        clearTimeout(timer);
        asked.off("message", answered).off("error", tooMuch).off("exit", tooMuch);
        if (ended || this.options.once) {
          this.program = null;
          asked.kill("SIGKILL");
        } else {
          // It waits for the next piece of work, and does not keep Catervas from its end.
          asked.unref();
          asked.channel?.unref();
        }
        work();
      };
      const tooMuch = () => finish(() => reject(new TooMuch()), true);
      const timer = setTimeout(tooMuch, this.options.ms);
      const answered = (message: unknown) => {
        const answer = message as Answer;
        if ("missing" in answer) finish(() => reject(new NoModule(answer.missing)), true);
        else if ("tooMuch" in answer) tooMuch();
        else if ("problem" in answer) finish(() => reject(new Error(answer.problem)));
        else finish(() => resolve(answer.value));
      };
      asked.ref();
      asked.channel?.ref();
      asked.on("message", answered).on("error", tooMuch).on("exit", tooMuch);
      asked.send(given, (error) => error && tooMuch());
    });
  }
}
