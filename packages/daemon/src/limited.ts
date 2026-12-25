import { fileURLToPath } from "node:url";
import { MessageChannel, receiveMessageOnPort, Worker, type MessagePort } from "node:worker_threads";

/*
 * Reads a text that an agent or a repository wrote, with a limit of time. The readers of Markdown and of React code are
 * libraries, and for some short hostile texts they need minutes or days, in which Catervas answers nobody. So the
 * reading happens in a thread beside Catervas (limited-worker.ts). Catervas waits for it, because the callers need the
 * answer at once, but never longer than the limit.
 */

export type LimitedTask = "markdown" | "react";
export type LimitedAnswer = { value: unknown } | { problem: string; line?: number; deep?: boolean };

/** The text needs more time than one text gets. */
export class TooLong extends Error {}

/**
 * The most time for one text. The longest page that a request can hold, of usual words, takes about ten seconds. A long
 * file of React code takes less than one.
 */
const MOST_MS: Record<LimitedTask, number> = { markdown: 15_000, react: 3_000 };
/**
 * Somebody possibly sends one such text after the other, to keep Catervas busy. So after two of them, each text gets
 * less time, and after six, no long text is read until ten minutes have passed.
 */
const LESS_MS = 2_000;
const SOME = 2;
const MANY = 6;
const MANY_IN_MS = 10 * 60_000;
/** The thread ends after a text of so many characters, because it keeps the memory that the text needed. */
const LARGE = 200_000;
/** A thread that starts reads its libraries first. */
const START_MS = 20_000;
/** In megabytes. */
const MOST_MEMORY = 1024;

// From the built files, also when a test runs the source, because a thread does not read TypeScript.
const FILE = new URL("../dist/limited-worker.js", import.meta.url);

let reader: { worker: Worker; port: MessagePort; signal: Int32Array } | null = null;
let late: number[] = [];

function start(): NonNullable<typeof reader> {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(fileURLToPath(FILE), { workerData: { signal, port: port2 }, transferList: [port2], env: {}, resourceLimits: { maxOldGenerationSizeMb: MOST_MEMORY } });
  const made = { worker, port: port1, signal };
  const gone = () => {
    if (reader === made) reader = null;
  };
  worker.on("error", gone).on("exit", gone);
  // It waits for the next text, and does not keep Catervas from its end.
  worker.unref();
  port1.unref();
  if (Atomics.wait(signal, 0, 0, START_MS) === "timed-out") {
    void worker.terminate();
    throw new Error("The reader of Catervas did not start.");
  }
  return made;
}

/** What `task` makes of the text. Throws TooLong when it takes too much time. */
export function limited(task: LimitedTask, text: string): LimitedAnswer {
  const now = Date.now();
  late = late.filter((at) => now - at < MANY_IN_MS);
  if (late.length >= MANY) throw new TooLong();
  reader ??= start();
  const { worker, port, signal } = reader;
  Atomics.store(signal, 0, 0);
  port.postMessage({ task, text });
  Atomics.wait(signal, 0, 0, late.length < SOME ? MOST_MS[task] : LESS_MS);
  let answer: { message: LimitedAnswer } | undefined;
  try {
    answer = receiveMessageOnPort(port) as { message: LimitedAnswer } | undefined;
  } catch (error) {
    // The answer itself is nested too deep to be taken over.
    answer = { message: { problem: (error as Error).message, deep: true } };
  }
  if (answer) {
    if (text.length > LARGE) {
      reader = null;
      void worker.terminate();
    }
    return answer.message;
  }
  reader = null;
  late.push(Date.now());
  void worker.terminate();
  throw new TooLong();
}
