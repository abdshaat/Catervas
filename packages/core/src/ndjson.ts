import type { Readable, Writable } from "node:stream";

/**
 * Calls `onLine` for every complete line arriving on a stream. Both ACP and the
 * daemon-to-runner link send one JSON message per line.
 *
 * The bytes are read with `TextDecoder`, which Node and browsers both have, rather than Node's `StringDecoder`.
 * This file is part of the main entry of @catervas/core, which the dashboard imports, and the dashboard's
 * live-reload server (`pnpm dev` in packages/web) stopped with a blank page on the import of "node:string_decoder".
 * With `stream: true`, a character whose bytes arrive in two pieces is still read whole.
 *
 * Only what is new is searched for the end of a line, so that one long line in many pieces costs no more than its
 * length. `together` is given the work on all the lines that arrived at once, such as to save them as one change.
 */
export function onLines(stream: Readable, onLine: (line: string) => void, together: (work: () => void) => void = (work) => work()): void {
  const decoder = new TextDecoder("utf-8");
  /** The start of a line whose end has not arrived. */
  let begun: string[] = [];
  stream.on("data", (chunk: Uint8Array | string) => {
    const text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    const last = text.lastIndexOf("\n");
    if (last < 0) {
      if (text !== "") begun.push(text);
      return;
    }
    const lines = (begun.length > 0 ? begun.join("") + text.slice(0, last) : text.slice(0, last)).split("\n");
    begun = last + 1 < text.length ? [text.slice(last + 1)] : [];
    const failed: unknown[] = [];
    together(() => {
      for (const line of lines) {
        if (line.trim() === "") continue;
        try {
          onLine(line);
        } catch (error) {
          // The other lines count all the same.
          failed.push(error);
        }
      }
    });
    if (failed.length > 0) throw failed[0];
  });
}

export function writeLine(stream: Writable, message: unknown): boolean {
  if (stream.destroyed || !stream.writable) return false;
  return stream.write(JSON.stringify(message) + "\n");
}
