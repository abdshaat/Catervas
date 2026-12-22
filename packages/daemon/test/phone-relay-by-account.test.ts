import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { PhonesView } from "../src/index.js";
import { FakeAccounts } from "./fake-accounts.js";
import { FakePhoneRelay } from "./fake-phone-relay.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

/*
 * Phones are open only for the accounts that the owner of Catervas opened them for, although the app's code is public
 * (22 December 2026). The account service tells the relay's address to the computers of those accounts. No address is
 * built in, so the Catervas of everybody else offers no phones and knocks at no relay.
 */
let accounts: FakeAccounts;
let relay: FakePhoneRelay;
const open: Client[] = [];

async function start(home = tempHome()): Promise<Client> {
  const client = await boot(home, undefined, { accounts: accounts.origin, phoneTimes: { waits: [50, 100], pingMs: 300 } });
  open.push(client);
  return client;
}
async function stop(client: Client): Promise<void> {
  open.splice(open.indexOf(client), 1);
  await client.daemon.close();
}
const phones = (client: Client) => client.call<PhonesView>("GET", "/api/phones");
const refresh = (client: Client) => client.call("POST", "/api/account/refresh");
async function signIn(client: Client): Promise<void> {
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  await fetch(accounts.confirm(url, "sam@example.com"));
}
async function until(what: string, done: () => Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 10_000; ; await sleep(20)) {
    if (await done()) return;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
  }
}

// The test setup switches the phone relay off for every other test. Here nothing names one, as in a person's Catervas.
const setting = process.env.CATERVAS_PHONE_RELAY;
beforeAll(async () => {
  delete process.env.CATERVAS_PHONE_RELAY;
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
});
beforeEach(async () => {
  for (const client of [...open]) await stop(client);
  accounts.phonesOpen.clear();
  accounts.relay = relay.origin;
  relay.arrivals.length = 0;
});
afterAll(async () => {
  if (setting !== undefined) process.env.CATERVAS_PHONE_RELAY = setting;
  for (const client of [...open]) await stop(client);
  await relay.stop();
  await accounts.stop();
});

it("offers nothing and knocks at no relay for an account that phones are not open for", async () => {
  const client = await start();
  await signIn(client);
  await refresh(client);
  await sleep(200);
  expect(await phones(client)).toMatchObject({ offered: false, linked: true, online: null });
  expect(relay.arrivals).toEqual([]);
  expect(accounts.requests.some((each) => each.path === "/channel-key")).toBe(false);
});

it("connects by itself after the sign-in of an account that phones are open for", async () => {
  accounts.phonesOpen.add("sam@example.com");
  const client = await start();
  expect((await phones(client)).offered).toBe(false);
  await signIn(client);
  await until("online", async () => (await phones(client)).online === true);
  expect((await phones(client)).offered).toBe(true);
});

it("connects after a restart, also while the account service is away", async () => {
  accounts.phonesOpen.add("sam@example.com");
  const home = tempHome();
  const client = await start(home);
  await signIn(client);
  await until("online", async () => (await phones(client)).online === true);
  await stop(client);
  accounts.away.add("/me");
  const again = await start(home);
  await until("online again", async () => (await phones(again)).online === true);
  accounts.away.clear();
});

it("learns at its next start that phones were opened meanwhile", async () => {
  const home = tempHome();
  const client = await start(home);
  await signIn(client);
  await stop(client);
  accounts.phonesOpen.add("sam@example.com");
  const again = await start(home);
  await until("online", async () => (await phones(again)).online === true);
});

it("leaves the relay when phones are closed again", async () => {
  accounts.phonesOpen.add("sam@example.com");
  const client = await start();
  await signIn(client);
  await until("online", async () => (await phones(client)).online === true);
  accounts.phonesOpen.clear();
  await refresh(client);
  await until("gone", async () => relay.online() === 0);
  expect(await phones(client)).toMatchObject({ offered: false, online: null });
});

it("takes no address that is not encrypted", async () => {
  accounts.phonesOpen.add("sam@example.com");
  accounts.relay = "http://relay.example";
  const client = await start();
  await signIn(client);
  await refresh(client);
  expect((await phones(client)).offered).toBe(false);
});
