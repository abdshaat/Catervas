import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { ComputerLink, keyCode, keyPairOf, fromBase64url, makeKeyPair, toBase64url, type LinkState } from "@catervas/remote";
import type { DeviceNews, PhonesView } from "../src/index.js";
import { BROWSERS_LIMIT, BrowserBook } from "../src/phones/phone-book.js";
import type { Secrets } from "../src/vault.js";
import { FakeAccounts } from "./fake-accounts.js";
import { FakePhoneRelay } from "./fake-phone-relay.js";
import { Client, boot, sleep, tempHome } from "./helpers.js";

/*
 * A browser that is signed in at catervas.com reaches this computer without a question (owner, 24 December 2026). The
 * person at the computer sees it in Settings, and can stop it there: with a switch, with their own yes first, and with
 * Remove. A real daemon, the browser's own code (`ComputerLink`) and stand-ins for the account service and the relay.
 */
let accounts: FakeAccounts;
let phoneRelay: FakePhoneRelay;
let relay: FakePhoneRelay;
let client: Client;
let count = 0;
const links: ComputerLink[] = [];

const phones = () => client.call<PhonesView>("GET", "/api/phones");
const choose = (choice: object) => client.call<PhonesView>("PUT", "/api/phones", choice);
const computer = () => [...accounts.computers.values()].at(-1)!;

async function until<T>(what: string, read: () => T | Promise<T>, done: (value: T) => boolean = Boolean): Promise<T> {
  for (const end = Date.now() + 10_000; ; await sleep(20)) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}. Last: ${JSON.stringify(value)}`);
  }
}
async function signIn(): Promise<void> {
  const { url } = await client.call<{ url: string }>("POST", "/api/account/sign-in");
  await fetch(accounts.confirm(url, "sam@example.com"));
  await until("the computer is ready for browsers", () => relay.online(), (online) => online === 1);
}

/** A browser that signed in at catervas.com. `as` gives it an id, and `secret` a key, that another one had. */
function browser(as = `web_${String(++count).padStart(20, "0")}`, secret = toBase64url(makeKeyPair().secretKey)) {
  const channel = toBase64url(keyPairOf(fromBase64url(secret)).publicKey);
  accounts.browsers.set(as, { id: as, email: "sam@example.com", name: "Chrome on Windows", channel });
  const states: LinkState[] = [];
  const main = computer();
  const link = new ComputerLink(
    { id: main.id, name: main.name, relay: relay.origin, key: main.browserChannel!, phone: as, signingSecret: "", channelSecret: secret },
    {
      connect: () => {
        throw new Error("A browser uses a ticket.");
      },
      browserSocket: async () => new WebSocket(relay.origin.replace("http", "ws") + "/dashboard", ["catervas", `token.${main.id}.${as}`]) as never,
      onState: (state) => states.push(state),
      onLive: () => {},
      waits: [50, 100],
      pingMs: 500,
    },
  );
  links.push(link);
  link.start();
  return { id: as, secret, code: keyCode(channel), link, states, is: (wanted: LinkState) => until(`the browser is ${wanted}`, () => states.at(-1), (state) => state === wanted) };
}

beforeAll(async () => {
  accounts = await new FakeAccounts().start();
  phoneRelay = await new FakePhoneRelay(accounts).start();
  relay = await new FakePhoneRelay(accounts, "browsers").start();
  client = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: phoneRelay.origin, phoneTimes: { waits: [50, 100], pingMs: 300 } });
  await signIn();
});
beforeEach(() => void (relay.letsAllIn = false));
afterEach(async () => {
  for (const link of links.splice(0)) link.stop();
  await choose({ browsers: true, askFirst: false });
  for (const each of (await phones()).browsers.known) await client.call("DELETE", `/api/phones/${each.id}`);
  accounts.browsers.clear();
  accounts.away.clear();
  await until("the computer is ready for browsers", () => relay.online(), (online) => online === 1);
});
afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await relay.stop();
  await phoneRelay.stop();
  await accounts.stop();
});

describe("a browser of the account", () => {
  it("connects without a question, and is on the list with its first and last time", async () => {
    const before = Date.now();
    const chrome = browser();
    await chrome.is("online");
    expect(await chrome.link.call("GET", "/api/dashboard")).toMatchObject({ groups: expect.any(Array) });
    const { browsers, askFirst } = await phones();
    expect(askFirst).toBe(false);
    expect(browsers).toMatchObject({ offered: true, on: true, online: true });
    expect(browsers.known).toMatchObject([{ id: chrome.id, name: "Chrome on Windows", platform: "web", way: "browser", allowed: true, connected: true, code: chrome.code }]);
    expect(browsers.known[0]!.addedAt).toBeGreaterThanOrEqual(before);
    expect(browsers.known[0]!.lastSeenAt).toBeGreaterThanOrEqual(before);
    chrome.link.stop();
    await until("it is shown as away", phones, (view) => view.browsers.known[0]?.connected === false);
  });

  it("does not come in under the id of another one with a key of its own", async () => {
    const chrome = browser();
    await chrome.is("online");
    chrome.link.stop();
    // The account service names another key for the same browser, as one in the wrong hands could.
    const other = browser(chrome.id);
    await other.is("removed");
    expect((await phones()).browsers.known).toMatchObject([{ code: chrome.code }]);
  });
});

describe("the switch for browsers", () => {
  it("ends an open connection and leaves the relay, and lets the browser in again when it is on", async () => {
    const chrome = browser();
    await chrome.is("online");
    expect((await choose({ browsers: false })).browsers).toMatchObject({ on: false, online: null });
    await chrome.is("computer-away");
    await until("the computer left the relay", () => relay.online(), (online) => online === 0);
    const arrivals = relay.arrivals.filter((path) => path === "/dashboard-host").length;
    // Also not when the account service names the relay again.
    await client.call("POST", "/api/account/refresh");
    await sleep(300);
    expect(relay.arrivals.filter((path) => path === "/dashboard-host")).toHaveLength(arrivals);
    // Phones have a switch of their own.
    expect((await phones()).on).toBe(true);

    await choose({ browsers: true });
    await chrome.is("online");
  });
});

describe("the person's yes first", () => {
  it("lets a new browser wait, does nothing that it asks, and lets it in after the yes", async () => {
    await choose({ askFirst: true });
    const chrome = browser();
    await chrome.is("waiting");
    await expect(chrome.link.call("GET", "/api/dashboard")).rejects.toMatchObject({ status: 503 });
    // Both ends show the same code.
    expect((await phones()).browsers.known).toMatchObject([{ id: chrome.id, allowed: false, connected: false, lastSeenAt: null, code: chrome.code }]);

    // While it waits, a pause of the account service must not tell it that it was removed.
    accounts.away.add("/browser-access");
    await sleep(400);
    expect(chrome.states).not.toContain("removed");
    accounts.away.clear();

    await client.call("POST", `/api/phones/${chrome.id}/allow`);
    await chrome.is("online");
  });

  it("asks nothing of a browser that the person knew already", async () => {
    const chrome = browser();
    await chrome.is("online");
    chrome.link.stop();
    await choose({ askFirst: true });
    await browser(chrome.id, chrome.secret).is("online");
  });
});

describe("Remove", () => {
  it("ends the open connection, tells the account service, and holds while that service still lists the browser", async () => {
    const chrome = browser();
    await chrome.is("online");
    // The account service cannot be reached, so it goes on to name this browser.
    accounts.away.add("/phones/");
    expect(await client.call<PhonesView>("DELETE", `/api/phones/${chrome.id}`)).toMatchObject({ removalWaits: true, browsers: { known: [] } });
    await chrome.is("removed");
    expect(accounts.browsers.has(chrome.id)).toBe(true);
    // The same key under a new id is the same browser.
    await browser(chrome.id, chrome.secret).is("removed");
    await browser(undefined, chrome.secret).is("removed");
    expect((await phones()).browsers.known).toEqual([]);

    accounts.away.clear();
    // Catervas tells the account service again by itself.
    await expect.poll(async () => (await phones()).removalWaits).toBe(false);
    expect(accounts.browsers.has(chrome.id)).toBe(false);
    const next = browser();
    await next.is("online");
    await client.call("DELETE", `/api/phones/${next.id}`);
    expect(accounts.browsers.has(next.id)).toBe(false);
    await expect(client.call("DELETE", `/api/phones/${next.id}`)).rejects.toMatchObject({ status: 404 });
  });
});

describe("a relay for browsers in the wrong hands", () => {
  it("cannot make this computer ask the account service without end", async () => {
    const chrome = browser();
    await chrome.is("online");
    const asked = () => accounts.requests.filter((each) => each.path === "/browser-access").length;
    const before = asked();
    for (let count = 0; count < 200; count++) relay.claimRemoved(chrome.id);
    await sleep(600);
    expect(asked() - before).toBeLessThanOrEqual(3);
    expect(chrome.states.at(-1)).toBe("online");
  });

  it("cannot keep this computer busy with new connections, and the browsers come back", async () => {
    const before = relay.arrivals.filter((each) => each === "/dashboard-host").length;
    for (let count = 0; count < 400; count++) relay.forge(77_000, Buffer.alloc(96, count), "phone");
    await until("the computer left the relay", () => relay.arrivals.filter((each) => each === "/dashboard-host").length, (now) => now > before);
    await until("the computer is back", () => relay.online(), (online) => online === 1);
  });
});

describe("a new device", () => {
  it("is told to the person at the computer once, connected or not", async () => {
    const heard: DeviceNews[] = [];
    const dashboard = new WebSocket(`${client.daemon.url.replace("http", "ws")}/api/stream`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
    dashboard.on("message", (data) => {
      const message = JSON.parse(String(data)) as { type: string; device: DeviceNews };
      if (message.type === "new-device") heard.push(message.device);
    });
    await new Promise((resolve) => dashboard.once("open", resolve));
    try {
      const chrome = browser();
      await chrome.is("online");
      await until("the news", () => heard.length, (length) => length === 1);
      chrome.link.stop();
      await browser(chrome.id, chrome.secret).is("online");
      await choose({ askFirst: true });
      await browser().is("waiting");
      await sleep(300);
      expect(heard).toEqual([
        { name: "Chrome on Windows", waits: false },
        { name: "Chrome on Windows", waits: true },
      ]);
    } finally {
      dashboard.close();
    }
  });
});

describe("a copy with the relay switched off by a setting", () => {
  it("connects for no browser and asks for none", async () => {
    const quiet = await boot(tempHome(), undefined, { accounts: accounts.origin, phoneRelay: null });
    try {
      const { url } = await quiet.call<{ url: string }>("POST", "/api/account/sign-in");
      const arrivals = relay.arrivals.length;
      await fetch(accounts.confirm(url, "sam@example.com"));
      await quiet.call("POST", "/api/account/refresh");
      await sleep(300);
      expect(relay.arrivals).toHaveLength(arrivals);
      expect((await quiet.call<PhonesView>("GET", "/api/phones")).browsers).toMatchObject({ offered: false, online: null });
    } finally {
      accounts.remove([...accounts.computers.keys()].at(-1)!);
      await quiet.daemon.close();
    }
  });
});

describe("the computer's own list of browsers", () => {
  function book() {
    const kept = new Map<string, string>();
    const vault = {
      get: (name: string) => kept.get(name),
      set: (name: string, value: string) => void kept.set(name, value),
      removePrefix: (prefix: string) => [...kept.keys()].filter((name) => name.startsWith(prefix)).forEach((name) => kept.delete(name)),
    } as unknown as Secrets;
    return new BrowserBook(vault);
  }
  const DAY = 24 * 60 * 60_000;

  it("keeps its length, and drops first the ones that did not come for a month", () => {
    const list = book();
    list.meet("cmp", { id: "old", name: "Old", key: "k-old" }, true, 0, []);
    list.meet("cmp", { id: "here", name: "Here", key: "k-here" }, true, 0, []);
    for (let each = 0; each < BROWSERS_LIMIT + 5; each++) list.meet("cmp", { id: `b${each}`, name: "B", key: `k${each}` }, true, 31 * DAY + each, ["here"]);
    const ids = list.browsers("cmp").map((each) => each.id);
    expect(ids).toHaveLength(BROWSERS_LIMIT);
    expect(ids).toContain("here");
    expect(ids).not.toContain("old");
    expect(ids[0]).toBe(`b${BROWSERS_LIMIT + 4}`);
  });

  it("forgets the browsers with the account link, and keeps what the person decided", () => {
    const list = book();
    list.meet("cmp", { id: "a", name: "A", key: "k-a" }, true, 0, []);
    list.meet("cmp", { id: "b", name: "B", key: "k-b" }, true, 0, []);
    list.remove("a");
    list.switch(false);
    list.forget();
    expect(list.browsers("cmp")).toEqual([]);
    expect(list.on).toBe(false);
    expect(list.isRemoved("k-a")).toBe(true);
    expect(list.meet("next", { id: "c", name: "A again", key: "k-a" }, true, 1, [])).toBeNull();
    expect(list.browsers("another")).toEqual([]);
  });
});
