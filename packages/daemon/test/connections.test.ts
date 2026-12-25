import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { DockerRuntime } from "@catervas/runtimes";
import type { AgentView, LibraryConnector } from "../src/index.js";
import { Vault } from "../src/vault.js";
import { Client, boot, givenToRunner, tempHome } from "./helpers.js";

/**
 * These tests check the owner's rule that no two agents ever share a sign-in to
 * Notion, GitHub, Vercel or any other service. Each one starts agents and looks
 * from the inside at what they can reach.
 */

const hasDocker = await DockerRuntime.available();
// The automatic run on GitHub sets CATERVAS_REQUIRE_DOCKER, so that these tests
// cannot be left out there without a word: they are the proof that agents in
// containers are kept apart, which runs on every change.
if (!hasDocker && process.env.CATERVAS_REQUIRE_DOCKER) {
  throw new Error("Docker is required for this run (CATERVAS_REQUIRE_DOCKER is set), but it cannot be reached, so the container tests would be left out.");
}

/** Logins and keys that the person running Catervas may well have in their own environment. */
const HOST_LOGINS = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GITLAB_TOKEN",
  "VERCEL_TOKEN",
  "NPM_TOKEN",
  "NODE_AUTH_TOKEN",
  "NPM_CONFIG_USERCONFIG",
  "NETLIFY_AUTH_TOKEN",
  "SUPABASE_ACCESS_TOKEN",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_PROFILE",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "CLOUDSDK_AUTH_ACCESS_TOKEN",
  "CLOUDSDK_CONFIG",
  "KUBECONFIG",
  "DOCKER_CONFIG",
  "DOCKER_HOST",
  "SSH_AUTH_SOCK",
  "DBUS_SESSION_BUS_ADDRESS",
  "GPG_AGENT_INFO",
  "GIT_ASKPASS",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_COUNT",
  "GIT_SSH_COMMAND",
  "NOTION_TOKEN",
  "LINEAR_API_KEY",
  "SENTRY_AUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
];

let home: string;
let scratch: string;
let client: Client;
const savedEnv: Record<string, string | undefined> = {};

const start = (id: string) => client.call<AgentView>("POST", `/api/agents/${id}/start`);

async function ask(agentId: string, text: string): Promise<string> {
  return client.ask(agentId, (await client.newSession(agentId)).id, text);
}

/** A command line run inside the agent, the way a harness's shell tool would run it. */
const shell = (agentId: string, command: string) => ask(agentId, `sh ${command}`);

const homeOf = (agentId: string) => agentPaths(agentId, home).home;

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-connections-"));
  home = tempHome();
  client = await boot(home);
}, 120_000);

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe("an agent running on this machine", () => {
  beforeAll(() => {
    // A stand-in for the ssh program, which is not installed everywhere. It says
    // what it was called with, so that the test can see which files it was told to use.
    const bin = path.join(scratch, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "ssh"), '#!/bin/sh\necho "FAKE-SSH $@" >&2\nexit 1\n', { mode: 0o755 });
    // The person running Catervas has logins of their own in their environment. They are
    // set only for these tests, since they would also break the container tests.
    for (const name of [...HOST_LOGINS, "PATH"]) savedEnv[name] = process.env[name];
    for (const name of HOST_LOGINS) process.env[name] = `host-login-${name}`;
    process.env.PATH = `${bin}:${process.env.PATH}`;
  });

  afterAll(() => {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("is not given any login or key from the environment of the person running Catervas", async () => {
    const agent = await client.createAgent();
    for (const name of HOST_LOGINS.filter((name) => !name.startsWith("GIT_"))) {
      expect(await ask(agent.id, `env ${name}`), name).toBe("(unset)");
    }
    expect(await shell(agent.id, "env")).not.toContain("host-login-");
  });

  it("keeps the files of every command-line tool inside its own home", async () => {
    const agent = await client.createAgent();
    const own = homeOf(agent.id);
    expect(await ask(agent.id, "env HOME")).toBe(own);
    expect(await ask(agent.id, "env XDG_CONFIG_HOME")).toBe(path.join(own, ".config"));
    expect(await ask(agent.id, "env XDG_DATA_HOME")).toBe(path.join(own, ".local", "share"));
    expect(await ask(agent.id, "env XDG_CACHE_HOME")).toBe(path.join(own, ".cache"));
    expect(await ask(agent.id, "env XDG_STATE_HOME")).toBe(path.join(own, ".local", "state"));
  });

  describe("and git", () => {
    it("reads no settings from outside its own home, and so uses no helper that is not its own", async () => {
      const agent = await client.createAgent();
      expect(await ask(agent.id, "env GIT_CONFIG_NOSYSTEM")).toBe("1");
      const origins = (await shell(agent.id, "git config --show-origin --list")).split("\n");
      for (const line of origins) {
        const origin = line.split("\t")[0]!;
        expect(origin === "(no output)" || origin.startsWith(`file:${homeOf(agent.id)}`), line).toBe(true);
      }
    });

    it("resets the credential helper at the top of its own settings, even with no GitHub account", async () => {
      const agent = await client.createAgent();
      const text = fs.readFileSync(path.join(homeOf(agent.id), ".gitconfig"), "utf8");
      const lines = text.split("\n");
      expect(lines[0]).toMatch(/^# Written by Catervas/);
      expect(lines.slice(1, 3)).toEqual(["[credential]", "\thelper ="]);
    });

    it("does not use a helper set in an earlier place, such as one the person has on their own machine", async () => {
      const agent = await client.createAgent();
      // A helper in the first place git looks, which the reset in the agent's own file must clear.
      const earlier = path.join(homeOf(agent.id), ".config", "git");
      fs.mkdirSync(earlier, { recursive: true });
      fs.writeFileSync(
        path.join(earlier, "config"),
        '[credential]\n\thelper = "!f() { echo username=owner; echo password=owners-own-token; }; f"\n',
      );
      const answer = await ask(agent.id, "git-credential https://github.com");
      expect(answer).not.toContain("owners-own-token");
    });
  });

  describe("and ssh", () => {
    const own = (id: string) => path.join(homeOf(id), ".ssh");

    it("is made to use only the keys, settings and known hosts inside its own home", async () => {
      const agent = await client.createAgent();
      const seen = await shell(agent.id, "ssh github.com");
      expect(seen).toBe(
        [
          "FAKE-SSH",
          `-F ${own(agent.id)}/config`,
          "-o IdentitiesOnly=yes",
          "-o IdentityAgent=none",
          `-o IdentityFile=${own(agent.id)}/id_ed25519`,
          `-o UserKnownHostsFile=${own(agent.id)}/known_hosts`,
          "github.com",
        ].join(" "),
      );
    });

    it("does the same when git starts ssh to reach a repository", async () => {
      const agent = await client.createAgent();
      const seen = await shell(agent.id, "git ls-remote git@github.com:example/repo.git");
      expect(seen).toContain(`-F ${own(agent.id)}/config`);
      expect(seen).toContain(`-o IdentityFile=${own(agent.id)}/id_ed25519`);
      expect(seen).toContain(`-o UserKnownHostsFile=${own(agent.id)}/known_hosts`);
      expect(seen).not.toContain(os.homedir());
    });

    it("gives two agents two different places for their keys", async () => {
      const [first, second] = [await client.createAgent(), await client.createAgent()];
      expect(await shell(first.id, "ssh a")).toContain(own(first.id));
      expect(await shell(second.id, "ssh a")).toContain(own(second.id));
      expect(await shell(second.id, "ssh a")).not.toContain(own(first.id));
    });

    it("has a settings file that names its own key, so that no key outside its home is tried", async () => {
      const agent = await client.createAgent();
      const text = fs.readFileSync(path.join(own(agent.id), "config"), "utf8");
      expect(text).toContain(`IdentityFile ${own(agent.id)}/id_ed25519`);
      expect(text).toContain("IdentitiesOnly yes");
      expect(text).toContain("IdentityAgent none");
      expect(text).not.toContain("~");
      expect(fs.statSync(own(agent.id)).mode & 0o077).toBe(0);
    });

    it("says so plainly when there is no ssh program on the machine", async () => {
      const agent = await client.createAgent();
      const wrapper = path.join(homeOf(agent.id), ".catervas", "bin", "ssh");
      const output = await shell(agent.id, `PATH=${path.dirname(wrapper)} ${wrapper} github.com`);
      expect(output).toContain("not installed");
    });
  });
});

describe("connectors on two agents", () => {
  let database: LibraryConnector;

  beforeAll(async () => {
    database = await client.call("POST", "/api/connectors", {
      kind: "stdio",
      name: "database",
      command: "db-mcp",
      secrets: ["DB_PASSWORD"],
    });
  });

  it("keep each agent's keys to that agent: a program started for one never sees the other's", async () => {
    const first = await client.createAgent({ start: false });
    const second = await client.createAgent({ start: false });
    for (const [agent, password] of [
      [first, "first-agent-password"],
      [second, "second-agent-password"],
    ] as const) {
      await client.call("POST", `/api/agents/${agent.id}/connectors`, {
        connectorId: database.id,
        secrets: { DB_PASSWORD: password },
      });
      await start(agent.id);
    }

    const given = (id: string) => JSON.stringify(givenToRunner(client, id));
    expect(given(first.id)).toContain("first-agent-password");
    expect(given(first.id)).not.toContain("second-agent-password");
    expect(given(second.id)).toContain("second-agent-password");
    expect(given(second.id)).not.toContain("first-agent-password");
    // The agent program itself is told of neither: the runner starts the connector's program.
    for (const agent of [first, second]) expect(await ask(agent.id, "connectors")).not.toContain("agent-password");

    // Neither key is in the agent's own environment, where every program it starts would find it.
    for (const agent of [first, second]) {
      const environment = await shell(agent.id, "env");
      expect(environment).not.toContain("first-agent-password");
      expect(environment).not.toContain("second-agent-password");
    }
    // The vault holds the keys under each agent's own name, and nowhere else.
    const vault = new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    expect(vault.get(`agent/${first.id}/connector/database/secret/DB_PASSWORD`)).toBe("first-agent-password");
    expect(vault.get(`agent/${second.id}/connector/database/secret/DB_PASSWORD`)).toBe("second-agent-password");
  });

  it("are taken from the vault only for the agent that is deleted", async () => {
    const stays = await client.createAgent({ start: false });
    const goes = await client.createAgent({ start: false });
    for (const agent of [stays, goes]) {
      await client.call("POST", `/api/agents/${agent.id}/connectors`, {
        connectorId: database.id,
        secrets: { DB_PASSWORD: `password-of-${agent.id}` },
      });
    }
    await client.call("DELETE", `/api/agents/${goes.id}`);
    const vault = new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    expect(vault.has(`agent/${goes.id}/connector/database/secret/DB_PASSWORD`)).toBe(false);
    expect(vault.get(`agent/${stays.id}/connector/database/secret/DB_PASSWORD`)).toBe(`password-of-${stays.id}`);
  });
});

describe.skipIf(!hasDocker)("an agent in a container", () => {
  it("cannot reach the vault, another agent's secret or another agent's home", async () => {
    const first = await client.createAgent({ runtime: { type: "docker" } });
    const second = await client.createAgent({ runtime: { type: "docker" } });
    const vault = new Vault(path.join(home, "vault.enc"), path.join(home, "vault.key"));
    const firstSecret = vault.get(`agent/${first.id}/proxy-secret`)!;
    const secondSecret = vault.get(`agent/${second.id}/proxy-secret`)!;
    expect(firstSecret).toBeTruthy();

    // The agent does have its own secret, so the search below is able to find one.
    expect(await ask(first.id, "env CATERVAS_AGENT_SECRET")).toBe(firstSecret);
    const searchFor = (secret: string) =>
      shell(second.id, `cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n' | grep -c ${secret} || true`);
    expect(Number(await searchFor(secondSecret))).toBeGreaterThan(0);
    expect(Number(await searchFor(firstSecret))).toBe(0);

    for (const file of ["vault.enc", "vault.key"]) {
      expect(await ask(second.id, `exists ${path.join(home, file)}`)).toBe("no");
    }
    expect(await ask(second.id, `exists ${home}`)).toBe("no");
    expect(await ask(second.id, `exists ${agentPaths(first.id, home).root}`)).toBe("no");
    expect(await ask(second.id, "env HOME")).toBe("/home/agent");
  }, 600_000);
});
