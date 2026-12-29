import { afterAll, beforeAll, expect, it } from "vitest";
import { startDaemon, type GroupView, type SignInAttempt } from "../src/index.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

const github = new FakeGitHub();
let client: Client;
let route: string;
let agentId: string;
const rule = { repository: "catervas-agent/docs", branch: "development", mode: "actions", provider: "openai", model: "gpt-5-mini" };

beforeAll(async () => {
  await github.start();
  client = new Client(await startDaemon({
    home: tempHome(), port: 0,
    github: { clientId: "test-client", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin },
  }));
  const attempt = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
  github.confirm(attempt.userCode, "catervas-agent");
  const group = await client.call<GroupView>("POST", "/api/groups", { name: "Reviews" });
  route = "/api/groups/" + group.id + "/code-review";
  for (let i = 0; i < 100; i++) {
    const signIn = await client.call<SignInAttempt>("GET", "/api/github/sign-in/" + attempt.id);
    if (signIn.status === "done") {
      await client.call("PATCH", "/api/groups/" + group.id, { githubAccountId: signIn.account!.id });
      await client.call("PUT", "/api/groups/" + group.id + "/repositories", { repositories: [rule.repository] });
      agentId = (await client.createAgent({ groupId: group.id, name: "Reviewer", start: false })).id;
      return;
    }
    await sleep(30);
  }
  throw new Error("GitHub sign-in timed out.");
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
});

it("starts without rules and lists only connected repositories", async () => {
  expect(await client.call("GET", route)).toMatchObject({ rules: [], repositories: [rule.repository] });
});

it("refuses another workspace's agent and an unconnected repository", async () => {
  const other = await client.call<GroupView>("POST", "/api/groups", { name: "Other" });
  const stranger = await client.createAgent({ groupId: other.id, name: "Other reviewer", start: false });
  for (const input of [{ ...rule, agentId: stranger.id }, { ...rule, agentId, repository: "catervas/other" }]) {
    await expect(client.call("POST", route, input)).rejects.toMatchObject({ status: 400 });
  }
});

it("does not enable local review without a model key and GitHub access", async () => {
  await expect(client.call("POST", route, { ...rule, agentId, mode: "local" })).rejects.toMatchObject({ status: 409 });
  expect(await client.call("GET", route)).toMatchObject({ rules: [] });
});
