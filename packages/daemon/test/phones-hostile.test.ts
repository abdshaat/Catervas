import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ComputerLink, Initiator, PROLOGUE, fromBase64url, keyPairOf, makeKeyPair, pairWith, toBase64url, utf8, type Connect, type LinkState } from "@catervas/remote";
import type { AgentView, PhonesView } from "../src/index.js";
import { FakeAccounts } from "./fake-accounts.js";
import { FakePhoneRelay } from "./fake-phone-relay.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

/*
 * What a relay, an account service or a phone in the wrong hands can do to this computer (security review of 22
 * December 2026). The relay is never trusted. The account service says which phones belong to the person, so its
 * answers are held to their form, and a phone that it no longer names is let go within minutes, whatever the relay says.
 */
const FRESH_MS = 400;
let accounts: FakeAccounts;
let relay: FakePhoneRelay;
let client: Client;
let agent: AgentView;
let groupId: string;
const links: ComputerLink[] = [];
const connect: Connect = (address) => new WebSocket(address) as never;
const phones = () => client.call<PhonesView>("GET", "/api/phones");
const refresh = () => client.call("POST", "/api/account/refresh");

async function until<T>(what: string, read: () => T | Promise<T>, done: (value: T) => boolean = Boolean): Promise<T> {
  for (const end = Date.now() + 10_000; ; await sleep(20)) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}. Last: ${JSON.stringify(value)}`);
  }
}
async function pair() {
  const { text } = await client.call<{ text: string }>("POST", "/api/phones/pairing");
  await until("the relay", phones, (view) => view.online === true);
  await sleep(30);
  return pairWith(text, { name: "Sam's phone", platform: "ios" }, connect);
}
function open(computer: Awaited<ReturnType<typeof pair>>) {
  const states: LinkState[] = [];
  const link = new ComputerLink(computer, { connect, onState: (state) => states.push(state), onLive: () => {}, waits: [50, 100], pingMs: 500 });
  links.push(link);
  link.start();
  return { link, states, online: () => until("online", () => states.at(-1), (state) => state === "online") };
}

beforeAll(async () => {
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin, phoneTimes: { waits: [50, 100], pingMs: 300, freshMs: FRESH_MS } });
  groupId = (await client.call<{ id: string }>("POST", "/api/groups", { name: "Hostile" })).id;
  agent = await client.createAgent({ groupId });
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  await fetch(accounts.confirm(url, "sam@example.com"));
  await until("connected", phones, (view) => view.online === true);
});
afterEach(async () => {
  for (const link of links.splice(0)) link.stop();
  relay.letsAllIn = false;
  accounts.falsePhones.length = 0;
  accounts.away.clear();
  for (const phone of (await phones()).phones) await client.call("DELETE", `/api/phones/${phone.id}`);
  accounts.phones.clear();
  await refresh();
  relay.frames.length = 0;
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await relay.stop();
  await accounts.stop();
});

describe("a relay in the wrong hands", () => {
  it("cannot stop Catervas with words that are no message", async () => {
    for (const text of ["null", "5", "[]", '"open"', "{}", "{", '{"type":"open"}', '{"type":"open","channel":-1,"kind":"phone"}', '{"type":"closed","channel":"x"}']) relay.tell(text);
    await sleep(150);
    expect(await phones()).toMatchObject({ online: true });
  });

  it("cannot keep a phone that the person removed on the account page by saying nothing", async () => {
    const paired = await pair();
    const { states, online } = open(paired);
    await online();
    relay.letsAllIn = true;
    accounts.phones.delete(paired.phone);
    // The relay says nothing of it. The computer looks by itself, and lets the phone go.
    await until("the phone is cut", () => states.at(-1), (state) => state === "removed");
    expect((await phones()).phones).toEqual([]);
  });

  it("cannot bring it in again either, also not when the computer was not connected to any phone meanwhile", async () => {
    const paired = await pair();
    relay.letsAllIn = true;
    accounts.phones.delete(paired.phone);
    await sleep(FRESH_MS + 50);
    const { states } = open(paired);
    await until("the phone is refused", () => states.at(-1), (state) => state === "removed");
    expect(states).not.toContain("online");
  });

  it("lets no phone in on an old list while the account service cannot be asked", async () => {
    const paired = await pair();
    await sleep(FRESH_MS + 50);
    accounts.away.add("/me");
    const { states } = open(paired);
    await sleep(400);
    expect(states).not.toContain("online");
    accounts.away.clear();
    await until("then it comes in", () => states.at(-1), (state) => state === "online");
  });

  it("cannot make an absent phone look connected with its old first message", async () => {
    const paired = await pair();
    const first = open(paired);
    relay.frames.length = 0;
    await first.online();
    const old = relay.frames.find((frame) => frame.from === "phone")!.bytes;
    first.link.stop();
    await until("gone", phones, (view) => view.phones[0]?.connected === false);
    relay.forge(9_101, old, "phone");
    await sleep(200);
    expect((await phones()).phones[0]).toMatchObject({ id: paired.phone, connected: false });
  });

  it("cannot make this computer ask the account service without end", async () => {
    const paired = await pair();
    const before = accounts.requests.filter((each) => each.path === "/me").length;
    for (let count = 0; count < 200; count++) relay.claimRemoved(paired.phone);
    await sleep(600);
    expect(accounts.requests.filter((each) => each.path === "/me").length - before).toBeLessThanOrEqual(4);
  });
});

describe("a phone in the wrong hands", () => {
  it("cannot read more than its view by giving two calls one name", async () => {
    const { link, online } = open(await pair());
    await online();
    await link.call("GET", "/api/agents", undefined, "one-name-for-both");
    const second = JSON.stringify(await link.call("GET", `/api/groups/${groupId}/threads`, undefined, "one-name-for-both"));
    for (const word of ["workspacePath", "connectors", "settings"]) expect(second).not.toContain(word);
    expect(second).toContain("threads");
  });
});

describe("the account service", () => {
  const phone = (id: string, key = toBase64url(makeKeyPair().publicKey)) => ({ id, name: "False phone", platform: "ios", channel: key, way: "account" });

  it("cannot stop Catervas with a phone's id that is none", async () => {
    accounts.falsePhones.push(phone("\ud800"), phone("../../x"), phone(""));
    await refresh();
    expect((await phones()).phones).toEqual([]);
  });

  it("cannot put a second key under the id of a phone that is there", async () => {
    const paired = await pair();
    accounts.falsePhones.push(phone(paired.phone), phone("phn_twice"), phone("phn_twice"));
    await refresh();
    expect((await phones()).phones.map((each) => each.id).sort()).toEqual([paired.phone, "phn_twice"].sort());
  });

  it("cannot bring a removed phone back with an answer that a newer one overtook", async () => {
    const paired = await pair();
    let release = () => {};
    accounts.afterMe = () => new Promise<void>((resolve) => (release = resolve));
    const late = refresh();
    await sleep(60);
    accounts.phones.delete(paired.phone);
    await refresh();
    expect((await phones()).phones).toEqual([]);
    release();
    await late;
    expect((await phones()).phones).toEqual([]);
  });

  it("names a phone that waits by a code that the phone shows too", async () => {
    await client.call("PUT", "/api/phones", { askFirst: true });
    try {
      const key = toBase64url(makeKeyPair().publicKey);
      accounts.falsePhones.push(phone("phn_waits", key));
      await refresh();
      expect((await phones()).phones[0]).toMatchObject({ id: "phn_waits", allowed: false, code: expect.stringMatching(/^\d{4}( \d{4}){4}$/) });
    } finally {
      await client.call("PUT", "/api/phones", { askFirst: false });
    }
  });
});

it("a stranger's first message gets no word of this computer", async () => {
  const paired = await pair();
  const stranger = new Initiator({ pattern: "IK", prologue: PROLOGUE }, keyPairOf(makeKeyPair().secretKey), fromBase64url(paired.key));
  relay.frames.length = 0;
  relay.forge(9_201, Buffer.from(stranger.write(utf8("{}"))), "phone");
  await sleep(200);
  expect(relay.frames.filter((frame) => frame.from === "computer")).toEqual([]);
});
