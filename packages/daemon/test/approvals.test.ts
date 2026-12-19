import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FirstReader } from "@catervas/core";
import { startDaemon, type AgentView, type Daemon, type GroupView } from "../src/index.js";
import { StandInPeople } from "../src/sockets.js";
import { Client, tempHome } from "./helpers.js";

/**
 * Approvals with a first reader: rule 2 of "People in a workspace" in the cloud hosting plan. The person whose
 * message led to a request is asked first, any member may answer, the answer keeps who gave it, and a request
 * from a scheduled job goes to the workspace's Owners.
 */

interface Waiting {
  id: string;
  agentId: string;
  sessionId: string | null;
  askFirst: FirstReader;
  asksYou: boolean;
}
interface Approvals {
  waiting: Waiting[];
  answered: { agentId: string; id: string; tool: string; choice: string | null; choiceLabel: string | null; by: { personId: string; name: string } }[];
}

let home: string;
let daemon: Daemon;
let owner: Client;
let omar: Client;
let lina: Client;
let shared: GroupView;
let builder: AgentView;

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({
    home,
    port: 0,
    keyStore: null,
    sockets: {
      identity: new StandInPeople({
        omar: { email: "omar@example.com", name: "Omar" },
        lina: { email: "lina@example.com", name: "Lina" },
      }),
    },
  });
  owner = new Client(daemon);
  omar = owner.as("omar");
  lina = owner.as("lina");
  shared = await owner.call<GroupView>("POST", "/api/groups", { name: "Launch team" });
  for (const email of ["omar@example.com", "lina@example.com"]) await owner.call("POST", `/api/groups/${shared.id}/invitations`, { email });
  await omar.call("GET", "/api/me");
  await lina.call("GET", "/api/me");
  builder = await owner.createAgent({ groupId: shared.id });
  await owner.waitForAgent(builder.id, (view) => view.state === "running");
}, 30_000);

afterAll(async () => {
  await owner.destroyAll();
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const waitingFor = async (client: Client, agentId: string) => {
  await owner.waitForAgent(agentId, (view) => view.pendingPermissions.length > 0);
  return client.call<Approvals>("GET", "/api/approvals");
};

describe("a request that a person's message led to", () => {
  it("asks that person first, lets anyone in the workspace answer, and keeps who answered", async () => {
    const session = await omar.newSession(builder.id);
    await omar.prompt(builder.id, session.id, "tool");
    const forOmar = await waitingFor(omar, builder.id);
    expect(forOmar.waiting).toHaveLength(1);
    expect(forOmar.waiting[0]).toMatchObject({ sessionId: session.id, asksYou: true, askFirst: { kind: "person", personId: "omar", name: "Omar" } });
    // Lina sees it too, as asked of someone else first, and may answer instead.
    const forLina = await lina.call<Approvals>("GET", "/api/approvals");
    expect(forLina.waiting[0]).toMatchObject({ asksYou: false, askFirst: { kind: "person", personId: "omar" } });
    await lina.call("POST", `/api/agents/${builder.id}/permissions/${forLina.waiting[0]!.id}`, { optionId: "allow" });
    await owner.waitForAgent(builder.id, (view) => view.pendingPermissions.length === 0 && view.activity === "idle");
    const after = await omar.call<Approvals>("GET", "/api/approvals");
    expect(after.waiting).toEqual([]);
    expect(after.answered[0]).toMatchObject({ agentId: builder.id, tool: "run ls", choice: "allow", choiceLabel: "Allow", by: { personId: "lina", name: "Lina" } });
  });

  it("puts the requests asked of you first at the top", async () => {
    const forOmar = await omar.newSession(builder.id);
    const forLina = await lina.newSession(builder.id);
    await lina.prompt(builder.id, forLina.id, "tool");
    await owner.waitForAgent(builder.id, (view) => view.pendingPermissions.length === 1);
    await omar.prompt(builder.id, forOmar.id, "tool");
    await owner.waitForAgent(builder.id, (view) => view.pendingPermissions.length === 2);
    const list = await omar.call<Approvals>("GET", "/api/approvals");
    expect(list.waiting.map((each) => [each.sessionId, each.asksYou])).toEqual([
      [forOmar.id, true],
      [forLina.id, false],
    ]);
    for (const each of list.waiting) await omar.call("POST", `/api/agents/${builder.id}/permissions/${each.id}`, { optionId: "reject" });
    await owner.waitForAgent(builder.id, (view) => view.pendingPermissions.length === 0 && view.activity === "idle");
  });

  it("goes to the Owners when the person who asked has left the workspace", async () => {
    const session = await lina.newSession(builder.id);
    await lina.prompt(builder.id, session.id, "tool");
    await owner.waitForAgent(builder.id, (view) => view.pendingPermissions.length > 0);
    await owner.call("DELETE", `/api/groups/${shared.id}/members/lina`);
    const forOwner = await owner.call<Approvals>("GET", "/api/approvals");
    expect(forOwner.waiting[0]).toMatchObject({ asksYou: true, askFirst: { kind: "owners", people: [{ personId: "owner" }] } });
    await owner.call("POST", `/api/agents/${builder.id}/permissions/${forOwner.waiting[0]!.id}`, { optionId: "reject" });
    await owner.waitForAgent(builder.id, (view) => view.pendingPermissions.length === 0 && view.activity === "idle");
    await owner.call("POST", `/api/groups/${shared.id}/invitations`, { email: "lina@example.com" });
  });
});

describe("a request no person's message led to", () => {
  it("goes to the workspace's Owners when a scheduled job asks", async () => {
    const job = daemon.manager.jobBook.create(
      { groupId: shared.id },
      {
        name: "Morning check",
        schedule: { days: [1, 2, 3, 4, 5], time: "09:00" },
        steps: [{ key: "ok", kind: "ask", instructions: "Shall I go ahead?", approve: "go" }, { key: "go", kind: "task", instructions: "Go ahead." }],
        runner: builder.id,
      } as never,
      { on: false },
    );
    await owner.call("POST", `/api/jobs/${job.id}/run`);
    const forOwner = await waitingFor(owner, builder.id);
    expect(forOwner.waiting[0]).toMatchObject({ asksYou: true, askFirst: { kind: "owners", people: [{ personId: "owner", name: "Owner" }] } });
    const forOmar = await omar.call<Approvals>("GET", "/api/approvals");
    expect(forOmar.waiting[0]).toMatchObject({ asksYou: false });
    await owner.call(`POST`, `/api/job-runs/${(await owner.call<{ id: string }[]>("GET", `/api/jobs/${job.id}/runs`))[0]!.id}/stop`);
  });

  it("asks the one owner of an agent in no workspace", async () => {
    const own = await owner.createAgent();
    await owner.waitForAgent(own.id, (view) => view.state === "running");
    const session = await owner.newSession(own.id);
    await owner.prompt(own.id, session.id, "tool");
    const list = await waitingFor(owner, own.id);
    expect(list.waiting.find((each) => each.agentId === own.id)).toMatchObject({ asksYou: true, askFirst: { kind: "owners", people: [{ personId: "owner" }] } });
    // Omar is in no workspace with it, so it is not his to see.
    expect((await omar.call<Approvals>("GET", "/api/approvals")).waiting.some((each) => each.agentId === own.id)).toBe(false);
  });
});
