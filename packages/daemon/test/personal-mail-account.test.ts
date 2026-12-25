import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallLimits, NO_LIMITS } from "../src/call-limits.js";
import { CatervasAccount } from "../src/catervas-account.js";
import { PersonalMail, mailKey, type MailScope } from "../src/personal-mail.js";
import { SignInRelay } from "../src/sign-in-relay.js";
import type { Secrets } from "../src/vault.js";
import { FakeAccounts, FakeMailRelay } from "./fake-accounts.js";

/*
 * Outlook by account (owner, 21 December 2026): a person with a Catervas account connects Outlook with Catervas's own
 * mail app, through the sign-in relay, in one press. The relay asks the account service to admit each sign-in and
 * renewal. The person's own app stays the other way, and it never touches the relay.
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

const outlook: MailScope = { agent: "agent", group: "group", person: "owner", provider: "outlook" };
const INSTALLATION = "inst-0123456789abcdefABCD";

let accounts: FakeAccounts;
let relay: FakeMailRelay;
let vault: Secrets;
let account: CatervasAccount;
let signInRelay: SignInRelay;
let graph: ReturnType<typeof vi.fn<typeof fetch>>;
let mail: PersonalMail;

beforeEach(async () => {
  accounts = await new FakeAccounts().start();
  relay = await new FakeMailRelay(accounts).start();
  vault = memoryVault();
  account = new CatervasAccount(vault, accounts.origin, INSTALLATION);
  signInRelay = new SignInRelay(relay.origin, undefined, undefined, INSTALLATION);
  await signInRelay.apps();
  // Microsoft Graph's stand-in: the profile of the signed-in mailbox.
  graph = vi.fn<typeof fetch>(async () => Response.json({ id: "graph-user-1", mail: "sam@outlook.example" }));
  mail = new PersonalMail(vault, graph, { relay: () => signInRelay, account, limits: NO_LIMITS });
});
afterEach(async () => {
  await relay.stop();
  await accounts.stop();
});

async function linkAccount(email = "sam@example.com") {
  const back = new URL(accounts.confirm(account.begin("http://127.0.0.1:4777/api/account/callback", "Sam's laptop").url, email));
  await account.finish(back.searchParams.get("code")!, back.searchParams.get("state")!);
}

/** Follow the browser from the relay's start back to Catervas's own page, and give that page's words. */
async function browse(start: string): Promise<string> {
  const first = await fetch(start, { redirect: "manual" });
  const next = first.headers.get("location");
  if (!next) return first.text();
  return (await fetch(next)).text();
}

async function connectByAccount(scope = outlook) {
  const { url } = await mail.begin(scope, { way: "account" }, false, () => true, true);
  return { url, page: await browse(url) };
}

describe("the ways to connect Outlook", () => {
  it("offers Sign in to Catervas to the owner of a copy with no account, when the relay offers Outlook to everybody", () => {
    expect(mail.status(outlook, true).ways).toEqual({ account: "sign-in" });
  });

  it("offers the account way as ready once the copy is linked", async () => {
    await linkAccount();
    expect(mail.status(outlook, true).ways).toEqual({ account: "ready" });
  });

  it("offers it to nobody but the copy's owner", async () => {
    await linkAccount();
    expect(mail.status(outlook, false).ways).toEqual({ account: "unavailable" });
  });

  it("offers a provider open to invited accounts only to an invited, linked account", async () => {
    relay.mail = { outlook: "testers", gmail: "off" };
    // The relay client keeps the relay's answer for a few minutes, as a copy of Catervas does after a restart.
    signInRelay = new SignInRelay(relay.origin, undefined, undefined, INSTALLATION);
    await signInRelay.apps();
    expect(mail.status(outlook, true).ways).toEqual({ account: "unavailable" });
    await linkAccount();
    expect(mail.status(outlook, true).ways).toEqual({ account: "unavailable" });
    accounts.testers.add("sam@example.com");
    await account.refresh();
    expect(mail.status(outlook, true).ways).toEqual({ account: "ready" });
  });

  it("asks the relay only when the person opens the screen that connects a mailbox, and never holds that screen for long", async () => {
    let asked = 0;
    const counted = new SignInRelay(relay.origin, (url, init) => {
      asked++;
      return fetch(url, init);
    }, undefined, INSTALLATION);
    const fresh = new PersonalMail(vault, graph, { relay: () => counted, account, limits: NO_LIMITS });
    expect(fresh.status(outlook, true).ways).toEqual({ account: "unavailable" });
    // Only the owner can use Catervas's own app, so nothing is asked for anybody else.
    await fresh.askWays(false);
    expect(asked).toBe(0);
    await fresh.askWays(true);
    expect(asked).toBe(1);
    expect(fresh.status(outlook, true).ways).toEqual({ account: "sign-in" });
    const silent = new PersonalMail(vault, graph, { relay: () => new SignInRelay(relay.origin, () => new Promise(() => undefined)), account, limits: NO_LIMITS });
    const before = Date.now();
    await silent.askWays(true);
    expect(Date.now() - before).toBeLessThan(6000);
  });

  it("offers nothing where the relay offers no mail, or where Catervas has no relay", async () => {
    await linkAccount();
    expect(mail.status({ ...outlook, provider: "gmail" }, true).ways).toEqual({ account: "unavailable" });
    const without = new PersonalMail(vault, graph, { relay: () => null, account, limits: NO_LIMITS });
    expect(without.status(outlook, true).ways).toEqual({ account: "unavailable" });
    expect(new PersonalMail(vault, graph).status(outlook, true).ways).toEqual({ account: "unavailable" });
  });
});

describe("connecting Outlook by account", () => {
  it("refuses the account way to anybody but the copy's owner", async () => {
    await linkAccount();
    await expect(mail.begin(outlook, { way: "account" }, false, () => true)).rejects.toThrow("Only the owner of this computer can connect email with a Catervas account. Use your own app instead.");
    expect(relay.starts).toEqual([]);
  });

  it("refuses to start without a linked account, and says what to do", async () => {
    await expect(mail.begin(outlook, { way: "account" }, false, () => true, true)).rejects.toThrow("Sign in to your Catervas account under Settings first, or use your own app.");
    expect(relay.starts).toEqual([]);
  });

  it("starts at the relay with the mail provider, the computer and a proof of this very request", async () => {
    await linkAccount();
    const { url } = await mail.begin(outlook, { way: "account" }, false, () => true, true);
    const start = new URL(url);
    expect(start.origin + start.pathname).toBe(`${relay.origin}/start`);
    expect(start.searchParams.get("provider")).toBe("microsoft-mail");
    expect(start.searchParams.get("scope")).toBe("offline_access User.Read Mail.Read");
    expect(start.searchParams.get("computer")).toBe(account.computer);
    expect(start.searchParams.get("installation")).toBe(INSTALLATION);
    expect(new URL(start.searchParams.get("return")!).pathname).toBe("/api/oauth/callback");
    expect(start.searchParams.get("proof")).toBeTruthy();
    // The relay's stand-in asks the account service to check the proof; a start it admits goes on.
    expect(await browse(url)).toContain("Connected");
  });

  it("keeps the connection for this workspace, agent and person, with the connection's id and no app of the person's", async () => {
    await linkAccount();
    expect((await connectByAccount()).page).toContain("Connected");
    expect(mail.status(outlook, true)).toMatchObject({ address: "sam@outlook.example", send: false, way: "account" });
    const kept = JSON.parse(vault.get(mailKey(outlook))!);
    expect(kept).toMatchObject({ way: "account", connection: "con_1", identity: "graph-user-1", refresh: "RT-1" });
    expect(kept.clientId).toBeUndefined();
    expect(mail.status({ ...outlook, group: "another-workspace" }, true).address).toBeUndefined();
    expect(mail.status({ ...outlook, agent: "another-agent" }, true).address).toBeUndefined();
  });

  it("refuses a sign-in without the read permission, and keeps nothing", async () => {
    await linkAccount();
    relay.token = { ...relay.token, scope: "offline_access User.Read" };
    expect((await connectByAccount()).page).not.toContain("Connected");
    expect(vault.get(mailKey(outlook))).toBeUndefined();
  });

  it("gives the place of a connection back when the sign-in is not kept", async () => {
    await linkAccount();
    relay.token = { ...relay.token, scope: "offline_access User.Read" };
    await connectByAccount();
    await vi.waitFor(() => expect(accounts.ended).toEqual(["con_1"]));
    // So does the choice of another mailbox than the connected one, and the connected one stays.
    relay.token = { ...relay.token, scope: "offline_access User.Read Mail.Read" };
    await connectByAccount();
    graph.mockImplementation(async () => Response.json({ id: "graph-user-2", mail: "kim@outlook.example" }));
    await connectByAccount();
    await vi.waitFor(() => expect(accounts.ended).toEqual(["con_1", "con_3"]));
    expect(mail.status(outlook, true).address).toBe("sam@outlook.example");
  });

  it("gives the places of an agent back when the agent is deleted, and only of that agent", async () => {
    await linkAccount();
    await connectByAccount();
    await connectByAccount({ ...outlook, person: "another-person" });
    await connectByAccount({ ...outlook, agent: "second-agent" });
    mail.forgetAgent("agent");
    await vi.waitFor(() => expect([...accounts.ended].sort()).toEqual(["con_1", "con_2"]));
  });

  it("shows what the account service said when it refuses the start, and keeps nothing", async () => {
    await linkAccount();
    relay.refuse = { status: 429, reason: "over-limit", words: "Your Catervas account started an email sign-in 10 times in the last 24 hours, which is the limit." };
    expect((await connectByAccount()).page).toContain("10 times in the last 24 hours");
    expect(vault.get(mailKey(outlook))).toBeUndefined();
  });
});

describe("renewing Outlook by account", () => {
  async function connected() {
    await linkAccount();
    await connectByAccount();
    // The sign-in is near its end, so the next use renews it.
    const kept = JSON.parse(vault.get(mailKey(outlook))!);
    vault.set(mailKey(outlook), JSON.stringify({ ...kept, expires: Date.now() - 1000 }));
  }

  /** One read of the mailbox, approved by the person, as an agent asks for it. */
  async function read() {
    const task = mail.use(outlook, "thread", { action: "search", query: "hello" }, () => true);
    await vi.waitFor(() => expect(mail.reviews(outlook, "thread")[0]).toBeTruthy());
    mail.answer(outlook, "thread", mail.reviews(outlook, "thread")[0]!.idOfReview, true);
    return task;
  }

  it("renews through the relay with the computer's proof and the connection, and keeps the new sign-in", async () => {
    await connected();
    relay.token = { access_token: "AT-2", refresh_token: "RT-2", expires_in: 3600 };
    graph.mockImplementation(async () => Response.json({ value: [] }));
    await read();
    expect(relay.renewals).toEqual([{ provider: "microsoft-mail", connection: "con_1", refresh: "RT-1" }]);
    expect(JSON.parse(vault.get(mailKey(outlook))!)).toMatchObject({ token: "AT-2", refresh: "RT-2" });
  });

  it("keeps the sign-in and says what to do when the account service refuses, and asks Microsoft nothing", async () => {
    for (const [reason, status, words] of [
      ["no-connection", 403, "Sign in to your Catervas account again in Settings, then reconnect."],
      ["blocked", 403, "Your Catervas account cannot use Catervas's app for email. Use your own app instead."],
      ["over-limit", 429, "Your Catervas account renewed email sign-ins 300 times in the last 24 hours, which is the limit."],
    ] as const) {
      await connected();
      const before = vault.get(mailKey(outlook));
      relay.refuse = { status, reason, words: reason === "over-limit" ? words : "The service's own words." };
      graph.mockClear();
      await expect(read(), reason).rejects.toThrow(words);
      expect(vault.get(mailKey(outlook)), reason).toBe(before);
      expect(mail.status(outlook, true).error, reason).toBe(words);
      expect(graph, reason).not.toHaveBeenCalled();
      relay.refuse = null;
      await account.signOut();
      mail.disconnect(outlook);
    }
  });

  it("forgets the account's link when the account service no longer knows this computer, and keeps the mail sign-in", async () => {
    await connected();
    accounts.remove(account.computer!);
    await expect(read()).rejects.toThrow("Sign in to your Catervas account again in Settings, then reconnect.");
    expect(account.view()).toMatchObject({ linked: false, problem: "This computer is no longer linked to your Catervas account. Sign in again." });
    expect(vault.get(mailKey(outlook))).toBeTruthy();
  });

  it("keeps the sign-in when catervas.com cannot check the account", async () => {
    await connected();
    relay.down = true;
    await expect(read()).rejects.toThrow("Catervas could not reach catervas.com to renew the email sign-in. Try again in a few minutes.");
    expect(vault.get(mailKey(outlook))).toBeTruthy();
  });

  it("ends the connection at the account service when the person disconnects", async () => {
    await connected();
    mail.disconnect(outlook);
    await vi.waitFor(() => expect(accounts.ended).toEqual(["con_1"]));
    expect(vault.get(mailKey(outlook))).toBeUndefined();
  });
});

describe("a mailbox by account after the account of this computer changed", () => {
  it("says at once that it must be connected again, and works again after that", async () => {
    await linkAccount();
    await connectByAccount();
    expect(mail.status(outlook, true)).toMatchObject({ again: false, address: "sam@outlook.example" });
    await account.signOut();
    expect(mail.status(outlook, true)).toMatchObject({ again: true, error: "The Catervas account of this computer changed. Connect this mailbox again." });
    await linkAccount("kim@example.com");
    expect(mail.status(outlook, true)).toMatchObject({ again: true, ways: { account: "ready" } });
    graph.mockClear();
    await expect(mail.use(outlook, "thread", { action: "search", query: "hello" }, () => true)).rejects.toThrow("Connect this mailbox again");
    expect(graph).not.toHaveBeenCalled();
    await connectByAccount();
    const now = mail.status(outlook, true);
    expect(now).toMatchObject({ again: false, address: "sam@outlook.example" });
    expect(now.error).toBeUndefined();
  });
});

describe("Catervas's limits on calls to a mailbox by account", () => {
  /** One read of a mailbox, approved by the person. */
  async function read(scope = outlook) {
    const task = mail.use(scope, "thread", { action: "search", query: "hello" }, () => true);
    await vi.waitFor(() => expect(mail.reviews(scope, "thread")[0]).toBeTruthy());
    mail.answer(scope, "thread", mail.reviews(scope, "thread")[0]!.idOfReview, true);
    return task;
  }
  const mailCalls = () => graph.mock.calls.filter(([url]) => String(url).includes("/messages")).length;

  it("counts one mailbox together for all agents, and asks Microsoft nothing over the day's limit", async () => {
    const limits = new CallLimits({ limits: { microsoft: { perDay: 2 } } });
    mail = new PersonalMail(vault, graph, { relay: () => signInRelay, account, limits });
    const second = { ...outlook, agent: "second-agent" };
    await linkAccount();
    await connectByAccount();
    await connectByAccount(second);
    await read();
    await read(second);
    await expect(read()).rejects.toThrow("Catervas has made 2 calls to Microsoft with this sign-in in the last 24 hours");
    await expect(read(second)).rejects.toThrow("Catervas has made 2 calls to Microsoft with this sign-in in the last 24 hours");
    expect(mailCalls()).toBe(2);
  });

  it("asks Microsoft nothing when the person disconnects while a call waits for its turn", async () => {
    let turn!: () => void;
    const waiting = new Promise<void>((resolve) => (turn = resolve));
    const run = vi.fn(async (_service: string, _who: string, call: () => Promise<unknown>) => {
      await waiting;
      return call();
    });
    mail = new PersonalMail(vault, graph, { relay: () => signInRelay, account, limits: { run } as unknown as CallLimits });
    await linkAccount();
    await connectByAccount();
    const task = read();
    const stopped = expect(task).rejects.toThrow("Email access changed. The action stopped.");
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    mail.disconnect(outlook);
    turn();
    await stopped;
    expect(mailCalls()).toBe(0);
  });

  it("does not count the person's own app, which has an allowance of its own", async () => {
    const limits = new CallLimits({ limits: { microsoft: { perDay: 1 } } });
    mail = new PersonalMail(vault, graph, { relay: () => signInRelay, account, limits });
    vault.set(mailKey(outlook), JSON.stringify({ clientId: "00001111-aaaa-2222-bbbb-3333cccc4444", tenant: "consumers", address: "sam@outlook.example", identity: "graph-user-1", send: false, token: "AT", refresh: "RT", expires: Date.now() + 3_600_000 }));
    await read();
    await read();
    expect(mailCalls()).toBe(2);
  });
});

describe("drafts of a mailbox by account", () => {
  it("wait while the account changes, and go out after the mailbox is connected again", async () => {
    await linkAccount();
    await connectByAccount();
    vault.set(mailKey(outlook), JSON.stringify({ ...JSON.parse(vault.get(mailKey(outlook))!), send: true }));
    await account.signOut();
    await linkAccount("kim@example.com");
    // The agent writes on. The email waits in draft, and a send says what to do first.
    const written = mail.use(outlook, "thread", { action: "send", to: ["kim@example.com"], subject: "Hello", body: "Hi" }, () => true);
    expect(await written).toContain("on a card in the chat");
    const send = () => mail.drafts.send(outlook, "thread", mail.drafts.of(outlook, "thread")!.drafts.map((each) => each.id), (draft) => mail.deliver(outlook, draft, () => true));
    graph.mockClear();
    await send();
    expect(mail.drafts.of(outlook, "thread")!.drafts).toMatchObject([{ state: "failed", problem: "The Catervas account of this computer changed. Connect this mailbox again." }]);
    expect(graph).not.toHaveBeenCalled();
    relay.token = { ...relay.token, scope: "offline_access User.Read Mail.Read Mail.Send" };
    await connectByAccount();
    await send();
    expect(mail.drafts.of(outlook, "thread")).toBeUndefined();
  });
});

describe("the Drafts folder of a mailbox by account", () => {
  it("asks the relay for the one permission more, and then puts the emails there", async () => {
    await linkAccount();
    await connectByAccount();
    for (const n of [1, 2]) await mail.use(outlook, "thread", { action: "draft", to: [`p${n}@example.com`], subject: `S${n}`, body: "B" }, () => true);
    expect(mail.batches(outlook, "thread")).toMatchObject([{ mailbox: true, drafts: [{}, {}] }]);
    relay.token = { ...relay.token, scope: "offline_access User.Read Mail.Read Mail.ReadWrite" };
    const { url } = await mail.begin(outlook, {}, false, () => true, true, true);
    expect(new URL(url).searchParams.get("scope")).toBe("offline_access User.Read Mail.Read Mail.ReadWrite");
    expect(await browse(url)).toContain("Connected");
    await vi.waitFor(() => expect(mail.batches(outlook, "thread")).toEqual([]));
    expect(graph.mock.calls.filter(([to, init]) => String(to).endsWith("/me/messages") && init?.method === "POST")).toHaveLength(2);
    expect(mail.status(outlook, true)).toMatchObject({ mayDraft: true, send: false, way: "account" });
    // The connection from before the permission gave its place back.
    await vi.waitFor(() => expect(accounts.ended).toEqual(["con_1"]));
  });
});

describe("the person's own app, beside the account way", () => {
  it("still goes straight to Microsoft with the person's app, and the relay sees nothing", async () => {
    await linkAccount();
    const { url } = await mail.begin(outlook, { clientId: "00001111-aaaa-2222-bbbb-3333cccc4444", tenant: "consumers" }, false, () => true);
    expect(new URL(url).hostname).toBe("login.microsoftonline.com");
    expect(new URL(url).searchParams.get("client_id")).toBe("00001111-aaaa-2222-bbbb-3333cccc4444");
    mail.cancel(outlook);
    expect(relay.starts).toEqual([]);
  });
});
