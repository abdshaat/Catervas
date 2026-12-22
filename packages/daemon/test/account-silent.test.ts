import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView } from "../src/index.js";
import { FakeAccounts } from "./fake-accounts.js";
import { FakePhoneRelay } from "./fake-phone-relay.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * The Catervas account is optional (owner, 21 December 2026): "If the user is not signed in, he will be generally
 * able to use all the functionalities of Catervas." A copy with no account must never call the account service:
 * not when it starts, not on any screen, and not after the person signed out. The stand-in counts every request.
 */

let accounts: FakeAccounts;
let relay: FakePhoneRelay;
let client: Client;
let agent: AgentView;

beforeAll(async () => {
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin });
  // Email needs a chat agent in a workspace that only this person can reach.
  const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Silent test" });
  agent = await client.createAgent({ groupId: group.id, start: false });
});
afterAll(async () => {
  await client.destroyAll();
  await relay.stop();
  await accounts.stop();
});

/** What a person without an account does on the screens that know of accounts and of email. */
async function useCatervas() {
  await client.call("GET", "/api/account");
  await client.call("POST", "/api/account/refresh");
  await client.call("GET", "/api/host");
  await client.call("GET", "/api/own-apps");
  // Phones need an account.
  await client.call("GET", "/api/phones");
  await client.call("GET", `/api/agents/${agent.id}/personal-mail`);
  // The start of a mail connection with the person's own Microsoft app, as today.
  const started = await client.call<{ url: string }>("POST", `/api/agents/${agent.id}/personal-mail`, {
    provider: "outlook",
    action: "connect",
    clientId: "00001111-aaaa-2222-bbbb-3333cccc4444",
    tenant: "consumers",
  });
  // The own-app path goes straight to Microsoft, with the person's own app.
  expect(new URL(started.url).hostname).toBe("login.microsoftonline.com");
  expect(new URL(started.url).searchParams.get("client_id")).toBe("00001111-aaaa-2222-bbbb-3333cccc4444");
  await client.call("POST", `/api/agents/${agent.id}/personal-mail`, { provider: "outlook", action: "cancel" });
}

describe("a copy of Catervas with no account", () => {
  it("never calls the account service: not at its start and not on any screen", async () => {
    await useCatervas();
    await expect(client.call("PUT", "/api/phones", { on: true })).rejects.toMatchObject({ status: 409 });
    expect(accounts.requests).toEqual([]);
    expect(relay.arrivals).toEqual([]);
  });

  it("calls it while linked, and never again after the person signed out", async () => {
    const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
    expect(accounts.requests).toEqual([]);
    await fetch(accounts.confirm(url, "sam@example.com"));
    // A computer that is signed in lets the phones of its account in, so it names its key and connects by itself.
    await expect.poll(() => relay.online()).toBe(1);
    await client.call("POST", "/api/account/refresh");
    expect(accounts.requests.map((each) => `${each.method} ${each.path}`).sort()).toEqual(["GET /me", "POST /channel-key", "POST /link/collect"]);

    await client.call("POST", "/api/account/sign-out");
    await expect.poll(() => relay.online()).toBe(0);
    const arrivals = relay.arrivals.length;
    const afterSignOut = accounts.requests.length;
    expect(accounts.requests.at(-1)).toMatchObject({ method: "POST", path: "/unlink" });
    await useCatervas();
    expect(accounts.requests).toHaveLength(afterSignOut);
    expect(relay.arrivals).toHaveLength(arrivals);
  });
});
