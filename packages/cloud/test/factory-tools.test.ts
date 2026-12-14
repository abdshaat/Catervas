import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { approveRun, moveRun, newRun, type Approval, type FactoryRun } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";

// The factory's run tools on the Cloud host (card kcard_31962d3217), called as Cato calls them: through the workspace
// connector.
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

async function tool(agentId: string, groupId: string, method: string, params: unknown): Promise<any> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return answer.json();
}
const text = (answer: any): string => answer.result?.content?.[0]?.text ?? answer.error?.message ?? "";

const approval: Approval = {
  approvedBy: "p1", approvedAt: 1, specPage: "page_spec", specRevision: 4, repository: "acme/x", branch: "main",
  tests: ["pnpm test"], repairLimit: 3, budgetCents: null, operations: [],
};

describe("the run tools on the Cloud host", () => {
  it("lists them, lets an agent read its scope and save evidence for its step, and refuses the wrong revision", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Factory tools" })).body.id as string;
    const agentId = (await call("POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
    const names = ((await tool(agentId, groupId, "tools/list", {})).result.tools as { name: string }[]).map((each) => each.name);
    expect(names).toEqual(expect.arrayContaining(["get_run_context", "get_run_status", "record_evidence"]));

    await runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => {
      const store = (instance as unknown as { workspace: { store: Store } }).workspace.store;
      let run: FactoryRun = approveRun(newRun({ id: "run_t", workspaceId: groupId, applicationId: "app", now: 1, requirements: [{ id: "R1", text: "Sign in" }] }), approval, 2);
      run = { ...run, steps: [{ id: "s1", runId: "run_t", title: "Sign in", cardId: null, after: [], covers: ["R1"], state: "running", attempt: 1, handover: null }] };
      store.saveFactoryRun(groupId, moveRun(moveRun(run, "planning", 3), "executing", 4));
    });

    const context = JSON.parse(text(await tool(agentId, groupId, "tools/call", { name: "get_run_context", arguments: {} })));
    expect(context.approved).toEqual({ specPage: "page_spec", specRevision: 4 });
    expect(context.yourStep[0].id).toBe("s1");

    const evidence = { step: "s1", requirement: "R1", kind: "unit", result: "passed", summary: "pnpm test passed.", commit: "abc1234", spec_revision: 4 };
    expect(text(await tool(agentId, groupId, "tools/call", { name: "record_evidence", arguments: evidence }))).toContain("Evidence saved.");
    expect(text(await tool(agentId, groupId, "tools/call", { name: "record_evidence", arguments: { ...evidence, kind: "journey", spec_revision: 3 } }))).toContain("another revision");
    const status = JSON.parse(text(await tool(agentId, groupId, "tools/call", { name: "get_run_status", arguments: {} })));
    expect(status).toMatchObject({ evidence: { passed: 1, failed: 0 }, uncoveredRequirements: [] });
  });

  it("report_blocker makes one card with the steps, refuses a repeat, a routine request and a secret asked for in the chat", async () => {
    const groupId = (await call("POST", "/api/groups", { name: "Blockers cloud" })).body.id as string;
    const agentId = (await call("POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
    const blocker = {
      need: "secret",
      what: "An Anthropic API key for this workspace",
      why: "The build needs a model and the Model center has no key that signs in, so no step can run.",
      destination: "The Model center, in the workspace's Settings",
      steps: ["Open the workspace's Settings.", "Open the Model center and add the key.", "Press Test beside the key."],
      check: "model-center-key",
    };
    const first = text(await tool(agentId, groupId, "tools/call", { name: "report_blocker", arguments: blocker }));
    const card = JSON.parse(first).card as string;
    expect(card).toMatch(/^kcard_/);
    expect(text(await tool(agentId, groupId, "tools/call", { name: "report_blocker", arguments: blocker }))).toContain(card);
    expect(text(await tool(agentId, groupId, "tools/call", { name: "report_blocker", arguments: { ...blocker, destination: "Reply here in the chat" } }))).toContain("never goes through the chat");
    expect(text(await tool(agentId, groupId, "tools/call", { name: "report_blocker", arguments: { ...blocker, need: "permission", what: "Permission to merge the pull request", check: "github-account" } }))).toContain("not blockers");
  });
});
