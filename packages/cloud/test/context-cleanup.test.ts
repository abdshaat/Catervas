import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { ContextCenter } from "../../daemon/src/context/context-center.js";
import { parseJobSave, type JobBook } from "../../daemon/src/job-book.js";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";

/*
 * The job context-cleanup and the count of faults that repeat, in the cloud (card kcard_a3c2b48cfb): the same code as on
 * the installed version (daemon test/context-cleanup.test.ts), started by a save in the workspace's object, with the
 * proof that a proposal comes from the run Catervas started kept in the object's own storage.
 */

const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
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

type Instance = { workspace: { store: Store }; context: ContextCenter };
const inWorkspace = <T>(groupId: string, work: (instance: Instance) => T | Promise<T>) =>
  runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => work(instance as Instance));

const context = (groupId: string, path = "") => `/api/workspaces/${groupId}/context${path}`;

describe("context-cleanup in the cloud", () => {
  it("starts for a memory at 95 % of its limit, takes proposals only from the run Catervas started, and leaves the file as it was until a person approves", async () => {
    const groupId = (await call("ada", "POST", "/api/groups", { name: "Cleanup" })).body.id as string;
    const agentId = (await call("ada", "POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
    const memoryId = ((await call("ada", "GET", context(groupId))).body.files as any[]).find((file) => file.kind === "memory").id as string;
    const items = Array.from({ length: 5 }, (_, index) => ({ text: `Item ${index}: ${"a".repeat(712)}`, kind: "trap" }));
    const saved = await call("ada", "PUT", context(groupId, `/files/${memoryId}`), { items });
    expect(saved.status).toBe(200);
    expect(saved.body.text.length).toBeGreaterThanOrEqual(3_780);

    const kept = await inWorkspace(groupId, (instance) => instance.context.contextJob(groupId, "context-cleanup"));
    expect(kept?.runId).toBeTruthy();
    expect(kept!.files).toEqual({ [memoryId]: saved.body.text.length });

    // The run's conversation, as the job runner records it when the run opens one; and a conversation of no run.
    await inWorkspace(groupId, (instance) => instance.workspace.store.addRunSession(agentId, "sess_cleanup", kept!.runId!));
    // A run of another job that an agent made with the same steps is no proof.
    await inWorkspace(groupId, (instance) => {
      const book = (instance.workspace as unknown as { jobBook: JobBook }).jobBook;
      const other = book.create({ groupId }, parseJobSave({ name: "context-cleanup", schedule: { days: "every day", time: "03:00" }, steps: [{ key: "a", kind: "task", instructions: "Remove items." }], runner: agentId }), { on: false });
      instance.workspace.store.addRunSession(agentId, "sess_other_run", book.runNow(other.id).id);
    });
    const second = saved.body.items[1];
    const removal = { file: "memory", action: "remove", item: second.id, kind: "trap", reason: `Joined into ${saved.body.items[0].id}`, evidence: "Items 0 and 1 say the same." };

    const refused = await propose(agentId, groupId, "sess_other_run", removal);
    expect(refused.refused).toBe(true);
    expect(refused.text).toMatch(/run of a job or a loop cannot propose/);
    const added = await propose(agentId, groupId, "sess_cleanup", { file: "memory", action: "add", kind: "trap", text: "New.", reason: "x", evidence: "y" });
    expect(added.refused).toBe(true);
    expect(added.text).toMatch(/never adds an item/);

    const proposed = await propose(agentId, groupId, "sess_cleanup", removal);
    expect(proposed.refused).toBe(false);
    const answer = JSON.parse(proposed.text);
    expect(answer.state).toBe("waiting");
    const waiting = (await call("ada", "GET", context(groupId, "/proposals?state=waiting"))).body.proposals as any[];
    expect(waiting.map((each) => [each.action, each.item, each.source])).toEqual([["remove", second.id, "job context-cleanup"]]);
    expect((await call("ada", "GET", context(groupId, `/files/${memoryId}`))).body.version).toBe(saved.body.version);

    await call("ada", "POST", context(groupId, `/proposals/${answer.proposal}/approve`));
    const after = (await call("ada", "GET", context(groupId, `/files/${memoryId}`))).body;
    expect(after.items.map((item: any) => item.id)).not.toContain(second.id);
  });

  it("counts a fault that a second conversation hits, once", async () => {
    const groupId = (await call("ada", "POST", "/api/groups", { name: "Faults" })).body.id as string;
    await inWorkspace(groupId, (instance) => {
      instance.context.recordFault(groupId, { fault: "verify: billing.test.ts", conversation: "s1" });
      instance.context.recordFault(groupId, { fault: "verify: billing.test.ts", conversation: "s2" });
      instance.context.recordFault(groupId, { fault: "verify: billing.test.ts", conversation: "s2" });
    });
    const faults = await call("ada", "GET", context(groupId, "/faults"));
    expect(faults.status).toBe(200);
    expect(faults.body.repeats).toBe(1);
    expect((await call("ada", "GET", context(groupId))).body.repeatedFaults).toBe(1);
  });
});
