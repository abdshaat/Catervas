import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approveRun, FactoryError, moveRun, moveStep, newRun, type Approval, type ContextFile, type ContextProposal, type FactoryRun } from "@catervas/core";
import { startDaemon, WORKSPACE_CONNECTOR, type AgentView, type GroupView } from "../src/index.js";
import type { ContextFaults, ContextList } from "../src/context/context-center.js";
import { ContextLearn, LEARN_EVERY_MS, LEARN_JOB, LEARN_SOURCE, learnRuns, learnStep, recordFailedAttempt, type LearnRun } from "../src/context/learn.js";
import { FactoryTools, type RunStore } from "../src/factory/tools.js";
import type { Wakeups, WakeupsFor } from "../src/wakeups.js";
import { Client, tempHome } from "./helpers.js";

/*
 * The job context-learn (card kcard_9939e3533c, spec "Context center: each project's context for Cato", "How the
 * context improves itself", 6, and finished check 13): a week after the first fault, Catervas starts a run that reads
 * the conversations that failed, and the run proposes one trap item with both runs as evidence. The faults here come
 * from the software factory's record_evidence, as a card's agent records a failed attempt, and the proposals go through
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
    const { text, listed } = learnStep(runs, { traps: ["- [ctx_aaaaaaaa · trap · 2026-12-14] Set TEST_DB before the tests."], notes: ["acme/shop/billing"] });
    expect(text.length).toBeLessThanOrEqual(9_800);
    expect(listed.length).toBeGreaterThan(1);
    expect(listed.length).toBeLessThan(30);
    expect(listed.map((run) => run.conversation)).toEqual(runs.slice(0, listed.length).map((run) => run.conversation));
    expect(text).toContain(`${listed.length} are listed, the newest of 30`);
    expect(text).toContain("Set TEST_DB before the tests.");
    expect(text.endsWith("The code map notes: acme/shop/billing.")).toBe(true);
    expect(text).not.toContain(`conversation sess_${listed.length} `);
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

  /** A software factory run whose one task, card kcard_login, is given to the agent, with record_evidence as the hosts wire it. */
  function factory() {
    const approval: Approval = {
      approvedBy: "p1", approvedAt: 1, specPage: "page_spec", specRevision: 1, repository: "acme/shop", branch: "main",
      tests: ["pnpm test"], repairLimit: 1, budgetCents: null, operations: [],
    };
    let run: FactoryRun = approveRun(newRun({ id: "run1", workspaceId: group.id, applicationId: "app1", now: 1, requirements: [{ id: "R1", text: "Sign in" }] }), approval, 2);
    run = { ...run, steps: [{ id: "s1", runId: "run1", title: "Sign in", cardId: "kcard_login", after: [], covers: ["R1"], state: "waiting", attempt: 0, handover: null }] };
    run = moveRun(moveRun(run, "planning", 3), "executing", 4);
    const store: RunStore = {
      factoryRun: (g, id) => (g === run.workspaceId && id === run.id ? run : null),
      unfinishedFactoryRuns: (g) => (g === run.workspaceId ? [run] : []),
      changeFactoryRun: (g, id, change) => {
        if (g !== run.workspaceId || id !== run.id) throw new FactoryError("There is no such run.");
        run = change(run);
        return run;
      },
    };
    const tools = new FactoryTools(store, {
      cardHolder: () => agent.id,
      failed: (groupId, failure) => recordFailedAttempt(client.daemon.manager.context, groupId, failure, (agentId, conversation) => client.daemon.manager.store.teamPeerOf(agentId, conversation)),
      // As FactoryRunner.failAttempt does: the step fails, and is given out again in a fresh conversation.
      failedAttempt: (_groupId, _run, stepId) => {
        run = moveStep(run, stepId, "failed", 6);
        return { message: "failed" };
      },
    });
    return {
      tools,
      /** An attempt in a fresh conversation, which Catervas links to the card as it gives the task out again. */
      attempt: (conversation: string, summary: string, commit: string, linked = true) => {
        if (linked) client.daemon.manager.store.setTeamConversation(agent.id, "card:kcard_login", conversation);
        run = moveStep(run, "s1", "running", 5);
        return tools.record({ groupId: group.id, agentId: agent.id, conversation }, { step: "s1", requirement: "R1", kind: "unit", result: "failed", summary, commit, spec_revision: 1 });
      },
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

  it("records each failed attempt of a task as a fault of its conversation, and the repair as a repeat", async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Faults" });
    agent = await client.createAgent({ name: "cato-faults", groupId: group.id });
    const run = factory();
    run.attempt("sess_faults_1", "pnpm test failed: the login test needs the TEST_DB variable.", "aaa1111");
    run.attempt("sess_faults_2", "pnpm test failed again: TEST_DB is not set in the worktree.", "bbb2222");
    const faults = await client.call<ContextFaults>("GET", context("/faults"));
    expect(faults.repeats).toBe(1);
    expect(faults.faults).toMatchObject([{ fault: "task kcard_login: requirement R1", conversations: 2 }]);
    const records = client.daemon.manager.context.faultRecords(group.id, 0);
    expect(records.map((record) => [record.conversation, record.source])).toEqual([
      ["sess_faults_1", "card kcard_login"],
      ["sess_faults_2", "card kcard_login"],
    ]);
    expect(records[0]!.text).toMatch(/^Attempt 1 failed, so the task needed a repair\. pnpm test failed/);
    // The repair limit of this approval is 1, so the second attempt used it.
    expect(records[1]!.text).toMatch(/^Attempt 2 failed and used the repair limit, so the run stopped\./);
    // A conversation that is not the card's records nothing, and neither does a call whose conversation is unknown.
    factory().attempt("sess_faults_other", "pnpm test failed.", "ccc3333", false);
    expect(() =>
      recordFailedAttempt(client.daemon.manager.context, group.id, { run: { steps: [] } as unknown as FactoryRun, stepId: "s1", agentId: agent.id, evidence: { requirementId: "R1", attempt: 1, summary: "x" }, conversation: null }, () => null),
    ).not.toThrow();
    expect(client.daemon.manager.context.faultRecords(group.id, 0)).toHaveLength(2);
  });

  it("finished check 13: after a week with two failed runs of the same fault, it proposes one trap item with both runs as evidence", async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Learning" });
    agent = await client.createAgent({ name: "cato-learn", groupId: group.id });
    const start = Date.now();
    const clock = learnWithClock(start);
    const run = factory();

    // The first failed run sets a look a week later. The second leaves it where it is.
    run.attempt("sess_learn_a", "pnpm test failed: the login test needs the TEST_DB variable.", "aaa1111");
    expect(clock.kept.get(group.id)).toBe(start + LEARN_EVERY_MS);
    clock.passTo(start + 2 * DAY);
    run.attempt("sess_learn_b", "pnpm test failed again: TEST_DB is not set in the worktree.", "bbb2222");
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
    expect(step.instructions).toMatch(/Run \d: conversation sess_learn_a \(card kcard_login\)/);
    expect(step.instructions).toMatch(/Run \d: conversation sess_learn_b \(card kcard_login\)/);
    expect(step.instructions).toContain("TEST_DB is not set in the worktree");
    expect(step.instructions).toMatch(/fewer than two of the runs/);

    const conversation = await runConversation(kept.runId!);
    const trap = {
      file: "memory",
      action: "add",
      kind: "trap",
      text: "The login tests need TEST_DB. Set it in the worktree before pnpm test.",
      reason: "Two runs of the login task failed on the same missing variable.",
      evidence: "conversation sess_learn_a (card kcard_login): pnpm test failed, TEST_DB missing; conversation sess_learn_b (card kcard_login): the same.",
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

  it("records a failed attempt saved through the workspace connector in the card's conversation, as the daemon wires record_evidence", async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Wired" });
    agent = await client.createAgent({ name: "cato-wired", groupId: group.id });
    const manager = client.daemon.manager;
    const card = manager.kanban.addCard(group.id, { title: "Sign in", assignee: agent.id }, null);
    const approval: Approval = {
      approvedBy: "p1", approvedAt: 1, specPage: "page_spec", specRevision: 1, repository: "acme/shop", branch: "main",
      tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: [],
    };
    let run: FactoryRun = approveRun(newRun({ id: "run_wired", workspaceId: group.id, applicationId: "app_wired", now: 1, requirements: [{ id: "R1", text: "Sign in" }] }), approval, 2);
    run = { ...run, steps: [{ id: "s1", runId: "run_wired", title: "Sign in", cardId: card.id, after: [], covers: ["R1"], state: "running", attempt: 1, handover: null }] };
    manager.store.saveFactoryRun(group.id, moveRun(moveRun(run, "planning", 3), "executing", 4));
    const session = await client.newSession(agent.id);
    manager.store.setTeamConversation(agent.id, `card:${card.id}`, session.id);

    const answer = await callTool(session.id, "record_evidence", { run: "run_wired", step: "s1", requirement: "R1", kind: "unit", result: "failed", summary: "pnpm test failed: TEST_DB is missing.", commit: "abc1234", spec_revision: 1 });
    expect(answer.isError).toBeFalsy();
    expect(answer.text).toMatch(/Evidence saved/);
    expect(manager.context.faultRecords(group.id, 0)).toMatchObject([
      { fault: `task ${card.id}: requirement R1`, conversation: session.id, source: `card ${card.id}`, text: expect.stringMatching(/^Attempt 1 failed, so the task needed a repair\. pnpm test failed: TEST_DB is missing\./) },
    ]);
    // The first fault set the weekly look of the daemon's own learning job.
    expect(manager.contextLearn.armed(group.id)).toBe(true);
  });

  it("starts no run when only one conversation failed", async () => {
    group = await client.call<GroupView>("POST", "/api/groups", { name: "Once" });
    agent = await client.createAgent({ name: "cato-once", groupId: group.id });
    const start = Date.now();
    const clock = learnWithClock(start);
    factory().attempt("sess_once", "pnpm test failed: a typing mistake.", "ccc3333");
    clock.passTo(start + LEARN_EVERY_MS);
    expect(client.daemon.manager.context.contextJob(group.id, LEARN_JOB)).toBeNull();
    expect(clock.learn.check(group.id, start + LEARN_EVERY_MS)).toEqual({ skipped: "Only one conversation failed, so no fault can repeat yet." });
    // It looks again later, because the fault can still repeat.
    expect(clock.kept.get(group.id)).toBe(start + LEARN_EVERY_MS + DAY);
  });
});
