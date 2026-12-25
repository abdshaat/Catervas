import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { agentPaths, roleMay, type Right } from "@catervas/core";
import { ROUTE_ACCESS, accessOf } from "../src/access.js";
import { startDaemon, type AgentView, type Daemon, type GroupView, type UsageView } from "../src/index.js";
import { StandInPeople, STAND_IN_HEADER } from "../src/sockets.js";
import { Client, tempHome } from "./helpers.js";
import { requestLines } from "./usage-lines.js";

/**
 * The one check for every call. Every route is walked as an Owner, as a Member and as a stranger, a signed-in
 * person in no workspace, and each must be let through or refused as the rights table in "People in a
 * workspace" of the cloud hosting plan says.
 */

let home: string;
let daemon: Daemon;
let owner: Client;
let omar: Client;
let mallory: Client;
let workspace: GroupView;
let agent: AgentView;
let ownAgent: AgentView;
const ids: Record<string, string> = {};

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({
    home,
    port: 0,
    keyStore: null,
    sockets: {
      identity: new StandInPeople({
        omar: { email: "omar@example.com", name: "Omar" },
        mallory: { email: "mallory@example.com", name: "Mallory" },
      }),
    },
  });
  owner = new Client(daemon);
  omar = owner.as("omar");
  mallory = owner.as("mallory");
  workspace = await owner.call<GroupView>("POST", "/api/groups", { name: "Launch team" });
  agent = await owner.createAgent({ groupId: workspace.id, start: false });
  ownAgent = await owner.createAgent({ start: false });
  // Omar is asked in before his first call, and joins as a Member when he makes it.
  await owner.call("POST", `/api/groups/${workspace.id}/invitations`, { email: "Omar@example.com", role: "member" });
  await mallory.call("GET", "/api/health");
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
function addressOf(path: string, where: string): string {
  const fill: Record<string, string> = {
    id:
      where === "agent"
        ? agent.id
        : where === "item"
          ? ids.page!
          : where === "job"
            ? ids.job!
            : where === "run"
              ? ids.run!
              : workspace.id,
    agentId: agent.id,
  };
  return path.replace(/:([a-zA-Z]+)/g, (_match, name: string) => encodeURIComponent(fill[name] ?? "nothing-here"));
}

/** A call's status, and its refusal's words when there is one. */
async function attempt(client: Client, method: string, path: string, body?: unknown): Promise<{ status: number; error?: string }> {
  try {
    await client.call(method, path, body ?? (method === "GET" || method === "DELETE" ? undefined : {}));
    return { status: 200 };
  } catch (error) {
    return { status: (error as { status: number }).status, error: (error as Error).message };
  }
}

const refusedByTheCheck = (answer: { status: number; error?: string }) =>
  answer.status === 403 && /Owner of this workspace|not in this workspace|owner of this Catervas/.test(answer.error ?? "");

describe("what each person sees", () => {
  it("cuts the lists of workspaces, agents, goals and jobs to what the caller is in", async () => {
    const names = (list: { id: string }[]) => list.map((each) => each.id);
    expect(names(await mallory.call<GroupView[]>("GET", "/api/groups"))).toEqual([]);
    expect(names(await mallory.call<AgentView[]>("GET", "/api/agents"))).toEqual([]);
    expect(await mallory.call("GET", "/api/goals")).toEqual([]);
    expect(await mallory.call("GET", "/api/jobs")).toEqual([]);
    expect(names(await omar.call<GroupView[]>("GET", "/api/groups"))).toContain(workspace.id);
    // Omar sees the workspace's agent, and not the owner's agent in no workspace.
    const omarSees = names(await omar.call<AgentView[]>("GET", "/api/agents"));
    expect(omarSees).toContain(agent.id);
    expect(omarSees).not.toContain(ownAgent.id);
    expect(names(await owner.call<AgentView[]>("GET", "/api/agents"))).toEqual(expect.arrayContaining([agent.id, ownAgent.id]));
  });

  it("counts for each caller only the tokens of the agents they may talk to", async () => {
    for (const [each, id] of [[agent, "r1"], [ownAgent, "r2"]] as const) {
      const folder = path.join(agentPaths(each.id, home).home, ".claude", "projects", "-work");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "11111111-2222-4333-8444-555555555555.jsonl"), requestLines(id, { cacheRead: 100 }));
    }
    const tokens = async (client: Client) => (await client.call<UsageView>("GET", "/api/usage?days=0")).totals.tokens;
    await owner.call("POST", "/api/usage/measure");
    await expect.poll(() => tokens(owner)).toBe(200);
    expect(await tokens(omar)).toBe(100);
    expect(await tokens(mallory)).toBe(0);
    expect((await omar.call<UsageView>("GET", `/api/usage?days=0&agent=${ownAgent.id}`)).threads).toEqual([]);
  });

  it("tells each caller who they are and their role in each workspace", async () => {
    expect(await omar.call("GET", "/api/me")).toEqual({
      personId: "omar",
      email: "omar@example.com",
      name: "Omar",
      ownsThisCatervas: false,
      severalPeople: true,
      workspaces: [{ groupId: workspace.id, role: "member" }],
    });
    expect(await owner.call("GET", "/api/me")).toMatchObject({ personId: "owner", name: "Owner", ownsThisCatervas: true, severalPeople: true });
  });

  it("makes an agent in no workspace, and a workspace, the caller's own", async () => {
    const made = await omar.createAgent({ start: false });
    expect(await omar.agent(made.id)).toMatchObject({ id: made.id });
    expect((await attempt(owner, "GET", `/api/agents/${made.id}`)).status).toBe(403);
    const own = await omar.call<GroupView>("POST", "/api/groups", { name: "Omar's own" });
    expect((await omar.call<{ you: unknown }>("GET", `/api/groups/${own.id}/members`)).you).toEqual({ personId: "omar", role: "owner" });
    expect((await attempt(owner, "GET", `/api/groups/${own.id}/members`)).status).toBe(403);
    await omar.call("DELETE", `/api/agents/${made.id}`);
  });

  it("sends each live reader only what its person may see", async () => {
    const listen = (person: string) => {
      const socket = new WebSocket(`${daemon.url.replace("http", "ws")}/api/stream`, {
        headers: { [STAND_IN_HEADER]: person, origin: daemon.url },
      });
      const heard: { type: string; [key: string]: unknown }[] = [];
      socket.on("message", (data) => heard.push(JSON.parse(String(data))));
      return { socket, heard, open: new Promise((resolve) => socket.once("open", resolve)) };
    };
    const forOmar = listen("omar");
    const forMallory = listen("mallory");
    await Promise.all([forOmar.open, forMallory.open]);
    forMallory.socket.send(JSON.stringify({ type: "subscribe", agentId: agent.id }));
    forOmar.socket.send(JSON.stringify({ type: "subscribe", agentId: agent.id }));
    await owner.call("POST", `/api/groups/${workspace.id}/items`, { kind: "page", name: "Seen by members only" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const holdsPage = (each: { type: string; [key: string]: unknown }) =>
      each.type === "groups" && (each.groups as { id: string; items?: { name: string }[] }[]).some((group) => group.id === workspace.id && group.items?.some((item) => item.name === "Seen by members only"));
    expect(forOmar.heard.some(holdsPage)).toBe(true);
    expect(forOmar.heard.some((each) => each.type === "subscribed")).toBe(true);
    expect(forMallory.heard.some(holdsPage)).toBe(false);
    expect(forMallory.heard.find((each) => each.type === "error")).toMatchObject({ error: "You are not in this workspace." });
    forOmar.socket.close();
    forMallory.socket.close();
  });
});

describe("a terminal in an agent's computer", () => {
  it("is opened only by an Owner", async () => {
    const socket = new WebSocket(`${daemon.url.replace("http", "ws")}/api/agents/${agent.id}/terminal`, {
      headers: { [STAND_IN_HEADER]: "omar", origin: daemon.url },
    });
    const first = await new Promise<{ type: string; error?: string }>((resolve) => socket.once("message", (data) => resolve(JSON.parse(String(data)))));
    expect(first).toEqual({ type: "error", error: "Only an Owner of this workspace can do that: open a terminal in an agent's computer." });
    socket.close();
  });
});

describe("one check for every call", () => {
  it("names who may call every route the daemon serves, and nothing it does not serve", () => {
    const served = daemon.routes.filter((route) => !route.path.startsWith("/agent/")).map((route) => `${route.method} ${route.path}`);
    expect(served.filter((route) => accessOf(route.split(" ")[0]!, route.split(" ")[1]!) === undefined)).toEqual([]);
    expect(Object.keys(ROUTE_ACCESS).filter((route) => !served.includes(route))).toEqual([]);
  });

  // Routes that would change this machine, such as installing a harness or signing in to GitHub, are not run as
  // the owner; the Owner pass checks only that they are not refused, through the routes that read.
  const routes = Object.entries(ROUTE_ACCESS).filter(([, access]) => access.where !== "open");
  // What deletes the workspace or its agent goes last, so that every other route finds them.
  const last = new Set(["DELETE /api/groups/:id", "DELETE /api/agents/:id"]);
  const ordered = [...routes.filter(([key]) => !last.has(key)), ...routes.filter(([key]) => last.has(key))];

  it("refuses a stranger everything in the workspace, and lets them reach only what any signed-in person may", async () => {
    for (const [key, access] of ordered) {
      const [method, path] = key.split(" ") as [string, string];
      const body = access.where === "body-group" ? { groupId: workspace.id, harness: { id: "fake" } } : undefined;
      const answer = await attempt(mallory, method, addressOf(path, access.where), body);
      if (access.where === "signed-in") expect(refusedByTheCheck(answer), key).toBe(false);
      else expect(refusedByTheCheck(answer), `${key} gave ${answer.status} ${answer.error}`).toBe(true);
    }
  }, 60_000);

  it("lets a Member do what the rights table gives a Member, and nothing an Owner alone may do", async () => {
    for (const [key, access] of ordered) {
      if (last.has(key)) continue;
      const [method, path] = key.split(" ") as [string, string];
      const body = access.where === "body-group" ? { groupId: workspace.id, harness: { id: "fake" } } : undefined;
      const answer = await attempt(omar, method, addressOf(path, access.where), body);
      const allowed = access.where === "signed-in" || (access.right !== null && access.where !== "machine" && roleMay("member", access.right as Right));
      expect(refusedByTheCheck(answer), `${key} gave ${answer.status} ${answer.error}`).toBe(!allowed);
    }
  }, 60_000);

});

describe("the people of a workspace", () => {
  it("are listed for everyone in it, and changed only by an Owner", async () => {
    const list = await omar.call<{ members: { personId: string; role: string; name: string }[]; invitations: unknown[]; you: unknown }>(
      "GET",
      `/api/groups/${workspace.id}/members`,
    );
    expect(list.members.map((each) => [each.personId, each.role, each.name])).toEqual([
      ["owner", "owner", "Owner"],
      ["omar", "member", "Omar"],
    ]);
    expect(list.you).toEqual({ personId: "omar", role: "member" });
    const invited = await owner.call<{ invitations: { id: string; email: string }[] }>("POST", `/api/groups/${workspace.id}/invitations`, {
      email: "lina@example.com",
    });
    expect(invited.invitations).toMatchObject([{ email: "lina@example.com", role: "member" }]);
    const taken = await owner.call<{ invitations: unknown[] }>("DELETE", `/api/groups/${workspace.id}/invitations/${invited.invitations[0]!.id}`);
    expect(taken.invitations).toEqual([]);
  });

  it("never lose their last Owner", async () => {
    expect(await attempt(owner, "PUT", `/api/groups/${workspace.id}/members/owner`, { role: "member" })).toMatchObject({ status: 409 });
    expect(await attempt(owner, "DELETE", `/api/groups/${workspace.id}/members/owner`)).toMatchObject({ status: 409 });
    await owner.call("PUT", `/api/groups/${workspace.id}/members/omar`, { role: "owner" });
    // Now Omar is an Owner too, and may do what only an Owner may.
    expect(refusedByTheCheck(await attempt(omar, "PATCH", `/api/agents/${agent.id}`, { name: "Builder" }))).toBe(false);
    await omar.call("PUT", `/api/groups/${workspace.id}/members/omar`, { role: "member" });
    await owner.call("DELETE", `/api/groups/${workspace.id}/members/omar`);
    expect(await attempt(omar, "GET", `/api/agents/${agent.id}`)).toMatchObject({ status: 403, error: "You are not in this workspace." });
  });
});

describe("one check for every call, as an Owner", () => {
  const routes = Object.entries(ROUTE_ACCESS).filter(([, access]) => access.where !== "open");
  const last = new Set(["DELETE /api/groups/:id", "DELETE /api/agents/:id"]);
  const ordered = [...routes.filter(([key]) => !last.has(key)), ...routes.filter(([key]) => last.has(key))];

  it("lets an Owner do everything in the workspace", async () => {
    for (const [key, access] of ordered) {
      const [method, path] = key.split(" ") as [string, string];
      if (access.where === "machine" && method !== "GET") continue;
      if (key === "DELETE /api/groups/:id/members/:person" || key === "PUT /api/groups/:id/members/:person") continue;
      const body = access.where === "body-group" ? { groupId: workspace.id, harness: { id: "fake" } } : undefined;
      const answer = await attempt(owner, method, addressOf(path, access.where), body);
      expect(refusedByTheCheck(answer), `${key} gave ${answer.status} ${answer.error}`).toBe(false);
    }
  }, 60_000);
});
