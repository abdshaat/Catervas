import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type GitHubAccount, type SignInAttempt } from "../src/index.js";
import { GitHub, RENEW_BEFORE_MS, RENEW_PAUSE_MS } from "../src/github.js";
import type { Secrets } from "../src/vault.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * GitHub ends a sign-in through Catervas's GitHub app eight hours after it was made, and hands over a renewal key
 * with it. Renewing needs the app's secret, which only the sign-in relay holds, so Catervas renews through the relay
 * and nobody has to sign in again (owner, 30 November 2026).
 */

let home: string;
let client: Client;
let github: FakeGitHub;

/** A stand-in for the sign-in relay: it offers Catervas's GitHub app and renews with the app's secret. */
class GitHubRelay {
  origin = "";
  /** "down": answers as if GitHub could not be reached, which must never end a sign-in. */
  mode: "ok" | "down" = "ok";
  renewals = 0;
  private readonly server = http.createServer((request, response) => void this.handle(request, response));

  constructor(private readonly github: FakeGitHub) {}

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const answer = (status: number, text: string, by: "provider" | "relay") => {
      response.writeHead(status, { "content-type": "application/json", "x-catervas-relay": by });
      response.end(text);
    };
    const route = `${request.method} ${request.url}`;
    if (route === "GET /apps") {
      return answer(200, JSON.stringify({ microsoft: false, google: false, slack: false, github: { clientId: "relay-app" } }), "relay");
    }
    if (route === "POST /renew") {
      const body = JSON.parse(Buffer.concat(chunks).toString()) as { provider: string; refresh_token: string };
      if (body.provider !== "github") return answer(400, JSON.stringify({ relayError: "Send the service and the renewal key." }), "relay");
      this.renewals++;
      if (this.mode === "down") return answer(502, JSON.stringify({ relayError: "GitHub could not be reached." }), "relay");
      const renewed = await fetch(`${this.github.origin}/login/oauth/access_token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: body.refresh_token,
          client_id: "relay-app",
          client_secret: this.github.appSecret,
        }),
      });
      return answer(renewed.status, await renewed.text(), "provider");
    }
    return answer(404, "{}", "relay");
  }
}

let relay: GitHubRelay;

async function signInAs(login: string): Promise<GitHubAccount> {
  const attempt = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
  github.confirm(attempt.userCode, login);
  for (let tries = 0; tries < 100; tries++) {
    const now = await client.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`);
    if (now.status === "done") return now.account!;
    if (now.status === "failed") throw new Error(now.error);
    await sleep(20);
  }
  throw new Error("The sign-in never finished.");
}

/** An agent acting as the account, and a way to ask for the sign-in its git would be given. */
async function agentOf(account: GitHubAccount): Promise<() => Promise<string>> {
  const agent = await client.createAgent();
  await client.call<AgentView>("PATCH", `/api/agents/${agent.id}`, { githubAccountId: account.id });
  const session = await client.newSession(agent.id);
  const secret = (await client.ask(agent.id, session.id, "env CATERVAS_AGENT_SECRET")).trim();
  const host = new URL(github.origin).host;
  return async () => {
    const response = await fetch(`${client.daemon.url}/agent/${agent.id}/git-credential?host=${encodeURIComponent(host)}`, {
      headers: { authorization: `Bearer ${secret}` },
    });
    const body = (await response.json()) as { password?: string; message?: string };
    if (!response.ok) throw new Error(body.message ?? String(response.status));
    return body.password!;
  };
}

beforeAll(async () => {
  github = new FakeGitHub();
  await github.start();
  relay = new GitHubRelay(github);
  await relay.start();
  home = tempHome();
  // The sign-ins use the app the relay offers. Its ID is also given as the person's own, only so that these tests are
  // not held to the three sign-ins an hour Catervas starts with the shared app; renewal goes by the ID either way.
  client = new Client(
    await startDaemon({
      home,
      port: 0,
      signInRelay: relay.origin,
      github: { clientId: "relay-app", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin },
    }),
  );
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await relay.stop();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("renewing GitHub sign-ins made through Catervas's app", () => {
  it("keeps a sign-in that is far from its end as it is", async () => {
    github.appLifetime = 28_800;
    github.signInThroughApp("fresh");
    const signIn = await agentOf(await signInAs("fresh"));
    const before = relay.renewals;
    const first = await signIn();
    expect(first).toMatch(/^ghu_fresh\.\d+$/);
    expect(await signIn()).toBe(first);
    expect(relay.renewals).toBe(before);
  });

  it("renews a sign-in that GitHub has ended, at the next use, without a new sign-in", async () => {
    github.appLifetime = 60; // ends within the ten minutes before its end, so every use renews
    github.signInThroughApp("overnight");
    const account = await signInAs("overnight");
    const signIn = await agentOf(account);
    github.expire("overnight");
    const renewed = await signIn();
    expect(renewed).toMatch(/^ghu_overnight\.\d+$/);
    // The renewed sign-in is the one GitHub accepts now: the repositories list again without signing in.
    expect(await client.call("GET", `/api/github/accounts/${account.id}/repositories`)).toHaveLength(2);
    // And the next renewal uses the new key GitHub handed over, not the spent one.
    const again = await signIn();
    expect(again).not.toBe(renewed);
  });

  it("renews once when several agents ask at the same moment", async () => {
    github.appLifetime = 60;
    github.signInThroughApp("crowd");
    const signIn = await agentOf(await signInAs("crowd"));
    const before = github.renewals;
    const answers = await Promise.all([signIn(), signIn(), signIn(), signIn()]);
    expect(new Set(answers).size).toBe(1);
    expect(github.renewals - before).toBe(1);
  });

  it("keeps the sign-in and its renewal key when catervas.com cannot renew it", async () => {
    github.appLifetime = 60;
    github.signInThroughApp("patient");
    const signIn = await agentOf(await signInAs("patient"));
    relay.mode = "down";
    const before = relay.renewals;
    try {
      const kept = await signIn();
      expect(kept).toMatch(/^ghu_patient\.\d+$/);
      // Asked once, then left alone for a few minutes; when it is asked again is covered below.
      expect(await signIn()).toBe(kept);
      expect(relay.renewals).toBe(before + 1);
    } finally {
      relay.mode = "ok";
    }
  });

  it("asks for a new sign-in once GitHub no longer renews it", async () => {
    github.appLifetime = 60;
    github.signInThroughApp("withdrawn");
    const account = await signInAs("withdrawn");
    const signIn = await agentOf(account);
    github.withdrawRenewal("withdrawn");
    github.expire("withdrawn");
    await signIn();
    await expect(client.call("GET", `/api/github/accounts/${account.id}/repositories`)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("Sign in to GitHub again"),
    });
    // The spent key is not sent again at every use.
    const before = relay.renewals;
    await signIn();
    expect(relay.renewals).toBe(before);
    // Signing in again mends it, with a new renewal key.
    expect((await signInAs("withdrawn")).id).toBe(account.id);
    expect(await client.call("GET", `/api/github/accounts/${account.id}/repositories`)).toHaveLength(2);
  });

  it("forgets an old renewal key when a new sign-in comes without one", async () => {
    github.appLifetime = 60;
    github.signInThroughApp("switched");
    const account = await signInAs("switched");
    github.appLifetime = null; // the app's owner turned off the eight-hour end
    expect((await signInAs("switched")).id).toBe(account.id);
    const signIn = await agentOf(account);
    const before = relay.renewals;
    expect(await signIn()).toBe("ghu_switched");
    expect(relay.renewals).toBe(before);
  });
});

describe("when a GitHub account is forgotten", () => {
  /** An account whose removal is answered by GitHub as told. */
  function forgetting(answer: () => Promise<Response>) {
    const kept = new Map([["account/acc_1/token", "ghu_now"], ["account/acc_1/refresh", "ghr_now"], ["account/acc_2/token", "ghu_other"]]);
    const vault: Secrets = {
      get: (name) => kept.get(name),
      has: (name) => kept.has(name),
      set: (name, value) => void kept.set(name, value),
      removePrefix: (prefix) => {
        for (const name of [...kept.keys()]) if (name.startsWith(prefix)) kept.delete(name);
      },
    };
    const sent: { url: string; init?: RequestInit }[] = [];
    const accounts = [{ id: "acc_1", login: "a", name: "a", email: "a@example.org" }];
    const github = new GitHub(
      {
        clientId: "relay-app",
        webUrl: "http://github.invalid",
        apiUrl: "http://api.github.invalid",
        fetch: async (url, init) => {
          sent.push({ url: String(url), init });
          return answer();
        },
      },
      { listAccounts: () => accounts, saveAccount: () => undefined, deleteAccount: () => void accounts.pop() },
      vault,
    );
    return { github, kept, sent, accounts };
  }

  it("asks GitHub to end this sign-in and no other", () => {
    const { github, kept, sent } = forgetting(async () => new Response(null, { status: 202 }));
    github.remove("acc_1");
    expect([...kept.keys()]).toEqual(["account/acc_2/token"]);
    expect(sent.map((each) => each.url)).toEqual(["http://api.github.invalid/credentials/revoke"]);
    expect(JSON.parse(String(sent[0]!.init?.body))).toEqual({ credentials: ["ghu_now", "ghr_now"] });
    expect(new Headers(sent[0]!.init?.headers).has("authorization")).toBe(false);
  });

  it("forgets the account at once, also when GitHub cannot be reached", async () => {
    const { github, kept, accounts } = forgetting(async () => {
      throw new Error("no way there");
    });
    github.remove("acc_1");
    await new Promise((settle) => setTimeout(settle, 10));
    expect(accounts).toEqual([]);
    expect(kept.has("account/acc_1/token")).toBe(false);
  });
});

describe("when Catervas renews a GitHub sign-in", () => {
  /** A GitHub with a sign-in that ends at `ends`, on a clock the test moves, and a relay that answers as told. */
  function withSignIn(answer: () => Response | null) {
    const kept = new Map<string, string>();
    const vault: Secrets = {
      get: (name) => kept.get(name),
      has: (name) => kept.has(name),
      set: (name, value) => void kept.set(name, value),
      removePrefix: (prefix) => {
        for (const name of [...kept.keys()]) if (name.startsWith(prefix)) kept.delete(name);
      },
    };
    const clock = { now: Date.parse("2026-11-30T10:00:00Z") };
    const ends = clock.now + 30 * 60_000;
    kept.set("account/acc_1/token", "ghu_old");
    kept.set("account/acc_1/ends", String(ends));
    kept.set("account/acc_1/refresh", "ghr_old");
    kept.set("account/acc_1/app", "relay-app");
    const calls: string[] = [];
    /** The sign-ins that GitHub was asked to end. */
    const ended: string[][] = [];
    const github = new GitHub(
      {
        clientId: "relay-app",
        webUrl: "http://github.invalid",
        apiUrl: "http://api.github.invalid",
        fetch: async (_address, init) => {
          ended.push((JSON.parse(String(init?.body)) as { credentials: string[] }).credentials);
          return new Response(null, { status: 202 });
        },
        now: () => clock.now,
        renew: async (_app, refreshToken) => {
          calls.push(refreshToken);
          return answer();
        },
      },
      { listAccounts: () => [], saveAccount: () => undefined, deleteAccount: () => undefined },
      vault,
    );
    return { github, clock, ends, calls, kept, ended };
  }
  const fromGitHub = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json", "x-catervas-relay": "provider" } });
  const fromRelay = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-catervas-relay": "relay" } });

  it("waits until ten minutes before the end", async () => {
    const { github, clock, ends, calls } = withSignIn(() =>
      fromGitHub({ access_token: "ghu_new", refresh_token: "ghr_new", expires_in: 28_800 }),
    );
    clock.now = ends - RENEW_BEFORE_MS - 60_000;
    expect(await github.token("acc_1")).toBe("ghu_old");
    expect(calls).toEqual([]);
    clock.now = ends - RENEW_BEFORE_MS + 60_000;
    expect(await github.token("acc_1")).toBe("ghu_new");
    expect(calls).toEqual(["ghr_old"]);
  });

  it("pauses after a try that changed nothing, so that a busy agent does not ask catervas.com at every push", async () => {
    const { github, clock, ends, calls, kept } = withSignIn(() => fromRelay(503, { relayError: "not set up" }));
    clock.now = ends + 60_000;
    expect(await github.token("acc_1")).toBe("ghu_old");
    expect(await github.token("acc_1")).toBe("ghu_old");
    expect(calls).toHaveLength(1);
    clock.now += RENEW_PAUSE_MS + 1000;
    await github.token("acc_1");
    expect(calls).toHaveLength(2);
    // The renewal key is kept through all of it.
    expect(kept.get("account/acc_1/refresh")).toBe("ghr_old");
  });

  it("waits as long as catervas.com asks when this copy renewed too often, for at most an hour", async () => {
    const { github, clock, ends, calls } = withSignIn(() => fromRelay(429, { relayError: "Too many", retryAfter: 7200 }));
    clock.now = ends + 60_000;
    await github.token("acc_1");
    clock.now += 59 * 60_000;
    await github.token("acc_1");
    expect(calls).toHaveLength(1);
    clock.now += 2 * 60_000;
    await github.token("acc_1");
    expect(calls).toHaveLength(2);
  });

  it("keeps nothing of a renewal that arrives after the person removed the account or signed in again", async () => {
    const renewed = () => fromGitHub({ access_token: "ghu_new", refresh_token: "ghr_new", expires_in: 28_800 });
    const removed = withSignIn(() => (removed.kept.clear(), renewed()));
    removed.clock.now = removed.ends;
    await removed.github.token("acc_1");
    expect([...removed.kept.keys()]).toEqual([]);

    const again = withSignIn(() => (again.kept.set("account/acc_1/token", "ghu_signed_in_again"), renewed()));
    again.clock.now = again.ends;
    expect(await again.github.token("acc_1")).toBe("ghu_signed_in_again");
    expect(again.kept.get("account/acc_1/token")).toBe("ghu_signed_in_again");
    for (const { ended } of [removed, again]) expect(ended).toEqual([["ghu_new", "ghr_new"]]);
  });

  it("keeps the renewal key of a new sign-in when GitHub refuses the old one", async () => {
    const again = withSignIn(() => {
      again.kept.set("account/acc_1/token", "ghu_signed_in_again");
      again.kept.set("account/acc_1/refresh", "ghr_signed_in_again");
      return fromGitHub({ error: "bad_refresh_token" });
    });
    again.clock.now = again.ends;
    expect(await again.github.token("acc_1")).toBe("ghu_signed_in_again");
    expect(again.kept.get("account/acc_1/refresh")).toBe("ghr_signed_in_again");
    expect(again.ended).toEqual([]);
  });

  it("keeps the sign-in and its key when catervas.com does not offer the app it was made with", async () => {
    const { github, clock, ends, calls, kept } = withSignIn(() => null);
    clock.now = ends + 60_000;
    expect(await github.token("acc_1")).toBe("ghu_old");
    expect(calls).toHaveLength(1);
    expect(kept.get("account/acc_1/refresh")).toBe("ghr_old");
  });
});
