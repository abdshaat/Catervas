import fs from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { startDaemon, type Daemon } from "../src/index.js";
import { OwnerToken, sessionValueFor } from "../src/sockets.js";
import { tempHome } from "./helpers.js";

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
});
