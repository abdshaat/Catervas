import { fileURLToPath } from "node:url";
import { MessageChannel, receiveMessageOnPort, Worker, type MessagePort } from "node:worker_threads";
import { askerNow } from "./asker.js";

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

/** Whoever asked used up the time for long texts. Nothing is wrong with this one. */
export class NoTimeLeft extends Error {
  constructor() {
    super("Catervas read long texts for too much time in the last ten minutes. Try again in some minutes, or send a shorter text.");
  }
}

/**
 * The most time for one text. The longest page that a request can hold, of usual words, takes about ten seconds. A long
 * file of React code takes less than one.
 */
const MOST_MS: Record<LimitedTask, number> = { markdown: 15_000, react: 3_000 };
/** Catervas waits during the reading. So each asker (asker.ts) gets only so much of its time in ten minutes. */
const TOGETHER_MS = 30_000;
const TOGETHER_IN_MS = 10 * 60_000;
/** So much time for one text is usual work, and is not counted. */
const USUAL_MS = 50;
/** The thread ends after a text of so many characters, because it keeps the memory that the text needed. */
const LARGE = 200_000;
/** A thread that starts reads its libraries first. */
const START_MS = 20_000;
/** In megabytes. */
const MOST_MEMORY = 1024;

// From the built files, also when a test runs the source, because a thread does not read TypeScript.
const FILE = new URL("../dist/limited-worker.js", import.meta.url);

let reader: { worker: Worker; port: MessagePort; signal: Int32Array } | null = null;
const used = new Map<string, { at: number; ms: number }[]>();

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

/** The time that an asker used in the last ten minutes. */
function usedBy(id: string): number {
  const now = Date.now();
  for (const [each, times] of used) {
    const left = times.filter(({ at }) => now - at < TOGETHER_IN_MS);
    if (left.length > 0) used.set(each, left);
    else used.delete(each);
  }
  return (used.get(id) ?? []).reduce((sum, { ms }) => sum + ms, 0);
}

/** What `task` makes of the text. Throws TooLong when it takes too much time, and NoTimeLeft when the asker had enough. */
export function limited(task: LimitedTask, text: string): LimitedAnswer {
  const id = askerNow();
  const left = TOGETHER_MS - usedBy(id);
  if (left <= 0) throw new NoTimeLeft();
  const from = performance.now();
  try {
    return ask(task, text, Math.min(MOST_MS[task], Math.max(left, 1_000)));
  } finally {
    const ms = performance.now() - from - USUAL_MS;
    if (ms > 0) used.set(id, [...(used.get(id) ?? []), { at: Date.now(), ms }]);
  }
}

function ask(task: LimitedTask, text: string, most: number): LimitedAnswer {
  reader ??= start();
  const { worker, port, signal } = reader;
  Atomics.store(signal, 0, 0);
  port.postMessage({ task, text });
  Atomics.wait(signal, 0, 0, most);
  let answer: { message: LimitedAnswer } | undefined;
  try {
    answer = receiveMessageOnPort(port) as { message: LimitedAnswer } | undefined;
  } catch (error) {
    // The answer itself is nested too deep to be taken over.
    answer = { message: { problem: (error as Error).message, deep: true } };
  }
  if (!answer || text.length > LARGE) {
    reader = null;
    void worker.terminate();
  }
  if (!answer) throw new TooLong();
  return answer.message;
}
