import os from "node:os";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AccountView } from "../src/catervas-account.js";
import { FakeAccounts } from "./fake-accounts.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * The Settings section "Catervas account" (owner, 21 December 2026): the person selects Sign in, confirms in the
 * browser at the account service, and the browser comes back to Catervas on this computer, which collects the link.
 */

let accounts: FakeAccounts;
let client: Client;

beforeAll(async () => {
  accounts = await new FakeAccounts().start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin });
});
afterAll(async () => {
  await client.destroyAll();
  await accounts.stop();
});
afterEach(async () => {
  await client.call("POST", "/api/account/sign-out");
});

const view = () => client.call<AccountView>("GET", "/api/account");

/** Sign in as the person does, up to the browser's return to this computer. */
async function signIn(email = "sam@example.com") {
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  return { url, back: accounts.confirm(url, email) };
}

describe("Catervas account in Settings", () => {
  it("says that this computer has no account, to the person at this computer only", async () => {
    expect(await view()).toEqual({ offered: true, linked: false, email: null, name: null, computer: null, tester: false, page: accounts.origin, problem: null });
    const stranger = await fetch(`${client.daemon.url}/api/account`);
    expect(stranger.status).toBe(401);
  });

  it("gives the account service's address for the browser, with this computer's own return address and name", async () => {
    const { url } = await signIn();
    const ask = new URL(url);
    expect(ask.origin + ask.pathname).toBe(`${accounts.origin}/link`);
    expect(ask.searchParams.get("return")).toBe(`${client.daemon.url}/api/account/callback`);
    expect(ask.searchParams.get("name")).toBe(os.hostname());
  });

  it("links this computer when the browser comes back, and says so on a page of its own", async () => {
    const { back } = await signIn();
    // The browser comes back from another site, so it carries no sign-in of the dashboard.
    const page = await fetch(back);
    expect(page.status).toBe(200);
    const words = await page.text();
    expect(words).toContain("This computer is linked");
    expect(words).toContain('<main class="good">');
    expect(await view()).toMatchObject({ linked: true, email: "sam@example.com", name: null, computer: os.hostname(), problem: null });
    expect(accounts.computers.size).toBe(1);
  });

  it("links nothing when the browser comes back with a state that this computer did not make", async () => {
    const { back } = await signIn();
    const forged = new URL(back);
    forged.searchParams.set("state", "a-state-this-computer-did-not-make");
    const page = await fetch(forged);
    expect(page.status).toBe(400);
    const words = await page.text();
    expect(words).toContain("could not be linked");
    expect(words).not.toContain('<main class="good">');
    expect((await view()).linked).toBe(false);
    expect(accounts.computers.size).toBe(0);
  });

  it("links nothing when the browser comes back without a code", async () => {
    await signIn();
    const page = await fetch(`${client.daemon.url}/api/account/callback?state=x`);
    expect(page.status).toBe(400);
    expect((await view()).linked).toBe(false);
  });

  it("asks the account service again on request, and learns an invitation", async () => {
    await fetch((await signIn()).back);
    accounts.testers.add("sam@example.com");
    expect(await client.call<AccountView>("POST", "/api/account/refresh")).toMatchObject({ linked: true, tester: true });
    accounts.testers.clear();
  });

  it("signs out: the account service forgets this computer, and so does Catervas", async () => {
    await fetch((await signIn()).back);
    expect(await client.call<AccountView>("POST", "/api/account/sign-out")).toEqual({ offered: true, linked: false, email: null, name: null, computer: null, tester: false, page: accounts.origin, problem: null });
    expect(accounts.computers.size).toBe(0);
  });
});

describe("a copy of Catervas where the account service is switched off", () => {
  let off: Client;
  beforeEach(async () => {
    off = await boot(tempHome(), undefined, { accounts: null });
  });
  afterEach(() => off.destroyAll());

  it("offers no account and starts no sign-in", async () => {
    expect(await off.call<AccountView>("GET", "/api/account")).toMatchObject({ offered: false, linked: false, page: null });
    await expect(off.call("POST", "/api/account/sign-in")).rejects.toMatchObject({ status: 404 });
  });
});
