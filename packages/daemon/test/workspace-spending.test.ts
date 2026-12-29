import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type GroupView, type WorkspaceSpending } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Each workspace shows what its agents spent on model use this month, as the agent programs
 * report it, so that a freelancer can put the sum on the client's invoice. Catervas only shows it and never charges it.
 */
let client: Client;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

describe("what a workspace's agents spent on model use", () => {
  it("adds each reply's part of the conversation's running total to the workspace's month", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Client A" });
    const other = await client.call<GroupView>("POST", "/api/groups", { name: "Client B" });
    const ada = await client.createAgent({ name: "Ada", groupId: group.id, approvals: "auto-all" });
    const session = await client.newSession(ada.id);
    const read = (id: string) => client.call<WorkspaceSpending>("GET", `/api/groups/${id}/spending-by-month`);

    await client.ask(ada.id, session.id, "spend 0.25");
    await client.ask(ada.id, session.id, "spend 0.40");
    let month = (await read(group.id)).months[0]!;
    expect(month.usd).toBeCloseTo(0.4, 6);
    expect(month.agents).toEqual([{ id: ada.id, name: "Ada", usd: expect.closeTo(0.4, 6) }]);

    // The program started counting again, as after a restart: the new total is all new.
    await client.ask(ada.id, session.id, "spend 0.10");
    expect((await read(group.id)).months[0]!.usd).toBeCloseTo(0.5, 6);

    // A second conversation counts on its own.
    const second = await client.newSession(ada.id);
    await client.ask(ada.id, second.id, "spend 0.05");
    const spent = await read(group.id);
    expect(spent.months[0]!.month).toBe(spent.month);
    expect(spent.months[0]!.usd).toBeCloseTo(0.55, 6);

    // Another workspace's month holds none of it.
    expect((await read(other.id)).months).toEqual([{ month: spent.month, usd: 0, agents: [] }]);
  });

  it("counts nothing for a model at an own address, which the makers' prices say nothing about", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Own model" });
    const ada = await client.createAgent({ name: "Local", groupId: group.id, approvals: "auto-all" });
    const session = await client.newSession(ada.id);
    const read = async () => (await client.call<WorkspaceSpending>("GET", `/api/groups/${group.id}/spending-by-month`)).months[0]!.usd;
    const address = (host: string) => client.call("PUT", `/api/agents/${ada.id}/files/settings`, { content: JSON.stringify({ env: { FAKE_ANTHROPIC_HOST: host } }) });

    await address("http://127.0.0.1:11434");
    await client.ask(ada.id, session.id, "spend 0.25");
    expect(await read()).toBe(0);

    // Back at the maker's address, only what is new since then counts.
    await address("https://api.anthropic.example/");
    await client.ask(ada.id, session.id, "spend 0.40");
    expect(await read()).toBeCloseTo(0.15, 6);
  });
});
