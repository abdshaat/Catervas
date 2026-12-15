import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";
import { StandInBox, StandInRunner } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

/*
 * A card's acceptance checks and handover in the cloud (card kcard_e069c1c8b5), the same as on the installed version
 * (daemon test/card-progress.test.ts): the routes through the Worker, the tools through the proxy with the
 * conversation's header, and the spec's finished check 7 with the stand-in box, a card's next conversation starting
 * from the handover and the first open check.
 */

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });
const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString());

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function until<T>(check: () => Promise<T> | T, ms = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Call one of the workspace tools as the agent, from a conversation when one is named. */
async function tool(agentId: string, groupId: string, conversation: string | null, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; refused: boolean }> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...(conversation && { "x-catervas-conversation": conversation }) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = (await answer.json()) as any;
  return { text: body.result?.content?.[0]?.text ?? body.error?.message ?? "", refused: body.result?.isError === true || body.error !== undefined };
}

const inWorkspace = <T>(groupId: string, work: (store: Store) => T): Promise<T> =>
  runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => work((instance as { workspace: { store: Store } }).workspace.store));

let made = 0;
/** A workspace of Ada's with Bo as a Member, and a Cato agent in it. */
async function workspace(): Promise<{ groupId: string; agentId: string }> {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Checks ${++made}` })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  const agentId = (await call("ada", "POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
  return { groupId, agentId };
}

beforeEach(() => {
  agentSettings.idleMs = 60_000;
});

afterEach(() => {
  StandInRunner.callTool = null;
  agentSettings.idleMs = 1_000;
});

describe("a card's checks and handover in the cloud", () => {
  it("serves the routes to the workspace's people only, and keeps a check's mark to its evidence", async () => {
    const { groupId } = await workspace();
    const card = (await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Tax on invoices" })).body.id as string;
    const checks = `/api/workspaces/${groupId}/cards/${card}/checks`;
    const added = await call("bo", "POST", checks, { requirement: "The total shows the tax" });
    expect(added.status).toBe(200);
    expect(added.body.check).toMatchObject({ card, position: 1, state: "open", createdBy: expect.any(String) });
    expect((await call("ada", "PUT", `${checks}/${added.body.check.id}`, { state: "passed" })).status).toBe(400);
    expect((await call("ada", "PUT", `${checks}/${added.body.check.id}`, { state: "passed", evidence: "tax.test.ts passed" })).body.check).toMatchObject({ state: "passed", setBy: expect.any(String) });
    expect((await call("ada", "PUT", `/api/workspaces/${groupId}/cards/${card}/handover`, { note: "Check 1 is finished." })).body.handover).toMatchObject({ card, note: "Check 1 is finished." });
    await call("cy", "GET", "/api/me");
    for (const [method, path] of [
      ["GET", checks],
      ["POST", checks],
      ["PUT", `${checks}/${added.body.check.id}`],
      ["DELETE", `${checks}/${added.body.check.id}`],
      ["GET", `/api/workspaces/${groupId}/cards/${card}/handover`],
      ["PUT", `/api/workspaces/${groupId}/cards/${card}/handover`],
    ] as const) {
      expect(await call("cy", method, path, method === "GET" || method === "DELETE" ? undefined : { requirement: "x", note: "x" }), `${method} ${path}`).toEqual({
        status: 403,
        body: { error: "You are not in this workspace." },
      });
    }
    expect((await call("ada", "GET", checks)).body.checks).toHaveLength(1);
  });

  it("lists the tools, offers none that changes a check, and acts only on the card that opened the conversation", async () => {
    const { groupId, agentId } = await workspace();
    const listed = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const names = ((await listed.json()) as { result: { tools: { name: string }[] } }).result.tools.map((each) => each.name);
    expect(names).toEqual(expect.arrayContaining(["read_acceptance_checks", "read_card_handover", "write_card_handover"]));
    // The one tool that marks a check is Catervas's evaluator's, which refuses every conversation but the evaluator's own
    // run (test/fixed-steps.test.ts).
    expect(names.filter((name) => /check/.test(name))).toEqual(["read_acceptance_checks", "mark_acceptance_check"]);

    const mine = (await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Mine" })).body.id as string;
    const theirs = (await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Theirs" })).body.id as string;
    await inWorkspace(groupId, (store) => store.setTeamConversation(agentId, `card:${mine}`, "ses_mine"));
    expect(await tool(agentId, groupId, null, "read_acceptance_checks")).toMatchObject({ refused: true, text: expect.stringMatching(/cannot tell which conversation/) });
    expect(await tool(agentId, groupId, "ses_plain", "write_card_handover", { note: "Done." })).toMatchObject({ refused: true, text: expect.stringMatching(/No card opened this conversation/) });
    expect(await tool(agentId, groupId, "ses_mine", "write_card_handover", { card: theirs, note: "Done." })).toMatchObject({ refused: true });
    expect(await tool(agentId, groupId, "ses_mine", "write_card_handover", { note: "Half done.", last_commit: "abc1234" })).toMatchObject({ refused: false });
    expect((await call("ada", "GET", `/api/workspaces/${groupId}/cards/${mine}/handover`)).body.handover).toMatchObject({ note: "Half done.", lastCommit: "abc1234", updatedBy: "Cato" });
    expect((await call("ada", "GET", `/api/workspaces/${groupId}/cards/${theirs}/handover`)).body.handover).toBeNull();

    // A question card the agent gave the person follows the same conversation; the card given to the agent is the one.
    expect((await call("ada", "PATCH", `/api/groups/${groupId}/kanban/cards/${mine}`, { assignee: agentId })).status).toBe(200);
    const asked = (await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Two decimals?", assignee: "owner" })).body.id as string;
    await inWorkspace(groupId, (store) => {
      store.setTeamConversation(agentId, `card:${mine}`, "ses_mine");
      store.setTeamConversation(agentId, `card:${asked}`, "ses_mine");
    });
    expect(await tool(agentId, groupId, "ses_mine", "read_card_handover")).toMatchObject({ refused: false, text: expect.stringContaining("Half done.") });
  });

  it("starts a stopped card's new conversation from its handover and its first open check (finished check 7)", async () => {
    const { groupId, agentId } = await workspace();
    const before = boxOf(agentId)?.prompted.length ?? 0;
    const card = (
      await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, {
        title: "Show tax on invoices",
        description: "Show the tax on each invoice.\n\n- [ ] The total shows the tax\n- [ ] The page shows the tax rate",
        assignee: agentId,
      })
    ).body.id as string;
    const checks = (await call("ada", "GET", `/api/workspaces/${groupId}/cards/${card}/checks`)).body.checks as { id: string; requirement: string; createdBy: string }[];
    expect(checks.map((each) => [each.requirement, each.createdBy])).toEqual([
      ["The total shows the tax", "Catervas"],
      ["The page shows the tax rate", "Catervas"],
    ]);
    const first = await until(() => boxOf(agentId)?.prompted.slice(before).find((text) => text.includes("Show tax on invoices")));
    expect(first).toContain("1. [open] The total shows the tax");
    expect(first).toContain(`The next check to work on is 1 (${checks[0]!.id}).`);
    const firstSession = await until(() => inWorkspace(groupId, (store) => store.teamConversation(agentId, `card:${card}`)));

    // The first conversation writes its handover and stops half-way; the person marks check 1 passed.
    expect(await tool(agentId, groupId, firstSession, "write_card_handover", { note: "Check 1 is finished on branch tax. Check 2 is next.", last_commit: "1a2b3c4d" })).toMatchObject({ refused: false });
    expect((await call("ada", "PUT", `/api/workspaces/${groupId}/cards/${card}/checks/${checks[0]!.id}`, { state: "passed", evidence: "invoice.test.ts passed" })).status).toBe(200);
    await until(async () => {
      const all = (await call("ada", "GET", `/api/agents/${agentId}/events?session=${firstSession}&limit=2000`)).body as { event: Record<string, unknown> }[];
      return all.some((each) => each.event.type === "turn.end");
    });
    expect((await call("ada", "DELETE", `/api/agents/${agentId}/sessions/${firstSession}`)).status).toBeLessThan(300);

    // A comment on the card opens its next conversation, which starts from where the first one stopped.
    const sent = boxOf(agentId)!.prompted.length;
    await call("ada", "POST", `/api/groups/${groupId}/kanban/cards/${card}/comments`, { body: "Please go on with this card." });
    const next = await until(() => boxOf(agentId)?.prompted.slice(sent).find((text) => text.includes("Please go on with this card.")));
    expect(next).toContain("Check 1 is finished on branch tax. Check 2 is next.");
    expect(next).toContain("1. [passed] The total shows the tax Evidence");
    expect(next).toContain(`The next check to work on is 2 (${checks[1]!.id}).`);
    const nextSession = await until(() => inWorkspace(groupId, (store) => store.teamConversation(agentId, `card:${card}`)));
    expect(nextSession).not.toBe(firstSession);
  });
});
