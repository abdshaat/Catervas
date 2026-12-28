import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { agentPaths } from "@catervas/core";
import { ROUTE_ACCESS, accessOf, type Where } from "../src/access.js";
import { startDaemon, type AgentView, type Daemon, type GroupView, type UsageView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";
import { requestLines } from "./usage-lines.js";

/**
 * The one check for every call. Every route is walked by someone who is not signed in and by the person whose Catervas
 * it is: the first is refused everywhere before the route runs, and the second nowhere.
 */

let home: string;
let daemon: Daemon;
let owner: Client;
let workspace: GroupView;
let agent: AgentView;
let ownAgent: AgentView;
const ids: Record<string, string> = {};

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({ home, port: 0, keyStore: null });
  owner = new Client(daemon);
  workspace = await owner.call<GroupView>("POST", "/api/groups", { name: "Launch team" });
  agent = await owner.createAgent({ groupId: workspace.id, start: false });
  ownAgent = await owner.createAgent({ start: false });
  const page = await owner.call<{ id: string }>("POST", `/api/groups/${workspace.id}/items`, { kind: "page", name: "Plan" });
  const job = daemon.manager.jobBook.create(
    { groupId: workspace.id },
    { name: "Morning check", schedule: { days: [1, 2, 3, 4, 5], time: "09:00" }, steps: [{ key: "a", kind: "task", instructions: "Look." }], runner: agent.id } as never,
    { on: false },
  );
  Object.assign(ids, { page: page.id, job: job.id });
  ids.run = (await owner.call<{ id: string }>("POST", `/api/jobs/${job.id}/run`)).id;
}, 30_000);

afterAll(async () => {
  await owner.destroyAll();
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** The address of a route, with each part of its path filled in with something of the workspace. */
function addressOf(route: string, where: Where): string {
  const own: Partial<Record<Where, string>> = { agent: agent.id, item: ids.page!, job: ids.job!, run: ids.run! };
  const fill: Record<string, string> = { id: own[where] ?? workspace.id, agentId: agent.id };
  return route.replace(/:([a-zA-Z]+)/g, (_match, name: string) => encodeURIComponent(fill[name] ?? "nothing-here"));
}

/** A call's status, and its refusal's words when there is one. */
async function attempt(client: Client, method: string, address: string, body?: unknown): Promise<{ status: number; error?: string }> {
  try {
    await client.call(method, address, body ?? (method === "GET" || method === "DELETE" ? undefined : {}));
    return { status: 200 };
  } catch (error) {
    return { status: (error as { status: number }).status, error: (error as Error).message };
  }
}

const NOT_SIGNED_IN = "Not signed in to this Catervas daemon.";
const routes = Object.entries(ROUTE_ACCESS).filter(([, where]) => where !== "open");
// What deletes the workspace or its agent goes last, so that every other route finds them.
const last = new Set(["DELETE /api/groups/:id", "DELETE /api/agents/:id"]);
const ordered = [...routes.filter(([key]) => !last.has(key)), ...routes.filter(([key]) => last.has(key))];
const bodyFor = (where: Where) => (where === "body-group" ? { groupId: workspace.id, harness: { id: "fake" } } : undefined);

describe("one check for every call", () => {
  it("names who may call every route the daemon serves, and nothing it does not serve", () => {
    const served = daemon.routes.filter((route) => !route.path.startsWith("/agent/")).map((route) => `${route.method} ${route.path}`);
    expect(served.filter((route) => accessOf(route.split(" ")[0]!, route.split(" ")[1]!) === undefined)).toEqual([]);
    expect(Object.keys(ROUTE_ACCESS).filter((route) => !served.includes(route))).toEqual([]);
  });

  it.each<[string, () => Client]>([
    ["shows no secret", () => owner.signedOut()],
    ["shows a wrong one", () => new Client(daemon, "d".repeat(64))],
  ])("refuses every route to a caller who %s", async (_, make) => {
    const stranger = make();
    for (const [key, where] of ordered) {
      const [method, route] = key.split(" ") as [string, string];
      expect(await attempt(stranger, method, addressOf(route, where), bodyFor(where)), key).toEqual({ status: 401, error: NOT_SIGNED_IN });
    }
    expect((await owner.agent(agent.id)).id).toBe(agent.id);
  }, 60_000);

  it("refuses such a caller the routes answered without the web server too, in the words the dashboard signs out on", async () => {
    const ask = (headers: Record<string, string>) => daemon.answer(new Request("http://worker.example/api/agents", { headers }));
    const refused = await ask({});
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: NOT_SIGNED_IN, signedOut: true });
    expect((await ask({ authorization: `Bearer ${daemon.token}` })).status).toBe(200);
  });

  it("refuses such a caller the live stream and a terminal, which are no routes", async () => {
    for (const address of ["/api/stream", `/api/agents/${agent.id}/terminal`]) {
      const socket = new WebSocket(daemon.url.replace("http", "ws") + address, { headers: { origin: daemon.url } });
      const status = await new Promise((resolve, reject) => {
        socket.once("unexpected-response", (_request, response) => resolve(response.statusCode));
        socket.once("open", () => reject(new Error(`${address} opened`)));
      });
      expect(status, address).toBe(401);
      socket.on("error", () => {});
      socket.terminate();
    }
  });

  it("says that a workspace named in a new agent's call is not there", async () => {
    for (const route of ["/api/agents", "/api/agents/import"]) {
      expect(await attempt(owner, "POST", route, { groupId: "grp_nothing", harness: { id: "fake" } })).toEqual({ status: 404, error: "There is no such workspace." });
    }
  });
});

describe("the tokens an agent used", () => {
  it("are counted for all agents together and for one agent alone", async () => {
    for (const [each, id] of [[agent, "r1"], [ownAgent, "r2"]] as const) {
      const folder = path.join(agentPaths(each.id, home).home, ".claude", "projects", "-work");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "11111111-2222-4333-8444-555555555555.jsonl"), requestLines(id, { cacheRead: 100 }));
    }
    const tokens = async (query = "") => (await owner.call<UsageView>("GET", `/api/usage?days=0${query}`)).totals.tokens;
    await owner.call("POST", "/api/usage/measure");
    await expect.poll(() => tokens()).toBe(200);
    expect(await tokens(`&agent=${agent.id}`)).toBe(100);
    expect(await tokens(`&group=${workspace.id}`)).toBe(100);
  });
});

describe("the person whose Catervas it is", () => {
  // Routes that would change this computer, such as installing a program or signing in to GitHub, are not run: the test
  // checks only those of them that read.
  it("is refused no route", async () => {
    for (const [key, where] of ordered) {
      const [method, route] = key.split(" ") as [string, string];
      if (where === "machine" && method !== "GET") continue;
      const answer = await attempt(owner, method, addressOf(route, where), bodyFor(where));
      expect([401, 403], `${key} gave ${answer.status} ${answer.error}`).not.toContain(answer.status);
    }
  }, 60_000);
});
