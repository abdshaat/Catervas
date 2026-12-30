import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StoredEvent } from "@catervas/core";
import type { JobRunBrief, JobSummary, SessionView } from "@catervas/daemon";
import * as edit from "../src/jobEdit";
import * as parts from "../src/JobParts";
import * as writing from "../src/newJobChatLogic";
import * as schedule from "../src/scheduleLogic";
import * as list from "../src/ScheduleList";

/* What a person met on Schedule in the user test of 29 December 2026. */

// Each part is read by its name, so that a part that is not there fails the test that needs it, and not the whole file.
const part = <T,>(from: object, name: string) => (from as Record<string, T>)[name];
const call = (from: object, name: string, ...given: unknown[]): unknown => part<(...args: unknown[]) => unknown>(from, name)?.(...given);
const drawn = (from: object, name: string, props: object): string => {
  const found = part<ComponentType<object>>(from, name);
  return found ? renderToStaticMarkup(createElement(found, props)) : "";
};
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

const run = (more: Partial<JobRunBrief> = {}): JobRunBrief => ({ runId: "run_1", result: "done", state: "done", at: Date.now() - 60_000, durationMs: 2_000, atStep: null, reason: null, agentId: "a1", sessionId: null, chatDeleted: false, ...more });
const job = (recentRuns: JobRunBrief[]): JobSummary => ({ id: "job_1", name: "Back up", recentRuns }) as unknown as JobSummary;

describe("a run in the list of a job", () => {
  const atStep = { number: 1, label: "Write" };
  it("is not said to have ended while it goes or waits (F117)", () => {
    expect(call(schedule, "runStepWords", { result: "running", atStep })).toBe("Now at step 1: Write");
    expect(call(schedule, "runStepWords", { result: "waiting-for-you", atStep })).toBe("Waits for you at step 1: Write");
    expect(call(schedule, "runStepWords", { result: "failed", atStep })).toBe("Ended at step 1: Write");
    expect(call(schedule, "runStepWords", { result: "done", atStep })).toBeNull();
    expect(call(schedule, "runStepWords", { result: "failed", atStep: null })).toBeNull();
  });

  it("is not counted as 0 of 0 while no run has finished (F117)", () => {
    expect(call(schedule, "finishedWords", { done: 0, counted: 0 })).toBeNull();
    expect(call(schedule, "finishedWords", { done: 0, counted: 2 })).toBe("0 of 2");
  });

  it("opens in place on Every run when it has no conversation (F106)", () => {
    const code = drawn(list, "EveryRun", { jobs: [job([run()])], onClose: () => undefined });
    expect(code).toContain("Back up");
    expect(code).not.toContain('disabled=""');
    expect(code).toContain('aria-expanded="false"');
    const chat = drawn(list, "EveryRun", { jobs: [job([run({ sessionId: "ses_1" })])], onClose: () => undefined });
    expect(chat).toContain("Back up");
    expect(chat).not.toContain("aria-expanded");
  });

  it("shows why it ended, what each step gave back and which files changed (F106, F120)", () => {
    const details = words(
      drawn(parts, "RunDetails", {
        run: { reason: "It was stopped.", chatDeleted: false, reports: [{ pass: 1, stepId: "s", label: "Copy", result: "done", summary: "42 files" }], files: ["/home/ann/shop/notes/sentence.md", "/tmp/other.md"] },
        folder: "/home/ann/shop",
      }),
    );
    expect(details).toContain("It was stopped.");
    expect(details).toContain("Copy: done 42 files");
    expect(details).toContain("Files it changed: notes/sentence.md, /tmp/other.md");
    expect(words(drawn(parts, "RunDetails", { run: { reason: null, chatDeleted: false, reports: [] }, folder: null }))).toBe("This run left no report.");
  });
});

describe("the words of the job's page", () => {
  it("say when a change counts, for a new job and for one that exists (F33)", () => {
    expect(call(edit, "saveWords", true)).toBe("This job does not exist yet. Press Make the job to save it.");
    expect(call(edit, "saveWords", false)).toBe("You changed this job. Your changes count after you press Save changes.");
  });

  it("say that the person's own comments do not start the job (F103)", () => {
    expect(call(edit, "ownCommentWords", "ann")).toBe("A comment that you write on GitHub as ann does not start this job. This workspace works as ann, so Catervas cannot tell your comments from those of the agent.");
    expect(call(edit, "ownCommentWords", null)).toBe("A comment from the GitHub account of this workspace does not start this job.");
  });
});

describe("a job that an agent writes", () => {
  const session = (id: string, more: object): SessionView => ({ id, status: "done", createdAt: 1, ...more }) as unknown as SessionView;
  const agents = [{ id: "a1", name: "Ada" }, { id: "a2", name: "Bo" }];

  it("is found again in the conversations of the workspace's agents, the newest first (F96, F116)", () => {
    const sessions = {
      a1: [session("one", { making: "job", createdAt: 5 }), session("two", {}), session("three", { making: "loop" })],
      a2: [session("four", { making: "job", status: "working", createdAt: 9 })],
      a3: [session("five", { making: "job" })],
    };
    expect(call(schedule, "makingOf", "job", agents, sessions)).toEqual([
      { agentId: "a2", agentName: "Bo", sessionId: "four", status: "working" },
      { agentId: "a1", agentName: "Ada", sessionId: "one", status: "done" },
    ]);
    expect(call(schedule, "makingOf", "loop", agents, sessions)).toEqual([{ agentId: "a1", agentName: "Ada", sessionId: "three", status: "done" }]);
    expect(call(schedule, "makingOf", "job", agents, {})).toEqual([]);
  });

  it("says how the writing stands (F96)", () => {
    expect(call(writing, "jobWritingWords", "Ada", "working")).toEqual({ text: "Ada writes a new job now. It appears here, switched off, when it is made.", failed: false });
    expect(call(writing, "jobWritingWords", "Ada", "waiting")).toEqual({ text: "Ada waits for your answer before it makes the new job.", failed: false });
    expect(call(writing, "jobWritingWords", "Ada", "done")).toEqual({ text: "Ada finished, but made no job. Open the conversation, or describe the job again.", failed: true });
  });

  it("keeps the time that the person gave in a later message (F104)", () => {
    const said = (sessionId: string, text: string, role = "user") => ({ sessionId, event: { type: "message.delta", role, text } }) as unknown as StoredEvent;
    const first = said("s", "Set up a new job in this workspace with create_job, for what I describe below.");
    expect(call(writing, "wroteAgain", [first, said("s", "Yes", "agent"), said("t", "Ten o'clock.")], "s")).toBe(false);
    expect(call(writing, "wroteAgain", [first, said("s", "Ten o'clock.")], "s")).toBe(true);
  });
});
