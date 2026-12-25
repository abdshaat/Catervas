import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ComputerLink, Initiator, PROLOGUE, beginSignIn, computersOf, finishSignIn, leaveAccount, makeKeyPair, pairWith, readPairing, utf8, type Connect, type LinkState, type LiveMessage, type PairedComputer, type PhoneAccount, type PhoneAgent, type PhoneCommands } from "@catervas/remote";
import type { AgentView, PhonesView, SessionView } from "../src/index.js";
import { MISSED_LIMIT } from "../src/phones/phone-session.js";
import { FakeAccounts } from "./fake-accounts.js";
import { FakePhoneRelay } from "./fake-phone-relay.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

/*
 * A phone that controls the agents of this computer, end to end: a real daemon with the stand-in agent, the phone's own
 * code (`ComputerLink`, which the app runs), and stand-ins for the relay and the account service in between.
 */
let accounts: FakeAccounts;
let relay: FakePhoneRelay;
let client: Client;
let agent: AgentView;
let session: SessionView;
const links: ComputerLink[] = [];

const connect: Connect = (address) => new WebSocket(address) as never;
const phones = () => client.call<PhonesView>("GET", "/api/phones");
const me = { name: "Sam's phone", platform: "ios" as const };

async function until<T>(what: string, read: () => T | Promise<T>, done: (value: T) => boolean = Boolean, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}. Last: ${JSON.stringify(value)}`);
    await sleep(20);
  }
}

async function signIn(email = "sam@example.com"): Promise<void> {
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  await fetch(accounts.confirm(url, email));
}

/** Show a code on the computer and wait until the relay expects a phone for it. */
async function code(): Promise<string> {
  const { text } = await client.call<{ text: string }>("POST", "/api/phones/pairing");
  await until("the computer reaches the relay", phones, (view) => view.online === true);
  await sleep(30);
  return text;
}

const pair = async () => pairWith(await code(), me, connect);

function open(computer: PairedComputer) {
  const states: LinkState[] = [];
  const live: LiveMessage[] = [];
  const link = new ComputerLink(computer, { connect, onState: (state) => states.push(state), onLive: (message) => live.push(message), waits: [50, 100], pingMs: 500 });
  links.push(link);
  link.start();
  return { link, states, live, online: () => until("the phone is online", () => states.at(-1), (state) => state === "online") };
}

beforeAll(async () => {
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin, phoneTimes: { waits: [50, 100], pingMs: 300 } });
  const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Phone test" });
  agent = await client.createAgent({ groupId: group.id });
  session = await client.newSession(agent.id);
  await signIn();
});
afterEach(async () => {
  for (const link of links.splice(0)) link.stop();
  for (const phone of (await phones()).phones) await client.call("DELETE", `/api/phones/${phone.id}`);
  accounts.phones.clear();
  relay.frames.length = 0;
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await relay.stop();
  await accounts.stop();
});

describe("pairing", () => {
  it("needs no switch: a computer that is signed in is connected and names its key", async () => {
    await until("connected", phones, (view) => view.online === true);
    expect(await phones()).toMatchObject({ offered: true, linked: true, on: true, askFirst: false, email: "sam@example.com", phones: [], pairingUntil: null });
    await until("the key is known", () => [...accounts.computers.values()].at(-1)!.channel, (key) => typeof key === "string" && key.length === 43);
  });

  it("adds the phone that scanned the code, on the computer and at the account service", async () => {
    const paired = await pair();
    expect(accounts.phones.get(paired.phone)).toMatchObject({ name: "Sam's phone" });
    expect(await phones()).toMatchObject({ phones: [{ id: paired.phone, name: "Sam's phone", platform: "ios", connected: false }], pairingUntil: null });
  });

  it("takes a code once", async () => {
    const text = await code();
    await pairWith(text, me, connect);
    await expect(pairWith(text, me, connect)).rejects.toThrow(/used or too old/);
    expect((await phones()).phones).toHaveLength(1);
  });

  it("refuses an earlier code after a new one is shown, and one that was put away", async () => {
    const first = await code();
    const second = await code();
    await expect(pairWith(first, me, connect)).rejects.toThrow(/used or too old/);
    await client.call("DELETE", "/api/phones/pairing");
    await sleep(50);
    await expect(pairWith(second, me, connect)).rejects.toThrow();
    expect((await phones()).phones).toEqual([]);
  });

  it("says what the account service says when it refuses the phone, and adds nothing", async () => {
    accounts.refusePhones = { status: 409, words: "Your account may not add phones." };
    try {
      await expect(pair()).rejects.toThrow("Your account may not add phones.");
    } finally {
      accounts.refusePhones = null;
    }
    expect((await phones()).phones).toEqual([]);
  });

  it("allows five phones", async () => {
    for (let count = 0; count < 5; count++) await pair();
    await expect(client.call("POST", "/api/phones/pairing")).rejects.toMatchObject({ status: 409 });
  });

  it("is not possible for a relay that knows everything the relay sees", async () => {
    // The relay knows the computer's id, the ticket and even the computer's public key. It does not know the secret.
    const { key } = readPairing(await code())!;
    const guess = new Initiator({ pattern: "IKpsk1", prologue: PROLOGUE, psk: new Uint8Array(32) }, makeKeyPair(), key);
    const ask = JSON.stringify({ name: "Intruder", platform: "ios", key: { kty: "EC", crv: "P-256", x: "x".repeat(43), y: "y".repeat(43) } });
    relay.forge(9_001, Buffer.from(guess.write(utf8(ask))), "pair");
    // Nor can it come in as a phone that the account service would admit, without a key this computer knows.
    const stranger = new Initiator({ pattern: "IK", prologue: PROLOGUE }, makeKeyPair(), key);
    relay.forge(9_002, Buffer.from(stranger.write(utf8("{}"))), "phone");
    relay.forge(9_003, Buffer.from("not a handshake"), "phone");
    await sleep(150);
    expect(await phones()).toMatchObject({ phones: [], online: true });
  });
});

const ask = (address: string, init: RequestInit) => fetch(address, init);

/** Sign a phone in to the account as the app does, with the person's yes in the browser. */
async function signInPhone(email = "sam@example.com"): Promise<PhoneAccount> {
  accounts.phoneBrowser = email;
  const begun = beginSignIn(accounts.origin, me);
  return finishSignIn(begun, accounts.sayYesToPhone(begun.url), ask);
}

/** The first computer that a phone finds by itself. */
const findComputer = async (account: PhoneAccount) => (await until("the computer is found", () => computersOf(account, ask), (list) => list.length > 0))[0]!;

describe("a phone that signs in to the same account", () => {
  it("finds this computer and talks to it, with nothing to do on the computer", async () => {
    const account = await signInPhone();
    expect(account).toMatchObject({ email: "sam@example.com" });
    const { link, online } = open(await findComputer(account));
    await online();
    expect((await link.call<PhoneAgent[]>("GET", "/api/agents")).map((each) => each.id)).toContain(agent.id);
    expect((await phones()).phones).toMatchObject([{ id: account.phone, name: "Sam's phone", way: "account", allowed: true, connected: true }]);
  });

  it("finds nothing with another account, and is refused when it tries all the same", async () => {
    const mine = await findComputer(await signInPhone());
    const eve = await signInPhone("eve@example.com");
    expect(await computersOf(eve, ask)).toEqual([]);
    const { states } = open({ ...mine, phone: eve.phone, channelSecret: eve.channelSecret, signingSecret: eve.signingSecret });
    await until("refused", () => states.at(-1), (state) => state === "removed");
  });

  it("is refused by the computer when only the relay lets it in", async () => {
    const mine = await findComputer(await signInPhone());
    // The relay cheats: it admits a key that the account service never told this computer.
    const stranger = beginSignIn(accounts.origin, me);
    const { states } = open({ ...mine, channelSecret: stranger.channelSecret });
    await until("refused", () => states.at(-1), (state) => state === "removed");
  });

  it("waits for the person's yes where they asked to be asked", async () => {
    await client.call("PUT", "/api/phones", { askFirst: true });
    try {
      const account = await signInPhone();
      const { states, online } = open(await findComputer(account));
      await until("it waits", () => states.at(-1), (state) => state === "waiting");
      expect((await phones()).phones).toMatchObject([{ id: account.phone, allowed: false, connected: false }]);
      await client.call("POST", `/api/phones/${account.phone}/allow`);
      await online();
    } finally {
      await client.call("PUT", "/api/phones", { askFirst: false });
    }
  });

  it("leaves the whole account when it is removed on the computer, also when catervas.com was away then", async () => {
    const account = await signInPhone();
    const { online, states } = open(await findComputer(account));
    await online();
    const known = accounts.phones.get(account.phone)!;
    await client.call("DELETE", `/api/phones/${account.phone}`);
    await until("it is told", () => states.at(-1), (state) => state === "removed");
    await expect(computersOf(account, ask)).rejects.toMatchObject({ status: 401 });
    // catervas.com did not hear of it: the computer keeps to its no, and says it again.
    accounts.phones.set(account.phone, known);
    await client.call("POST", "/api/account/refresh");
    expect((await phones()).phones).toEqual([]);
    await until("said again", () => accounts.phones.has(account.phone), (there) => !there);
  });

  it("says when catervas.com did not hear of a removal, and tells it again by itself", async () => {
    const account = await signInPhone();
    const { online } = open(await findComputer(account));
    await online();
    accounts.away.add("/phones");
    expect(await client.call("DELETE", `/api/phones/${account.phone}`)).toMatchObject({ phones: [], removalWaits: true });
    expect(accounts.phones.has(account.phone)).toBe(true);
    accounts.away.delete("/phones");
    await until("it is told again", () => accounts.phones.has(account.phone), (there) => !there);
    expect(await phones()).toMatchObject({ removalWaits: false });
  });

  it("does not come back with an answer that was on its way when it was removed", async () => {
    const account = await signInPhone();
    const { online } = open(await findComputer(account));
    await online();
    const known = accounts.phones.get(account.phone)!;
    let release = () => {};
    accounts.beforeMe = () => new Promise<void>((resolve) => (release = resolve));
    const late = client.call("POST", "/api/account/refresh");
    await sleep(50);
    await client.call("DELETE", `/api/phones/${account.phone}`);
    // The late answer still names the phone, as it was when the question came.
    accounts.phones.set(account.phone, known);
    release();
    await late;
    expect((await phones()).phones).toEqual([]);
  });

  it("finds this computer also when the first word about its key was lost", async () => {
    accounts.away.add("/channel-key");
    await client.call("POST", "/api/account/sign-out");
    await signIn();
    const account = await signInPhone();
    await sleep(100);
    expect(await computersOf(account, ask)).toEqual([]);
    accounts.away.delete("/channel-key");
    await findComputer(account);
  });

  it("keeps a new sign-in of the computer when an answer about the old one comes late", async () => {
    let release = () => {};
    accounts.beforeMe = () => new Promise<void>((resolve) => (release = resolve));
    const late = client.call("POST", "/api/account/refresh");
    await sleep(50);
    await client.call("POST", "/api/account/sign-out");
    await signIn();
    release();
    await late;
    expect(await client.call("GET", "/api/account")).toMatchObject({ linked: true, email: "sam@example.com", problem: null });
    await until("connected", phones, (view) => view.online === true);
  });

  it("does not find a computer whose person switched phones off", async () => {
    const account = await signInPhone();
    await findComputer(account);
    await client.call("PUT", "/api/phones", { on: false });
    await until("it is gone", () => computersOf(account, ask), (list) => list.length === 0);
    await until("no connection", () => relay.online(), (count) => count === 0);
    await client.call("PUT", "/api/phones", { on: true });
    await findComputer(account);
  });

  it("keeps the person's choice over a sign-out", async () => {
    await client.call("PUT", "/api/phones", { on: false });
    await client.call("POST", "/api/account/sign-out");
    await signIn();
    expect(await phones()).toMatchObject({ linked: true, on: false, online: null });
    await client.call("PUT", "/api/phones", { on: true });
    await until("connected", phones, (view) => view.online === true);
  });

  it("signs out by itself", async () => {
    const account = await signInPhone();
    await findComputer(account);
    await leaveAccount(account, ask);
    expect(accounts.phones.size).toBe(0);
    await expect(computersOf(account, ask)).rejects.toMatchObject({ status: 401 });
  });

  it("cannot be signed in by anyone who only saw the code in the browser's address", async () => {
    const begun = beginSignIn(accounts.origin, me);
    const back = accounts.sayYesToPhone(begun.url);
    const thief = { ...beginSignIn(accounts.origin, me), state: begun.state };
    await expect(finishSignIn(thief, back, ask)).rejects.toMatchObject({ status: 403 });
    await expect(finishSignIn(begun, back.replace("state=", "state=x"), ask)).rejects.toMatchObject({ status: 400 });
    expect(accounts.phones.size).toBe(0);
  });
});

describe("a paired phone", () => {
  it("reads the agents and their threads, and nothing of keys, connectors or folders", async () => {
    const { link, online } = open(await pair());
    await online();
    const agents = await link.call<PhoneAgent[]>("GET", "/api/agents");
    expect(agents.map((each) => each.id)).toContain(agent.id);
    for (const word of ["workspacePath", "connectors", "settings", "github"]) expect(JSON.stringify(agents)).not.toContain(word);
    expect(await link.call("GET", `/api/groups/${agent.group!.id}/threads`)).toEqual({ threads: expect.any(Array) });
    expect((await phones()).phones[0]).toMatchObject({ connected: true, lastSeenAt: expect.any(Number) });
  });

  it("sends a message and sees the reply as it is written, which the relay cannot read", async () => {
    const { link, live, online } = open(await pair());
    await online();
    link.follow(agent.id);
    await until("the agent is followed", () => live.some((each) => each.type === "subscribed"));
    await link.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/prompt`, { text: "echo a very private sentence" });
    const words = () => live.filter((each) => each.type === "event").map((each) => (each as unknown as { event: { type: string; text?: string } }).event);
    await until("the reply ended", () => words().some((event) => event.type === "turn.end"));
    expect(words().some((event) => event.type === "message.delta")).toBe(true);

    expect(relay.frames.length).toBeGreaterThan(5);
    const carried = Buffer.concat(relay.frames.map((frame) => frame.bytes)).toString("latin1");
    for (const word of ["private", "sentence", "prompt", agent.id, agent.name]) expect(carried).not.toContain(word);
  });

  it("is refused everything outside its list, and the call does not run", async () => {
    const { link, online } = open(await pair());
    await online();
    await expect(link.call("GET", "/api/phones")).rejects.toMatchObject({ status: 403 });
    await expect(link.call("POST", "/api/phones/pairing")).rejects.toMatchObject({ status: 403 });
    await expect(link.call("GET", `/api/agents/${agent.id}/model-center`)).rejects.toMatchObject({ status: 403 });
    expect(await phones()).toMatchObject({ pairingUntil: null });
  });

  it("reads the commands for its / menu, and chooses the model and the effort of one thread", async () => {
    const { link, online } = open(await pair());
    await online();
    const other = await client.newSession(agent.id);
    const thread = `/api/agents/${agent.id}/sessions/${session.id}`;
    const read = await link.call<PhoneCommands>("GET", `/api/agents/${agent.id}/commands`);
    expect(read.listed).toContainEqual({ name: "hello", description: "Say hello without asking the model", hint: null });
    expect(read.model!.choices.map((each) => each.name)).toEqual(["Default (automatic)", "Small", "Large"]);
    expect(Object.keys(read).sort()).toEqual(["effort", "listed", "model"]);

    const before = (await link.call<PhoneCommands>("GET", `${thread}/commands`)).model!.value;
    const wanted = before === "large" ? "small" : "large";
    expect((await link.call<PhoneCommands>("PUT", `${thread}/choice`, { what: "model", value: wanted })).model!.value).toBe(wanted);
    // The other thread and the agent keep theirs.
    expect((await link.call<PhoneCommands>("GET", `/api/agents/${agent.id}/sessions/${other.id}/commands`)).model!.value).toBe(before);
    expect((await link.call<PhoneCommands>("GET", `/api/agents/${agent.id}/commands`)).model!.value).toBe(before);
    expect((await link.call<PhoneCommands>("PUT", `${thread}/choice`, { what: "effort", value: "low" })).effort!.value).toBe("low");
    await link.call("PUT", `${thread}/choice`, { what: "model", value: before });
  });

  it("cannot choose the agent's mode, a value that is not offered, or anything beside the two", async () => {
    const { link, online } = open(await pair());
    await online();
    const choice = `/api/agents/${agent.id}/sessions/${session.id}/choice`;
    for (const body of [{ what: "mode", value: "auto" }, { what: "model", value: "enormous" }, { what: "model", value: "large", option: "mode" }, {}]) {
      await expect(link.call("PUT", choice, body)).rejects.toMatchObject({ status: 400 });
    }
    await expect(link.call("GET", `/api/agents/${agent.id}/sessions/ses_none/commands`)).rejects.toMatchObject({ status: 404 });
  });

  it("gets Catervas's own words when a call fails", async () => {
    const { link, online } = open(await pair());
    await online();
    await expect(link.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/prompt`, { text: " " })).rejects.toThrow("Write a message first.");
  });

  it("is cut at once when it is removed on the computer, and cannot come back", async () => {
    // A second phone keeps the computer at the relay after the first one is removed.
    await pair();
    const paired = await pair();
    const { states, online } = open(paired);
    await online();
    const known = accounts.phones.get(paired.phone)!;
    await client.call("DELETE", `/api/phones/${paired.phone}`);
    await until("the phone is told", () => states.at(-1), (state) => state === "removed");
    expect(accounts.phones.has(paired.phone)).toBe(false);
    // Even when the relay lets it through, this computer does not know its key any more.
    accounts.phones.set(paired.phone, known);
    const again = open(paired);
    await until("refused again", () => again.states.at(-1), (state) => state === "removed");
  });

  it("is forgotten by the computer when it was removed on the account page", async () => {
    const paired = await pair();
    const { states, online } = open(paired);
    await online();
    relay.removed(paired.phone);
    await until("the phone is told", () => states.at(-1), (state) => state === "removed");
    await until("the computer forgets it", phones, (view) => view.phones.length === 0);
  });

  it("leaves the list when it was removed on the account page while it was not connected", async () => {
    const [gone, kept] = [await pair(), await pair()];
    accounts.phones.delete(gone.phone);
    await sleep(5);
    await client.call("POST", "/api/account/refresh");
    expect((await phones()).phones.map((each) => each.id)).toEqual([kept.phone]);
  });

  it("stops counting at the account service when it was removed here while catervas.com was away", async () => {
    const [gone, kept] = [await pair(), await pair()];
    const known = accounts.phones.get(gone.phone)!;
    await client.call("DELETE", `/api/phones/${gone.phone}`);
    accounts.phones.set(gone.phone, known);
    await sleep(5);
    await client.call("POST", "/api/account/refresh");
    await until("it is removed there too", () => [...accounts.phones.keys()], (ids) => ids.length === 1);
    expect([...accounts.phones.keys()]).toEqual([kept.phone]);
  });

  it("stays when only the relay says that it was removed", async () => {
    const paired = await pair();
    const { states, online } = open(paired);
    await online();
    relay.claimRemoved(paired.phone);
    await sleep(200);
    expect((await phones()).phones.map((each) => each.id)).toEqual([paired.phone]);
    expect(states.at(-1)).toBe("online");
  });

  it("does a thing once when it asks again with the same name", async () => {
    const { link, online } = open(await pair());
    await online();
    const own = await client.newSession(agent.id);
    const send = () => link.call("POST", `/api/agents/${agent.id}/sessions/${own.id}/prompt`, { text: "echo only once" }, "the-same-name");
    expect(await Promise.all([send(), send()])).toEqual([{ ok: true }, { ok: true }]);
    expect(await send()).toEqual({ ok: true });
    await client.waitForEvents(agent.id, (events) => events.some((each) => each.sessionId === own.id && each.event.type === "turn.end"));
    const said = (await client.events(agent.id)).filter((each) => each.sessionId === own.id && each.event.type === "message.delta" && each.event.role === "user");
    expect(said).toHaveLength(1);
  });

  it("is told of a gap instead of every event it missed in a long absence", async () => {
    // An agent of its own, because the helpers of the other tests read an agent's first 1,000 events only.
    const busy = await client.createAgent({ groupId: agent.group!.id });
    const own = await client.newSession(busy.id);
    await client.prompt(busy.id, own.id, `stream ${MISSED_LIMIT + 20} 0`);
    await until("the long reply ended", () => client.events(busy.id, MISSED_LIMIT), (events) => events.some((each) => each.event.type === "turn.end"), 20_000);
    const { link, live, online } = open(await pair());
    await online();
    link.follow(busy.id, 1);
    await until("the agent is followed", () => live.some((each) => each.type === "subscribed"));
    expect(live.filter((each) => each.type === "event")).toEqual([]);
    expect(live.map((each) => each.type)).toContain("gap");
  });

  it("is not sent a message that is too long, and stays connected", async () => {
    const { link, states, online } = open(await pair());
    await online();
    await expect(link.call("POST", `/api/agents/${agent.id}/sessions/${session.id}/prompt`, { text: "x".repeat(1_100_000) })).rejects.toMatchObject({ status: 413 });
    expect(await link.call("GET", "/api/agents")).toEqual(expect.any(Array));
    expect(states.at(-1)).toBe("online");
  });

  it("comes back by itself after the relay was away, and misses nothing", async () => {
    const { link, states, live, online } = open(await pair());
    await online();
    link.follow(agent.id);
    await until("the agent is followed", () => live.some((each) => each.type === "subscribed"));
    await relay.stop();
    await until("the phone notices", () => states.at(-1), (state) => state !== "online");
    // The agent works on while no phone can see it.
    await client.ask(agent.id, session.id, "echo while you were away");
    await relay.start();
    await online();
    await until("the missed reply arrives", () => JSON.stringify(live).includes("while you were away"));
    const seqs = live.flatMap((each) => (each.type === "event" ? [Number(each.seq)] : []));
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it("ends the connection when the relay changes a message, and connects again", async () => {
    const { link, states, online } = open(await pair());
    await online();
    const before = states.length;
    relay.spoil = (bytes) => {
      bytes[bytes.length - 1]! ^= 1;
      return bytes;
    };
    await expect(link.call("GET", "/api/agents")).rejects.toMatchObject({ status: 503 });
    await until("connected again", () => states.slice(before), (later) => later.includes("online"));
    expect(await link.call("GET", "/api/agents")).toEqual(expect.any(Array));
  });

  it("says that the computer is away when only the computer is offline", async () => {
    const { states, online } = open(await pair());
    await online();
    await client.call("PUT", "/api/phones", { on: false });
    await until("the phone is told", () => states.at(-1), (state) => state === "computer-away");
    await client.call("PUT", "/api/phones", { on: true });
    await online();
  });

  it("loses the computer when the person signs out of their account", async () => {
    await pair();
    await client.call("POST", "/api/account/sign-out");
    expect(await phones()).toMatchObject({ linked: false, online: null, phones: [] });
    await until("no connection", () => relay.online(), (count) => count === 0);
    await signIn("sam@example.com");
    await until("connected again", phones, (view) => view.online === true);
    expect((await phones()).phones).toEqual([]);
  });
});
