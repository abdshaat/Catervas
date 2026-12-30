import fs from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AgentView, GroupView, LoopView, SessionView } from "../src/index.js";
import type { Store } from "../src/store.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

/*
 * The owner on 29 December 2026: a change that gives the person one more step is off, and the person can switch it on in
 * Settings. The settings and their first values are in core (question-settings.ts).
 */
let home: string;
let client: Client;
let group: GroupView;

const FIRST = { runs: "never", dangers: false, modePerThread: false, restart: false, closeRequest: false, merge: true, unseenPullRequests: false };
const read = () => client.call<Record<string, unknown>>("GET", "/api/question-settings");
const change = (more: Record<string, unknown>) => client.call<Record<string, unknown>>("PUT", "/api/question-settings", more);

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  group = await client.call("POST", "/api/groups", { name: "Questions" });
});

beforeEach(() => change(FIRST));

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the settings of the extra questions", () => {
  it("ask nothing more at first, except before a merge, which the owner chose", async () => {
    expect(await read()).toEqual(FIRST);
  });

  it("keep one change and leave the others, and refuse what is no setting", async () => {
    expect(await change({ restart: true })).toEqual({ ...FIRST, restart: true });
    expect(await change({ runs: "dangerous" })).toEqual({ ...FIRST, restart: true, runs: "dangerous" });
    await expect(change({ runs: "sometimes" })).rejects.toMatchObject({ status: 400 });
    await expect(change({ everything: false })).rejects.toMatchObject({ status: 400 });
    expect(await read()).toEqual({ ...FIRST, restart: true, runs: "dangerous" });
  });
});

describe("a question about a dangerous step", () => {
  const kinds = async (text: string) => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, text);
    const [permission] = (await client.waitForAgent(agent.id, (view) => view.pendingPermissions.length > 0)).pendingPermissions;
    await client.call("POST", `/api/agents/${agent.id}/permissions/${permission!.id}`, { optionId: "reject" });
    return { warned: permission!.warnings !== undefined, kinds: permission!.options.map((option) => option.kind) };
  };

  it("keeps the answer that also covers the next times, with the warning beside it", async () => {
    expect(await kinds("tool-asks git push --force origin main")).toEqual({ warned: true, kinds: ["allow_always", "allow_once", "reject_once"] });
  });

  it("takes a yes for one time only, when the person wants that", async () => {
    await change({ dangers: true });
    expect(await kinds("tool-asks git push --force origin main")).toEqual({ warned: true, kinds: ["allow_once", "reject_once"] });
  });
});

describe("a loop of an agent that asks", () => {
  let counter = 0;
  const loopOf = async (agent: AgentView, id: string) => (await client.call<LoopView[]>("GET", `/api/agents/${agent.id}/loops`)).find((each) => each.id === id)!;
  /** Run one round of this work. "asks" when the round waits for the person, or else how it ended. */
  async function round(work: string): Promise<{ agent: AgentView; loop: LoopView; came: string }> {
    const agent = await client.createAgent({ approvals: "ask", groupId: group.id });
    const loop = await client.call<LoopView>("POST", `/api/agents/${agent.id}/loops`, { name: `Loop ${++counter}`, work: `Do the work.\nfake: ${work}`, goOn: "Go on?\nfake: no" });
    await client.call("POST", `/api/agents/${agent.id}/loops/${loop.id}/start`);
    for (let tries = 0; tries < 600; tries++) {
      const now = await loopOf(agent, loop.id);
      if (now.run?.asks) return { agent, loop, came: "asks" };
      if (now.state === "stopped" && now.last !== null) return { agent, loop, came: now.last.state };
      await sleep(25);
    }
    throw new Error("The round never ended.");
  }
  const end = async ({ agent }: { agent: AgentView }) => client.call("POST", `/api/agents/${agent.id}/stop`);

  it("goes on by itself, also before a command and a dangerous one, and the record says that Catervas answered", async () => {
    const plain = await round("command gh pr list");
    expect(plain.came).toBe("done");
    expect((await round("command git push --force origin main")).came).toBe("done");
    const asked = (await client.events(plain.agent.id)).flatMap(({ event }) => (event.type === "permission.request" && event.tool === "gh pr list" ? [event.auto] : []));
    expect(asked).toEqual([true]);
  });

  it("stops only before a dangerous step, or before each step, when the person wants that", async () => {
    await change({ runs: "dangerous" });
    expect((await round("command gh pr list")).came).toBe("done");
    const danger = await round("command git push --force origin main");
    expect(danger.came).toBe("asks");
    await end(danger);
    await change({ runs: "always" });
    const each = await round("command gh pr list");
    expect(each.came).toBe("asks");
    await end(each);
  });

  it("changes nothing for a chat of the person", async () => {
    const agent = await client.createAgent({ approvals: "ask", groupId: group.id });
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, "tool-asks gh pr list");
    expect((await client.waitForAgent(agent.id, (view) => view.pendingPermissions.length > 0)).pendingPermissions).toHaveLength(1);
  });
});

describe("the mode that a person chooses in a thread", () => {
  const choose = (agentId: string, sessionId: string, value: string) => client.call<SessionView>("PUT", `/api/agents/${agentId}/sessions/${sessionId}/options/mode`, { value });

  it("is also the mode of the next new thread, and never of a thread that is there already", async () => {
    const agent = await client.createAgent();
    const [first, second] = [await client.newSession(agent.id), await client.newSession(agent.id)];
    await choose(agent.id, first.id, "auto");
    expect(await client.ask(agent.id, first.id, "mode")).toBe("auto");
    expect(await client.ask(agent.id, second.id, "mode")).toBe("ask");
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "mode")).toBe("auto");
    // A plan is for one piece of work. Nobody wants to leave it again in each new thread.
    await choose(agent.id, first.id, "plan");
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "mode")).toBe("auto");
  });

  it("stays in that thread alone, when the person wants that", async () => {
    await change({ modePerThread: true });
    const agent = await client.createAgent();
    await choose(agent.id, (await client.newSession(agent.id)).id, "auto");
    expect(await client.ask(agent.id, (await client.newSession(agent.id)).id, "mode")).toBe("ask");
  });
});

describe("a thread whose pull request Catervas cannot see", () => {
  it("counts as settled without a press, and waits for the person when they want that", async () => {
    const agent = await client.createAgent({ groupId: group.id });
    const { id } = await client.newSession(agent.id);
    const { threads, store } = client.daemon.manager as unknown as { threads: typeof client.daemon.manager.threads; store: Store };
    const { request } = threads.record(agent.id, id, "Add the tax", true);
    // The workspace has no GitHub account, so nobody learns of the merge.
    threads.linkPullRequest(agent.id, id, request.id, "https://github.com/other/site/pull/2");
    expect(threads.stateOf(agent.id, id)).toEqual({ settled: true });
    // Nothing is written down that Catervas does not know.
    expect(store.threadRequest(agent.id, request.id)).toMatchObject({ state: "merge", result: null });
    await change({ unseenPullRequests: true });
    expect(threads.stateOf(agent.id, id)).toMatchObject({ settled: false, detail: expect.stringContaining("Catervas cannot see PR 2") });
  });
});
