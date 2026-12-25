import { workerData, type MessagePort } from "node:worker_threads";
import type { LimitedAnswer, LimitedTask } from "./limited.js";
import { readMarkdown } from "./page-markdown.js";
import { ReactCodeError, readReactCode, readyForReact } from "./react-code.js";

/* The thread of limited.ts: it reads one text after the other, and holds nothing of Catervas. */

const { signal, port } = workerData as { signal: Int32Array; port: MessagePort };

function answerTo(task: LimitedTask, text: string): LimitedAnswer {
  try {
    return { value: task === "markdown" ? readMarkdown(text) : readReactCode(text) };
  } catch (error) {
    if (error instanceof ReactCodeError) return { problem: error.said, line: error.line };
    return { problem: (error as Error).message, deep: error instanceof RangeError };
  }
}

const done = () => {
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
};

port.on("message", ({ task, text }: { task: LimitedTask; text: string }) => {
  port.postMessage(answerTo(task, text));
  done();
});
await readyForReact();
done();
