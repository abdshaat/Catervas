import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { onLines, writeLine } from "../src/index.js";

// One JSON message per line, as ACP and the link between the daemon and an agent's runner send them.
describe("lines on a stream", () => {
  it("gives each complete line once, and reads a character whose bytes arrive in two pieces whole", async () => {
    const stream = new PassThrough();
    const lines: string[] = [];
    onLines(stream, (line) => lines.push(line));
    const bytes = Buffer.from('{"text":"café ✓"}\n\n{"n":2}\n{"partial"', "utf8");
    // Cut inside the three bytes of "✓".
    const cut = bytes.indexOf(Buffer.from("✓", "utf8")) + 1;
    stream.write(bytes.subarray(0, cut));
    stream.write(bytes.subarray(cut));
    await new Promise((resolve) => setImmediate(resolve));
    expect(lines).toEqual(['{"text":"café ✓"}', '{"n":2}']);
    stream.write(":true}\n");
    await new Promise((resolve) => setImmediate(resolve));
    expect(lines[2]).toBe('{"partial":true}');
  });

  it("writes one message as one line, and nothing to a closed stream", () => {
    const stream = new PassThrough();
    const written: string[] = [];
    stream.on("data", (chunk: Buffer) => written.push(chunk.toString()));
    expect(writeLine(stream, { a: 1 })).toBe(true);
    stream.destroy();
    expect(writeLine(stream, { a: 2 })).toBe(false);
    expect(written.join("")).toBe('{"a":1}\n');
  });
});

it("delivers the whole batch before it reports the first error", () => {
  const stream = new PassThrough();
  stream.setEncoding("utf8");
  const first = new Error("first");
  const batches: string[][] = [];
  onLines(stream, (line) => {
    batches.at(-1)!.push(line);
    if (line === "one") throw first;
    if (line === "two") throw new Error("second");
  }, (work) => {
    batches.push([]);
    work();
  });
  try {
    expect(() => stream.emit("data", "one\n \ntwo\nthree\npar")).toThrow(first);
    stream.emit("data", "tial\n");
    expect(batches).toEqual([["one", "two", "three"], ["partial"]]);
  } finally {
    stream.destroy();
  }
});

it("does not write after end even when the readable side stays open", () => {
  const stream = new PassThrough();
  stream.end("last\n");
  expect(writeLine(stream, { late: true })).toBe(false);
  expect(stream.read().toString()).toBe("last\n");
  stream.destroy();
});
