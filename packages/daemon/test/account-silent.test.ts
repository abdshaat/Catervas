import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

beforeAll(async () => {
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin });
});
afterAll(async () => {
  await client.destroyAll();
  await relay.stop();
  await accounts.stop();
});

/** What a person without an account does on the screens that know of accounts. */
async function useCatervas() {
  await client.call("GET", "/api/account");
  await client.call("POST", "/api/account/refresh");
  await client.call("GET", "/api/host");
  await client.call("GET", "/api/own-apps");
  // Phones need an account.
  await client.call("GET", "/api/phones");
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
