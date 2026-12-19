import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConnectorConfig } from "@catervas/core";
import { CATALOG_CATEGORIES, type AgentView, type CatalogEntry, type LibraryConnector } from "../src/index.js";
import { FakeService } from "./fakes.js";
import { CLIENT_METADATA_URL, ConnectorSignIn } from "../src/oauth.js";
import { Vault } from "../src/vault.js";
import { Client, boot, tempHome } from "./helpers.js";


let home: string;
let client: Client;
let service: FakeService;
let notes: LibraryConnector;

/** Press "Connect" for an agent and approve on the service's page as the given person. */
async function signIn(agentId: string, as: string): Promise<{ page: string; link: URL }> {
  const { url } = await client.call<{ url: string }>(
    "POST",
    `/api/agents/${agentId}/connectors/notes/sign-in`,
  );
  const approve = await fetch(`${url}&login=${as}`, { redirect: "manual" });
  const back = await fetch(approve.headers.get("location")!);
  return { page: await back.text(), link: new URL(url) };
}

/** What the agent's harness was told about its connector. */
async function connectorGivenTo(agentId: string): Promise<{ url: string; secret: string }> {
  const session = await client.newSession(agentId);
  const [server] = JSON.parse(await client.ask(agentId, session.id, "connectors"));
  return { url: server.url, secret: server.headers[0].value };
}

/** Use the connector the way the agent's harness would. */
function useConnector(given: { url: string; secret: string }, body = "{}") {
  return fetch(given.url, {
    method: "POST",
    headers: { authorization: given.secret, "content-type": "application/json" },
    body,
  });
}

async function agentWithNotes(): Promise<AgentView> {
  const agent = await client.createAgent({ start: false });
  await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: notes.id });
  return client.call("POST", `/api/agents/${agent.id}/start`);
}

beforeAll(async () => {
  service = new FakeService();
  await service.start();
  home = tempHome();
  client = await boot(home);
  notes = await client.call("POST", "/api/connectors", {
    kind: "http",
    name: "notes",
    url: `${service.origin}/mcp`,
    signIn: true,
  });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await service.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("signing a connector in through the browser", () => {
  it("starts signed out, and the agent is refused until someone signs in", async () => {
    const agent = await agentWithNotes();
    expect(agent.connectors[0]).toMatchObject({ name: "notes", signIn: true, signedIn: false });

    const given = await connectorGivenTo(agent.id);
    // The agent is pointed at Catervas, never at the service itself.
    expect(given.url).toBe(`${client.daemon.url}/mcp/${agent.id}/notes`);
    const refused = await useConnector(given);
    expect(refused.status).toBe(401);
    expect((await refused.json()).error).toMatch(/not signed in to notes/);
  });

  it("gives two agents on the same connector two different accounts", async () => {
    const first = await agentWithNotes();
    const second = await agentWithNotes();

    const { page, link } = await signIn(first.id, "alice");
    expect(page).toContain("Connected");
    expect(link.searchParams.get("code_challenge_method")).toBe("S256");
    expect(link.searchParams.get("resource")).toBe(`${service.origin}/mcp`);
    expect(link.searchParams.get("redirect_uri")).toBe(`${client.daemon.url}/api/oauth/callback`);
    await signIn(second.id, "bob");

    expect((await client.agent(first.id)).connectors[0]!.signedIn).toBe(true);

    const firstGiven = await connectorGivenTo(first.id);
    const secondGiven = await connectorGivenTo(second.id);
    const asFirst = await useConnector(firstGiven, '{"ask":"hello"}');
    expect(await asFirst.json()).toEqual({ account: "alice", received: '{"ask":"hello"}' });
    expect(asFirst.headers.get("mcp-session-id")).toBe("session-of-alice");
    expect((await (await useConnector(secondGiven)).json()).account).toBe("bob");

    // One agent cannot use another agent's sign-in, even knowing its address.
    const crossed = await useConnector({ url: secondGiven.url, secret: firstGiven.secret });
    expect(crossed.status).toBe(401);
  });

  it("introduces Catervas to the service once for each agent, and again for none of them on a later sign-in", async () => {
    const before = service.registrations;
    const first = await agentWithNotes();
    const second = await agentWithNotes();
    const one = await signIn(first.id, "olga");
    const two = await signIn(second.id, "olga");
    expect(service.registrations).toBe(before + 2);
    expect(one.link.searchParams.get("client_id")).not.toBe(two.link.searchParams.get("client_id"));
    // The same agent signing in again keeps its own introduction.
    const again = await signIn(first.id, "olga");
    expect(again.link.searchParams.get("client_id")).toBe(one.link.searchParams.get("client_id"));
    expect(service.registrations).toBe(before + 2);
  });

  it("leaves the first agent signed in when the same person signs a second agent in, as Cloudflare's sign-in requires", async () => {
    // A service built with Cloudflare's sign-in library ends a person's earlier approval of the same introduction
    // when they approve it again. With one introduction shared by every agent, the second sign-in below signed
    // the first agent out (owner's report, 2026-11-20).
    const first = await agentWithNotes();
    const second = await agentWithNotes();
    await signIn(first.id, "pat");
    const firstGiven = await connectorGivenTo(first.id);
    await signIn(second.id, "pat");
    expect((await (await useConnector(firstGiven)).json()).account).toBe("pat");
    expect((await client.agent(first.id)).connectors[0]!.signedIn).toBe(true);
    expect((await (await useConnector(await connectorGivenTo(second.id))).json()).account).toBe("pat");
  });

  it("ends the agent's own earlier sign-in when it signs in again, as the service does, and keeps the new one", async () => {
    const agent = await agentWithNotes();
    await signIn(agent.id, "quinn");
    const before = service.revoked;
    await signIn(agent.id, "quinn");
    expect(service.revoked).toBeGreaterThan(before);
    expect((await (await useConnector(await connectorGivenTo(agent.id))).json()).account).toBe("quinn");
  });

  it("never gives the agent the sign-in itself, and does not keep it readable on disk", async () => {
    const agent = await agentWithNotes();
    await signIn(agent.id, "carol");
    const given = await connectorGivenTo(agent.id);
    expect(given.secret).not.toContain("at-carol");
    expect(JSON.stringify(await client.agent(agent.id))).not.toContain("at-carol");
    expect(fs.readFileSync(path.join(home, "vault.enc")).toString("latin1")).not.toContain("at-carol");
  });

  it("renews a sign-in that is about to lapse, without anyone noticing", async () => {
    service.lifetime = 1;
    const agent = await agentWithNotes();
    await signIn(agent.id, "dave");
    service.lifetime = 3600;
    const before = service.renewals;
    const response = await useConnector(await connectorGivenTo(agent.id));
    expect((await response.json()).account).toBe("dave");
    expect(service.renewals).toBe(before + 1);
  });

  it("renews and tries again when the service says the sign-in has lapsed", async () => {
    const agent = await agentWithNotes();
    await signIn(agent.id, "erin");
    const given = await connectorGivenTo(agent.id);
    service.expireAll();
    const response = await useConnector(given);
    expect(response.status).toBe(200);
    expect((await response.json()).account).toBe("erin");
  });

  it("can be signed out again, at once", async () => {
    const agent = await agentWithNotes();
    await signIn(agent.id, "frank");
    const given = await connectorGivenTo(agent.id);
    expect((await useConnector(given)).status).toBe(200);

    const after = await client.call<AgentView>(
      "DELETE",
      `/api/agents/${agent.id}/connectors/notes/sign-in`,
    );
    expect(after.connectors[0]!.signedIn).toBe(false);
    expect((await useConnector(given)).status).toBe(401);
  });

  it("leaves the other agent signed in when one agent is signed out", async () => {
    const first = await agentWithNotes();
    const second = await agentWithNotes();
    await signIn(first.id, "heidi");
    await signIn(second.id, "ivan");
    const secondGiven = await connectorGivenTo(second.id);

    await client.call("DELETE", `/api/agents/${first.id}/connectors/notes/sign-in`);
    expect((await client.agent(first.id)).connectors[0]!.signedIn).toBe(false);
    expect((await client.agent(second.id)).connectors[0]!.signedIn).toBe(true);
    expect((await (await useConnector(secondGiven)).json()).account).toBe("ivan");
  });

  it("removes only the deleted agent's sign-ins from the vault", async () => {
    const stays = await agentWithNotes();
    const goes = await agentWithNotes();
    await signIn(stays.id, "judy");
    await signIn(goes.id, "karl");
    const key = (id: string) => `agent/${id}/connector/notes/oauth`;
    const vault = () => new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    expect(vault().has(key(goes.id))).toBe(true);

    // The vault has no list of its names, so the one the introduction is kept under is written out in full.
    const introduction = (id: string) => vault().has(`agent/${id}/connector/notes/client/${service.origin}/|${client.daemon.url}/api/oauth/callback`);
    expect(introduction(goes.id)).toBe(true);

    await client.call("DELETE", `/api/agents/${goes.id}`);
    expect(vault().has(key(goes.id))).toBe(false);
    // Its introduction to the service goes with it.
    expect(introduction(goes.id)).toBe(false);
    expect(introduction(stays.id)).toBe(true);
    expect(vault().has(`agent/${goes.id}/proxy-secret`)).toBe(false);
    expect(vault().has(key(stays.id))).toBe(true);
    expect((await (await useConnector(await connectorGivenTo(stays.id))).json()).account).toBe("judy");
  });

  it("does not copy a sign-in when an agent is duplicated", async () => {
    const agent = await agentWithNotes();
    await signIn(agent.id, "grace");
    const copy = await client.call<AgentView>("POST", `/api/agents/${agent.id}/duplicate`);
    expect(copy.connectors[0]).toMatchObject({ name: "notes", signedIn: false });
    const vault = new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    expect(vault.has(`agent/${copy.id}/connector/notes/oauth`)).toBe(false);
    expect(vault.has(`agent/${agent.id}/connector/notes/oauth`)).toBe(true);
  });

  it("shows nothing in its own pages that a browser could read as markup", async () => {
    // A message containing markup must come out as plain text.
    const page = await fetch(
      `${client.daemon.url}/api/oauth/callback?code=x&state=${encodeURIComponent("<script>alert(1)</script>")}`,
    );
    const text = await page.text();
    expect(text).not.toContain("<script>");
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("refuses a return from the service that it did not ask for", async () => {
    const page = await fetch(`${client.daemon.url}/api/oauth/callback?code=x&state=made-up`);
    expect(await page.text()).toContain("Not connected");
  });

  it("offers well-known connectors ready-made", async () => {
    const catalog = await client.call<CatalogEntry[]>("GET", "/api/catalog");
    const names = catalog.map((entry) => entry.name);
    for (const name of ["notion", "linear", "sentry", "vercel", "supabase", "stripe", "cloudflare"]) {
      expect(names).toContain(name);
    }
    expect(new Set(names).size).toBe(names.length);
    for (const entry of catalog) {
      // Each one can be put on the shelf as it is: a usable name and a secure address.
      const config = ConnectorConfig.parse(entry.connector);
      expect(config.name).toBe(entry.name);
      // A program that runs on this machine has no address.
      if (config.kind !== "http") continue;
      expect(config.url).toBe(entry.url);
      expect(config.url.startsWith("https://")).toBe(true);
      // An address ending in /sse speaks an older way that the pass-through does not carry.
      expect(entry.url.endsWith("/sse")).toBe(false);
      expect(CATALOG_CATEGORIES).toContain(entry.category);
      expect(entry.title).not.toBe("");
      expect(entry.description).toMatch(/\.$/);
    }
  });
});

describe("a service that takes Catervas's published description instead of letting it register", () => {
  it("signs in with the description's address as Catervas's ID, without registering", async () => {
    const shop = new FakeService({ describedClient: CLIENT_METADATA_URL });
    await shop.start();
    try {
      const store = await client.call<LibraryConnector>("POST", "/api/connectors", {
        kind: "http",
        name: "shop",
        url: `${shop.origin}/mcp`,
        signIn: true,
      });
      const agent = await client.createAgent({ start: false });
      await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: store.id });
      await client.call("POST", `/api/agents/${agent.id}/start`);
      const { url } = await client.call<{ url: string }>("POST", `/api/agents/${agent.id}/connectors/shop/sign-in`);
      expect(new URL(url).searchParams.get("client_id")).toBe(CLIENT_METADATA_URL);
      const approve = await fetch(`${url}&login=maria`, { redirect: "manual" });
      const back = await fetch(approve.headers.get("location")!);
      expect(back.ok).toBe(true);
      expect(shop.registrations).toBe(0);
      const given = await connectorGivenTo(agent.id);
      const answer = await useConnector(given);
      expect((await answer.json()).account).toBe("maria");
    } finally {
      await shop.stop();
    }
  });
});

describe("a service that refuses to register Catervas, as Vercel does for an address it has not approved", () => {
  async function connectTo(service: FakeService, name: string) {
    const made = await client.call<LibraryConnector>("POST", "/api/connectors", { kind: "http", name, url: `${service.origin}/mcp`, signIn: true });
    const agent = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: made.id });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    return agent;
  }

  it("signs in with the published description instead, when the service takes one", async () => {
    const vercel = new FakeService({ describedClient: CLIENT_METADATA_URL, refusesRegistration: true });
    await vercel.start();
    try {
      const agent = await connectTo(vercel, "deploys");
      const { url } = await client.call<{ url: string }>("POST", `/api/agents/${agent.id}/connectors/deploys/sign-in`);
      const link = new URL(url);
      expect(link.searchParams.get("client_id")).toBe(CLIENT_METADATA_URL);
      // On a person's own computer the return address is the usual one, which the description lists.
      expect(link.searchParams.get("redirect_uri")).toBe(`${client.daemon.url}/api/oauth/callback`);
      const approve = await fetch(`${url}&login=maria`, { redirect: "manual" });
      expect(await (await fetch(approve.headers.get("location")!)).text()).toContain("Connected");
      const answer = await useConnector(await connectorGivenTo(agent.id));
      expect((await answer.json()).account).toBe("maria");
    } finally {
      await vercel.stop();
    }
  });

  it("is still refused with a plain reason when the service takes no description either", async () => {
    const closed = new FakeService({ refusesRegistration: true });
    await closed.start();
    try {
      const agent = await connectTo(closed, "closed");
      await expect(client.call("POST", `/api/agents/${agent.id}/connectors/closed/sign-in`)).rejects.toMatchObject({ status: 502 });
    } finally {
      await closed.stop();
    }
  });
});

// Security audit of 26 November 2026, finding F2: a code from a service mixed up with another must never be used.
describe("a service that sends its own name back with the code", () => {
  for (const [sends, works] of [["right", true], ["wrong", false], ["missing", false]] as const) {
    it(`${works ? "is signed in to" : "is refused"} when the name it sends back is ${sends}`, async () => {
      const named = new FakeService({ sendsIssuer: sends });
      await named.start();
      try {
        const name = `named-${sends}`;
        const made = await client.call<LibraryConnector>("POST", "/api/connectors", { kind: "http", name, url: `${named.origin}/mcp`, signIn: true });
        const agent = await client.createAgent({ start: false });
        await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: made.id });
        const { url } = await client.call<{ url: string }>("POST", `/api/agents/${agent.id}/connectors/${name}/sign-in`);
        const approve = await fetch(`${url}&login=maria`, { redirect: "manual" });
        const back = await (await fetch(approve.headers.get("location")!)).text();
        if (works) expect(back).toContain("Connected");
        else expect(back).toContain("came back from a different service");
        expect((await client.agent(agent.id)).connectors.find((each) => each.name === name)?.signedIn).toBe(works);
      } finally {
        await named.stop();
      }
    });
  }
});

describe("a connector that cannot sign in through the browser", () => {
  it("is refused with a plain reason", async () => {
    const plain = await client.call<LibraryConnector>("POST", "/api/connectors", {
      kind: "http",
      name: "keyed",
      url: `${service.origin}/mcp`,
      secrets: ["Authorization"],
    });
    const agent = await client.createAgent({ start: false });
    await client.call("POST", `/api/agents/${agent.id}/connectors`, {
      connectorId: plain.id,
      secrets: { Authorization: "Bearer k" },
    });
    await expect(
      client.call("POST", `/api/agents/${agent.id}/connectors/keyed/sign-in`),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("a sign-in made before each agent had its own introduction to the service", () => {
  it("still renews with the shared introduction it carries, and a new sign-in gets one of its own", async () => {
    const values = new Map<string, string>();
    const secrets = {
      get: (name: string) => values.get(name),
      has: (name: string) => values.has(name),
      set: (name: string, value: string) => void values.set(name, value),
      removePrefix: (prefix: string) => {
        for (const name of [...values.keys()]) if (name.startsWith(prefix)) values.delete(name);
      },
    };
    const redirect = "http://127.0.0.1:1/api/oauth/callback";
    const signIns = new ConnectorSignIn(secrets, () => redirect);

    // What a Catervas from before 21 November 2026 left: one introduction shared by every agent, and a sign-in made with it.
    const shared = (await (await fetch(`${service.origin}/register`, { method: "POST" })).json()).client_id;
    const approve = await fetch(
      `${service.origin}/authorize?client_id=${shared}&code_challenge=${createHash("sha256").update("v").digest("base64url")}&redirect_uri=${encodeURIComponent(redirect)}&login=olga`,
      { redirect: "manual" },
    );
    const code = new URL(approve.headers.get("location")!).searchParams.get("code")!;
    const issued = await (
      await fetch(`${service.origin}/token`, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: "v", client_id: shared }),
      })
    ).json();
    const oldRecord = `oauth-client/${service.origin}/|${redirect}`;
    values.set(oldRecord, JSON.stringify({ clientId: shared }));
    values.set(
      "agent/old/connector/notes/oauth",
      JSON.stringify({
        accessToken: issued.access_token,
        refreshToken: issued.refresh_token,
        tokenEndpoint: `${service.origin}/token`,
        client: { clientId: shared },
        resource: `${service.origin}/mcp`,
      }),
    );

    expect(await signIns.accessToken("old", "notes", true)).toMatch(/^at-olga-/);
    expect(signIns.isSignedIn("old", "notes")).toBe(true);

    const page = new URL(await signIns.begin("new", "notes", { url: `${service.origin}/mcp` }));
    expect(page.searchParams.get("client_id")).not.toBe(shared);
    // The shared record is neither read nor changed.
    expect(values.get(oldRecord)).toBe(JSON.stringify({ clientId: shared }));
  });
});
