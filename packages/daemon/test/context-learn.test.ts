import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ContextFile, ContextProposal } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import type { ContextFaults, ContextList } from "../src/context/context-center.js";
import { ContextLearn, LEARN_EVERY_MS, LEARN_JOB, LEARN_SOURCE, learnReader, learnRuns, learnStep, type LearnRun } from "../src/context/learn.js";
import type { Wakeups, WakeupsFor } from "../src/wakeups.js";
import { Client, tempHome } from "./helpers.js";

/*
 * The job context-learn (spec "Context center: each project's context", "How the
 * context improves itself", 6, and finished check 13): a week after the first fault, Catervas starts a run that reads
 * the conversations that failed, and the run proposes one trap item with both runs as evidence. The faults here are
 * recorded in the Context center directly (the factory's record_evidence, their first source, left with the factory),
 * and the proposals go through
 * the workspace connector with the run's conversation in the header, as the run's agent sends them.
 */

const DAY = 24 * 60 * 60 * 1000;

describe("the runs context-learn reads", () => {
  it("groups the records by conversation, the newest first, with the card each came from", () => {
    const runs = learnRuns([
      { fault: "task kcard_1: requirement R1", conversation: "sess_a", text: "Attempt 1 failed.", source: "card kcard_1", at: 10 },
      { fault: "verify: lint", conversation: "sess_a", text: "Lint failed.", source: "", at: 12 },
      { fault: "task kcard_1: requirement R1", conversation: "sess_b", text: "Attempt 2 failed.", source: "card kcard_1", at: 20 },
    ]);
    expect(runs.map((run) => [run.conversation, run.source, run.at, run.faults.length])).toEqual([
      ["sess_b", "card kcard_1", 20, 1],
      ["sess_a", "card kcard_1", 12, 2],
    ]);
  });

  it("leaves the oldest runs out of a step that would be too long, never the rules or the memory's traps at its end", () => {
    const runs: LearnRun[] = Array.from({ length: 30 }, (_, index) => ({
      conversation: `sess_${index}`,
      source: "card kcard_1",
      at: 1_000 - index,
      faults: [{ fault: `task kcard_1: requirement R${index}`, text: "x".repeat(600) }],
    }));
    const { text, listed } = learnStep(runs, { traps: ["- [ctx_aaaaaaaa · trap · 2026-12-14] Set TEST_DB before the tests."], notes: ["catervas/shop/billing"] });
    expect(text.length).toBeLessThanOrEqual(9_800);
    expect(listed.length).toBeGreaterThan(1);
    expect(listed.length).toBeLessThan(30);
    expect(listed.map((run) => run.conversation)).toEqual(runs.slice(0, listed.length).map((run) => run.conversation));
    expect(text).toContain(`${listed.length} are listed, the newest of 30`);
    expect(text).toContain("Set TEST_DB before the tests.");
    expect(text.endsWith("The code map notes: catervas/shop/billing.")).toBe(true);
    expect(text).not.toContain(`conversation sess_${listed.length} `);
  });
});

describe("who reads the conversations that failed", () => {
  const member = (id: string, type: string, more: object = {}) => ({ id, runtime: { type }, harness: { id: "claude-code" }, ...more });
  const threads: Record<string, string[]> = { home: ["h1", "h2"], box: ["b1"] };
  const holds = (agentId: string, conversation: string) => threads[agentId]?.includes(conversation) === true;

  it("is the first agent of the workspace when every conversation is of an agent on this computer", () => {
    expect(learnReader([member("home", "local"), member("box", "docker")], ["h1", "h2"], holds)).toEqual({ runner: "home", conversations: ["h1", "h2"] });
  });

  it("is an agent in a container as soon as one of them comes from a container, so that none is lost", () => {
    expect(learnReader([member("home", "local"), member("box", "docker")], ["h1", "b1"], holds)).toEqual({ runner: "box", conversations: ["h1", "b1"] });
  });

  it("is an agent on this computer without the others, when no agent in a container can read them", () => {
    expect(learnReader([member("home", "local"), member("box", "docker", { jobsOnly: true })], ["h1", "b1", "h2"], holds)).toEqual({ runner: "home", conversations: ["h1", "h2"] });
    // Of a deleted conversation nobody knows whose it was.
    expect(learnReader([member("home", "local")], ["h1", "gone"], holds)).toEqual({ runner: "home", conversations: ["h1"] });
  });

  it("is the first agent, for all of them, when that one is in a container", () => {
    expect(learnReader([member("box", "docker"), member("home", "local")], ["h1", "b1"], holds)).toEqual({ runner: "box", conversations: ["h1", "b1"] });
  });
});

describe("context-learn on the installed version", () => {
  let home: string;
  let client: Client;
  let agent: AgentView;
  let group: GroupView;

  const context = (path = "") => `/api/workspaces/${group.id}/context${path}`;
  const proposals = async (state?: string) => (await client.call<{ proposals: ContextProposal[] }>("GET", context(`/proposals${state ? `?state=${state}` : ""}`))).proposals;
  const memory = async () => {
    const id = (await client.call<ContextList>("GET", context())).files.find((file) => file.kind === "memory")!.id;
    return client.call<ContextFile>("GET", context(`/files/${id}`));
  };

  /** Call a tool of the workspace connector as the agent does, from the conversation named. */
  async function callTool(conversation: string, name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; text: string }> {
    const plain = await client.newSession(agent.id);
    const servers = JSON.parse(await client.ask(agent.id, plain.id, "connectors")) as { name: string; url: string; headers: { name: string; value: string }[] }[];
    const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
    const headers = Object.fromEntries(server.headers.map((header) => [header.name, header.name.toLowerCase() === "x-catervas-conversation" ? conversation : header.value]));
    const response = await fetch(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const result = (await response.json()).result as { isError?: boolean; content: { text: string }[] };
    return { isError: result.isError, text: result.content[0]!.text };
  }

  /** The conversation of the run Catervas started, once the run has opened it. */
  async function runConversation(runId: string): Promise<string> {
    for (let tries = 0; tries < 200; tries++) {
      const found = [...client.daemon.manager.store.runSessions(agent.id)].find(([, run]) => run.runId === runId);
      if (found) return found[0];
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("The learning run opened no conversation.");
  }

  /**
   * A fault that repeats across conversations, recorded in the Context center as a failed run records it. The
   * software factory's failed attempts were the first source of faults and left Catervas with it (19 December 2026);
   * the Context center's faults, their count and the learning job stay.
   */
  function faults() {
    return {
      attempt: (conversation: string, text: string) =>
        client.daemon.manager.context.recordFault(group.id, { fault: "test: login", conversation, text, source: "job Nightly tests" }),
    };
  }

  /** A ContextLearn on the daemon's Context center with its own clock and wake-ups, to let a week pass in the test. */
  function learnWithClock(start: number) {
    let now = start;
    const kept = new Map<string, number>();
    let onWake: (key: string) => void = () => {};
    const wakeupsFor: WakeupsFor = (_scope, wake) => {
      onWake = wake;
      const wakeups: Wakeups = {
        set: (key, at) => void kept.set(key, at),
        clear: (key) => void kept.delete(key),
        has: (key) => kept.has(key),
        keys: () => [...kept.keys()],
        start: () => {},
        close: () => {},
      };
      return wakeups;
    };
    const manager = client.daemon.manager;
    const learn = new ContextLearn(manager.context, { book: manager.jobBook, runner: () => agent.id, wakeupsFor }, { now: () => now });
    return {
      learn,
      kept,
      /** Let time pass to `at`, and let each wake-up that is due go off, as the timer does. */
      passTo(at: number) {
        now = at;
        for (const [key, due] of [...kept]) {
          if (due <= at) {
            kept.delete(key);
            onWake(key);
          }
        }
      },
    };
  }

  beforeAll(async () => {
    home = tempHome();
    client = new Client(await startDaemon({ home, port: 0 }));
  });

  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("counts a fault that a second conversation hits as a repeat, and each conversation only once", async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Faults" });
    agent = await client.createAgent({ name: "cato-faults", groupId: group.id });
    const run = faults();
    expect(run.attempt("sess_faults_1", "pnpm test failed: the login test needs the TEST_DB variable.")).toBe(true);
    expect(run.attempt("sess_faults_2", "pnpm test failed again: TEST_DB is not set in the worktree.")).toBe(true);
    // The same conversation hitting the same fault again counts once.
    expect(run.attempt("sess_faults_2", "pnpm test failed a third time.")).toBe(false);
    const counted = await client.call<ContextFaults>("GET", context("/faults"));
    expect(counted.repeats).toBe(1);
    expect(counted.faults).toMatchObject([{ fault: "test: login", conversations: 2 }]);
    const records = client.daemon.manager.context.faultRecords(group.id, 0);
    expect(records.map((record) => [record.conversation, record.source])).toEqual([
      ["sess_faults_1", "job Nightly tests"],
      ["sess_faults_2", "job Nightly tests"],
    ]);
    expect(records[0]!.text).toMatch(/^pnpm test failed: the login test/);
    // A fault needs its key and its conversation.
    expect(() => client.daemon.manager.context.recordFault(group.id, { fault: " ", conversation: "sess_x" })).toThrow();
    expect(client.daemon.manager.context.faultRecords(group.id, 0)).toHaveLength(2);
    // The first fault set the weekly look of the daemon's own learning job.
    expect(client.daemon.manager.store.wakeups("context-learn").some((look) => look.key === group.id)).toBe(true);
  });

  it("finished check 13: after a week with two failed runs of the same fault, it proposes one trap item with both runs as evidence", async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Learning" });
    agent = await client.createAgent({ name: "cato-learn", groupId: group.id });
    const start = Date.now();
    const clock = learnWithClock(start);
    const run = faults();

    // The first failed run sets a look a week later. The second leaves it where it is.
    run.attempt("sess_learn_a", "pnpm test failed: the login test needs the TEST_DB variable.");
    expect(clock.kept.get(group.id)).toBe(start + LEARN_EVERY_MS);
    clock.passTo(start + 2 * DAY);
    run.attempt("sess_learn_b", "pnpm test failed again: TEST_DB is not set in the worktree.");
    expect(clock.kept.get(group.id)).toBe(start + LEARN_EVERY_MS);
    // Nothing starts before the week is over.
    clock.passTo(start + 6 * DAY);
    expect(client.daemon.manager.context.contextJob(group.id, LEARN_JOB)).toBeNull();

    clock.passTo(start + LEARN_EVERY_MS);
    const kept = client.daemon.manager.context.contextJob(group.id, LEARN_JOB)!;
    expect(kept.runId).toBeTruthy();
    expect(client.daemon.manager.context.learnRun(group.id, kept.runId!)).toEqual(["sess_learn_a", "sess_learn_b"]);
    // Catervas made its own job, switched off so that it never wakes on its schedule, and wrote the runs into its step.
    const job = client.daemon.manager.jobBook.detail(kept.jobId);
    expect(job.name).toBe(LEARN_JOB);
    expect(job.on).toBe(false);
    const step = job.steps.find((each) => each.kind === "task")!;
    expect(step.instructions).toMatch(/Run \d: conversation sess_learn_a \(job Nightly tests\)/);
    expect(step.instructions).toMatch(/Run \d: conversation sess_learn_b \(job Nightly tests\)/);
    expect(step.instructions).toContain("TEST_DB is not set in the worktree");
    expect(step.instructions).toMatch(/fewer than two of the runs/);

    const conversation = await runConversation(kept.runId!);
    const trap = {
      file: "memory",
      action: "add",
      kind: "trap",
      text: "The login tests need TEST_DB. Set it in the worktree before pnpm test.",
      reason: "Two runs of the login task failed on the same missing variable.",
      evidence: "conversation sess_learn_a (job Nightly tests): pnpm test failed, TEST_DB missing; conversation sess_learn_b (job Nightly tests): the same.",
    };
    // A trap needs two of the run's conversations, and the job only adds traps, in the memory or a code map note.
    const one = await callTool(conversation, "propose_context_change", { ...trap, evidence: "conversation sess_learn_a: TEST_DB missing." });
    expect(one.isError).toBe(true);
    expect(one.text).toMatch(/at least two of the runs/);
    const lookalike = await callTool(conversation, "propose_context_change", { ...trap, evidence: "sess_learn_a and sess_learn_bb" });
    expect(lookalike.isError).toBe(true);
    expect((await callTool(conversation, "propose_context_change", { ...trap, kind: "person-rule" })).text).toMatch(/only proposes items of the kind trap/);
    expect((await callTool(conversation, "propose_context_change", { ...trap, action: "remove", item: "ctx_aaaaaaaa" })).text).toMatch(/only adds trap items/);
    expect((await callTool(conversation, "propose_context_change", { ...trap, file: "project" })).text).toMatch(/memory .* or in a code map note/);

    const answer = await callTool(conversation, "propose_context_change", trap);
    expect(answer.isError).toBeFalsy();
    expect(JSON.parse(answer.text).state).toBe("waiting");
    // One trap: the same runs do not back a second proposal.
    const again = await callTool(conversation, "propose_context_change", { ...trap, text: "Set TEST_DB before the tests." });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/already back the proposal .* \(waiting\)/);

    const waiting = await proposals("waiting");
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ action: "add", kind: "trap", source: LEARN_SOURCE, evidence: trap.evidence });
    const before = await memory();
    // No second run while its proposal waits.
    expect(clock.learn.check(group.id, start + 2 * LEARN_EVERY_MS)).toEqual({ skipped: "Proposals of the last learning run still wait for the person." });

    await client.call("POST", context(`/proposals/${waiting[0]!.id}/approve`));
    const after = await memory();
    expect(after.version).toBe(before.version + 1);
    expect(after.items!.at(-1)).toMatchObject({ kind: "trap", text: trap.text, source: LEARN_SOURCE });
    // No second run within a week of the last. The Context center records the start by its own clock, the real one.
    const startedAt = client.daemon.manager.context.contextJob(group.id, LEARN_JOB)!.startedAt!;
    expect(clock.learn.check(group.id, startedAt + 3 * DAY)).toEqual({ skipped: "The learning job ran less than a week ago." });
  });

  it("starts no run when only one conversation failed", async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Once" });
    agent = await client.createAgent({ name: "cato-once", groupId: group.id });
    const start = Date.now();
    const clock = learnWithClock(start);
    faults().attempt("sess_once", "pnpm test failed: a typing mistake.");
    clock.passTo(start + LEARN_EVERY_MS);
    expect(client.daemon.manager.context.contextJob(group.id, LEARN_JOB)).toBeNull();
    expect(clock.learn.check(group.id, start + LEARN_EVERY_MS)).toEqual({ skipped: "Only one conversation failed, so no fault can repeat yet." });
    // It looks again later, because the fault can still repeat.
    expect(clock.kept.get(group.id)).toBe(start + LEARN_EVERY_MS + DAY);
  });
});
