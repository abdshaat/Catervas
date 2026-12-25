import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, GroupView, JobRunView, JobStatus, JobSummary } from "../src/index.js";
import type { JobDetail, JobRunEntry } from "../src/job-book.js";
import { startDaemon } from "../src/index.js";
import { modelRefusal } from "../src/job-runs.js";
import type { Store } from "../src/store.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * A job's run at a usage limit, a job given to another agent, and a run whose conversation was deleted. On 25 December
 * 2026 the owner's job met "You've hit your 5-hour limit": Catervas sent the step four times in four seconds, the job
 * failed again with another agent, and the Schedule still led to the conversation after it was deleted.
 */
const clock = { offset: 0 };
const now = () => Date.now() + clock.offset;
const HOUR = 60 * 60_000;
let home: string;
let client: Client;
let port = 0;
const boot = async () => {
  const daemon = await startDaemon({ home, port, jobs: { now } });
  port = daemon.port;
  return new Client(daemon);
};
beforeAll(async () => { home = tempHome(); client = await boot(); });
afterAll(async () => { await client.destroyAll(); await client.daemon.close(); fs.rmSync(home, { recursive: true, force: true }); });

const manager = () => client.daemon.manager;
/** Claude Code's own words for a plan at its limit, with a reset this long from now. */
function limitWords(inMs: number): string {
  const at = new Date(now() + inMs);
  const hour = at.getUTCHours();
  const day = at.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  return `You've hit your 5-hour limit · resets ${inMs > 12 * HOUR ? `${day} ` : ""}${hour % 12 || 12}:${String(at.getUTCMinutes()).padStart(2, "0")}${hour < 12 ? "am" : "pm"} (UTC)`;
}
const folder = (agentId: string) => `${home}/agents/${agentId}/home/.fake`;
/** While this file is there, the stand-in refuses every message with its words. */
function refuse(agentId: string, words: string): void {
  fs.mkdirSync(folder(agentId), { recursive: true });
  fs.writeFileSync(`${folder(agentId)}/at-limit`, words);
}
const accept = (agentId: string) => fs.rmSync(`${folder(agentId)}/at-limit`, { force: true });

const step = (key: string, fake: string) => ({ key, kind: "task", title: key, instructions: `Do ${key}.\nfake: ${fake}` });
const body = (extra: Record<string, unknown> = {}) => ({ name: "Publish the next lesson", schedule: { days: "every day", time: "12:00" }, steps: [step("one", "done first"), step("two", "done second")], ...extra });

async function workspace(name: string, agents = 1): Promise<{ groupId: string; agents: AgentView[] }> {
  const { id: groupId } = await client.call<GroupView>("POST", "/api/groups", { name });
  const made: AgentView[] = [];
  for (let i = 0; i < agents; i++) made.push(await client.createAgent({ groupId, name: `${name}-${i + 1}`, approvals: "auto-all" }));
  return { groupId, agents: made };
}
const makeJob = (groupId: string, runner: string, extra: Record<string, unknown> = {}) => client.call<JobDetail>("POST", `/api/groups/${groupId}/jobs`, body({ runner, ...extra }));
const runNow = (jobId: string) => client.call<JobRunView>("POST", `/api/jobs/${jobId}/run`);
const runs = (jobId: string) => client.call<JobRunEntry[]>("GET", `/api/jobs/${jobId}/runs`);
async function waitRun(jobId: string, done: (run: JobRunEntry) => boolean): Promise<JobRunEntry> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const [run] = await runs(jobId);
    if (run && done(run)) return run;
    if (Date.now() > deadline) throw new Error(`Timed out. The run: ${JSON.stringify(run)}`);
    await sleep(25);
  }
}
const ended = (run: JobRunEntry) => run.endedAt !== null;
const waits = (run: JobRunEntry) => run.endedAt === null && run.reason?.includes("usage limit") === true;
async function sent(agentId: string, sessionId: string): Promise<string[]> {
  return (await client.events(agentId)).flatMap(({ sessionId: of, event }) => (of === sessionId && event.type === "message.delta" && event.role === "user" ? [event.text] : []));
}

describe("a run whose agent is at its usage limit", () => {
  it("sends the step once, waits for the reset, and then finishes", async () => {
    const { groupId, agents: [agent] } = await workspace("Waits");
    refuse(agent!.id, limitWords(HOUR));
    const job = await makeJob(groupId, agent!.id);
    await runNow(job.id);
    const waiting = await waitRun(job.id, waits);
    expect(waiting.reason).toMatch(/^Waits-1 reached its usage limit\. The run goes on by itself after .*\d:\d\d [AP]M\.$/);
    manager().jobs.tick();
    await sleep(300);
    expect(await sent(agent!.id, waiting.sessionId!)).toHaveLength(1);
    accept(agent!.id);
    clock.offset += HOUR + 6 * 60_000;
    manager().jobs.tick();
    const run = await waitRun(job.id, ended);
    expect(run).toMatchObject({ state: "done", reason: null });
    expect(run.reports.map((report) => report.summary)).toEqual(["first", "second"]);
    const messages = await sent(agent!.id, run.sessionId!);
    expect(messages).toHaveLength(3);
    expect(messages[1]).toContain("The usage limit that stopped this step has ended.");
    expect(messages.join()).not.toContain("was cut short");
  });

  it("still waits, and goes on, after Catervas was restarted", async () => {
    const { groupId, agents: [agent] } = await workspace("Restarted");
    refuse(agent!.id, limitWords(HOUR));
    const job = await makeJob(groupId, agent!.id);
    await runNow(job.id);
    await waitRun(job.id, waits);
    await client.daemon.close();
    client = await boot();
    await sleep(300);
    const waiting = await waitRun(job.id, waits);
    expect(await sent(agent!.id, waiting.sessionId!)).toHaveLength(1);
    accept(agent!.id);
    clock.offset += HOUR + 6 * 60_000;
    manager().jobs.tick();
    expect((await waitRun(job.id, ended)).state).toBe("done");
  });

  it("ends at once, with the reason, when the reset is far away or not named", async () => {
    const { groupId, agents: [agent] } = await workspace("Far");
    const job = await makeJob(groupId, agent!.id);
    for (const [words, why] of [[limitWords(40 * HOUR), "more than twelve hours away"], ["You've hit your monthly spend limit", "monthly spend limit"]] as const) {
      refuse(agent!.id, words);
      const { id } = await runNow(job.id);
      const run = await waitRun(job.id, (each) => each.id === id && ended(each));
      expect(run.state).toBe("failed");
      expect(run.reason).toContain(words);
      expect(run.reason).toContain(why);
      expect(await sent(agent!.id, run.sessionId!)).toHaveLength(1);
    }
  });

  it("ends after three refusals in a row", async () => {
    const { groupId, agents: [agent] } = await workspace("Thrice");
    refuse(agent!.id, limitWords(HOUR));
    const job = await makeJob(groupId, agent!.id);
    await runNow(job.id);
    for (let i = 0; i < 2; i++) {
      await waitRun(job.id, waits);
      refuse(agent!.id, limitWords(2 * HOUR + 10 * 60_000));
      clock.offset += HOUR + 6 * 60_000 + i * HOUR + i * 10 * 60_000;
      manager().jobs.tick();
      await client.waitForEvents(agent!.id, (all) => all.filter((each) => each.event.type === "turn.end").length === i + 2);
    }
    const run = await waitRun(job.id, ended);
    expect(run).toMatchObject({ state: "failed" });
    expect(run.reason).toContain("refusal 3 in a row");
  });

  it("goes on at once on the next key of the agent's Model center", async () => {
    const { id: groupId } = await client.call<GroupView>("POST", "/api/groups", { name: "Keys" });
    const agent = await client.createAgent({ groupId, start: false, approvals: "auto-all" });
    const main = manager().modelCenter.addKey(agent.id, { key: "sk-ant-api03-job-main" });
    const spare = manager().modelCenter.addKey(agent.id, { key: "sk-ant-api03-job-spare" });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(manager().modelCenterView(agent.id).agent.sourceId).toBe(main.id);
    refuse(agent.id, limitWords(HOUR));
    const job = await makeJob(groupId, agent.id);
    // The stand-in reads the file for each message, so it goes as soon as the first refusal was said.
    const refused = client.waitForEvents(agent.id, (all) => all.some((each) => each.event.type === "error"));
    await runNow(job.id);
    await refused;
    accept(agent.id);
    const run = await waitRun(job.id, ended);
    expect(run.state).toBe("done");
    expect(manager().modelCenterView(agent.id).agent.sourceId).toBe(spare.id);
  });

  it("does not wait when the person switched off that Catervas goes on after a limit", async () => {
    const { groupId, agents: [agent] } = await workspace("Off");
    await client.call("PATCH", `/api/groups/${groupId}`, { resumeAfterReset: false });
    refuse(agent!.id, limitWords(HOUR));
    const job = await makeJob(groupId, agent!.id);
    await runNow(job.id);
    const run = await waitRun(job.id, ended);
    expect(run.state).toBe("failed");
    expect(run.reason).toContain("set not to go on by itself");
  });

  it("knows the words of a limit, and not those of a fault that may pass", () => {
    expect(modelRefusal("Internal error: You've hit your 5-hour limit · resets 3:20pm (America/New_York)")).toBe("You've hit your 5-hour limit · resets 3:20pm (America/New_York)");
    expect(modelRefusal("Usage limit reached: the model refuses more work for now. It resets at 2026-12-25 20:20 UTC.")).toContain("Usage limit reached");
    expect(modelRefusal('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')).toBeNull();
    expect(modelRefusal("The service is busy, try again later")).toBeNull();
  });
});

describe("a job that goes to another agent", () => {
  it("ends the run that waits for the limit of the agent before, and runs with the new agent", async () => {
    const { groupId, agents: [first, second] } = await workspace("Moved", 2);
    refuse(first!.id, limitWords(HOUR));
    const job = await makeJob(groupId, first!.id);
    const old = await runNow(job.id);
    await waitRun(job.id, waits);
    await client.call("PUT", `/api/jobs/${job.id}`, body({ runner: second!.id }));
    const stopped = await waitRun(job.id, ended);
    expect(stopped).toMatchObject({ id: old.id, state: "stopped" });
    expect(stopped.reason).toContain("The job was given to Moved-2");
    await runNow(job.id);
    expect(await waitRun(job.id, (run) => run.id !== old.id && ended(run))).toMatchObject({ state: "done", agentId: second!.id });
  });

  it("runs on the agent's own model when the job's model is not one the agent offers", async () => {
    const { groupId, agents: [first, second] } = await workspace("Models", 2);
    // Neither agent had a conversation, so the model is kept unchecked, as for an agent on another program.
    const job = await makeJob(groupId, first!.id, { model: "sonnet" });
    await client.call("PUT", `/api/jobs/${job.id}`, body({ runner: second!.id }));
    await runNow(job.id);
    expect(await waitRun(job.id, ended)).toMatchObject({ state: "done", agentId: second!.id });
  });

  it("puts the model back to the agent's own when the new agent is known not to offer it", async () => {
    const { groupId, agents: [first, second] } = await workspace("Known", 2);
    const job = await makeJob(groupId, first!.id, { model: "sonnet" });
    await client.newSession(second!.id);
    expect(await client.call<JobDetail>("PUT", `/api/jobs/${job.id}`, body({ runner: second!.id }))).toMatchObject({ model: null });
  });
});

describe("a run whose conversation was deleted", () => {
  it("keeps its result, and leads to the conversation nowhere", async () => {
    const { groupId, agents: [agent] } = await workspace("Deleted");
    const job = await makeJob(groupId, agent!.id, { steps: [step("one", "failed the page did not open")] });
    await runNow(job.id);
    const run = await waitRun(job.id, ended);
    expect(run).toMatchObject({ chatDeleted: false, sessionIds: [run.sessionId] });
    let told = 0;
    const count = () => { told += 1; };
    manager().jobs.on("jobs", count);
    await client.call("DELETE", `/api/agents/${agent!.id}/sessions/${run.sessionId}`);
    manager().jobs.off("jobs", count);
    expect(told).toBeGreaterThan(0);
    expect((await runs(job.id))[0]).toMatchObject({ id: run.id, state: "failed", sessionId: null, sessionIds: [], reports: [], chatDeleted: true });
    const summary = (await client.call<JobSummary[]>("GET", `/api/groups/${groupId}/jobs`)).find((each) => each.id === job.id)!;
    expect(summary.recentRuns.at(-1)).toMatchObject({ sessionId: null, chatDeleted: true });
    expect((await client.call<JobStatus[]>("GET", "/api/jobs")).find((each) => each.jobId === job.id)!.last!.sessionIds).toEqual([]);
    // The record itself still names it, so that nothing else of the run is lost.
    expect((manager() as unknown as { store: Store }).store.getRun(run.id)!.progress.sessionIds).toHaveLength(1);
  });
});
