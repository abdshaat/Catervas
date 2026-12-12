import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, HarnessAccount } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;
/** The helper programs the daemon asked to have installed, as package@version. No test runs npm. */
const helpersInstalled: string[] = [];
const ensureHelper = async (catervasHome: string, spec: { package: string; version: string }) => {
  helpersInstalled.push(`${spec.package}@${spec.version}`);
  return path.join(catervasHome, "bridges", "stand-in", "program");
};

const ask = async (agentId: string, text: string) =>
  client.ask(agentId, (await client.newSession(agentId)).id, text);
const restart = (agentId: string) => client.call<AgentView>("POST", `/api/agents/${agentId}/restart`);

beforeAll(async () => {
  home = tempHome();
  client = await boot(home, undefined, { ensureHelper });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("signing a harness in", () => {
  it("offers the ways the harness itself reports", async () => {
    const agent = await client.createAgent();
    expect(agent.account).toEqual({
      methods: [
        { id: "account", name: "Fake account", description: "Sign in with a pretend account" },
      ],
      acceptsKey: true,
      hasKey: false,
      keyHelp: "Any text will do.",
      saved: null,
      signingIn: null,
      signedIn: null,
    });
  });

  it("signs in one agent and leaves another on the same harness signed out", async () => {
    const first = await client.createAgent();
    const second = await client.createAgent();
    expect(await ask(first.id, "whoami")).toBe("not signed in");

    await client.call("POST", `/api/agents/${first.id}/harness/sign-in`, { methodId: "account" });
    expect(await ask(first.id, "whoami")).toBe("signed in with account");
    expect(await ask(second.id, "whoami")).toBe("not signed in");
  });

  it("says so when a sign-in does not complete", async () => {
    const agent = await client.createAgent();
    await expect(
      client.call("POST", `/api/agents/${agent.id}/harness/sign-in`, { methodId: "no-such-way" }),
    ).rejects.toMatchObject({ status: 502, message: expect.stringContaining("did not complete") });
  });

  it("still knows the ways to sign in after the daemon restarts", async () => {
    const agent = await client.createAgent();
    await client.daemon.close();
    client = await boot(home, undefined, { ensureHelper });
    expect((await client.agent(agent.id)).account.methods.map((method) => method.id)).toEqual([
      "account",
    ]);
  });
});

describe("using a key for a harness", () => {
  it("gives the key to that one agent's harness, from its next start", async () => {
    const withKey = await client.createAgent();
    const without = await client.createAgent();
    const saved = await client.call<AgentView>("PUT", `/api/agents/${withKey.id}/harness/key`, {
      key: "sk-this-agent-only",
    });
    expect(saved.account.hasKey).toBe(true);
    await restart(withKey.id);

    expect(await ask(withKey.id, "env FAKE_API_KEY")).toBe("sk-this-agent-only");
    expect(await ask(without.id, "env FAKE_API_KEY")).toBe("(unset)");
  });

  it("never shows the key again, and does not keep it readable on disk", async () => {
    const agent = await client.createAgent({ start: false });
    await client.call("PUT", `/api/agents/${agent.id}/harness/key`, { key: "sk-very-private" });
    expect(JSON.stringify(await client.call("GET", "/api/agents"))).not.toContain("sk-very-private");
    expect(fs.readFileSync(path.join(home, "vault.enc")).toString("latin1")).not.toContain(
      "sk-very-private",
    );
  });

  it("can be taken away again", async () => {
    const agent = await client.createAgent({ start: false });
    await client.call("PUT", `/api/agents/${agent.id}/harness/key`, { key: "sk-temporary" });
    const removed = await client.call<AgentView>("PUT", `/api/agents/${agent.id}/harness/key`, {
      key: null,
    });
    expect(removed.account.hasKey).toBe(false);
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
  });
});

describe("an account saved once and used by several agents", () => {
  const saveAccount = (key: string, label?: string) =>
    client.call<HarnessAccount>("POST", "/api/harness-accounts", { harnessId: "fake", key, label });
  const use = (agentId: string, accountId: string | null) =>
    client.call<AgentView>("PATCH", `/api/agents/${agentId}`, { harnessAccountId: accountId });

  it("signs in every agent that chooses it, and no agent that does not", async () => {
    const account = await saveAccount("sk-shared-by-choice", "Work account");
    expect(account).toMatchObject({ harnessId: "fake", label: "Work account" });

    const first = await client.createAgent({ start: false });
    const second = await client.createAgent({ start: false });
    const apart = await client.createAgent({ start: false });
    expect((await use(first.id, account.id)).account.saved?.label).toBe("Work account");
    await use(second.id, account.id);
    for (const agent of [first, second, apart]) await client.call("POST", `/api/agents/${agent.id}/start`);

    expect(await ask(first.id, "env FAKE_API_KEY")).toBe("sk-shared-by-choice");
    expect(await ask(second.id, "env FAKE_API_KEY")).toBe("sk-shared-by-choice");
    // Using an account is a choice made for each agent.
    expect(await ask(apart.id, "env FAKE_API_KEY")).toBe("(unset)");
    expect((await client.agent(apart.id)).account.saved).toBeNull();
  });

  it("can be chosen at the moment an agent is created", async () => {
    const account = await saveAccount("sk-from-the-start");
    const agent = await client.createAgent({ harnessAccountId: account.id });
    expect(agent.account.saved?.id).toBe(account.id);
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("sk-from-the-start");
  });

  it("is named so that accounts can be told apart, without showing the key", async () => {
    const account = await saveAccount("sk-secret-value-9Z4Q");
    expect(account.label).toBe("Fake harness (for tests) account ending 9Z4Q");
    const everything = JSON.stringify([
      await client.call("GET", "/api/harness-accounts"),
      await client.call("GET", "/api/agents"),
    ]);
    expect(everything).not.toContain("sk-secret-value");
    expect(fs.readFileSync(path.join(home, "vault.enc")).toString("latin1")).not.toContain(
      "sk-secret-value",
    );
    expect(fs.readFileSync(path.join(home, "catervas.db")).toString("latin1")).not.toContain(
      "sk-secret-value",
    );
  });

  it("numbers two keys that end the same way, and shows nothing of a short key", async () => {
    const first = await saveAccount("sk-first-key-ending-SAME");
    const second = await saveAccount("sk-other-key-ending-SAME");
    expect(first.label).toBe("Fake harness (for tests) account ending SAME");
    expect(second.label).toBe("Fake harness (for tests) account ending SAME (2)");
    const short = await saveAccount("abc123");
    expect(short.label).not.toContain("abc");
    expect(short.label).not.toContain("123");
  });

  it("puts a long-lived sign-in where the harness looks for one", async () => {
    // Some harnesses take a pay-as-you-go key in one place and a long-lived sign-in in another.
    const account = await saveAccount("long-lived-sign-in");
    const agent = await client.createAgent({ harnessAccountId: account.id });
    expect(await ask(agent.id, "env FAKE_LONG_SIGN_IN")).toBe("long-lived-sign-in");
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
  });

  it("sends another kind of key to its own service, with its helper, in place of the plain one", async () => {
    // As Cato on a Claude token: its own variable, GOOSE_PROVIDER=claude-acp instead of openrouter, and Claude Code.
    const account = await saveAccount("routed-token");
    const agent = await client.createAgent({ harnessAccountId: account.id });
    expect(await ask(agent.id, "env FAKE_ROUTED_KEY")).toBe("routed-token");
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("routed");
    expect(await ask(agent.id, "env FAKE_SERVICE_HOME")).toBe(path.join(home, "agents", agent.id, "home", ".routed"));
    expect(helpersInstalled).toContain("@catervas/fake-helper@1.0.0");
    expect(await ask(agent.id, "env FAKE_HELPER")).toBe(path.join(home, "bridges", "stand-in", "program"));
    const first = (await ask(agent.id, "env PATH")).split(":")[0];
    expect(first).toBe(path.join(home, "bridges", "catervas-fake-helper-1.0.0", "node_modules", ".bin"));
  });

  it("keeps a plain key on the plain service, with no helper", async () => {
    // As an OpenRouter key on Cato: OPENROUTER_API_KEY and GOOSE_PROVIDER=openrouter, as before.
    const before = helpersInstalled.length;
    const account = await saveAccount("sk-plain-key");
    const agent = await client.createAgent({ harnessAccountId: account.id });
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("sk-plain-key");
    expect(await ask(agent.id, "env FAKE_SERVICE")).toBe("plain");
    expect(await ask(agent.id, "env FAKE_HELPER")).toBe("(unset)");
    expect(helpersInstalled.length).toBe(before);
  });

  it("gives way to a key the agent was given for itself", async () => {
    const account = await saveAccount("sk-the-shared-one");
    const agent = await client.createAgent({ start: false, harnessAccountId: account.id });
    await client.call("PUT", `/api/agents/${agent.id}/harness/key`, { key: "sk-its-own" });
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("sk-its-own");
  });

  it("is taken from every agent when it is forgotten", async () => {
    const account = await saveAccount("sk-soon-forgotten");
    const agent = await client.createAgent({ start: false, harnessAccountId: account.id });
    await client.call("DELETE", `/api/harness-accounts/${account.id}`);
    expect((await client.agent(agent.id)).account.saved).toBeNull();
    await client.call("POST", `/api/agents/${agent.id}/start`);
    expect(await ask(agent.id, "env FAKE_API_KEY")).toBe("(unset)");
    const left = await client.call<HarnessAccount[]>("GET", "/api/harness-accounts");
    expect(left.some((each) => each.id === account.id)).toBe(false);
  });

  it("goes with a duplicate, and is left out of a saved file", async () => {
    const account = await saveAccount("sk-for-the-copy");
    const agent = await client.createAgent({ start: false, harnessAccountId: account.id });
    const copy = await client.call<AgentView>("POST", `/api/agents/${agent.id}/duplicate`);
    expect(copy.account.saved?.id).toBe(account.id);
    const file = JSON.stringify(await client.call("GET", `/api/agents/${agent.id}/export`));
    expect(file).not.toContain(account.id);
    expect(file).not.toContain("sk-for-the-copy");
  });

  it("is refused for a harness it does not belong to, or one that takes no key", async () => {
    const account = await saveAccount("sk-for-fake-only");
    await expect(
      client.call("POST", "/api/agents", { harness: { id: "hermes" }, harnessAccountId: account.id }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      client.call("POST", "/api/harness-accounts", { harnessId: "hermes", key: "x" }),
    ).rejects.toMatchObject({ status: 400, message: "Hermes does not take a key." });
    await expect(saveAccount("sk-again", account.label)).rejects.toMatchObject({ status: 409 });
  });
});
