import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { startDaemon, type GroupView, type SignInAttempt } from "../src/index.js";
import { FakeGitHub } from "./fakes.js";
import { Client, sleep, tempHome } from "./helpers.js";

const provider = vi.fn(async () => Response.json({ choices: [{ message: { content: '{"findings":[]}' } }] }));
const github = new FakeGitHub();
let client: Client;
let route: string;
let agentId: string;
const rule = { repository: "catervas-agent/docs", branch: "development", mode: "actions", provider: "openai", model: "gpt-5-mini" };

beforeAll(async () => {
  await github.start();
  client = new Client(await startDaemon({
    home: tempHome(), port: 0, modelHttp: provider,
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

it("proposes a hosted workflow only once and keeps it active until removal merges", async () => {
  const { github } = client.daemon.manager as unknown as { github: import("../src/github.js").GitHub };
  let merged = false;
  let proposal = 10;
  const changes: string[] = [];
  const request = vi.spyOn(github, "reviewRequest").mockImplementation(async (_account, path, method, data) => {
    const tail = path.slice(("/repos/" + rule.repository).length);
    if (tail === "") return { default_branch: "main" };
    if (tail === "/branches/development") return {};
    if (tail === "/commits/main") return { sha: "a".repeat(40) };
    if (tail === "/git/refs") return {};
    if (tail.startsWith("/contents/")) {
      if (method) changes.push(method);
      return { sha: "b".repeat(40) };
    }
    if (tail === "/pulls") {
      expect(data).toMatchObject({ base: "main" });
      return { number: proposal++, html_url: "https://github.com/catervas-agent/docs/pull/10" };
    }
    if (tail.startsWith("/pulls/")) return { state: merged ? "closed" : "open", merged };
    throw Error(tail);
  });
  try {
    const { rules } = await client.call<{ rules: {id: string; proposal: { number: number }}[] }>("POST", route, { ...rule, agentId });
    const id = rules[0]!.id;
    expect(rules[0]!.proposal.number).toBe(10);
    await expect(client.call("POST", route, { ...rule, agentId })).rejects.toMatchObject({ status: 409 });
    await expect(client.call("PUT", route, { action: "remove", id })).rejects.toMatchObject({ status: 409 });
    merged = true;
    expect(await client.call("PUT", route, { action: "remove", id })).toMatchObject({ rules: [{ id, removing: true, proposal: { number: 11 } }] });
    expect(changes).toEqual(["PUT", "DELETE"]);
    await client.call("PUT", route, { action: "retry", id });
    await vi.waitFor(async () => expect(await client.call("GET", route)).toMatchObject({ rules: [] }));
  } finally {
    request.mockRestore();
  }
});

it("requires Checks write, uses the assigned agent's key and reviews only new revisions", async () => {
  const manager = client.daemon.manager;
  const { github } = manager as unknown as { github: import("../src/github.js").GitHub };
  manager.modelCenter.addKey(agentId, { key: "sk-stand-in-for-review" });
  const pull = { number: 23, state: "open", head: { sha: "1".repeat(40) }, base: { ref: rule.branch, sha: "2".repeat(40) }, changed_files: 1 };
  let checks = "read";
  const reviews: string[] = [];
  const request = vi.spyOn(github, "reviewRequest").mockImplementation(async (_account, path, method = "GET", body: any) => {
    if (path.startsWith("/user/installations")) return { installations: [
      { account: { login: "catervas-agent" }, permissions: { checks, pull_requests: "write", contents: "read" } },
    ] };
    expect(path.startsWith("/repos/" + rule.repository + "/")).toBe(true);
    if (method !== "GET") {
      if (path.endsWith("/reviews")) reviews.push(body.commit_id);
      return { id: 23 };
    }
    if (path.includes("/branches/")) return {};
    if (path.includes("/pulls?")) return [pull];
    if (path.endsWith("/pulls/23")) return pull;
    if (path.includes("/files?")) return [{ filename: "index.ts", patch: "@@ -0,0 +1 @@\n+export const total = 1;", additions: 1, deletions: 0 }];
    if (path.includes("/reviews?")) return [];
    if (path.includes("/check-runs?")) return { check_runs: [] };
    if (path.includes("/contents/")) return {};
    throw Error(path);
  });
  try {
    const input = { ...rule, agentId, mode: "local" };
    await expect(client.call("POST", route, input)).rejects.toThrow(/Checks/);
    checks = "write";
    const saved = await client.call<{ rules: {id: string}[] }>("POST", route, input);
    expect(JSON.stringify(saved)).not.toContain("sk-stand-in");
    const id = saved.rules[0]!.id;
    await vi.waitFor(() => expect(reviews).toEqual(["1".repeat(40)]));
    await client.call("PUT", route, { id, action: "retry" });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(provider).toHaveBeenCalledWith("https://api.openai.com/v1/chat/completions",
      expect.objectContaining({ headers: expect.objectContaining({ authorization: "Bearer sk-stand-in-for-review" }) }));
    pull.head.sha = "3".repeat(40);
    await client.call("PUT", route, { id, action: "retry" });
    await vi.waitFor(() => expect(reviews).toEqual(["1".repeat(40), "3".repeat(40)]));
    expect(await client.call("PUT", route, { id, action: "remove" })).toMatchObject({ rules: [] });
  } finally {
    request.mockRestore();
  }
});
