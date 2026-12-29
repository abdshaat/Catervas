import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { WaitingItem } from "@catervas/core";
import { endedTaskIds, WaitingTracker } from "../src/waiting.js";

function tracker(recordsDir: string | null = null, clock = { now: 1_000_000 }) {
  const sent: WaitingItem[][] = [];
  const waits = new WaitingTracker((_, items) => sent.push(items), recordsDir, () => clock.now);
  return { waits, sent, clock };
}

describe("reading Claude Code's notices of tasks that ended", () => {
  it("takes a notice with a status, as the record keeps it inside JSON", () => {
    const line = JSON.stringify({
      type: "queue-operation",
      content: "<task-notification>\n<task-id>b5wjdp39r</task-id>\n<tool-use-id>t1</tool-use-id>\n<status>completed</status>\n<result>quoted <task-notification><task-id>fake</task-id><status>x</status></task-notification></result>\n</task-notification>",
    });
    expect(endedTaskIds(line)).toEqual(["b5wjdp39r"]);
  });

  it("passes over a notice without a status, which comes while the task still runs, and the tool's description", () => {
    const text = "<task-notification>\\n<task-id>w1</task-id>\\n<event>line</event>\\n</task-notification> A <task-notification> arrives when the workflow completes.";
    expect(endedTaskIds(text)).toEqual([]);
  });
});

describe("what still runs in a conversation that does not wait", () => {
  it("counts a command from before a stop, and one of a subagent, until the record says that it ended", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-"));
    const { waits, clock } = tracker(dir);
    expect(waits.running("s1")).toBe(false);
    waits.toolResult("s1", "Bash", { stdout: "", backgroundTaskId: "b1" }, null);
    waits.clear("s1");
    waits.left("s1", "b2");
    expect(waits.list("s1")).toEqual([]);
    expect(waits.running("s1")).toBe(true);
    const ended = (id: string) => JSON.stringify({ content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>` }) + "\n";
    fs.mkdirSync(path.join(dir, "project"));
    fs.writeFileSync(path.join(dir, "project", "s1.jsonl"), ended("b1"));
    expect(waits.running("s1")).toBe(true);
    // The end of the other one was never told. It does not hold the conversation for ever.
    clock.now += 6 * 60 * 60_000;
    expect(waits.running("s1")).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("a subagent in the background that ended", () => {
  it.each([["failed", ["a1"]], ["killed", ["a1"]], ["completed", []]] as const)("is told with how it ended: %s", (status, unfinished) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-"));
    const told: unknown[] = [];
    const waits = new WaitingTracker((...given: unknown[]) => told.push(given[2]), dir);
    waits.toolResult("s1", "Agent", { isAsync: true, agentId: "a1" }, null);
    fs.mkdirSync(path.join(dir, "project"));
    fs.writeFileSync(path.join(dir, "project", "s1.jsonl"), JSON.stringify({ content: `<task-notification>\n<task-id>a1</task-id>\n<status>${status}</status>\n</task-notification>` }) + "\n");
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toEqual([]);
    expect(told).toEqual([undefined, unfinished]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("what a conversation waits on", () => {
  it("notes a command left running, and drops it once the record says it ended", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-"));
    const { waits, sent } = tracker(dir);
    waits.toolResult("s1", "Bash", { stdout: "", backgroundTaskId: "b1" }, null);
    expect(waits.list("s1")).toEqual([{ kind: "command", id: "b1", until: null }]);
    // The harness takes the conversation up by itself, which is the agent working.
    waits.activity("s1", false);
    expect(waits.list("s1").map((item) => item.kind)).toEqual(["own-turn", "command"]);
    fs.mkdirSync(path.join(dir, "project"));
    fs.writeFileSync(path.join(dir, "project", "s1.jsonl"), JSON.stringify({ content: "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>" }) + "\n");
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toEqual([]);
    expect(sent.at(-1)).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("sees a notice however much the harness writes after it before its turn ends", () => {
    // As on 21 November: a command ended early in a long reply, and the record grew by over a megabyte before
    // the reply ended. Only the last 512 KB was read then, so the notice was missed and the mark stayed on.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-"));
    fs.mkdirSync(path.join(dir, "project"));
    const record = path.join(dir, "project", "s1.jsonl");
    fs.writeFileSync(record, JSON.stringify({ old: "x".repeat(1000) }) + "\n");
    const { waits } = tracker(dir);
    waits.toolResult("s1", "Bash", { backgroundTaskId: "early" }, null);
    waits.toolResult("s1", "Bash", { backgroundTaskId: "late" }, null);
    const notice = (id: string) => JSON.stringify({ content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>` }) + "\n";
    fs.appendFileSync(record, notice("early"));
    for (let i = 0; i < 30; i++) fs.appendFileSync(record, JSON.stringify({ blob: "y".repeat(50_000) }) + "\n");
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toEqual([{ kind: "command", id: "late", until: null }]);
    // A later look reads only what was written since, and still finds the next notice.
    fs.appendFileSync(record, notice("late"));
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("leaves a line still being written for the next look, so that a notice is never cut in two", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-"));
    fs.mkdirSync(path.join(dir, "project"));
    const record = path.join(dir, "project", "s1.jsonl");
    fs.writeFileSync(record, "");
    const { waits } = tracker(dir);
    waits.toolResult("s1", "Bash", { backgroundTaskId: "b9" }, null);
    fs.appendFileSync(record, '{"content":"<task-notification>\\n<task-id>b9</task-id>\\n<status>comp');
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toHaveLength(1);
    fs.appendFileSync(record, 'leted</status>\\n</task-notification>"}\n');
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps one wake-up at a time, ends it when its turn comes, and forgets one that never came", () => {
    const { waits, clock } = tracker();
    waits.toolResult("s1", "ScheduleWakeup", { scheduledFor: clock.now + 60_000 }, null);
    waits.toolResult("s1", "ScheduleWakeup", { scheduledFor: clock.now + 120_000 }, null);
    expect(waits.list("s1")).toEqual([{ kind: "wakeup", id: "wakeup", until: clock.now + 120_000 }]);
    // A turn of its own before the time is something else, and leaves the wake-up in place.
    waits.activity("s1", false);
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toHaveLength(1);
    clock.now += 120_000;
    waits.activity("s1", false);
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toEqual([]);

    waits.toolResult("s2", "ScheduleWakeup", { scheduledFor: clock.now + 1_000 }, null);
    clock.now += 10 * 60_000;
    waits.cycleEnded("s2");
    expect(waits.list("s2")).toEqual([]);
  });

  it("ends a watch at its time limit, and a task the agent stopped", () => {
    const { waits, clock } = tracker();
    waits.toolResult("s1", "Monitor", { taskId: "m1", timeoutMs: 300_000, persistent: false }, null);
    waits.toolResult("s1", "Bash", { backgroundTaskId: "b2" }, null);
    waits.toolResult("s1", "TaskStop", { task_id: "b2", message: "stopped" }, null);
    expect(waits.list("s1")).toEqual([{ kind: "watch", id: "m1", until: clock.now + 300_000 }]);
    clock.now += 300_001;
    waits.cycleEnded("s1");
    expect(waits.list("s1")).toEqual([]);
  });

  it("does not count what a message from Catervas is being answered with, and lets Stop drop everything", () => {
    const { waits } = tracker();
    waits.activity("s1", true);
    expect(waits.list("s1")).toEqual([]);
    waits.toolResult("s1", "Agent", { isAsync: true, status: "async_launched", agentId: "a1" }, null);
    waits.toolResult("s2", "Bash", { backgroundTaskId: "b3" }, null);
    waits.handedBack("s1", "a1");
    expect(waits.list("s1")).toEqual([]);
    waits.clear("s2");
    expect(waits.list("s2")).toEqual([]);
  });
});
