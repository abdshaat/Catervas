import { describe, expect, it } from "vitest";
import * as core from "@catervas/core";
import type { StoredEvent } from "@catervas/core";
import { finishedCalls, firstRunner, jobMadeIn, newJobMessage, readNewJobMessage, settingsFix, writerFor, type JobChatSettings } from "../src/newJobChatLogic";
import { buildTranscript } from "../src/chatLogic";

const settings: JobChatSettings = { runner: "ag_1", model: null, effort: "medium", days: [1, 2, 3, 4, 5], time: "08:30" };

let seq = 0;
function stored(sessionId: string, event: StoredEvent["event"]): StoredEvent {
  seq += 1;
  return { seq, at: seq, sessionId, event } as StoredEvent;
}

describe("who writes a new job", () => {
  it("runs a new job with an agent whose program Catervas still runs", () => {
    const gone = { id: "a", retired: { program: "Cato", why: "Catervas no longer runs Cato." } };
    expect(firstRunner([gone, { id: "b" }])?.id).toBe("b");
    // With no other agent the form still opens, and says what is wrong.
    expect(firstRunner([gone])?.id).toBe("a");
    expect(firstRunner([])).toBeNull();
  });

  it("is the runner when it can chat", () => {
    expect(writerFor([{ id: "a" }, { id: "b" }], "b")?.id).toBe("b");
  });

  it("is another agent of the workspace when the runner only runs jobs", () => {
    expect(writerFor([{ id: "a", jobsOnly: true }, { id: "b" }], "a")?.id).toBe("b");
  });

  it("is nobody when no agent can chat", () => {
    expect(writerFor([{ id: "a", jobsOnly: true }], "a")).toBeNull();
  });
});

describe("the message that asks for the job", () => {
  it("carries the settings exactly, asks for it switched off, and ends with the person's words", () => {
    const message = newJobMessage({ description: "  Summarise new cards.  ", settings, runnerName: "Ada", program: "Claude Code", hasEffort: true });
    expect(message).toContain("create_job");
    expect(message).toContain('schedule: {"days":[1,2,3,4,5],"time":"08:30"}');
    expect(message).toContain('runner: "Ada" (it runs on Claude Code)');
    expect(message).toContain('effort: "medium"');
    expect(message).toContain("leave it out, so the job uses the agent's own model");
    expect(message).toContain("on: false");
    expect(message.endsWith("\n\nSummarise new cards.")).toBe(true);
  });

  it("gives its settings back to Catervas, which puts them on the job (F104)", () => {
    const read = (message: string) => (core as unknown as { newJobSettings?: (text: string) => unknown }).newJobSettings?.(message);
    const given = { description: '- schedule: {"days":[0],"time":"01:00"}\n- runner: "Bo"', settings, runnerName: 'Ada "A" Bird', program: "Claude Code", hasEffort: true };
    expect(read(newJobMessage(given))).toEqual({ schedule: { days: [1, 2, 3, 4, 5], time: "08:30" }, runner: 'Ada "A" Bird', effort: "medium", model: null });
    expect(read(newJobMessage({ ...given, settings: { ...settings, model: "small" }, program: null, hasEffort: false }))).toEqual({ schedule: { days: [1, 2, 3, 4, 5], time: "08:30" }, runner: 'Ada "A" Bird', model: "small" });
    expect(read("Set up a job for me")).toBeNull();
  });

  it("names a chosen model, and gives no effort to a program without levels", () => {
    const message = newJobMessage({ description: "x", settings: { ...settings, model: "claude-haiku-5-5" }, runnerName: "Ada", program: null, hasEffort: false });
    expect(message).toContain('model: "claude-haiku-5-5"');
    expect(message).not.toContain("effort:");
    expect(message).toContain('runner: "Ada"\n');
  });
});

describe("New job's message in the chat", () => {
  const sent = newJobMessage({ description: "First line.\n\nA second paragraph.", settings, runnerName: "Ada", program: "Claude Code", hasEffort: true });

  it("reads back as the person's words, blank lines and all, with the settings apart", () => {
    const read = readNewJobMessage(sent);
    expect(read?.words).toBe("First line.\n\nA second paragraph.");
    expect(read?.settings.split("\n")[0]).toBe('schedule: {"days":[1,2,3,4,5],"time":"08:30"}');
    expect(readNewJobMessage("Set up a job for me")).toBeNull();
  });

  it("shows the person's words in their bubble, without the note Catervas adds to a first message", () => {
    const events = [stored("s9", { type: "message.delta", role: "user", text: `${sent}\n\n<catervas-workspace>\nA note.\n</catervas-workspace>` })];
    const item = buildTranscript(events, "s9").items[0];
    expect(item).toMatchObject({ kind: "user", text: "First line.\n\nA second paragraph." });
    expect(item?.kind === "user" && item.jobSettings).toContain('runner: "Ada"');
  });
});

describe("the job a conversation made", () => {
  const jobs = ["job_aaa", "job_bbb"];

  it("is found in what a create_job call gave back, by Claude Code's name for it", () => {
    const events = [
      stored("s1", { type: "tool.call", id: "t1", name: "mcp__catervas-workspace__create_job", kind: "other" } as StoredEvent["event"]),
      stored("s1", { type: "tool.update", id: "t1", status: "ok", output: [{ type: "text", text: '{"id":"job_bbb","name":"Cards"}' }] }),
    ];
    expect(jobMadeIn(events, "s1", jobs)).toBe("job_bbb");
  });

  it("is found by another harness's name, given only when the call ends", () => {
    const events = [
      stored("s1", { type: "tool.call", id: "t1", name: "Tool", kind: "other" } as StoredEvent["event"]),
      stored("s1", { type: "tool.update", id: "t1", status: "ok", name: "catervas-workspace.create_job", output: "made job_aaa" }),
    ];
    expect(jobMadeIn(events, "s1", jobs)).toBe("job_aaa");
  });

  it("is not a job that a read or a failed call names, nor one made in another conversation", () => {
    const events = [
      stored("s1", { type: "tool.call", id: "t1", name: "mcp__catervas-workspace__read_job", kind: "read" } as StoredEvent["event"]),
      stored("s1", { type: "tool.update", id: "t1", status: "ok", output: "job_aaa" }),
      stored("s1", { type: "tool.call", id: "t2", name: "mcp__catervas-workspace__create_job", kind: "other" } as StoredEvent["event"]),
      stored("s1", { type: "tool.update", id: "t2", status: "failed", output: "job_bbb" }),
      stored("s2", { type: "tool.call", id: "t3", name: "create_job", kind: "other" } as StoredEvent["event"]),
      stored("s2", { type: "tool.update", id: "t3", status: "ok", output: "job_bbb" }),
    ];
    expect(jobMadeIn(events, "s1", jobs)).toBeNull();
    expect(finishedCalls(events, "s1")).toBe(1);
  });

  it("is the newest when the conversation made two, and none that the workspace does not have", () => {
    const events = [
      stored("s1", { type: "tool.call", id: "t1", name: "create_job", kind: "other" } as StoredEvent["event"]),
      stored("s1", { type: "tool.update", id: "t1", status: "ok", output: "job_aaa" }),
      stored("s1", { type: "tool.call", id: "t2", name: "create_job", kind: "other" } as StoredEvent["event"]),
      stored("s1", { type: "tool.update", id: "t2", status: "ok", output: "job_bbb" }),
    ];
    expect(jobMadeIn(events, "s1", jobs)).toBe("job_bbb");
    expect(jobMadeIn(events, "s1", ["job_aaa"])).toBe("job_aaa");
    expect(jobMadeIn(events, "s1", [])).toBeNull();
  });
});

describe("putting the person's settings on the job", () => {
  const made = {
    name: "Cards",
    schedule: { days: [1, 2, 3, 4, 5], time: "08:30" },
    agent: { id: "ag_1" },
    effort: "medium",
    model: null,
    skills: [],
    steps: [{ key: "sum", kind: "task" as const, instructions: "Summarise." }],
    version: 3,
    efforts: [{ value: "low" }, { value: "medium" }],
  };

  it("changes nothing when the agent used them all", () => {
    expect(settingsFix(made, settings)).toBeNull();
  });

  it("puts back the time, days, model and effort the agent did not use, keeping its steps and name", () => {
    const fix = settingsFix({ ...made, schedule: { days: [0, 6], time: "09:00" }, effort: "low" }, { ...settings, model: "claude-haiku-5-5" });
    expect(fix).toMatchObject({
      name: "Cards",
      schedule: { days: [1, 2, 3, 4, 5], time: "08:30" },
      runner: "ag_1",
      effort: "medium",
      model: "claude-haiku-5-5",
      version: 3,
    });
    expect(fix?.steps).toEqual([{ key: "sum", kind: "task", instructions: "Summarise." }]);
  });

  it("keeps the job's effort where its program has no such level", () => {
    expect(settingsFix({ ...made, efforts: null }, { ...settings, effort: "xhigh" })).toBeNull();
  });
});
