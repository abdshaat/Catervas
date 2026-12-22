import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PairedComputer } from "@catervas/remote";
import { FakeAccounts } from "../../../packages/daemon/test/fake-accounts";
import { FakePhoneRelay } from "../../../packages/daemon/test/fake-phone-relay";
import { boot, tempHome, type Client } from "../../../packages/daemon/test/helpers";
import { Phone } from "../../src/phone";

/* What the app knows of its threads, without its screens: the app's own state against a real daemon. */
let accounts: FakeAccounts;
let relay: FakePhoneRelay;
let client: Client;
let agentId: string;
let phone: Phone;
let kept: PairedComputer[] = [];
let broken = false;
const keychain = {
  read: async () => {
    if (broken) throw new Error("locked");
    return kept;
  },
  write: async (computers: PairedComputer[]) => void (kept = computers),
};
const make = () => new Phone(keychain, (address) => new WebSocket(address) as never);
const me = { name: "Test phone", platform: "android" as const };
const words = (sessionId: string) => JSON.stringify(phone.get().chats[`${agentId}/${sessionId}`]?.events ?? []);

beforeAll(async () => {
  accounts = await new FakeAccounts().start();
  relay = await new FakePhoneRelay(accounts).start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: relay.origin, phoneTimes: { waits: [100], pingMs: 2_000 } });
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  await fetch(accounts.confirm(url, "sam@example.com"));
  await client.call("PUT", "/api/phones", { on: true });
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
  if (kept.length === 0) {
    const { text } = await client.call<{ text: string }>("POST", "/api/phones/pairing");
    await expect.poll(async () => (await client.call<{ online: boolean }>("GET", "/api/phones")).online).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await phone.pair(text, me);
  }
  await expect.poll(() => phone.get().loaded, { timeout: 10_000 }).toBe(true);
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
