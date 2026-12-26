import { describe, expect, it } from "vitest";
import { zipFiles, zipStream } from "../src/zip.js";

describe("zip files", () => {
  it("sends the same zip as it is made as when it is made whole", async () => {
    const encoder = new TextEncoder();
    const files = { "a.txt": encoder.encode("first"), "pages/Été.md": encoder.encode("# Été\n"), "empty.bin": new Uint8Array() };
    async function* each() {
      for (const [path, bytes] of Object.entries(files)) yield { path, bytes };
    }
    const sent = new Uint8Array(await new Response(zipStream(each())).arrayBuffer());
    expect(sent).toEqual(zipFiles(files));
  });
});

it("releases the file source on cancellation without reading a second file", async () => {
  const events: string[] = [];
  async function* files() {
    try {
      yield { path: "first", bytes: new Uint8Array([1]) };
      events.push("second");
      yield { path: "second", bytes: new Uint8Array([2]) };
    } finally {
      events.push("closed");
    }
  }
  const reader = zipStream(files()).getReader();
  expect((await reader.read()).done).toBe(false);
  await reader.cancel();
  expect(events).toEqual(["closed"]);
});

it("rejects the export if a later file cannot be read", async () => {
  const error = new Error("file unavailable");
  async function* files() {
    yield { path: "first", bytes: new Uint8Array([1]) };
    throw error;
  }
  await expect(new Response(zipStream(files())).arrayBuffer()).rejects.toBe(error);
});

it("finishes cancellation when the first file arrives after the reader stops", async () => {
  let started!: () => void;
  const reading = new Promise<void>((resolve) => { started = resolve; });
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  let closed = false;
  async function* files() {
    try {
      started();
      await ready;
      yield { path: "late", bytes: new Uint8Array([1]) };
    } finally {
      closed = true;
    }
  }
  const reader = zipStream(files()).getReader();
  const pending = reader.read();
  await reading;
  const cancelled = reader.cancel();
  release();
  await cancelled;
  expect(await pending).toEqual({ done: true, value: undefined });
  expect(closed).toBe(true);
});
