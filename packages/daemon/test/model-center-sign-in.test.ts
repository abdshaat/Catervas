import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import type { ModelCenterView } from "@catervas/core";
import type { GroupView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * A ChatGPT plan joins an agent's own Model center (owner, 20 December 2026) through a sign-in that the harness runs
 * itself, as Goose's does, on the agent when it runs, or else on another running agent of its workspace. An agent
 * never keeps a plan as a loose file, and an old one moves into its Model center when Catervas starts. A stand-in
 * harness plays Goose, so the tests need no account.
 */
let home: string;
let client: Client;
let signInPort: number;
const originalPath = process.env.PATH;

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });

const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });
const center = (agentId: string) => client.call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`);
const signer = (groupId: string) => client.createAgent({ harness: { id: "signer" }, groupId });

beforeAll(async () => {
  home = tempHome();
  signInPort = await freePort();

  const bin = path.join(home, "host-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "sign-harness"),
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "sign-harness 1.0.0"; exit 0; fi\nexec "${process.execPath}" "${fakeAgentPath}"\n`,
    { mode: 0o755 },
  );
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  fs.mkdirSync(path.join(home, "manifests"), { recursive: true });
  fs.writeFileSync(
    path.join(home, "manifests", "signer.json"),
    JSON.stringify({
      id: "signer",
      displayName: "Signer",
      binaries: ["sign-harness"],
      launch: { kind: "binary", args: [] },
      modelKinds: { chatgpt: { signIn: "chatgpt", models: [{ value: "plan-model", name: "Plan model" }] } },
      modelEnv: "SIGNER_MODEL",
      signIns: [
        {
          id: "chatgpt",
          name: "ChatGPT",
          description: "A plan the harness signs in to itself.",
          via: "harness",
          request: { method: "_fake/sign-in", params: {} },
          pageOrigin: "https://signin.example.com",
          signedInFile: "{{profile}}/.fake/signed-in.json",
          env: { SIGNER_SERVICE: "chat" },
          port: signInPort,
        },
      ],
    }),
  );
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  process.env.PATH = originalPath;
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a ChatGPT plan in the Model center", () => {
  it("is signed in on the running agent, shows only the sign-in's page, and joins that agent's Model center", async () => {
    const group = await newGroup("Plan");
    const agent = await signer(group.id);
    const pagesSeen = new Set<string>();
    const signingIn = client.call<ModelCenterView>("POST", `/api/agents/${agent.id}/model-center/chatgpt`, {});
    for (let tries = 0; tries < 200; tries++) {
      const page = (await center(agent.id)).signingIn?.page;
      if (page) {
        pagesSeen.add(page);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const view = await signingIn;
    // The page elsewhere that the harness also opened is never shown.
    expect([...pagesSeen]).toEqual(["https://signin.example.com/authorize?state=fake"]);
    expect(view.sources).toMatchObject([{ kind: "chatgpt" }]);
    expect(view.signingIn).toBeNull();
    // The sign-in file left the agent's folder: the plan is kept in its Model center, not as a loose file.
    expect(fs.existsSync(path.join(home, "agents", agent.id, "home", ".fake", "signed-in.json"))).toBe(false);
    await client.call("DELETE", `/api/agents/${agent.id}`);
  });

  it("says plainly when another program holds the port the sign-in needs", async () => {
    const group = await newGroup("Port");
    const agent = await signer(group.id);
    const holder = net.createServer();
    await new Promise<void>((resolve) => holder.listen(signInPort, "127.0.0.1", resolve));
    try {
      await expect(client.call("POST", `/api/agents/${agent.id}/model-center/chatgpt`, {})).rejects.toThrow(
        `Another program on this computer uses port ${signInPort}`,
      );
    } finally {
      holder.close();
    }
    await client.call("DELETE", `/api/agents/${agent.id}`);
  });

  it("takes in a plan an agent kept for itself before 13 December 2026, when Catervas starts", async () => {
    const group = await newGroup("Old plan");
    const agent = await client.createAgent({ harness: { id: "signer" }, groupId: group.id, start: false });
    const file = path.join(home, "agents", agent.id, "home", ".fake", "signed-in.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{}");
    await client.daemon.close();
    client = await boot(home);
    expect((await center(agent.id)).sources).toMatchObject([{ kind: "chatgpt" }]);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("is signed in for a stopped agent on another running agent of its workspace, and joins only the stopped agent's Model center", async () => {
    const group = await newGroup("Lent");
    const helper = await signer(group.id);
    const stopped = await client.createAgent({ harness: { id: "signer" }, groupId: group.id, start: false });
    const view = await client.call<ModelCenterView>("POST", `/api/agents/${stopped.id}/model-center/chatgpt`, {});
    expect(view.agent.id).toBe(stopped.id);
    expect(view.sources).toMatchObject([{ kind: "chatgpt" }]);
    expect((await center(helper.id)).sources).toEqual([]);
    await client.call("DELETE", `/api/agents/${helper.id}`);
    await client.call("DELETE", `/api/agents/${stopped.id}`);
  });

  it("asks for the agent to be started when no agent of the workspace can run the sign-in", async () => {
    const group = await newGroup("Nobody");
    const stopped = await client.createAgent({ harness: { id: "signer" }, groupId: group.id, start: false });
    await expect(client.call("POST", `/api/agents/${stopped.id}/model-center/chatgpt`, {})).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining(`Start ${stopped.name}`),
    });
  });
});

it('connects a stopped local Codex without Cato and keeps the device code with that agent', async () => {
  const group = await newGroup('Codex alone');
  const other = await newGroup('Other');
  const binary = path.join(home, 'host-bin', 'codex');
  const access = `test.${Buffer.from(JSON.stringify({exp: 2100000000})).toString('base64url')}.test`;
  const tokens = { access_token: access, refresh_token: 'renew-in-center', id_token: 'test.e30.test', account_id: 'demo' };
  fs.writeFileSync(binary, `#!/bin/sh
if [ "$1" = "--version" ]; then echo 'codex 0.177.4'; exit; fi
[ "$1 $2" = 'login --device-auth' ] || exit 1
echo 'https://auth.openai.com/codex/device' >&2
printf '\\033[94mTEST-1234\\033[0m\\n' >&2
sleep 0.5
echo '${JSON.stringify({tokens})}' > "$CODEX_HOME/auth.json"
`, {mode: 0o755});
  const agent = await client.createAgent({harness:{id:'codex'}, groupId:group.id, start:false});
  const elsewhere = await client.createAgent({harness:{id:'codex'}, groupId:other.id, start:false});
  expect((await center(agent.id)).agent.kinds).toEqual(['chatgpt']);
  const route = `/api/agents/${agent.id}/model-center/chatgpt`;
  const pending = client.call<ModelCenterView>('POST', route, {});
  await expect.poll(async () => (await center(agent.id)).signingIn).toMatchObject({page:'https://auth.openai.com/codex/device', code:'TEST-1234'});
  expect((await center(elsewhere.id)).signingIn).toBeNull();
  await expect(client.call('POST',route,{})).rejects.toThrow('already under way');
  const view = await pending;
  expect(view.signingIn).toBeNull();
  expect(view.sources[0]?.kind).toBe('chatgpt');
  expect(view.agent.sourceId).toBe(view.sources[0]?.id);
  expect(JSON.stringify(view)).not.toContain('renew-in-center');
  expect((await center(elsewhere.id)).sources).toEqual([]);
  expect(fs.readdirSync(home).filter(name => name.startsWith('codex-login-'))).toEqual([]);
});
