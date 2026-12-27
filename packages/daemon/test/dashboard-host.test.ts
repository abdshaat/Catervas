import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { CLOSED, Initiator, PROLOGUE, makeKeyPair, toBase64url, utf8 } from "@catervas/remote";
import { CatervasAccount } from "../src/catervas-account.js";
import { DashboardHost } from "../src/phones/dashboard-host.js";
import { Phones, type PhonesOptions } from "../src/phones/phones.js";
import type { Secrets } from "../src/vault.js";
import { FakeAccounts } from "./fake-accounts.js";

/*
 * What this computer does when the account service cannot say which browsers may come. A browser that was removed must
 * lose its access. A browser that still has it must be able to come back by itself.
 */

function memoryVault(): Secrets {
  const kept = new Map<string, string>();
  return {
    get: (name) => kept.get(name),
    has: (name) => kept.has(name),
    set: (name, value) => void kept.set(name, value),
    removePrefix: (prefix) => {
      for (const name of [...kept.keys()]) if (name.startsWith(prefix)) kept.delete(name);
    },
  };
}

const ends: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

/** A linked copy whose questions about browsers get these answers, one after the other. The last one stays. */
async function linked(answers: (() => Response)[]) {
  const accounts = await new FakeAccounts().start();
  ends.push(() => accounts.stop());
  let asked = 0;
  const account = new CatervasAccount(memoryVault(), accounts.origin, "inst-0123456789abcdefABCD", async (input, init) => {
    if (!input.endsWith("/browser-access")) return fetch(input, init);
    return answers[Math.min(asked++, answers.length - 1)]!();
  });
  const back = new URL(accounts.confirm(account.begin("http://127.0.0.1:4777/api/account/callback", "Home PC").url, "maya@example.com"));
  await account.finish(back.searchParams.get("code")!, back.searchParams.get("state")!);
  return account;
}

const browsers = [{ id: "web_1", name: "Chrome on Windows", channel: "a".repeat(43) }];
const list = () => Response.json({ dashboardRelay: "https://relay.test", devices: browsers });
const refusal = (status: number, error: string) => () => Response.json({ error }, { status });

it("asks a second time when one answer about the browsers is lost", async () => {
  const lost = () => {
    throw new TypeError("fetch failed");
  };
  expect(await (await linked([lost, list])).dashboardDevices()).toEqual(browsers);
  expect(await (await linked([refusal(500, "broken"), list])).dashboardDevices()).toEqual(browsers);
  expect(await (await linked([lost])).dashboardDevices()).toBeNull();
});

it("does not take a wrong clock or a full count for a removed browser", async () => {
  expect(await (await linked([refusal(401, "late")])).dashboardDevices()).toBeNull();
  expect(await (await linked([refusal(429, "too-many")])).dashboardDevices()).toBeNull();
  for (const answer of [refusal(401, "unlinked"), refusal(401, "bad-proof"), refusal(403, "not-main")]) {
    expect(await (await linked([answer])).dashboardDevices()).toEqual([]);
  }
});

/** Connect a browser through a stand-in relay, and give the number that this computer ends the connection with. */
async function endOf(devices: typeof browsers | null): Promise<number> {
  const relay = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  ends.push(() => new Promise((done) => relay.close(done)));
  await new Promise((done) => relay.once("listening", done));
  const computer = new Promise<WebSocket>((done) => relay.once("connection", done));
  let told: (address: string | null) => void = () => {};
  let key = "";
  const host = new DashboardHost(
    {
      vault: memoryVault(),
      account: {
        computer: "cmp_1",
        proof: () => "proof",
        refresh: async () => undefined,
        onDashboard: (listener: typeof told) => (told = listener),
        publishDashboard: async (channel: string) => ((key = channel), true),
        dashboardDevices: async () => devices,
      },
      computerName: () => "Home PC",
      version: () => "0.0.0",
      newestEvent: () => undefined,
      browserAccess: { store: {}, group: () => true, agent: () => true, job: () => true },
    } as unknown as PhonesOptions,
    {
      answer: async () => ({ status: 200, body: {} }),
      answerOnce: async () => ({ status: 200, body: {} }),
      live: () => ({ send() {}, close() {} }),
      askFirst: () => false,
      news() {},
    },
  );
  ends.push(() => host.close());
  told(`http://127.0.0.1:${(relay.address() as AddressInfo).port}`);
  const socket = await computer;
  const ended = new Promise<number>((done) =>
    socket.on("message", (data, binary) => {
      if (!binary) done((JSON.parse(String(data)) as { code: number }).code);
    }),
  );
  const hello = new Initiator({ pattern: "IK", prologue: PROLOGUE }, makeKeyPair(), Uint8Array.from(Buffer.from(key, "base64url"))).write(utf8("{}"));
  socket.send(JSON.stringify({ type: "open", channel: 7, kind: "phone", phone: "web_1" }));
  socket.send(Buffer.concat([Buffer.from([0, 0, 0, 7]), hello]));
  return ended;
}

it("lets a browser try again when nobody can say whether it may come, and refuses one that may not", async () => {
  expect(await endOf(null)).toBe(CLOSED.broken);
  expect(await endOf([{ id: "web_1", name: "Chrome", channel: toBase64url(makeKeyPair().publicKey) }])).toBe(CLOSED.refused);
});

it("asks for the relay again when this computer started before its network", async () => {
  let asked = 0;
  const phones = new Phones({
    vault: memoryVault(),
    againMs: 10,
    account: {
      computer: "cmp_1",
      phoneRelay: null,
      view: () => ({ dashboard: true }),
      refresh: async () => ({ dashboard: true, problem: ++asked < 3 ? "Catervas could not reach catervas.com." : null }),
      onPhones() {},
      onPhoneRelay() {},
      onLinkChange() {},
      onDashboard() {},
    },
  } as unknown as PhonesOptions);
  ends.push(() => phones.close());
  phones.start();
  await expect.poll(() => asked).toBe(3);
  await new Promise((done) => setTimeout(done, 60));
  expect(asked).toBe(3);
});
