import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActivityPage } from "@catervas/core";
import { startDaemon, type GroupView, type LibraryConnector } from "../src/index.js";
import { accountOfAnswer } from "../src/oauth.js";
import { FakeService } from "./fakes.js";
import { Client, tempHome } from "./helpers.js";

/*
 * Card kcard_0ccf1ad774: each workspace keeps a record of what its agents did, and as which account, so that a person
 * can see, and show a client, that the workspace's agent worked only with this workspace's own things.
 */
let client: Client;
let service: FakeService;

beforeAll(async () => {
  service = new FakeService();
  await service.start();
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await service.stop();
});

describe("the record of what a workspace's agents did", () => {
  it("notes the pages an agent changed, the services it used and its pushes, and leaves reads out", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Record" });
    const other = await client.call<GroupView>("POST", "/api/groups", { name: "Elsewhere" });
    const ada = await client.createAgent({ name: "Ada", groupId: group.id, approvals: "auto-all" });
    const session = await client.newSession(ada.id);
    const steps = [
      { tool: "create_page", args: { name: "Launch plan", markdown: "# Launch plan" } },
      { tool: "read_page", args: { page: "Launch plan" } },
      { title: "mcp__notion__notion-create-pages", kind: "other" },
      { title: "git push origin main", kind: "execute" },
    ];
    await client.ask(ada.id, session.id, `steps ${JSON.stringify(steps)}`);
    const record = await client.call<ActivityPage>("GET", `/api/groups/${group.id}/activity`);
    // The order is left out. Catervas notes a page it made at once, but a tool's end only when the harness reports it.
    // GitHub's run failed this way on 6 December 2026. The cards an agent made and moved left with the board.
    const said = record.entries.map((entry) => entry.what).sort();
    expect(said).toEqual([
      'Made the page "Launch plan"',
      "Used notion: notion create pages",
      "Pushed commits to GitHub",
    ].sort());
    expect(record.entries.every((entry) => entry.agent.id === ada.id && entry.sessionId === session.id)).toBe(true);
    expect(record.entries.find((entry) => entry.kind === "item")?.itemId).toBeTruthy();
    expect(record.entries.find((entry) => entry.kind === "service")?.service).toBe("notion");
    expect(record.entries.find((entry) => entry.kind === "github")).toMatchObject({ service: "GitHub", account: null });
    // Another workspace's record holds none of it.
    expect((await client.call<ActivityPage>("GET", `/api/groups/${other.id}/activity`)).entries).toEqual([]);
    // Pages of the record go back through older entries.
    const first = record.entries.at(-1)!;
    expect((await client.call<ActivityPage>("GET", `/api/groups/${group.id}/activity?before=${first.id}`)).entries).toEqual([]);
  });
});

/*
 * Card kcard_401b4c21ac: the record also names the account an agent used on other services, where the service said
 * who signed in, and links each page change to the page's version just before it.
 */
describe("the accounts and earlier versions the record names", () => {
  it("names the version of a page just before an agent changed it, and none for a page it made", async () => {
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Versions" });
    const ada = await client.createAgent({ name: "Bea", groupId: group.id, approvals: "auto-all" });
    const session = await client.newSession(ada.id);
    const steps = [
      { tool: "create_page", args: { name: "Price list", markdown: "# Prices" } },
      { tool: "append_to_page", args: { page: "Price list", markdown: "Tea: 3 dollars" } },
      { tool: "set_page_emoji", args: { page: "Price list", emoji: "💲" } },
    ];
    await client.ask(ada.id, session.id, `steps ${JSON.stringify(steps)}`);
    const entries = (await client.call<ActivityPage>("GET", `/api/groups/${group.id}/activity`)).entries;
    const made = entries.find((entry) => entry.what === 'Made the page "Price list"')!;
    const versions = await client.call<{ number: number }[]>("GET", `/api/items/${made.itemId}/versions`);
    const changed = entries.filter((entry) => entry.what === 'Changed the page "Price list"');
    expect(made.versionBefore).toBeNull();
    expect(changed).toHaveLength(2);
    // Each change names a version the page really has, older than the newest, and the later change a later one.
    const named = changed.map((entry) => entry.versionBefore!).sort((a, b) => a - b);
    const newest = Math.max(...versions.map((version) => version.number));
    expect(named.every((number) => versions.some((version) => version.number === number) && number < newest)).toBe(true);
    expect(named[1]).toBeGreaterThan(named[0]!);
  });

  it("names the account a connector signed in as, when the service said who signed in, and keeps it after a renewal", async () => {
    service.namesAccount = true;
    const notes = await client.call<LibraryConnector>("POST", "/api/connectors", { kind: "http", name: "notes", url: `${service.origin}/mcp`, signIn: true });
    const group = await client.call<GroupView>("POST", "/api/groups", { name: "Accounts" });
    const ada = await client.createAgent({ name: "Cy", groupId: group.id, approvals: "auto-all", start: false });
    await client.call("POST", `/api/agents/${ada.id}/connectors`, { connectorId: notes.id });
    await client.call("POST", `/api/agents/${ada.id}/start`);
    service.lifetime = 1;
    const { url } = await client.call<{ url: string }>("POST", `/api/agents/${ada.id}/connectors/notes/sign-in`);
    const approve = await fetch(`${url}&login=erin`, { redirect: "manual" });
    await fetch(approve.headers.get("location")!);
    service.lifetime = 3600;
    const session = await client.newSession(ada.id);
    // The agent uses the connector, which renews the sign-in: a renewal names nobody, and the first name is kept.
    const [server] = JSON.parse(await client.ask(ada.id, session.id, "connectors"));
    const before = service.renewals;
    await fetch(server.url, { method: "POST", headers: { authorization: server.headers[0].value, "content-type": "application/json" }, body: "{}" });
    expect(service.renewals).toBe(before + 1);
    await client.ask(ada.id, session.id, `steps ${JSON.stringify([{ title: "mcp__notes__save-note", kind: "other" }, { title: "mcp__elsewhere__look", kind: "other" }])}`);
    const entries = (await client.call<ActivityPage>("GET", `/api/groups/${group.id}/activity`)).entries;
    expect(entries.find((entry) => entry.service === "notes")).toMatchObject({ what: "Used notes: save note", account: "erin@example.com" });
    // A connector the agent does not have, or one with no sign-in, names no account.
    expect(entries.find((entry) => entry.service === "elsewhere")?.account).toBeNull();
    service.namesAccount = false;
  });

  it("reads who signed in only from what the service's answer says", () => {
    const token = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.`;
    expect(accountOfAnswer({ access_token: "a", id_token: token({ email: "dana@example.com" }) })).toBe("dana@example.com");
    expect(accountOfAnswer({ access_token: "a", id_token: token({ preferred_username: "dana@contoso.com" }) })).toBe("dana@contoso.com");
    expect(accountOfAnswer({ access_token: "a", workspace_name: "Catervas", owner: { type: "user", user: { name: "Dana", person: { email: "dana@catervas.com" } } } })).toBe(
      "dana@catervas.com in Catervas",
    );
    expect(accountOfAnswer({ ok: true, team: { id: "T1", name: "Catervas" }, authed_user: { id: "U123", access_token: "x" } })).toBe("U123 in Catervas");
    expect(accountOfAnswer({ access_token: "a", id_token: "not a token" })).toBeNull();
    expect(accountOfAnswer({ access_token: "a" })).toBeNull();
    expect(accountOfAnswer(null)).toBeNull();
  });
});
