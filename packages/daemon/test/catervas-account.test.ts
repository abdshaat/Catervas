import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CatervasAccount } from "../src/catervas-account.js";
import type { Secrets } from "../src/vault.js";
import { FakeAccounts } from "./fake-accounts.js";

/*
 * The optional Catervas account (owner, 21 December 2026): a person may link this copy of Catervas to an account at
 * catervas.com. Catervas then holds a key of its own for this computer and signs each request with it. A copy with
 * no account never calls the account service.
 */

/** A vault kept in memory, with the same rules as the real one. */
function memoryVault(): Secrets & { names(): string[] } {
  const kept = new Map<string, string>();
  return {
    get: (name) => kept.get(name),
    has: (name) => kept.has(name),
    set: (name, value) => void kept.set(name, value),
    removePrefix: (prefix) => {
      for (const name of [...kept.keys()]) if (name.startsWith(prefix)) kept.delete(name);
    },
    names: () => [...kept.keys()],
  };
}

const INSTALLATION = "inst-0123456789abcdefABCD";
const RETURN = "http://127.0.0.1:4777/api/account/callback";

let accounts: FakeAccounts;
let vault: ReturnType<typeof memoryVault>;
let account: CatervasAccount;

beforeEach(async () => {
  accounts = await new FakeAccounts().start();
  vault = memoryVault();
  account = new CatervasAccount(vault, accounts.origin, INSTALLATION);
});
afterEach(() => accounts.stop());

/** Link this copy as the person does: Sign in, confirm in the browser, come back. */
async function link(email = "sam@example.com", from = account) {
  const back = new URL(accounts.confirm(from.begin(RETURN, "Sam's laptop").url, email));
  return from.finish(back.searchParams.get("code")!, back.searchParams.get("state")!);
}

describe("a copy of Catervas with no account", () => {
  it("says so, without a call to the account service", () => {
    expect(account.view()).toEqual({ offered: true, linked: false, email: null, name: null, computer: null, tester: false, page: accounts.origin, problem: null });
    expect(account.proof("GET", `${accounts.origin}/me`)).toBeNull();
    expect(accounts.requests).toEqual([]);
  });

  it("asks nothing of the account service when asked to refresh, to sign out or to end a connection", async () => {
    await account.refresh();
    await account.signOut();
    await account.endConnection("con_1");
    expect(accounts.requests).toEqual([]);
  });

  it("is not offered where the account service is switched off", () => {
    const off = new CatervasAccount(vault, null, INSTALLATION);
    expect(off.view()).toMatchObject({ offered: false, linked: false, page: null });
    expect(() => off.begin(RETURN, "Sam's laptop")).toThrow(/not available/);
  });
});

describe("linking this computer", () => {
  it("sends the browser to the account service with a fresh key, and only then is linked", async () => {
    const { url } = account.begin(RETURN, "Sam's laptop");
    const ask = new URL(url);
    expect(ask.origin + ask.pathname).toBe(`${accounts.origin}/link`);
    expect(ask.searchParams.get("installation")).toBe(INSTALLATION);
    expect(ask.searchParams.get("name")).toBe("Sam's laptop");
    expect(ask.searchParams.get("return")).toBe(RETURN);
    const key = JSON.parse(Buffer.from(ask.searchParams.get("key")!, "base64url").toString());
    expect(key).toMatchObject({ kty: "EC", crv: "P-256" });
    expect(key.d).toBeUndefined();
    // Nothing is linked, and nothing is kept, until the person confirmed and the link was collected.
    expect(account.view().linked).toBe(false);
    expect(vault.names()).toEqual([]);
    expect(accounts.requests).toEqual([]);
  });

  it("collects the link with the one-time secret and a proof by its key, and knows its account from then on", async () => {
    const view = await link();
    expect(view).toEqual({ offered: true, linked: true, email: "sam@example.com", name: null, computer: "Sam's laptop", tester: false, page: accounts.origin, problem: null });
    expect(accounts.requests).toEqual([{ method: "POST", path: "/link/collect", computer: INSTALLATION }]);
    expect(accounts.computers.size).toBe(1);
    // A second object with the same vault, as after a restart, is linked without a call.
    const again = new CatervasAccount(vault, accounts.origin, INSTALLATION);
    expect(again.view()).toMatchObject({ linked: true, email: "sam@example.com" });
    expect(accounts.requests).toHaveLength(1);
  });

  it("knows the person's name, from the link and from each later reading, and does without one", async () => {
    accounts.names.set("sam@example.com", "Sam Rivera");
    expect(await link()).toMatchObject({ email: "sam@example.com", name: "Sam Rivera" });
    accounts.names.set("sam@example.com", "Sam R.");
    expect(await account.refresh()).toMatchObject({ name: "Sam R." });
    accounts.names.delete("sam@example.com");
    expect(await account.refresh()).toMatchObject({ name: null });
  });

  it("never sends the private half of its key anywhere, and keeps it only in the vault", async () => {
    const { url } = account.begin(RETURN, "Sam's laptop");
    expect(url).not.toMatch(/"d":/);
    expect(Buffer.from(new URL(url).searchParams.get("key")!, "base64url").toString()).not.toContain('"d"');
    const back = new URL(accounts.confirm(url, "sam@example.com"));
    await account.finish(back.searchParams.get("code")!, back.searchParams.get("state")!);
    expect(vault.names()).toEqual(["catervas-account/link"]);
    expect(JSON.parse(vault.get("catervas-account/link")!).privateJwk.d).toBeTruthy();
  });

  it("refuses a return that does not carry the state of the link it started", async () => {
    const back = new URL(accounts.confirm(account.begin(RETURN, "Sam's laptop").url, "sam@example.com"));
    await expect(account.finish(back.searchParams.get("code")!, "another-state-0123456789")).rejects.toThrow(/Sign in again/);
    await expect(new CatervasAccount(vault, accounts.origin, INSTALLATION).finish(back.searchParams.get("code")!, back.searchParams.get("state")!)).rejects.toThrow(/Sign in again/);
    expect(account.view().linked).toBe(false);
    expect(accounts.requests).toEqual([]);
  });

  it("says what the account service said when it refuses the link, and is not linked", async () => {
    const back = new URL(accounts.confirm(account.begin(RETURN, "Sam's laptop").url, "sam@example.com"));
    await account.finish(back.searchParams.get("code")!, back.searchParams.get("state")!);
    // The same code a second time, from a fresh start.
    const second = new CatervasAccount(memoryVault(), accounts.origin, INSTALLATION);
    const again = new URL(accounts.confirm(second.begin(RETURN, "Sam's laptop").url, "sam@example.com"));
    await expect(second.finish(back.searchParams.get("code")!, again.searchParams.get("state")!)).rejects.toThrow("This link has expired, or was already collected. Select Sign in again.");
    expect(second.view().linked).toBe(false);
  });

  it("says that catervas.com could not be reached when it is down, and is not linked", async () => {
    const back = new URL(accounts.confirm(account.begin(RETURN, "Sam's laptop").url, "sam@example.com"));
    await accounts.stop();
    await expect(account.finish(back.searchParams.get("code")!, back.searchParams.get("state")!)).rejects.toThrow(/could not reach catervas.com/);
    expect(account.view().linked).toBe(false);
    accounts = await new FakeAccounts().start();
  });
});

describe("a linked computer", () => {
  it("signs a request so that the account service accepts it, for a GET and for a POST", async () => {
    await link();
    const view = await account.refresh();
    expect(view).toMatchObject({ linked: true, email: "sam@example.com", problem: null });
    await account.endConnection("con_1");
    expect(accounts.ended).toEqual(["con_1"]);
    expect(accounts.requests.slice(1).map((each) => `${each.method} ${each.path}`)).toEqual(["GET /me", "POST /connections/con_1/end"]);
  });

  it("makes a proof for the very request it is for: another address, method or body is another proof", async () => {
    await link();
    const claims = (proof: string | null) => JSON.parse(Buffer.from(proof!.split(".")[1]!, "base64url").toString());
    const one = claims(account.proof("POST", "https://auth.catervas.example/renew?x=1", '{"a":1}'));
    expect(one).toMatchObject({ htm: "POST", htu: "https://auth.catervas.example/renew" });
    expect(one.iss).toBe([...accounts.computers.keys()][0]);
    expect(claims(account.proof("POST", "https://auth.catervas.example/renew", '{"a":2}')).bh).not.toBe(one.bh);
    // A GET's hash is of its query, with the proof left out and the rest sorted by name.
    const a = claims(account.proof("GET", "https://auth.catervas.example/start?scope=Mail.Read&provider=microsoft-mail"));
    const b = claims(account.proof("GET", "https://auth.catervas.example/start?provider=microsoft-mail&scope=Mail.Read&proof=old"));
    expect(a.bh).toBe(b.bh);
    expect(a.htu).toBe("https://auth.catervas.example/start");
  });

  it("learns that the owner invited its account", async () => {
    await link();
    accounts.testers.add("sam@example.com");
    expect((await account.refresh()).tester).toBe(true);
    expect(new CatervasAccount(vault, accounts.origin, INSTALLATION).view().tester).toBe(true);
  });

  it("forgets its link when the person removed this computer on the account page, and says so once", async () => {
    await link();
    accounts.remove([...accounts.computers.keys()][0]!);
    const view = await account.refresh();
    expect(view).toEqual({ offered: true, linked: false, email: null, name: null, computer: null, tester: false, page: accounts.origin, problem: "This computer is no longer linked to your Catervas account. Sign in again." });
    expect(vault.names()).toEqual([]);
    const before = accounts.requests.length;
    await account.refresh();
    expect(accounts.requests).toHaveLength(before);
  });

  it("keeps its link and says so when catervas.com cannot be reached", async () => {
    await link();
    await accounts.stop();
    const view = await account.refresh();
    expect(view).toMatchObject({ linked: true, email: "sam@example.com", problem: "Catervas could not reach catervas.com. It will try again." });
    accounts = await new FakeAccounts().start();
  });

  it("tries once more when its proof was late, and then names the clock, without losing its link", async () => {
    await link();
    accounts.clockSkewSeconds = 600;
    const view = await account.refresh();
    expect(view).toMatchObject({ linked: true, problem: "Check the clock of this computer, then try again." });
    expect(accounts.requests.filter((each) => each.path === "/me")).toHaveLength(2);
    accounts.clockSkewSeconds = 0;
    expect((await account.refresh()).problem).toBeNull();
  });

  it("signs out: tells the account service, forgets the key, and is silent from then on", async () => {
    await link();
    const view = await account.signOut();
    expect(view).toEqual({ offered: true, linked: false, email: null, name: null, computer: null, tester: false, page: accounts.origin, problem: null });
    expect(accounts.computers.size).toBe(0);
    expect(vault.names()).toEqual([]);
    const before = accounts.requests.length;
    await account.refresh();
    await account.signOut();
    expect(account.proof("GET", `${accounts.origin}/me`)).toBeNull();
    expect(accounts.requests).toHaveLength(before);
  });

  it("signs out on this computer even when catervas.com cannot be reached", async () => {
    await link();
    await accounts.stop();
    expect((await account.signOut()).linked).toBe(false);
    expect(vault.names()).toEqual([]);
    accounts = await new FakeAccounts().start();
  });

  it("leaves every other sign-in of this computer alone when its link ends, in whichever way", async () => {
    // GitHub accounts and saved keys are kept under "account/<id>/" in the same vault.
    vault.set("account/acc_1/token", "ghu_token");
    vault.set("account/acc_1/refresh", "ghr_key");
    vault.set("account/acct_2/key", "sk-key");
    const others = ["account/acc_1/token", "account/acc_1/refresh", "account/acct_2/key"];
    await link();
    await account.signOut();
    expect(vault.names()).toEqual(others);
    await link();
    accounts.remove(account.computer!);
    expect((await account.refresh()).linked).toBe(false);
    expect(vault.names()).toEqual(others);
  });

  /** An account whose next answer from the service waits until the test lets it through. */
  function held() {
    let release!: () => void;
    let arrived!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const waiting = new Promise<void>((resolve) => (arrived = resolve));
    let hold = false;
    const slow = new CatervasAccount(vault, accounts.origin, INSTALLATION, async (input, init) => {
      const answer = await fetch(input, init);
      if (hold && String(input).endsWith("/me")) {
        arrived();
        await gate;
      }
      return answer;
    });
    return { slow, waiting, release, holdNext: () => (hold = true) };
  }

  it("stays signed out when an earlier question to the service is answered after the sign-out", async () => {
    const { slow, waiting, release, holdNext } = held();
    await link("sam@example.com", slow);
    holdNext();
    const asked = slow.refresh();
    await waiting;
    await slow.signOut();
    release();
    expect((await asked).linked).toBe(false);
    expect(vault.names()).toEqual([]);
  });

  it("keeps a new link when the answer about the earlier one arrives late", async () => {
    const { slow, waiting, release, holdNext } = held();
    await link("sam@example.com", slow);
    accounts.remove(slow.computer!);
    holdNext();
    const asked = slow.refresh();
    await waiting;
    await link("kim@example.com", slow);
    release();
    expect(await asked).toMatchObject({ linked: true, email: "kim@example.com", problem: null });
  });
});

it("remembers a skip across browsers and restarts and refuses a late sign-in", async () => {
  const back = new URL(accounts.confirm(account.begin(RETURN, "Travel laptop").url, "sam@example.com"));
  expect(account).toHaveProperty("skipWelcome");
  account.skipWelcome();
  await expect(account.finish(back.searchParams.get("code")!, back.searchParams.get("state")!)).rejects.toThrow();
  expect(new CatervasAccount(vault, accounts.origin, INSTALLATION).view()).toMatchObject({ skipped: true, linked: false });
  expect(accounts.requests).toEqual([]);
  expect(await link()).toMatchObject({ linked: true });
});

it("remembers the dashboard choice without a local account or a reusable sign-in", () => {
  const start = new URL(account.begin(RETURN, "Travel laptop").url);
  expect(start.searchParams.get("return_remote")).toBe("yes");
  const state = start.searchParams.get("state")!;
  expect(() => account.openRemote("wrong")).toThrow();
  expect(account.openRemote(state)).toBe(accounts.origin + "/dashboard");
  expect(() => account.openRemote(state)).toThrow();
  expect(new CatervasAccount(vault, accounts.origin, INSTALLATION).view()).toMatchObject({remote:true, linked:false});
  expect(account.skipWelcome().remote).toBeFalsy();
  expect(accounts.requests).toEqual([]);
});

it("stops identifying this computer as main when the service withdraws dashboard access", async () => {
  await link();
  const key = "catervas-account/link";
  vault.set(key, JSON.stringify({ ...JSON.parse(vault.get(key)!), dashboard: true }));
  expect(account.view().dashboard).toBe(true);
  expect((await account.refresh()).dashboard).toBeFalsy();
  expect(account.view().linked).toBe(true);
  expect(new CatervasAccount(vault, accounts.origin, INSTALLATION).view().dashboard).toBeFalsy();
});
