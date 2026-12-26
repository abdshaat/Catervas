import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { startDaemon, type AgentView, type GroupView } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * The dashboard's own store beside a real Catervas. After work of every kind in several threads at once, with the
 * connection lost in the middle of it, the lists that the dashboard joined from the news are the lists that Catervas
 * gives, and the work caused no read of a whole list for each change.
 */
describe("the lists of a dashboard that joins the news", () => {
  const cleanups: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const each of cleanups.splice(0).reverse()) await each();
  });

  it("are the lists of Catervas after much work and a lost connection", { timeout: 60_000 }, async () => {
    const home = tempHome();
    const daemon = await startDaemon({ home, port: 0, threadContinueMs: 600_000 });
    const client = new Client(daemon);
    cleanups.push(async () => {
      await client.destroyAll();
      await daemon.close();
      fs.rmSync(home, { recursive: true, force: true });
    });
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "launch" });
    const alice = await client.createAgent({ name: "alice", groupId: group.id });
    const bob = await client.createAgent({ name: "bob", groupId: group.id });
    const agents = [alice, bob];

    const real = fetch;
    const wholeReads: string[] = [];
    const sockets: WebSocket[] = [];
    const authorization = `Bearer ${daemon.token}`;
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.stubGlobal("window", { location: { protocol: "http:", host: daemon.url.slice("http://".length), pathname: "/", search: "" }, addEventListener() {} });
    vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
      if (/\/(threads|sessions)$/.test(url) && init.method === "GET") wholeReads.push(url);
      return real(daemon.url + url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization } });
    });
    vi.stubGlobal("WebSocket", class extends WebSocket {
      constructor(url: string) {
        super(url, { headers: { authorization } });
        sockets.push(this);
      }
    });
    vi.resetModules();
    const store = (await import("../../web/src/store")).store as any;
    cleanups.push(() => {
      store.socket = null;
      for (const socket of sockets) socket.terminate();
    });
    Object.assign(store.snapshot(), { agents: await client.call<AgentView[]>("GET", "/api/agents"), groups: await client.call<GroupView[]>("GET", "/api/groups") });
    store.connect();
    await new Promise((resolve) => sockets[0]!.once("open", resolve));
    await store.loadThreads(group.id, true);
    for (const agent of agents) await store.loadSessions(agent.id, true);

    const same = async () => {
      // The news goes out about 300 ms after a change, and a whole read follows it 300 ms later where one is due.
      await sleep(1200);
      const { threads } = await client.call<{ threads: { sessionId: string }[] }>("GET", `/api/groups/${group.id}/threads`);
      expect(store.snapshot().threads[group.id]).toEqual(threads);
      for (const agent of agents) expect(store.snapshot().sessions[agent.id]).toEqual(await client.call("GET", `/api/agents/${agent.id}/sessions`));
    };
    const work = async (agent: AgentView) => {
      const tool = (sessionId: string, name: string, args: unknown) => client.ask(agent.id, sessionId, `workspace-tool ${name} ${JSON.stringify(args)}`);
      const session = await client.newSession(agent.id);
      const spare = await client.newSession(agent.id);
      const request = /req_[a-z0-9]+/.exec(await tool(session.id, "add_request", { words: "Write the pricing page" }))![0];
      await client.ask(agent.id, spare.id, "hello");
      await tool(session.id, "settle_request", { request, review: "unchanged", result: "Page: Pricing" });
      await client.call("DELETE", `/api/agents/${agent.id}/sessions/${spare.id}`);
      return session.id;
    };

    const [first] = await Promise.all(agents.map(work));
    await same();

    // Ten replies in a thread that the dashboard knows: not one whole read.
    wholeReads.length = 0;
    for (let index = 0; index < 10; index++) await client.ask(alice.id, first!, `hello ${index}`);
    await client.call("POST", `/api/agents/${alice.id}/sessions/${first}/settle`);
    await same();
    expect(wholeReads).toEqual([]);

    const going = Promise.all(agents.map(work));
    sockets.at(-1)!.terminate();
    await going;
    await same();
    expect(sockets.length).toBeGreaterThan(1);

    await client.call("PATCH", `/api/agents/${bob.id}`, { name: "bert" });
    await client.call("POST", `/api/agents/${bob.id}/stop`);
    await same();
    await client.call("DELETE", `/api/agents/${bob.id}`);
    agents.pop();
    await same();
  });
});
