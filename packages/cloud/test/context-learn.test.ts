import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { ContextCenter } from "../../daemon/src/context/context-center.js";
import type { ContextLearn } from "../../daemon/src/context/learn.js";
import { approveRun, moveRun, newRun, type Approval, type FactoryRun } from "@catervas/core";
import type { Kanban } from "../../daemon/src/kanban.js";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";

/*
 * The job context-learn in the cloud (card kcard_9939e3533c, finished check 13): the same code as on the installed
 * version (daemon test/context-learn.test.ts). The first fault sets a wake-up of the object's alarm a week later, the
 * run reads the conversations that failed, and its proposal comes through the workspace connector from the run's own
 * conversation, with both runs as evidence.
 */

const WEEK = 7 * 24 * 60 * 60 * 1000;
const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: "ada", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function propose(agentId: string, groupId: string, conversation: string, args: Record<string, unknown>): Promise<{ text: string; refused: boolean }> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "x-catervas-conversation": conversation },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_context_change", arguments: args } }),
  });
  const body = (await answer.json()) as any;
  return { text: body.result?.content?.[0]?.text ?? body.error?.message ?? "", refused: body.result?.isError === true || body.error !== undefined };
}

type Instance = { workspace: { store: Store; kanban: Kanban }; context: ContextCenter; contextLearn: ContextLearn; ctx: DurableObjectState };
const inWorkspace = <T>(groupId: string, work: (instance: Instance) => T | Promise<T>) =>
  runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => work(instance as Instance));

const context = (groupId: string, path = "") => `/api/workspaces/${groupId}/context${path}`;

describe("context-learn in the cloud", () => {
  it("a week after two failed runs of the same fault, proposes one trap item with both runs as evidence", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Learning" })).body.id as string;
    const agentId = (await call("POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;

    const fault = "task kcard_login: requirement R1";
    const before = Date.now();
    await inWorkspace(groupId, (instance) => {
      instance.context.recordFault(groupId, { fault, conversation: "sess_cloud_a", text: "Attempt 1 failed: TEST_DB is missing.", source: "card kcard_login" });
      instance.context.recordFault(groupId, { fault, conversation: "sess_cloud_b", text: "Attempt 2 failed: TEST_DB is missing again.", source: "card kcard_login" });
    });
    // The first fault set one wake-up of the object's alarm, a week later, and nothing started yet.
    const wakeups = await inWorkspace(groupId, (instance) => instance.workspace.store.wakeups("context-learn"));
    expect(wakeups.map((each) => each.key)).toEqual([groupId]);
    expect(wakeups[0]!.at).toBeGreaterThanOrEqual(before + WEEK);
    expect(wakeups[0]!.at).toBeLessThan(before + WEEK + 60_000);
    expect(await inWorkspace(groupId, (instance) => instance.context.contextJob(groupId, "context-learn"))).toBeNull();

    // When it goes off a week later, the run starts with both conversations.
    const started = await inWorkspace(groupId, (instance) => instance.contextLearn.check(groupId, wakeups[0]!.at));
    expect(started).toMatchObject({ conversations: expect.arrayContaining(["sess_cloud_a", "sess_cloud_b"]) });
    const runId = (started as { runId: string }).runId;
    await inWorkspace(groupId, (instance) => instance.workspace.store.addRunSession(agentId, "sess_learning", runId));

    const trap = {
      file: "memory",
      action: "add",
      kind: "trap",
      text: "The login tests need TEST_DB. Set it before pnpm test.",
      reason: "Two runs of the login task failed on the same missing variable.",
      evidence: "conversation sess_cloud_a (card kcard_login): TEST_DB missing; conversation sess_cloud_b (card kcard_login): the same.",
    };
    const one = await propose(agentId, groupId, "sess_learning", { ...trap, evidence: "conversation sess_cloud_a: TEST_DB missing." });
    expect(one.refused).toBe(true);
    expect(one.text).toMatch(/at least two of the runs/);
    // A run of no job of Catervas's cannot propose as the learning job.
    expect((await propose(agentId, groupId, "sess_cloud_a", trap)).refused).toBe(true);

    const proposed = await propose(agentId, groupId, "sess_learning", trap);
    expect(proposed.refused).toBe(false);
    expect(JSON.parse(proposed.text).state).toBe("waiting");
    const waiting = (await call("GET", context(groupId, "/proposals?state=waiting"))).body.proposals as any[];
    expect(waiting.map((each) => [each.action, each.kind, each.source])).toEqual([["add", "trap", "job context-learn"]]);
  });

  it("records a failed attempt saved through the workspace connector in the card's conversation", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Wired" })).body.id as string;
    const agentId = (await call("POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
    const session = (await call("POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    // The workspace trusts a conversation its copy of the agent knows: wait until the agent's object has told it.
    for (let tries = 0; tries < 100; tries++) {
      const known = await inWorkspace(groupId, (instance) => {
        const mirrors = instance.ctx.storage.kv.get<Record<string, { sessions?: string[] }>>("catervas.agents") ?? {};
        return (mirrors[agentId]?.sessions ?? []).includes(session);
      });
      if (known) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const approval: Approval = {
      approvedBy: "p1", approvedAt: 1, specPage: "page_spec", specRevision: 1, repository: "acme/shop", branch: "main",
      tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: [],
    };
    const cardId = await inWorkspace(groupId, (instance) => {
      const card = instance.workspace.kanban.addCard(groupId, { title: "Sign in", assignee: agentId }, null);
      let run: FactoryRun = approveRun(newRun({ id: "run_wired", workspaceId: groupId, applicationId: "app_wired", now: 1, requirements: [{ id: "R1", text: "Sign in" }] }), approval, 2);
      run = { ...run, steps: [{ id: "s1", runId: "run_wired", title: "Sign in", cardId: card.id, after: [], covers: ["R1"], state: "running", attempt: 1, handover: null }] };
      instance.workspace.store.saveFactoryRun(groupId, moveRun(moveRun(run, "planning", 3), "executing", 4));
      instance.workspace.store.setTeamConversation(agentId, `card:${card.id}`, session);
      return card.id;
    });

    const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", "x-catervas-conversation": session },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "record_evidence", arguments: { run: "run_wired", step: "s1", requirement: "R1", kind: "unit", result: "failed", summary: "pnpm test failed: TEST_DB is missing.", commit: "abc1234", spec_revision: 1 } },
      }),
    });
    expect(JSON.stringify(await answer.json())).toContain("Evidence saved");
    const records = await inWorkspace(groupId, (instance) => instance.context.faultRecords(groupId, 0));
    expect(records).toMatchObject([{ fault: `task ${cardId}: requirement R1`, conversation: session, source: `card ${cardId}` }]);
    expect(await inWorkspace(groupId, (instance) => instance.workspace.store.wakeups("context-learn").map((each) => each.key))).toEqual([groupId]);
  });
});
