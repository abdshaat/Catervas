import fs from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startDaemon, type GitHubAccount, type SignInAttempt } from "../src/index.js";
import { GitHub, SHARED_GITHUB_SIGN_INS } from "../src/github.js";
import type { Secrets } from "../src/vault.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

/*
 * GitHub gives Catervas's shared app only a few sign-in codes for everyone together. A code that a person cancelled is
 * still good at GitHub, so the next sign-in shows it again instead of asking for a new one. The account that approves
 * it must go to the dialog that shows it now, and never to the one that cancelled.
 */

let github: FakeGitHub;
let accounts: GitHubAccount[];
let now: number;
let app: string;

const secrets = new Map<string, string>();
const vault: Secrets = {
  get: (name) => secrets.get(name),
  has: (name) => secrets.has(name),
  set: (name, value) => void secrets.set(name, value),
  removePrefix: () => undefined,
};
const store = {
  listAccounts: () => accounts,
  saveAccount: (account: GitHubAccount) => void accounts.push(account),
  deleteAccount: () => undefined,
};

const service = () =>
  new GitHub({ clientId: () => app, sharedApp: () => true, webUrl: github.origin, apiUrl: github.origin, now: () => now }, store, vault);

async function finished(one: GitHub, id: string): Promise<SignInAttempt> {
  for (let tries = 0; tries < 200; tries++) {
    const attempt = one.attempt(id);
    if (attempt.status !== "waiting") return attempt;
    await sleep(10);
  }
  throw new Error("The sign-in never finished.");
}

beforeEach(async () => {
  github = new FakeGitHub();
  github.codeLifetime = 900;
  await github.start();
  accounts = [];
  now = Date.now();
  app = "test-client";
});

afterEach(async () => {
  await github.stop();
});

describe("a sign-in that the person cancelled", () => {
  it("shows its code again under a new name, and uses no new code at GitHub", async () => {
    const one = service();
    const cancelled = await one.begin();
    const oldId = cancelled.id;
    const code = cancelled.userCode;
    one.release(oldId);

    const next = await one.begin();
    expect(next.userCode).toBe(code);
    expect(next.id).not.toBe(oldId);
    expect(github.codes).toBe(1);
    // The dialog that cancelled can no longer ask about it, so it can never get the account.
    expect(() => one.attempt(oldId)).toThrow("no longer in progress");

    github.confirm(code, "second-client");
    expect((await finished(one, next.id)).account?.login).toBe("second-client");
  });

  it("is never shown for another workspace, so a late approval of it reaches none", async () => {
    const one = service();
    const cancelled = await one.begin("workspace-a");
    const oldCode = cancelled.userCode;
    one.release(cancelled.id);

    const other = await one.begin("workspace-b");
    expect(other.userCode).not.toBe(oldCode);
    // The person approves A's old code, which no dialog shows.
    github.confirm(oldCode, "client-of-a");
    await sleep(100);
    expect(one.attempt(other.id).status).toBe("waiting");

    github.confirm(other.userCode, "client-of-b");
    expect((await finished(one, other.id)).account?.login).toBe("client-of-b");
  });

  it("is shown again only for the workspace, agent or settings card that cancelled it", async () => {
    const one = service();
    const workspace = await one.begin("workspace-a");
    const settings = await one.begin(null);
    const [workspaceCode, settingsCode] = [workspace.userCode, settings.userCode];
    one.release(workspace.id);
    one.release(settings.id);

    expect((await one.begin("agent-a")).userCode).not.toBeOneOf([workspaceCode, settingsCode]);
    expect((await one.begin(null)).userCode).toBe(settingsCode);
    expect((await one.begin("workspace-a")).userCode).toBe(workspaceCode);
  });

  it("is never shared by two dialogs that are open at the same time", async () => {
    const one = service();
    const first = await one.begin();
    const second = await one.begin();
    expect(second.userCode).not.toBe(first.userCode);

    one.release(first.id);
    const [third, fourth] = await Promise.all([one.begin(), one.begin()]);
    expect(new Set([second.userCode, third.userCode, fourth.userCode]).size).toBe(3);
    expect(github.codes).toBe(3);
  });

  it("is not shown again when GitHub already has an approval for it", async () => {
    const one = service();
    const cancelled = await one.begin();
    const code = cancelled.userCode;
    // The person approved on GitHub and then pressed Cancel, before Catervas heard from GitHub.
    one.release(cancelled.id);
    github.confirm(code, "first-client");

    const next = await one.begin();
    expect(next.userCode).not.toBe(code);
    await sleep(100);
    expect(one.attempt(next.id).status).toBe("waiting");
  });

  it("is not shown again when it is about to end", async () => {
    const one = service();
    const cancelled = await one.begin();
    const code = cancelled.userCode;
    one.release(cancelled.id);
    now += 14 * 60_000;
    expect((await one.begin()).userCode).not.toBe(code);
  });

  it("is not shown again after the person changes to an app of their own", async () => {
    const one = service();
    const cancelled = await one.begin();
    const code = cancelled.userCode;
    one.release(cancelled.id);
    app = "own-client";
    expect((await one.begin()).userCode).not.toBe(code);
  });
});

describe("the limit of codes with Catervas's app", () => {
  it("is 10 in an hour and 20 in a day, and says when the next can start without naming a time zone", async () => {
    expect(SHARED_GITHUB_SIGN_INS).toEqual({ perHour: 10, perDay: 20 });
    const one = service();
    const first = now;
    let last!: SignInAttempt;
    for (let i = 0; i < 10; i++) last = await one.begin();
    const refusal = await one.begin().catch((error: unknown) => error as Error & { retryAt?: number });
    expect(refusal).toMatchObject({ status: 429, retryAt: first + 60 * 60_000 });
    expect((refusal as Error).message).toContain("10 GitHub sign-ins");
    expect((refusal as Error).message).not.toContain("UTC");

    // A cancelled code can still be shown when no new one is allowed.
    const code = last.userCode;
    one.release(last.id);
    expect((await one.begin()).userCode).toBe(code);
  });
});

describe("the dashboard's cancel", () => {
  let home: string;
  let client: Client;
  let standIn: FakeGitHub;

  beforeAll(async () => {
    standIn = new FakeGitHub();
    standIn.codeLifetime = 900;
    await standIn.start();
    home = tempHome();
    client = new Client(
      await startDaemon({ home, port: 0, github: { clientId: "test-client", webUrl: standIn.origin, apiUrl: standIn.origin } }),
    );
  });

  afterAll(async () => {
    await client.daemon.close();
    await standIn.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("gives the code back, so that the next sign-in shows it", async () => {
    const cancelled = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
    await client.call("DELETE", `/api/github/sign-in/${cancelled.id}`);
    const next = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
    expect(next.userCode).toBe(cancelled.userCode);
    expect(standIn.codes).toBe(1);
    await expect(client.call("GET", `/api/github/sign-in/${cancelled.id}`)).rejects.toThrow("no longer in progress");
  });

  it("gives the code back only to the target that the sign-in was begun for", async () => {
    const begin = (target: string) => client.call<SignInAttempt>("POST", "/api/github/sign-in", { target });
    const cancelled = await begin("workspace-a");
    await client.call("DELETE", `/api/github/sign-in/${cancelled.id}`);
    expect((await begin("workspace-b")).userCode).not.toBe(cancelled.userCode);
    expect((await begin("workspace-a")).userCode).toBe(cancelled.userCode);
  });
});
