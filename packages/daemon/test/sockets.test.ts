import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { startDaemon, type Daemon } from "../src/index.js";
import { LoggedUsage, OwnerToken, sessionValueFor, type Action, type UsageRecord } from "../src/sockets.js";
import { Client, PNG, tempHome } from "./helpers.js";

const homes: string[] = [];
const daemons: Daemon[] = [];
afterAll(async () => {
  for (const daemon of daemons) await daemon.close();
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
});
const home = () => {
  const made = tempHome();
  homes.push(made);
  return made;
};

// The tests every piece must pass run against the built-in pieces in node-host.test.ts.
const secret = "a".repeat(64);

describe("the built-in pieces", () => {
  // Security audit of 26 November 2026: the cookie reached agents' preview servers, so it must not hold the secret.
  it("know the owner by the secret in the header, and by the session value, never the secret, in a cookie", async () => {
    const identity = new OwnerToken(secret, ["catervas_session"], (call) => call.headers["x-catervas-page"] === "proof");
    expect(await identity.who({ headers: { authorization: `Bearer ${secret}` }, cookies: {} })).toEqual({ id: "owner" });
    const page = { "x-catervas-page": "proof" };
    expect(await identity.who({ headers: page, cookies: { catervas_session: sessionValueFor(secret) } })).toEqual({ id: "owner" });
    expect(await identity.who({ headers: page, cookies: { catervas_session: secret } })).toBeNull();
    // The cookie reaches agents' pages too, so it opens nothing without the page's proof (25 December 2026).
    expect(await identity.who({ headers: {}, cookies: { catervas_session: sessionValueFor(secret) } })).toBeNull();
    expect(await identity.who({ headers: page, cookies: {} })).toBeNull();
    // The session value is not the secret, cannot be used as it, and stays the same for the same secret.
    expect(sessionValueFor(secret)).not.toContain(secret);
    expect(sessionValueFor(secret)).toBe(sessionValueFor(secret));
    expect(await identity.who({ headers: { authorization: `Bearer ${sessionValueFor(secret)}` }, cookies: {} })).toBeNull();
  });

  it("write each record of usage as one line of usage.log", () => {
    const dir = home();
    const usage = new LoggedUsage(dir);
    usage.record({ kind: "file.add", groupId: "grp_1", bytes: 10, at: 1 });
    usage.record({ kind: "reply.end", agentId: "ag_1", groupId: null, at: 2 });
    const lines = fs.readFileSync(path.join(dir, "usage.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { kind: "file.add", groupId: "grp_1", bytes: 10, at: 1 },
      { kind: "reply.end", agentId: "ag_1", groupId: null, at: 2 },
    ]);
    // A folder that cannot be written to loses the record and nothing else.
    expect(() => new LoggedUsage(path.join(dir, "missing", "folder")).record({ kind: "file.add", groupId: "g", bytes: 1, at: 3 })).not.toThrow();
  });
});

describe("pieces plugged into a daemon", () => {
  it("let another way of knowing who calls stand in for the daemon's secret", async () => {
    const daemon = await startDaemon({
      home: home(),
      port: 0,
      keyStore: null,
      sockets: { identity: { who: async (call) => (call.headers["x-stand-in-person"] === "ada" ? { id: "owner" } : null) } },
    });
    daemons.push(daemon);
    const asAda = await fetch(`${daemon.url}/api/agents`, { headers: { "x-stand-in-person": "ada" } });
    expect(asAda.status).toBe(200);
    const withSecretOnly = await fetch(`${daemon.url}/api/agents`, { headers: { authorization: `Bearer ${daemon.token}` } });
    expect(withSecretOnly.status).toBe(401);
    expect(await withSecretOnly.json()).toMatchObject({ signedOut: true });
    // The routes answered without the web server ask the same piece.
    expect((await daemon.answer(new Request("http://worker.example/api/agents", { headers: { "x-stand-in-person": "ada" } }))).status).toBe(200);
    expect((await daemon.answer(new Request("http://worker.example/api/agents", { headers: { authorization: `Bearer ${daemon.token}` } }))).status).toBe(401);
  });

  it("refuse to start an agent when the limits say no, with their reason, and hear what happened", async () => {
    const asked: Action[] = [];
    const heard: UsageRecord[] = [];
    let allow = false;
    const daemon = await startDaemon({
      home: home(),
      port: 0,
      keyStore: null,
      sockets: {
        limits: {
          check: async (action) => {
            asked.push(action);
            return allow ? { allowed: true } : { allowed: false, reason: "This workspace has used its hours for the month." };
          },
        },
        usage: { record: (record) => heard.push(record) },
      },
    });
    daemons.push(daemon);
    const client = new Client(daemon);
    const agent = await client.createAgent({ start: false });
    const refused = await client.call("POST", `/api/agents/${agent.id}/start`).catch((error) => error);
    expect(refused).toMatchObject({ status: 403, message: "This workspace has used its hours for the month." });
    expect((await client.agent(agent.id)).state).not.toBe("running");
    expect(asked).toEqual([{ kind: "agent.start", agentId: agent.id, groupId: null }]);
    expect(heard).toEqual([]);

    allow = true;
    await client.call("POST", `/api/agents/${agent.id}/start`);
    const session = await client.newSession(agent.id);
    await client.ask(agent.id, session.id, "hello");
    expect(heard.map((record) => record.kind)).toEqual(["agent.start", "reply.end"]);
    expect(heard[1]).toMatchObject({ agentId: agent.id, groupId: null, at: expect.any(Number) });
    await client.destroyAll();

    // A picture is asked about before it is kept, and heard of once it is.
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Pictures" });
    const upload = (name: string) =>
      fetch(`${daemon.url}/api/groups/${group.id}/files?name=${name}`, {
        method: "POST",
        headers: { authorization: `Bearer ${daemon.token}`, "content-type": "image/png" },
        body: PNG,
      });
    allow = false;
    const refusedPicture = await upload("no.png");
    expect(refusedPicture.status).toBe(403);
    expect(await refusedPicture.json()).toEqual({ error: "This workspace has used its hours for the month." });
    expect(await client.call("GET", `/api/groups/${group.id}/files`)).toEqual([]);
    allow = true;
    expect((await upload("yes.png")).status).toBe(201);
    expect(asked.at(-1)).toEqual({ kind: "file.add", groupId: group.id, bytes: PNG.length });
    expect(heard.at(-1)).toMatchObject({ kind: "file.add", groupId: group.id, bytes: PNG.length });
  });
});

describe("the public code", () => {
  it("has no branch that asks whether it runs in the cloud", () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const asks = /\b(is|in|on|running)_?(the_?)?(cloud|cloudflare|managed|hosted)\b|CATERVAS_CLOUD|CLOUD_MODE/i;
    const found: string[] = [];
    for (const pkg of fs.readdirSync(root)) {
      const src = path.join(root, pkg, "src");
      if (!fs.existsSync(src)) continue;
      for (const file of fs.readdirSync(src, { recursive: true }) as string[]) {
        if (!/\.(ts|tsx|mjs)$/.test(file)) continue;
        const text = fs.readFileSync(path.join(src, file), "utf8");
        for (const line of text.split("\n")) if (asks.test(line.replace(/\/\/.*|^\s*\*.*/, ""))) found.push(`${pkg}/src/${file}: ${line.trim()}`);
      }
    }
    expect(found).toEqual([]);
  });
});
