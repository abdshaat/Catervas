import { describe, expect, it } from "vitest";
import type { JobStatus, SessionView } from "@catervas/daemon";
import {
  ago,
  countStates,
  jobsTimeZone,
  nextWake,
  recentConversations,
  runningCount,
  stateKey,
  wakeWords,
} from "../src/overview.js";

// Thursday 12 November 2026, 09:30 in the computer's own time.
const now = new Date(2026, 10, 12, 9, 30);

describe("the state an agent is counted under", () => {
  it("counts a question waiting before anything else about a running agent", () => {
    expect(stateKey({ state: "running", activity: "awaiting-approval" })).toBe("wait");
    expect(stateKey({ state: "running", activity: "busy" })).toBe("work");
    expect(stateKey({ state: "running", activity: "idle" })).toBe("run");
  });
  it("counts starting and stopping as working, and an error as a problem", () => {
    expect(stateKey({ state: "starting", activity: "idle" })).toBe("work");
    expect(stateKey({ state: "stopping", activity: "idle" })).toBe("work");
    expect(stateKey({ state: "error", activity: "idle" })).toBe("fail");
    expect(stateKey({ state: "stopped", activity: "idle" })).toBe("idle");
  });
  it("counts an agent waiting for an answer as running, as every screen must", () => {
    expect(
      runningCount([
        { state: "running" },
        { state: "running" },
        { state: "stopped" },
        { state: "starting" },
      ]),
    ).toBe(2);
  });
  it("adds them up", () => {
    expect(
      countStates([
        { state: "running", activity: "idle" },
        { state: "running", activity: "idle" },
        { state: "stopped", activity: "idle" },
      ]),
    ).toEqual({ wait: 0, fail: 0, work: 0, run: 2, idle: 1 });
  });
});

describe("when a schedule would next wake up", () => {
  it("is later today when today is one of its days and the time has not passed", () => {
    expect(nextWake({ days: [4], time: "18:00" }, now)).toEqual(new Date(2026, 10, 12, 18, 0));
  });
  it("skips to the next chosen day once today's time has passed", () => {
    // Weekdays at 07:00, asked on Thursday at 09:30: Friday at 07:00.
    expect(nextWake({ days: [1, 2, 3, 4, 5], time: "07:00" }, now)).toEqual(new Date(2026, 10, 13, 7, 0));
  });
  it("comes round to the same day next week when that is the only day", () => {
    expect(nextWake({ days: [4], time: "07:00" }, now)).toEqual(new Date(2026, 10, 19, 7, 0));
  });
  it("is nothing when no day is chosen", () => {
    expect(nextWake({ days: [], time: "07:00" }, now)).toBeNull();
  });
  it("reads as today, tomorrow or a weekday", () => {
    expect(wakeWords(new Date(2026, 10, 12, 18, 5), now)).toBe("Today 18:05");
    expect(wakeWords(new Date(2026, 10, 13, 7, 0), now)).toBe("Tomorrow 07:00");
    expect(wakeWords(new Date(2026, 10, 17, 7, 0), now)).toBe("Tue 07:00");
  });
});

describe("the time zone of the jobs' wake-up times", () => {
  it("comes with the jobs, as Catervas says it", () => {
    const status = (timeZone?: string) => ({ jobId: "j1", workflowId: "j1", groupId: "g1", agentId: null, enabled: true, effort: "low", ready: true, run: null, last: null, ...(timeZone !== undefined && { timeZone }) }) as unknown as JobStatus;
    expect(jobsTimeZone([status("Europe/Oslo"), status("Europe/Oslo")])).toBe("Europe/Oslo");
    // A status from a Catervas that does not say one yet is passed over.
    expect(jobsTimeZone([status(), status("America/New_York")])).toBe("America/New_York");
  });
  it("is not known while there are no jobs", () => {
    expect(jobsTimeZone([])).toBeUndefined();
  });
});

describe("recent conversations and how long ago", () => {
  const session = (id: string, createdAt: number) => ({ id, title: null, live: true, resumable: true, createdAt, job: null, status: null, pushed: false, pullRequest: null });
  it("takes the newest across every agent", () => {
    const recent = recentConversations(
      [
        { id: "a1", name: "Research" },
        { id: "a2", name: "Support" },
      ],
      { a1: [session("s1", 10), session("s2", 30)], a2: [session("s3", 20)] },
      2,
    );
    expect(recent.map((each) => each.session.id)).toEqual(["s2", "s3"]);
    expect(recent[1]!.agent.name).toBe("Support");
  });
  it("leaves out a conversation in which nobody wrote", () => {
    const empty = { ...session("s4", 40), lastActiveAt: 40, status: null, pushed: false, pullRequest: null } as SessionView;
    const used = { ...empty, id: "s5", title: "Menu" };
    expect(recentConversations([{ id: "a1", name: "Research" }], { a1: [empty, used] }, 5).map((each) => each.session.id)).toEqual(["s5"]);
  });
  it("says how long ago in plain words", () => {
    const at = now.getTime();
    expect(ago(at - 20_000, at)).toBe("Just now");
    expect(ago(at - 5 * 60_000, at)).toBe("5 min ago");
    expect(ago(at - 3 * 3_600_000, at)).toBe("3 h ago");
    expect(ago(new Date(2026, 10, 11, 20).getTime(), at)).toBe("Yesterday");
  });
});

