import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { startDaemon, type GroupView, type SignInAttempt } from "../src/index.js";
import type { Store } from "../src/store.js";
import { FakeGitHub } from "./fakes.js";
import { Client, tempHome } from "./helpers.js";

const github = new FakeGitHub();
const home = tempHome();

// Thread tracking still reads all pull requests. Only the retired reviewer selects a base branch.
const reviewRequests = () => github.repositoryCalls.filter(request =>
  !request.startsWith("GET ") || request.includes("/actions/workflows/") ||
  (request.includes("/pulls?") && request.includes("base=")));

const repository = "catervas-agent/docs";
const second = "catervas-agent/billing";
let client: Client;
let workspace: string;
let route: string;
let key: string;
let saved: string;
let input: Record<string, string>;
const store = () => (client.daemon.manager as unknown as { store: Store }).store;

async function open() {
  return new Client(await startDaemon({
    home, port: 0,
    github: {
      clientId: "test-client", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin,
    },
  }));
}

beforeAll(async () => {
  await github.start();
  client = await open();
  const attempt = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
  github.confirm(attempt.userCode, "catervas-agent");
  const account = await vi.waitFor(async () => {
    const signIn = await client.call<SignInAttempt>("GET", "/api/github/sign-in/" + attempt.id);
    if (!signIn.account) throw Error("Waiting for GitHub sign-in");
    return signIn.account;
  }, { timeout: 5000 });
  const group = await client.call<GroupView>("POST", "/api/groups", { name: "Reviews" });
  workspace = "/api/groups/" + group.id;
  await client.call("PATCH", workspace, { githubAccountId: account.id });
  await client.call("PUT", workspace + "/repositories", { repositories: [repository, second] });
  const agent = await client.createAgent({ groupId: group.id, name: "Reviewer", start: false });
  route = workspace + "/code-review";
  key = "code-review/" + group.id;
  input = { repository, branch: "development", agentId: agent.id, provider: "openai", model: "gpt-5-mini" };

  // An installation from before retirement had a local rule and a workflow on another repository.
  const rule = { ...input, accountId: account.id, agent: agent.name, instructions: "", status: "Ready", reviewed: {} };
  saved = JSON.stringify([
    { ...rule, id: "review_1", mode: "local" },
    { ...rule, id: "review_2", mode: "actions", repository: second, branch: "dev/billing" },
  ]);
  store().setHostSetting(key, saved);
  await client.daemon.close();
  github.repositoryCalls.length = 0;
  client = await open();
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
});

it("keeps the connected repositories but leaves both kinds of saved review rule idle after an update", async () => {
  const repos = await client.call("GET", workspace + "/repositories");
  expect(repos).toMatchObject({ connected: [repository, second] });
  await vi.waitFor(() => {
    for (const repo of [repository, second]) {
      expect(github.repositoryCalls).toContainEqual(expect.stringContaining("/repos/" + repo + "/pulls?state=all"));
    }
  }, { timeout: 5000 });
  expect(reviewRequests()).toEqual([]);
  expect(store().hostSetting(key)).toBe(saved);
});

it("tells old dashboards that the reviewer retired without a retry, a workflow proposal or a deletion", async () => {
  for (const [method, body] of [
    ["GET", undefined],
    ["POST", { ...input, branch: "release", mode: "local" }],
    ["POST", { ...input, branch: "release", mode: "actions" }],
    ["PUT", { id: "review_1", action: "retry" }],
    ["PUT", { id: "review_2", action: "remove" }],
  ] as const) {
    await expect(client.call(method, route, body)).rejects.toMatchObject({ status: 410, message: expect.stringMatching(/Catervas Code review/) });
  }
  expect(reviewRequests()).toEqual([]);
  expect(store().hostSetting(key)).toBe(saved);
});
