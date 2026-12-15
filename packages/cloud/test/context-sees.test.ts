import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { ContextCenter } from "../../daemon/src/context/context-center.js";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";
import type { Workspace } from "../src/workspace.js";

/*
 * "What Cato sees" in the cloud (task kcard_ec7984829a): the same routes as the installed version (daemon
 * context/sees.ts). The workspace's object asks each of its Cato agents' objects, which ask the runner of a container
 * that is awake, and never wake one that sleeps. The stand-in box answers Goose's report as goose-acp 1.62.0 does.
 */

const worker = (exports as unknown as { default: Fetcher }).default;

async function call(who: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

let made = 0;
async function catoInWorkspace(): Promise<{ groupId: string; id: string }> {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `What Cato sees ${++made}` })).body.id as string;
  const agent = await call("ada", "POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId });
  expect(agent.status).toBe(201);
  return { groupId, id: agent.body.id as string };
}

async function fill(groupId: string): Promise<void> {
  const list = await call("ada", "GET", `/api/workspaces/${groupId}/context`);
  const idOf = (kind: string) => (list.body.files as { id: string; kind: string }[]).find((file) => file.kind === kind)!.id;
  expect((await call("ada", "PUT", `/api/workspaces/${groupId}/context/files/${idOf("project")}`, { text: "## What it is\n\nA shop that sells plants." })).status).toBe(200);
  expect((await call("ada", "PUT", `/api/workspaces/${groupId}/context/files/${idOf("memory")}`, { items: [{ text: "Always answer in French.", kind: "person-rule" }] })).status).toBe(200);
  const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
  await runInDurableObject(stub, (instance) =>
    new ContextCenter((instance as unknown as { workspace: Workspace }).workspace.store.context).saveCodemap(groupId, {
      kind: "codemap-index",
      repository: "acme/shop",
      name: "index",
      text: "- web: packages/web, test pnpm test, note ~/.catervas/context/codemap/acme/shop/web.md",
      describesCommit: "abc1234",
    }),
  );
}

const conversations = async (groupId: string) => (await call("ada", "GET", `/api/workspaces/${groupId}/context/sees`)).body.conversations as { agentId: string; sessionId: string; busy: boolean }[];
const report = async (groupId: string, agentId: string, sessionId: string) => (await call("ada", "GET", `/api/workspaces/${groupId}/context/sees/${agentId}/${sessionId}`)).body;

afterEach(() => {
  agentSettings.chatContainers = false;
});

describe("What Cato sees in the cloud", () => {
  it("lists nothing while no conversation runs, then the three files with their tokens, and no numbers once the agent stops", async () => {
    const { groupId, id } = await catoInWorkspace();
    await fill(groupId);
    expect(await conversations(groupId)).toEqual([]);

    const session = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    expect(await conversations(groupId)).toEqual([{ agentId: id, agentName: "Cato", sessionId: session, title: null, busy: false }]);
    const view = await report(groupId, id, session);
    expect(view.state).toBe("report");
    for (const key of ["project", "memory", "codemap"]) {
      const part = (view.parts as { key: string; tokens: number; empty?: true }[]).find((each) => each.key === key)!;
      expect(part.tokens, key).toBeGreaterThan(0);
      expect(part.empty).toBeUndefined();
    }
    expect((view.parts as { tokens: number }[]).reduce((sum, part) => sum + part.tokens, 0)).toBe(view.totalTokens);

    expect((await call("ada", "POST", `/api/agents/${id}/stop`)).status).toBe(200);
    expect(await conversations(groupId)).toEqual([]);
    expect(await report(groupId, id, session)).toEqual({ state: "ended" });
  });

  it("never lists or reports an agent of another workspace, and refuses a person who is not in the workspace", async () => {
    const mine = await catoInWorkspace();
    const theirs = await catoInWorkspace();
    const ownSession = (await call("ada", "POST", `/api/agents/${mine.id}/sessions`)).body.id as string;
    const theirSession = (await call("ada", "POST", `/api/agents/${theirs.id}/sessions`)).body.id as string;
    expect((await conversations(mine.groupId)).map((each) => [each.agentId, each.sessionId])).toEqual([[mine.id, ownSession]]);
    expect((await conversations(theirs.groupId)).map((each) => each.agentId)).toEqual([theirs.id]);
    expect(await report(mine.groupId, theirs.id, theirSession)).toEqual({ state: "ended" });
    expect(await call("cy", "GET", `/api/workspaces/${mine.groupId}/context/sees`)).toEqual({ status: 403, body: { error: "You are not in this workspace." } });
    expect(await call("cy", "GET", `/api/workspaces/${mine.groupId}/context/sees/${mine.id}/${ownSession}`)).toEqual({ status: 403, body: { error: "You are not in this workspace." } });
  });

  it("does not wake a conversation's own container that sleeps", async () => {
    agentSettings.chatContainers = true;
    const { groupId, id } = await catoInWorkspace();
    const session = (await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string;
    const boxes = StandInBox.all.size;
    expect(await conversations(groupId)).toEqual([]);
    expect(await report(groupId, id, session)).toEqual({ state: "ended" });
    expect(StandInBox.all.size).toBe(boxes);
  });
});
