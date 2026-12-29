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
      agentId = (await client.createAgent({ groupId: group.id, name: "Reviewer", approvals: "auto-all" })).id;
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
    if (tail === "/branches/development") return { name: "development" };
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
  const pull = { number: 23, title: "Review totals", body: "", state: "open", head: { sha: "1".repeat(40) }, base: { ref: rule.branch, sha: "2".repeat(40) }, changed_files: 1 };
  let checks = "read";
  const reviews: string[] = [];
  const request = vi.spyOn(github, "reviewRequest").mockImplementation(async (_account, path, method = "GET", body: any) => {
    if (path.startsWith("/user/installations")) return { installations: [
      { account: { login: "another-owner" }, permissions: { checks: "write", pull_requests: "write", contents: "write" } },
      { account: { login: "catervas-agent" }, permissions: { checks, pull_requests: "write", contents: "read" } },
    ] };
    expect(path.startsWith("/repos/" + rule.repository + "/")).toBe(true);
    if (method !== "GET") {
      if (path.endsWith("/reviews")) reviews.push(body.commit_id);
      return { id: 23 };
    }
    if (path.includes("/branches?")) return [{ name: rule.branch }];
    if (path.includes("/branches/")) return { name: rule.branch };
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
    const tool = await reviewTools(agentId);
    const choice = { repository: rule.repository };
    expect((await tool("list_code_reviews", choice)).localGitHubAccess).toMatchObject({
      granted: false, problem: expect.stringMatching(/catervas-agent.*Checks/),
    });
    await expect(client.call("POST", route, input)).rejects.toThrow(/catervas-agent.*Checks/);
    expect(reviews).toEqual([]);
    checks = "write";
    expect((await tool("list_code_reviews", choice)).localGitHubAccess).toEqual({ granted: true });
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
    pull.body = "Keep the original rounding rule.";
    await client.call("PUT", route, { id, action: "retry" });
    await vi.waitFor(() => expect(reviews).toEqual(["1".repeat(40), "3".repeat(40), "3".repeat(40)]));
    await client.call("PUT", route, { id, action: "retry" });
    expect(provider).toHaveBeenCalledTimes(3);
    expect(await client.call("PUT", route, { id, action: "remove" })).toMatchObject({ rules: [] });
  } finally {
    request.mockRestore();
  }
});

async function reviewTools(agentId: string) {
  const connector = (await client.connectors(agentId)).find(c => c.name === "catervas-workspace")!;
  return async (name: string, args: object = {}) => {
    const response = await fetch(connector.url, {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json",
        authorization: connector.headers.find(h => h.name === "Authorization")!.value },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await response.json() as any;
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
}

it("lets an agent select separate development branches and keeps identical pull numbers and commits apart", async () => {
  const second = "catervas-agent/billing";
  const group = route.slice(0, route.lastIndexOf("/"));
  await client.call("PUT", group + "/repositories", { repositories: [rule.repository, second] });
  const tool = await reviewTools(agentId);
  const manager = client.daemon.manager;
  const { github } = manager as unknown as { github: import("../src/github.js").GitHub };
  if (!manager.modelCenter.read(agentId).sources.length) manager.modelCenter.addKey(agentId, { key: "sk-stand-in-for-review" });
  const writes: string[] = [];
  const request = vi.spyOn(github, "reviewRequest").mockImplementation(async (_account, path, method = "GET") => {
    if (path.startsWith("/user/installations")) return { installations: [
      { account: { login: "catervas-agent" }, permissions: { checks: "write", pull_requests: "write", contents: "read" } },
    ] };
    const repo = path.startsWith("/repos/" + second + "/") ? second : rule.repository;
    const target = repo === second ? "dev/billing" : "development";
    const pull = { number: 7, state: "open", head: { sha: "a".repeat(40) }, base: { ref: target, sha: "b".repeat(40) }, changed_files: 1 };
    if (method !== "GET") {
      if (path.endsWith("/reviews")) writes.push(path);
      return { id: 33 };
    }
    if (path.endsWith("/branches/" + encodeURIComponent(target))) return { name: target };
    if (path.endsWith("/branches?per_page=100&page=1")) return [{ name: "main" }, { name: target }];
    if (path.includes("/pulls?")) {
      if (!path.includes("base=" + encodeURIComponent(target))) throw Error("Wrong target");
      return [pull, { ...pull, number: 8, base: { ref: "main" } }];
    }
    if (path.endsWith("/pulls/7")) return pull;
    if (path.includes("/files?")) return [{ filename: "index.ts", patch: "@@ -0,0 +1 @@\n+export const total = 1;", additions: 1, deletions: 0 }];
    if (path.includes("/reviews?")) return [];
    if (path.includes("/check-runs?")) return { check_runs: [] };
    if (path.includes("/contents/")) return {};
    throw Error(path);
  });
  try {
    const initial = await tool("list_code_reviews");
    expect(initial.repositories.sort()).toEqual([second, rule.repository]);
    expect(initial.agents).toContainEqual({ id: agentId, name: "Reviewer" });
    expect(await tool("list_code_reviews", { repository: second })).toMatchObject({ branches: ["main", "dev/billing"] });
    expect(await tool("list_code_reviews", { repository: rule.repository })).toMatchObject({ branches: ["main", "development"] });
    await expect(tool("list_code_reviews", { repository: "someone/unconnected" })).rejects.toThrow(/connected/);
    await expect(tool("list_code_reviews", { repository: second, page: -1 })).rejects.toThrow(/page/);
    const input = { ...rule, mode: "local", agentId };
    await expect(tool("save_code_review", { ...input, repository: "someone/unconnected" })).rejects.toThrow(/connected/);
    await expect(tool("save_code_review", { ...input, agentId: "foreign-agent" })).rejects.toThrow(/workspace/);
    await Promise.all([
      tool("save_code_review", { ...input, mode: undefined, instructions: "Docs only." }),
      tool("save_code_review", { ...input, repository: second, branch: "dev/billing" }),
    ]);
    await vi.waitFor(() => expect(writes.sort()).toEqual([
      "/repos/catervas-agent/billing/pulls/7/reviews", "/repos/catervas-agent/docs/pulls/7/reviews",
    ]));
    const { rules } = await tool("list_code_reviews");
    expect(rules).toHaveLength(2);
    const first = rules.find((r: any) => r.repository === rule.repository);
    expect(first.mode).toBe("local");
    expect(JSON.stringify(rules)).not.toContain("Docs only.");
    expect(JSON.stringify(rules)).not.toContain("sk-stand-in");
    expect(await client.call("PUT", route, { id: first.id, action: "remove" })).toMatchObject({
      rules: [{ repository: second, branch: "dev/billing" }],
    });
    await client.call("PUT", route, { id: rules.find((r: any) => r.repository === second).id, action: "remove" });
  } finally {
    request.mockRestore();
  }
});

it("does not contact GitHub for a rule when the person declines an agent's request", async () => {
  const groupId = route.split("/")[3]!;
  const caller = await client.createAgent({ groupId, name: "Helper", approvals: "ask" });
  const tool = await reviewTools(caller.id);
  const { github } = client.daemon.manager as unknown as { github: import("../src/github.js").GitHub };
  const request = vi.spyOn(github, "reviewRequest").mockRejectedValue(new Error("Unexpected request"));
  try {
    const saving = expect(tool("save_code_review", { ...rule, agentId, instructions: "Check totals." })).rejects.toThrow(/did not approve/);
    await vi.waitFor(async () => expect((await client.agent(caller.id)).pendingPermissions).toHaveLength(1));
    const [permission] = (await client.agent(caller.id)).pendingPermissions;
    expect(permission!.tool).toContain(rule.repository);
    expect(permission!.tool).toContain(rule.branch);
    expect(permission!.tool).toContain("Check totals.");
    await client.call("POST", "/api/agents/" + caller.id + "/permissions/" + permission!.id, { optionId: "reject" });
    await saving;
    expect(request).not.toHaveBeenCalled();
    expect((await tool("list_code_reviews")).rules).toEqual([]);
  } finally {
    request.mockRestore();
  }
});

it("allows independent rules to start together but refuses two changes to the same target", async () => {
  const manager = client.daemon.manager;
  const group = route.split("/")[3]!;
  const { github } = manager as unknown as { github: import("../src/github.js").GitHub };
  const request = vi.spyOn(github, "reviewRequest").mockImplementation(async (_account, path) => {
    if (path.endsWith("/branches/development") || path.endsWith("/branches/release")) return { name: path.split("/").pop() };
    if (path.endsWith("/docs")) return { default_branch: "main" };
    if (path.endsWith("/commits/main")) return { sha: "a".repeat(40) };
    if (path.endsWith("/pulls")) return { number: 20, html_url: "https://github.com/catervas-agent/docs/pull/20" };
    return {};
  });
  try {
    const input = { ...rule, mode: "actions" as const, provider: "openai" as const, instructions: "", agentId };
    await expect(manager.codeReview.add(group, { ...input, branch: "wrong-branch" })).rejects.toThrow(/exact target branch/);
    const results = await Promise.allSettled([input, { ...input, branch: "release" }, input].map(value =>
      manager.codeReview.add(group, value)));
    expect(results.map(r => r.status)).toEqual(["fulfilled", "fulfilled", "rejected"]);
    const { rules } = manager.codeReview.settings(group);
    expect(rules.map(row => row.branch).sort()).toEqual(["development", "release"]);
    for (const { id } of rules) await manager.codeReview.change(group, id, "remove");
  } finally {
    request.mockRestore();
  }
});

it("lets an agent propose a workflow in the chosen repository when two targets share the same name", async () => {
  const tool = await reviewTools(agentId);
  const repos = [rule.repository, "catervas-agent/billing"];
  const group = route.slice(0, route.lastIndexOf("/"));
  await client.call("PUT", group + "/repositories", { repositories: repos });
  const { github } = client.daemon.manager as unknown as { github: import("../src/github.js").GitHub };
  const proposals: string[] = [];
  const request = vi.spyOn(github, "reviewRequest").mockImplementation(async (_account, path, method, data: any) => {
    const repo = repos.find(r => path === "/repos/" + r || path.startsWith("/repos/" + r + "/"))!;
    const base = repo === rule.repository ? "main" : "stable";
    if (path === "/repos/" + repo) return { default_branch: base };
    if (path.endsWith("/branches/development")) return { name: "development" };
    if (path.endsWith("/commits/" + base)) return { sha: "a".repeat(40) };
    if (path.endsWith("/git/refs")) return {};
    if (path.includes("/contents/") && method === "PUT") {
      const text = Buffer.from(data.content, "base64").toString();
      expect(text).toContain("github.repository == '" + repo + "' && github.event.pull_request.base.ref == 'development'");
      return {};
    }
    if (path.endsWith("/pulls")) {
      expect(data.base).toBe(base);
      proposals.push(repo);
      return { number: 10, html_url: "https://github.com/" + repo + "/pull/10" };
    }
    throw Error("Unexpected request " + path);
  });
  try {
    for (const repository of repos) await tool("save_code_review", { ...rule, agentId, repository });
    expect(proposals).toEqual(repos);
    const { rules } = await tool("list_code_reviews");
    expect(rules).toHaveLength(2);
    for (const row of rules) expect(row.proposal.url).toBe("https://github.com/" + row.repository + "/pull/10");
  } finally {
    request.mockRestore();
  }
});
