import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";

/*
 * propose_context_change in the cloud (card kcard_27bad8cf55): called as Cato calls it, through the workspace connector
 * with the conversation's header, with the same refusals and the same approval as on the installed version (daemon
 * test/context-proposals.test.ts). The card's link is in the workspace's object, and the person's words in the agent's.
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

/** Call propose_context_change as the agent, from a conversation when one is named. Gives the answer's text and whether it was refused. */
async function propose(agentId: string, groupId: string, conversation: string | null, args: Record<string, unknown>): Promise<{ text: string; refused: boolean }> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...(conversation && { "x-catervas-conversation": conversation }) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_context_change", arguments: args } }),
  });
  const body = (await answer.json()) as any;
  return { text: body.result?.content?.[0]?.text ?? body.error?.message ?? "", refused: body.result?.isError === true || body.error !== undefined };
}

let made = 0;
/** A workspace of Ada's with Bo as a Member, and a Cato agent in it. */
async function workspace(): Promise<{ groupId: string; agentId: string }> {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Proposals ${++made}` })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  const agentId = (await call("ada", "POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
  return { groupId, agentId };
}

/** Record that a card opened this conversation, as the board's notices do in the workspace's object. */
async function cardOpened(groupId: string, agentId: string, conversation: string, cardId: string): Promise<void> {
  await runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => {
    (instance as { workspace: { store: Store } }).workspace.store.setTeamConversation(agentId, `card:${cardId}`, conversation);
  });
}

/** The person's message in a conversation, as the agent's object keeps it: as it was sent, with Catervas's note at the end. */
let seq = 1_000_000;
async function personWrote(agentId: string, conversation: string, words: string): Promise<void> {
  const sent = `Message from Ada, an Owner of this workspace:\n${words}\n\n<catervas-workspace>\nWhen you learn something, write it down with add_knowledge.\n</catervas-workspace>`;
  await runInDurableObject(env.AGENTS.get(env.AGENTS.idFromName(agentId)), async (instance: unknown) => {
    (instance as { store: Store }).store.insertEvent(agentId, { seq: ++seq, sessionId: conversation, ts: Date.now(), event: { type: "message.delta", role: "user", text: sent } });
  });
}

const context = (groupId: string, path = "") => `/api/workspaces/${groupId}/context${path}`;
const waiting = async (groupId: string) => (await call("ada", "GET", context(groupId, "/proposals?state=waiting"))).body.proposals as any[];
const memoryItems = async (groupId: string) => {
  const id = ((await call("ada", "GET", context(groupId))).body.files as any[]).find((file) => file.kind === "memory").id;
  return (await call("ada", "GET", context(groupId, `/files/${id}`))).body.items as any[];
};

const trap = { file: "memory", action: "add", kind: "trap", text: "The tests need Docker running.", reason: "Two runs failed without it.", evidence: "PR 12: the run failed until Docker started." };

describe("propose_context_change in the cloud", () => {
  it("is listed to the agent with the other workspace tools", async () => {
    const { groupId, agentId } = await workspace();
    const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const names = (((await answer.json()) as any).result.tools as { name: string }[]).map((each) => each.name);
    expect(names).toContain("propose_context_change");
  });

  it("lets a card's conversation propose a trap with evidence, which waits until a person approves it", async () => {
    const { groupId, agentId } = await workspace();
    await cardOpened(groupId, agentId, "sess_card", "kcard_aaaaaaaaaa");
    const proposed = await propose(agentId, groupId, "sess_card", trap);
    expect(proposed.refused).toBe(false);
    const answer = JSON.parse(proposed.text);
    expect(answer.state).toBe("waiting");
    expect(await waiting(groupId)).toEqual([expect.objectContaining({ id: answer.proposal, source: "card kcard_aaaaaaaaaa", conversation: "sess_card", evidence: trap.evidence })]);
    expect(await memoryItems(groupId)).toEqual([]);

    const approved = await call("bo", "POST", context(groupId, `/proposals/${answer.proposal}/approve`), {});
    expect(approved.body.proposal).toMatchObject({ state: "approved", decidedBy: "Bo" });
    expect((await memoryItems(groupId)).map((item) => item.text)).toEqual([trap.text]);
  });

  it("refuses a plain conversation about research, a call with no conversation, and a proposal with no evidence or of another kind", async () => {
    const { groupId, agentId } = await workspace();
    await personWrote(agentId, "sess_research", "Research how Linear and ClickUp price their plans, and write a short summary.");
    expect(await propose(agentId, groupId, "sess_research", trap)).toMatchObject({ refused: true, text: expect.stringMatching(/did not ask that here/) });
    expect(await propose(agentId, groupId, null, trap)).toMatchObject({ refused: true, text: expect.stringMatching(/cannot tell which conversation/) });

    await cardOpened(groupId, agentId, "sess_card", "kcard_bbbbbbbbbb");
    expect(await propose(agentId, groupId, "sess_card", { ...trap, evidence: "" })).toMatchObject({ refused: true, text: expect.stringMatching(/needs its evidence/) });
    expect(await propose(agentId, groupId, "sess_card", { ...trap, kind: "research" })).toMatchObject({ refused: true, text: expect.stringMatching(/one of these kinds/) });
    expect(await waiting(groupId)).toEqual([]);
  });

  it("lets a plain conversation propose when the person asks to remember, with the person's words as evidence", async () => {
    const { groupId, agentId } = await workspace();
    await personWrote(agentId, "sess_plain", "Remember that we deploy only on Tuesdays.");
    const answer = JSON.parse((await propose(agentId, groupId, "sess_plain", { file: "memory", action: "add", kind: "person-rule", text: "Deploy only on Tuesdays.", reason: "The person asked." })).text);
    expect(answer.state).toBe("waiting");
    const [made] = await waiting(groupId);
    expect(made).toMatchObject({ id: answer.proposal, source: "person", evidence: 'The person wrote: "Remember that we deploy only on Tuesdays."' });
  });

  it("with 'Accept lessons by themselves' on, approves a lesson with evidence, but a person-rule and the project description still wait", async () => {
    const { groupId, agentId } = await workspace();
    expect((await call("ada", "GET", context(groupId, "/settings"))).body).toEqual({ acceptLessons: false, changedAt: null, changedBy: null });
    // Turning it on lets Catervas approve without a person, so a Member cannot.
    expect((await call("bo", "PUT", context(groupId, "/settings"), { acceptLessons: true })).status).toBe(403);
    expect((await call("ada", "PUT", context(groupId, "/settings"), { acceptLessons: true })).body).toMatchObject({ acceptLessons: true, changedBy: "Ada" });

    await cardOpened(groupId, agentId, "sess_card", "kcard_cccccccccc");
    expect(JSON.parse((await propose(agentId, groupId, "sess_card", trap)).text).state).toBe("approved");
    expect((await memoryItems(groupId)).map((item) => item.text)).toEqual([trap.text]);
    expect(JSON.parse((await propose(agentId, groupId, "sess_card", { ...trap, kind: "person-rule", text: "Never email clients on a Friday." })).text).state).toBe("waiting");
    const project = { file: "project", action: "add", kind: "project-fact", text: "## Users\n\nSmall shop owners.", reason: "The card says so.", evidence: "Card kcard_cccccccccc." };
    expect(JSON.parse((await propose(agentId, groupId, "sess_card", project)).text).state).toBe("waiting");
    expect((await waiting(groupId)).map((each) => each.kind).sort()).toEqual(["person-rule", "project-fact"]);
  });

  it("refuses the setting's routes to a person who is not in the workspace", async () => {
    const { groupId } = await workspace();
    await call("cy", "GET", "/api/me");
    for (const [method, body] of [["GET"], ["PUT", { acceptLessons: true }]] as [string, unknown?][]) {
      expect(await call("cy", method, context(groupId, "/settings"), body)).toEqual({ status: 403, body: { error: "You are not in this workspace." } });
    }
  });
});
