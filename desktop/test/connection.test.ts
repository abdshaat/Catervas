import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tunnel } from "@catervas/core/tunnel";
import { Connection } from "../src/connection.js";
import type { Host } from "../src/host.js";

/** A stand-in for wsl.exe with `catervas desktop` behind it: the far end of the pipe is in the test's hands. */
function computer() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(() => (child.emit("close", null), true)) });
  const far = new Tunnel((bytes) => void child.stdout.write(bytes));
  child.stdin.on("data", (bytes: Buffer) => far.take(bytes));
  const heard: { type: string }[] = [];
  far.on("message", (message) => heard.push(message as { type: string }));
  const host: Host = { name: "test", start: () => child as unknown as ChildProcess };
  return { host, child, far, heard };
}
const archive = { version: "1.0.0", target: "linux-x64", sha256: "a".repeat(64), file: "" };
const ready = { type: "ready", port: 4777, token: "a".repeat(64), version: "1.0.0", kind: "ready", newer: null, started: true };
const soon = () => vi.advanceTimersByTimeAsync(10);

beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] }));
afterEach(() => void vi.useRealTimers());

describe("the connection to Catervas", () => {
  it("waits longer while Catervas says that it is at work, and else gives up after a minute", async () => {
    const slow = computer();
    const told = vi.fn();
    const opening = Connection.open(slow.host, archive, told);
    for (let minutes = 0; minutes < 3; minutes++) {
      await vi.advanceTimersByTimeAsync(50_000);
      slow.far.send({ type: "working", what: "backup" });
      await soon();
    }
    slow.far.send(ready);
    await soon();
    expect((await opening).ready.port).toBe(4777);
    expect(told).toHaveBeenCalledTimes(3);

    const silent = computer();
    const failing = Connection.open(silent.host, archive).catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await failing).toContain("did not answer in time");
    expect(silent.child.kill).toHaveBeenCalled();
  });

  it("says whether Catervas stopped, so that nothing is deleted while it runs", async () => {
    for (const stopped of [true, false]) {
      const { host, far } = computer();
      const opening = Connection.open(host, archive);
      far.send(ready);
      await soon();
      const stopping = (await opening).stop();
      far.send({ type: "stopped", stopped });
      await soon();
      expect(await stopping).toBe(stopped);
    }
  });

  it("says why an update failed, and stays open", async () => {
    const { host, far, child } = computer();
    const opening = Connection.open(host, archive);
    far.send(ready);
    await soon();
    const connection = await opening;
    const replacing = connection.replace().catch((error: Error) => error.message);
    await soon();
    far.send({ type: "problem", text: "The Catervas that runs did not stop." });
    await soon();
    expect(await replacing).toBe("The Catervas that runs did not stop.");
    expect(child.kill).not.toHaveBeenCalled();
    const again = vi.fn();
    connection.on("ready", again);
    far.send({ ...ready, port: 4778 });
    await soon();
    expect(again).toHaveBeenCalledTimes(1);
    expect(connection.ready.port).toBe(4778);
    connection.close();
  });

  it("says when an update did not work and the earlier Catervas goes on", async () => {
    const { host, far } = computer();
    const opening = Connection.open(host, archive);
    far.send({ ...ready, version: "0.9.0", newer: "1.0.0", returned: true });
    await soon();
    expect((await opening).ready).toMatchObject({ version: "0.9.0", newer: "1.0.0", returned: true });
    const usual = computer();
    const second = Connection.open(usual.host, archive);
    usual.far.send(ready);
    await soon();
    expect((await second).ready.returned).toBe(false);
  });

  it("counts as lost when nothing answers any more, as after the computer slept", async () => {
    const { host, far, heard } = computer();
    const opening = Connection.open(host, archive);
    far.send(ready);
    await soon();
    const connection = await opening;
    const lost = vi.fn();
    connection.on("lost", lost);
    connection.ping(8_000);
    await soon();
    expect(heard.at(-1)).toEqual({ type: "ping" });
    far.send({ type: "pong" });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(lost).not.toHaveBeenCalled();
    connection.ping(8_000);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(lost).toHaveBeenCalledTimes(1);
  });
});
