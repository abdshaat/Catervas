import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { ModelCenterView } from "@catervas/core";
import type { GroupView } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

/**
 * A ChatGPT plan joins a Codex agent's own Model center (owner, 20 December 2026) through a sign-in of the installed
 * Codex with a device code. A stand-in plays Codex, so the tests need no account. The sign-in in the browser is in
 * plan-sign-in.test.ts.
 */
let home: string;
let client: Client;
const originalPath = process.env.PATH;

const newGroup = (name: string) => client.call<GroupView>("POST", "/api/groups", { name: `${name} ${Date.now()}` });
const center = (agentId: string) => client.call<ModelCenterView>("GET", `/api/agents/${agentId}/model-center`);

beforeAll(async () => {
  home = tempHome();
  const bin = path.join(home, "host-bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "sign-harness"),
    `#!/bin/sh\necho 'sign-harness 1.0.0'\n`,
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
      // Only Codex takes a plan, whatever a file from an earlier version says.
      modelKinds: { openai: { env: "SIGNER_KEY" }, chatgpt: { signIn: "chatgpt" } },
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

it("is not offered to another program, even where its program file names one", async () => {
  const group = await newGroup("Signer");
  const agent = await client.createAgent({ harness: { id: "signer" }, groupId: group.id, start: false });
  expect((await center(agent.id)).agent.kinds).toEqual(["openai"]);
  await expect(client.call("POST", `/api/agents/${agent.id}/model-center/chatgpt`, {})).rejects.toMatchObject({ status: 400, message: "Signer cannot use a ChatGPT plan." });
});

it('connects a stopped local Codex and keeps the device code with that agent', async () => {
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
