import { ComputerLink } from "@catervas/remote";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Held } from "../../src/computers";
import { FakeAccounts } from "../../../packages/daemon/test/fake-accounts";
import { FakePhoneRelay } from "../../../packages/daemon/test/fake-phone-relay";
import { boot, tempHome, type Client } from "../../../packages/daemon/test/helpers";
import { Phone, type Choices } from "../../src/phone";

/* What the app knows of its threads, without its screens: the app's own state against a real daemon. */
let accounts: FakeAccounts;
let relay: FakePhoneRelay;
let client: Client;
let agentId: string;
let phone: Phone;
let kept: Held = { account: null, computers: [] };
let broken = false;
const keychain = {
  read: async () => {
    if (broken) throw new Error("locked");
    return kept;
  },
  write: async (held: Held) => void (kept = held),
};
/** What the person chose, as the phone keeps it between two starts of the app. */
const chosen = new Map<string, Choices>();
const make = () =>
  new Phone(keychain, (address) => new WebSocket(address) as never, {
    accounts: accounts.origin,
    returnTo: "catervas://signed-in",
    // The person signs in and says yes in the phone's browser.
    open: async (url) => accounts.sayYesToPhone(url),
    ask: (address, init) => fetch(address, init),
  }, { read: async (computer) => chosen.get(computer) ?? null, write: async (computer, choices) => void chosen.set(computer, choices) });
const me = { name: "Test phone", platform: "android" as const };
const words = (sessionId: string) => JSON.stringify(phone.get().chats[`${agentId}/${sessionId}`]?.events ?? []);

beforeAll(async () => {
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin, phoneTimes: { waits: [100], pingMs: 2_000 } });
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  await fetch(accounts.confirm(url, "sam@example.com"));
  const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Phone state" });
  agentId = (await client.createAgent({ groupId: group.id })).id;
});
afterAll(async () => {
  phone?.wakeful(false);
  await client.destroyAll();
  await client.daemon.close();
  await relay.stop();
  await accounts.stop();
});
beforeEach(async () => {
  phone?.wakeful(false);
  phone = make();
  await phone.begin();
  if (!kept.account) {
    await expect.poll(() => [...accounts.computers.values()][0]?.channel ?? null).not.toBeNull();
    expect(await phone.signIn(me)).toBe(true);
  }
  await expect.poll(() => phone.get().loaded, { timeout: 10_000 }).toBe(true);
});

describe("the account of the app", () => {
  it("shows a second computer that signs in later, and lets go of one that leaves", async () => {
    const other = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin, phoneTimes: { waits: [100], pingMs: 2_000 } });
    try {
      const { url } = await other.call<{ url: string }>("POST", "/api/account/sign-in");
      await fetch(accounts.confirm(url, "sam@example.com"));
      await expect.poll(async () => (await phone.findComputers(), phone.get().computers.length)).toBe(2);
      expect(kept.computers).toHaveLength(2);
      await other.call("POST", "/api/account/sign-out");
      await expect.poll(async () => (await phone.findComputers(), phone.get().computers.length)).toBe(1);
    } finally {
      await other.daemon.close();
    }
  });

  it("loses nothing when a code, a look at the account and a sign-out overlap", async () => {
    const { text } = await client.call<{ text: string }>("POST", "/api/phones/pairing");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await Promise.all([phone.findComputers(), phone.pair(text, me), phone.findComputers()]);
    expect(phone.get().computers.map((each) => each.phone === phone.get().account!.phone)).toEqual([false]);
    await Promise.all([phone.signOut(), phone.findComputers()]);
    await phone.findComputers();
    expect(kept.account).toBeNull();
    expect(kept.computers).toHaveLength(1);
    await phone.forget(kept.computers[0]!.id);
    expect(kept).toEqual({ account: null, computers: [] });
  });

  it("signs out, and forgets the keys and the computers", async () => {
    const id = phone.get().account!.phone;
    await phone.signOut();
    expect(kept).toEqual({ account: null, computers: [] });
    expect(phone.get()).toMatchObject({ account: null, current: null, computers: [], groups: [], agents: [] });
    expect(accounts.phones.has(id)).toBe(false);
  });

  it("says that it was signed out when the person removed it elsewhere", async () => {
    accounts.phones.delete(phone.get().account!.phone);
    await phone.findComputers();
    expect(phone.get()).toMatchObject({ account: null, computers: [], problem: expect.stringContaining("signed out") });
    expect(kept.account).toBeNull();
  });
});

describe("the threads of the app", () => {
  it("shows all of a thread that went on while another one was open", async () => {
    const [one, two] = [await client.newSession(agentId), await client.newSession(agentId)];
    await client.ask(agentId, one.id, "echo first words");
    await phone.openChat(agentId, one.id);
    await expect.poll(() => words(one.id)).toContain("first words");
    phone.closeChat(agentId, one.id);
    await client.ask(agentId, one.id, "echo while closed");
    await phone.openChat(agentId, two.id);
    await client.ask(agentId, one.id, "echo while another is open");
    phone.closeChat(agentId, two.id);
    await phone.openChat(agentId, one.id);
    for (const said of ["first words", "while closed", "while another is open"]) await expect.poll(() => words(one.id)).toContain(said);
  });

  it("shows a thread that was open before at once, and has no hole after much happened meanwhile", async () => {
    const own = await client.newSession(agentId);
    await client.ask(agentId, own.id, "echo the first turn");
    await phone.openChat(agentId, own.id);
    await expect.poll(() => words(own.id)).toContain("the first turn");
    phone.closeChat(agentId, own.id);
    for (let turn = 1; turn <= 12; turn++) await client.ask(agentId, own.id, `echo turn ${turn} meanwhile`);
    const opened = phone.openChat(agentId, own.id);
    // Before the computer answered, the thread stands there as it was.
    expect(words(own.id)).toContain("the first turn");
    expect(phone.get().chats[`${agentId}/${own.id}`]).toMatchObject({ read: false });
    await opened;
    const chat = () => phone.get().chats[`${agentId}/${own.id}`]!;
    const known = (await client.events(agentId)).filter((each) => each.sessionId === own.id).map((each) => each.seq);
    // Nothing is missing between the oldest event that shows and the newest.
    expect(chat().events.map((each) => each.seq)).toEqual(known.filter((seq) => seq >= chat().events[0]!.seq));
    expect(words(own.id)).toContain("turn 12 meanwhile");
  });

  it("shows the person's words at once, and one time only when they arrived", async () => {
    const own = await client.newSession(agentId);
    await phone.openChat(agentId, own.id);
    const sent = phone.send(agentId, own.id, "echo right away");
    expect(phone.get().sending).toMatchObject({ key: `${agentId}/${own.id}`, text: "echo right away" });
    expect(await sent).toBe(true);
    await expect.poll(() => phone.get().sending).toBeNull();
    expect(words(own.id)).toContain("right away");
  });

  it("shows a message one time when its answer was lost and the person sends it again", async () => {
    const own = await client.newSession(agentId);
    await phone.openChat(agentId, own.id);
    const link = (phone as unknown as { link: { call: (...args: unknown[]) => Promise<unknown> } }).link;
    const call = link.call.bind(link);
    // The computer takes the words, and the phone does not hear it.
    link.call = async (...args) => {
      link.call = call;
      await call(...args);
      throw new Error("The connection ended.");
    };
    expect(await phone.send(agentId, own.id, "echo with a lost answer")).toBe(false);
    await expect.poll(() => words(own.id)).toContain("with a lost answer");
    expect(await phone.send(agentId, own.id, "echo with a lost answer")).toBe(true);
    await expect.poll(() => phone.get().sending).toBeNull();
    phone.closeProblem();
  });

  it("reads a thread again when the person left it and came back before the first answer", async () => {
    const own = await client.newSession(agentId);
    await client.ask(agentId, own.id, "echo before");
    const link = (phone as unknown as { link: { call: (...args: unknown[]) => Promise<unknown> } }).link;
    const call = link.call.bind(link);
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    let asked = 0;
    link.call = async (...args) => {
      const answer = await call(...args);
      if (String(args[1]).endsWith("/history") && ++asked === 1) await held;
      return answer;
    };
    try {
      const first = phone.openChat(agentId, own.id);
      await expect.poll(() => asked).toBe(1);
      phone.closeChat(agentId, own.id);
      await client.ask(agentId, own.id, "echo in between");
      const second = phone.openChat(agentId, own.id);
      await expect.poll(() => asked).toBe(2);
      go();
      await Promise.all([first, second]);
    } finally {
      link.call = call;
    }
    const known = (await client.events(agentId)).filter((each) => each.sessionId === own.id).map((each) => each.seq);
    expect(phone.get().chats[`${agentId}/${own.id}`]!.events.map((each) => each.seq)).toEqual(known);
  });

  it("takes the words back when the computer did not take them", async () => {
    expect(await phone.send(agentId, "ses_gone", "echo nobody hears this")).toBe(false);
    expect(phone.get().sending).toBeNull();
    phone.closeProblem();
  });

  it("remembers the workspace and its agent on this computer, as ids only", async () => {
    phone.chooseAgent("grp_1", "ag_1");
    phone.chooseAgent("grp_2", "ag_2");
    phone.chooseSpace("grp_1");
    expect([...chosen.values()]).toEqual([{ space: "grp_1", agents: { grp_1: "ag_1", grp_2: "ag_2" } }]);
    const again = make();
    await again.begin();
    try {
      await expect.poll(() => again.get().choices).toEqual({ space: "grp_1", agents: { grp_1: "ag_1", grp_2: "ag_2" } });
    } finally {
      again.wakeful(false);
      chosen.clear();
    }
  });

  it("reads a thread that was opened while the computer was away, though live words came first", async () => {
    const own = await client.newSession(agentId);
    await client.ask(agentId, own.id, "echo long ago");
    await client.call("PUT", "/api/phones", { on: false });
    await expect.poll(() => phone.get().link).toBe("computer-away");
    await phone.openChat(agentId, own.id);
    await client.prompt(agentId, own.id, "stream 40 50");
    await client.call("PUT", "/api/phones", { on: true });
    await expect.poll(() => words(own.id), { timeout: 20_000 }).toContain("long ago");
    await expect.poll(() => words(own.id), { timeout: 20_000 }).toContain("chunk 40");
    expect(phone.get().chats[`${agentId}/${own.id}`]).toMatchObject({ read: true, loading: false });
  });

  it("shows its open thread again after phones were switched off and on, when the person tries again", async () => {
    const own = await client.newSession(agentId);
    await client.ask(agentId, own.id, "echo before");
    // A phone with a code: nothing but the person makes it try again, because the computer refused it.
    const { text } = await client.call<{ text: string }>("POST", "/api/phones/pairing");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const coded = make();
    await coded.pair(text, me);
    await expect.poll(() => coded.get().link, { timeout: 10_000 }).toBe("online");
    await coded.openChat(agentId, own.id);
    try {
      await client.call("PUT", "/api/phones", { on: false });
      // First the computer is away. The next try finds that it lets no phone in.
      await expect.poll(() => coded.get().link, { timeout: 20_000 }).toBe("removed");
    } finally {
      await client.call("PUT", "/api/phones", { on: true });
    }
    await expect.poll(async () => (await client.call<{ online: boolean }>("GET", "/api/phones")).online, { timeout: 10_000 }).toBe(true);
    // The computer names its key again a moment after it is back, so the person possibly tries more than once.
    await expect
      .poll(async () => (coded.get().link === "removed" && coded.retry(), JSON.stringify(coded.get().chats[`${agentId}/${own.id}`]?.events ?? [])), { timeout: 20_000, interval: 300 })
      .toContain("before");
    await coded.forget(coded.get().current!);
  });

  it("starts a stopped agent for a new thread", async () => {
    await client.call("POST", `/api/agents/${agentId}/stop`);
    await expect.poll(() => phone.get().agents.find((each) => each.id === agentId)?.state, { timeout: 10_000 }).toBe("stopped");
    expect(await phone.newThread(agentId)).toMatch(/./);
    expect(phone.get().problem).toBeNull();
  });

  it("reads the commands of a thread, and chooses its model", async () => {
    const own = await client.newSession(agentId);
    const read = await phone.readCommands(agentId, own.id);
    expect(read!.listed.map((each) => each.name)).toContain("hello");
    const wanted = read!.model!.value === "large" ? "small" : "large";
    expect(await phone.chooseOption(agentId, own.id, "model", wanted)).toBe(true);
    expect((await phone.readCommands(agentId, own.id))!.model!.value).toBe(wanted);
    expect(await phone.chooseOption(agentId, own.id, "model", "enormous")).toBe(false);
    expect(phone.get().problem).toMatch(/not a model/);
  });

  it("knows no commands when the Catervas on the computer is from before them, and calls that no problem", async () => {
    // An older Catervas refuses the route, as this one refuses an agent that is not there.
    expect(await phone.readCommands("ag_none", null)).toBeNull();
    expect(phone.get().problem).toBeNull();
  });

  it("sends the same words once when the answer was lost", async () => {
    const own = await client.newSession(agentId);
    const [first, second] = await Promise.all([phone.send(agentId, own.id, "echo one time"), phone.send(agentId, own.id, "echo one time")]);
    expect([first, second]).toEqual([true, true]);
    await client.waitForEvents(agentId, (events) => events.some((each) => each.sessionId === own.id && each.event.type === "turn.end"));
    const said = (await client.events(agentId)).filter((each) => each.sessionId === own.id && each.event.type === "message.delta" && each.event.role === "user");
    expect(said).toHaveLength(1);
  });

  it("never writes over a keychain it could not read", async () => {
    const before = kept;
    broken = true;
    try {
      const other = make();
      await other.begin();
      expect(other.get()).toMatchObject({ ready: true, computers: [], problem: expect.stringContaining("keychain") });
      await expect(other.pair("anything", me)).rejects.toThrow(/keychain/);
    } finally {
      broken = false;
    }
    expect(kept).toBe(before);
  });
});

/* A slow line carries one answer after another, so what the phone asks for first is what the person sees first. */
describe("the order in which the app reads", () => {
  /** What the phone asked for since the last look, in order, and the answers that are held back. */
  const asked: string[] = [];
  const holds = new Map<string, Promise<void>>();
  let under = 0;
  let most = 0;
  const lists = () => asked.filter((path) => path.endsWith("/threads"));
  const hold = (path: string) => {
    let go = () => {};
    holds.set(path, new Promise((resolve) => (go = resolve)));
    return () => (holds.delete(path), go());
  };
  const listOf = (group: string) => `/api/groups/${group}/threads`;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 400));
  /** Until nothing that an earlier test did makes the phone read a list again. */
  const quiet = () => expect.poll(() => Date.now() - last, { timeout: 15_000 }).toBeGreaterThan(1_500);
  let last = 0;
  let groups: string[] = [];

  beforeAll(async () => {
    for (const name of ["Second", "Third"]) await client.call("POST", "/api/groups", { name });
    groups = (await client.call<{ id: string }[]>("GET", "/api/groups")).map((each) => each.id);
  });
  beforeEach(async () => {
    await expect.poll(() => groups.every((id) => phone.get().threads[id]), { timeout: 10_000 }).toBe(true);
    const call = ComputerLink.prototype.call;
    vi.spyOn(ComputerLink.prototype, "call").mockImplementation(async function (this: ComputerLink, method, path, ...rest) {
      asked.push(path);
      last = Date.now();
      const list = path.endsWith("/threads");
      if (list) most = Math.max(most, ++under);
      try {
        const answer = await call.call(this, method, path, ...rest);
        await holds.get(path);
        return answer as never;
      } finally {
        if (list) under -= 1;
      }
    });
    asked.length = under = most = 0;
    last = Date.now();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    holds.clear();
  });

  it("reads a thread that was opened during the connection before any list of threads", async () => {
    const own = await client.newSession(agentId);
    await client.ask(agentId, own.id, "echo first of all");
    phone.wakeful(false);
    const history = `/api/agents/${agentId}/sessions/${own.id}/history`;
    const go = hold(history);
    phone.wakeful(true);
    expect(phone.get().link).toBe("connecting");
    await phone.openChat(agentId, own.id);
    await expect.poll(() => asked).toContain(history);
    await pause();
    expect(lists()).toEqual([]);
    go();
    await expect.poll(() => new Set(lists()).size).toBe(groups.length);
    expect(words(own.id)).toContain("first of all");
  });

  it("reads the open thread first when the connection ended while it opened", async () => {
    const own = await client.newSession(agentId);
    await client.ask(agentId, own.id, "echo in a tunnel");
    phone.wakeful(false);
    await phone.openChat(agentId, own.id);
    expect(words(own.id)).not.toContain("in a tunnel");
    const history = `/api/agents/${agentId}/sessions/${own.id}/history`;
    asked.length = 0;
    phone.wakeful(true);
    await expect.poll(() => lists().length, { timeout: 4_000 }).toBeGreaterThan(0);
    expect(asked.indexOf(history)).toBeGreaterThanOrEqual(0);
    expect(asked.indexOf(history)).toBeLessThan(asked.indexOf(lists()[0]!));
    await expect.poll(() => words(own.id)).toContain("in a tunnel");
    phone.closeProblem();
  });

  it("reads the open thread first when its agent did so much meanwhile that it is read afresh", async () => {
    // An agent of its own, because the other tests read only the first thousand events.
    const busy = (await client.createAgent({ groupId: groups[0]! })).id;
    const own = await client.newSession(busy);
    await expect.poll(() => phone.get().agents.map((each) => each.id)).toContain(busy);
    await phone.openChat(busy, own.id);
    phone.wakeful(false);
    const history = `/api/agents/${busy}/sessions/${own.id}/history`;
    await client.prompt(busy, own.id, "stream 1100 1");
    await expect.poll(async () => JSON.stringify(await client.call("GET", history)), { timeout: 20_000 }).toContain("chunk 1100");
    asked.length = 0;
    const go = hold(history);
    phone.wakeful(true);
    await expect.poll(() => asked).toContain(history);
    await pause();
    expect(lists()).toEqual([]);
    go();
    await expect.poll(() => JSON.stringify(phone.get().chats[`${busy}/${own.id}`])).toContain("chunk 1100");
    await expect.poll(() => new Set(lists()).size).toBe(groups.length);
  });

  it("reads the threads of the workspace on the screen first, and the others one at a time", async () => {
    await quiet();
    phone.wakeful(false);
    phone.chooseSpace(groups[2]!);
    phone.wakeful(true);
    await expect.poll(() => lists().length).toBe(groups.length);
    expect(lists()[0]).toBe(listOf(groups[2]!));
    expect(most).toBe(1);
  });

  it("lets a thread that the person opens meanwhile go before the lists that are left", async () => {
    const own = await client.newSession(agentId);
    await client.ask(agentId, own.id, "echo between the lists");
    phone.wakeful(false);
    phone.chooseSpace(groups[0]!);
    const go = hold(listOf(groups[0]!));
    const history = `/api/agents/${agentId}/sessions/${own.id}/history`;
    phone.wakeful(true);
    await expect.poll(() => lists().length).toBe(1);
    const goOn = hold(history);
    void phone.openChat(agentId, own.id);
    go();
    await expect.poll(() => asked).toContain(history);
    await pause();
    expect(lists()).toEqual([listOf(groups[0]!)]);
    goOn();
    await expect.poll(() => lists().length).toBe(groups.length);
  });

  it("reads the lists at once when the open thread is gone from the computer", async () => {
    phone.wakeful(false);
    await phone.openChat("ag_gone", "ses_gone");
    const began = Date.now();
    phone.wakeful(true);
    await expect.poll(() => lists().length).toBe(groups.length);
    expect(Date.now() - began).toBeLessThan(4_000);
    phone.closeProblem();
  });

  it("reads each list one time when the connection ends in the middle and comes back", async () => {
    await quiet();
    phone.wakeful(false);
    const go = hold(listOf(groups[0]!));
    phone.chooseSpace(groups[0]!);
    phone.wakeful(true);
    await expect.poll(() => lists().length).toBe(1);
    // The phone lost the connection and has a new one before the first round of reading noticed.
    phone.wakeful(false);
    asked.length = 0;
    phone.wakeful(true);
    await expect.poll(() => lists().length).toBe(1);
    go();
    await expect.poll(() => new Set(lists()).size).toBe(groups.length);
    await pause();
    expect(lists().toSorted()).toEqual(groups.map(listOf).toSorted());
  });
});
