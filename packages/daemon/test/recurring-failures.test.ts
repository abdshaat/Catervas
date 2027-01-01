import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, type ThreadRequest } from "@catervas/core";
import type { AgentView, GitHubAccount, GroupView, SignInAttempt } from "../src/index.js";
import { FakeGitHub } from "./fakes.js";
import { runAgentGh } from "./gh.js";
import { boot, sleep, tempHome, type Client } from "./helpers.js";

/*
 * Evals of failures that came back again and again. Each one replays what an agent did when a tool of Catervas refused
 * it for no good reason, as the agents' own records of 19 to 25 December 2026 show it, and holds the answer the agent
 * needed. The number is how often that failure came in those seven days. When a failure comes back in three threads or
 * more, add it here before its correction.
 */

let home: string;
let client: Client;
let github: FakeGitHub;
/** The agent of the workspace that the evals share, which has no required guide. */
let agent: AgentView;

const settings = () => ({
  threadContinueMs: 600_000,
  github: { clientId: "Iv23li8L4ohtrjzwxLzk", webUrl: github.origin, apiUrl: github.origin, cloneUrl: github.origin },
});
const toolOf = (who: AgentView, sessionId: string, name: string, args: unknown = {}) => client.ask(who.id, sessionId, `workspace-tool ${name} ${JSON.stringify(args)}`);
const tool = (sessionId: string, name: string, args: unknown = {}) => toolOf(agent, sessionId, name, args);
const thread = async (who = agent) => (await client.newSession(who.id)).id;
async function agentIn(workspace: string): Promise<AgentView> {
  const group = await client.call<GroupView>("POST", "/api/groups", { name: workspace });
  return client.createAgent({ groupId: group.id, approvals: "auto-all" });
}

beforeAll(async () => {
  github = new FakeGitHub();
  await github.start();
  home = tempHome();
  client = await boot(home, undefined, settings());
  agent = await agentIn("Evals");
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await github.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a required guide that the thread has read (184 refusals)", () => {
  // A workspace of its own, because its required guides hold back every change there.
  let agent: AgentView;
  const tool = (sessionId: string, name: string, args: unknown = {}) => toolOf(agent, sessionId, name, args);
  beforeAll(async () => {
    agent = await agentIn("Rules");
  });

  /** What the answer holds only when the page was made. */
  const made = (name: string) => `"name": "${name}"`;
  const rules = (name: string, rule: string) => ({ name, markdown: `Use when: every task\n\n## Rules\n\n- ${rule}` });

  it("stays read after the agent, or Catervas itself, starts again", async () => {
    const id = await thread(agent);
    await tool(id, "create_guide", rules("Paint rules", "Use blue."));
    await tool(id, "read_artifact", { artifact: "Paint rules" });
    const write = () => tool(id, "create_page", { name: "A receipt" });
    expect(await write()).toContain(made("A receipt"));

    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await write()).toContain(made("A receipt"));

    const port = Number(new URL(client.daemon.url).port);
    await client.daemon.close();
    // At the same address, which its agents hold: they live on while Catervas starts again.
    client = await boot(home, undefined, { ...settings(), port });
    expect(await write()).toContain(made("A receipt"));
  });

  it("reaches the thread as it is now when it changed while Catervas was off for the thread", async () => {
    const [reader, writer] = [await thread(agent), await thread(agent)];
    for (const id of [reader, writer]) await tool(id, "read_artifact", { artifact: "Paint rules" });
    await tool(writer, "edit_artifact", { artifact: "Paint rules", find: "- Use blue.", replace: "- Use red." });
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const told = await client.ask(agent.id, reader, "workspace");
    expect(told).toContain("Use red.");
    expect(told).not.toContain("- Use blue.");
    expect(await tool(reader, "create_page", { name: "A second receipt" })).toContain(made("A second receipt"));
  });

  it("comes again after /compact, which takes its text out of the conversation, also after a restart", async () => {
    const id = await thread(agent);
    await tool(id, "read_artifact", { artifact: "Paint rules" });
    await client.ask(agent.id, id, "/compact");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, id, "workspace")).toMatch(/<guide id="page_\w+" name="Paint rules" required="true">/);
    expect(await tool(id, "create_page", { name: "A third receipt" })).toContain(made("A third receipt"));
  });

  it("is asked for together with every other one that is unread, in one refusal", async () => {
    const [reader, writer] = [await thread(agent), await thread(agent)];
    await client.ask(agent.id, reader, "workspace");
    // Two guides that are new since the reader's first message, which held the text of the others.
    const made: string[] = [];
    for (const name of ["Brush rules", "Roller rules"]) {
      await tool(writer, "create_guide", rules(name, "Wash it."));
      made.push(/page_[a-z0-9]+/.exec(await tool(writer, "read_artifact", { artifact: name }))![0]);
    }
    const refused = await tool(reader, "create_page", { name: "A fourth receipt" });
    expect(refused).toContain("Read the required guides");
    for (const id of made) expect(refused).toContain(id);
  });
});

describe("a passage of a table that is copied without the spaces that fill its columns (29 refusals)", () => {
  const table = "Before.\n\n| Step | Who does it |\n| --- | --- |\n| 1 | The owner presses the button |\n| 10 | The agent |\n\nAfter.";
  let id: string;
  const page = async (name: string, markdown = table) => {
    id ??= await thread();
    await tool(id, "create_page", { name, markdown });
    return async () => (JSON.parse(await tool(id, "read_page", { page: name })) as { markdown: string }).markdown;
  };
  const edit = (name: string, find: string, replace: string) => tool(id, "edit_artifact", { artifact: name, find, replace });

  it("changes the row it names", async () => {
    const read = await page("Steps");
    // The columns are filled with spaces, so the row as an agent writes it is not there letter for letter.
    expect(await read()).not.toContain("| 10 | The agent |");
    expect(await edit("Steps", "| 10 | The agent |", "| 10 | The reviewer |")).toContain('"version": 2');
    const now = await read();
    expect(now).toMatch(/\| 10 +\| The reviewer +\|/);
    expect(now).toMatch(/\| 1 +\| The owner presses the button \|/);
    expect(now).toContain("Before.");
    expect(now).toContain("After.");
  });

  it("changes a whole table, whatever the length of the line under its head", async () => {
    const read = await page("Whole");
    expect(await edit("Whole", table.slice("Before.\n\n".length, -"\n\nAfter.".length), "No table.")).toContain('"version": 2');
    expect((await read()).trim()).toBe("Before.\n\nNo table.\n\nAfter.");
  });

  it("still refuses a passage that is there twice, has other words, or differs in more than spaces", async () => {
    const read = await page("Twice", "| Step | Who does it |\n| --- | --- |\n| 1 | You |\n| 1 | You |\n\nOne line.\n\nThe next one.\n\n- Item\n  - Inner item");
    const before = await read();
    expect(await edit("Twice", "| 1 | You |", "| 2 | You |")).toContain("more than once");
    expect(await edit("Twice", "| 1 | They |", "x")).toContain("That passage is not in");
    expect(await edit("Twice", "One line. The next one.", "x")).toContain("That passage is not in");
    expect(await edit("Twice", "- Item\n- Inner item", "x")).toContain("That passage is not in");
    expect(await read()).toBe(before);
  });
});

describe("gh with the repository in the address of its call (16 refusals, and more that no record counts)", () => {
  it("gets the sign-in outside a checkout for a connected repository, and for no other", async () => {
    const attempt = await client.call<SignInAttempt>("POST", "/api/github/sign-in");
    github.confirm(attempt.userCode, "gh-api");
    let account: GitHubAccount | undefined;
    for (let tries = 0; tries < 100 && !account; tries++) {
      account = (await client.call<SignInAttempt>("GET", `/api/github/sign-in/${attempt.id}`)).account ?? undefined;
      if (!account) await sleep(20);
    }
    const space = await client.call<GroupView>("POST", "/api/groups", { name: "gh work" });
    const worker = await client.createAgent({ start: true, groupId: space.id });
    await client.call("PATCH", `/api/groups/${space.id}`, { githubAccountId: account!.id });
    await client.call("PUT", `/api/groups/${space.id}/repositories`, { repositories: ["gh-api/billing"] });
    const gh = (...args: string[]) => runAgentGh(client, home, worker, agentPaths(worker.id, home).workspace, args);

    for (const address of ["repos/gh-api/billing", "/repos/gh-api/billing/pulls/12", "repos/gh-api/billing/actions/runs?per_page=5"]) {
      expect((await gh("api", address, "--jq", ".state")).output).toBe("token=gho_gh-api");
    }
    expect((await gh("api", "-X", "PATCH", "repos/gh-api/billing/pulls/12", "-F", "body=@pr.md")).output).toBe("token=gho_gh-api");
    const refused = await gh("api", "repos/gh-api/docs/pulls");
    expect(refused.output).toBe("");
    expect(refused.errors).toContain("gh-api/docs is not one of the repositories connected to this workspace");
    // An address with no repository, and the places gh fills in from a checkout, stay without a sign-in here.
    expect((await gh("api", "user")).output).toBe("");
    expect((await gh("api", "repos/{owner}/{repo}/pulls")).output).toBe("");
  });
});

describe("a request that the merge of its pull request settled first (10 refusals)", () => {
  it("takes the agent's own result, and stays settled", async () => {
    const id = await thread();
    const request = /req_[a-z0-9]+/.exec(await tool(id, "add_request", { words: "Fix the footer", code: true }))![0];
    const pull = "https://github.com/catervas/site/pull/7";
    await tool(id, "link_pull_request", { request, pull_request: pull });
    const store = (client.daemon.manager as unknown as { store: { threadRequest(a: string, r: string): ThreadRequest; updateThreadRequest(r: ThreadRequest): void } }).store;
    const open = store.threadRequest(agent.id, request);
    store.updateThreadRequest({ ...open, state: "settled", result: `Footer: ${pull} (merged)`, endedAt: 5, pullRequests: open.pullRequests.map((each) => ({ ...each, state: "merged" as const })) });

    const settle = (args: object) => tool(id, "settle_request", { request, review: "unchanged", ...args });
    expect(await settle({ result: "The footer shows the year again.", pull_requests: [pull] })).toContain("Settled the request");
    expect(store.threadRequest(agent.id, request)).toMatchObject({ state: "settled", result: "The footer shows the year again.", endedAt: 5 });
    expect(await tool(id, "read_requests")).toContain("Context review: unchanged");
    // A pull request that is not merged yet is new work, so the request does not take it in silence.
    expect(await settle({ result: "More.", pull_requests: ["https://github.com/catervas/site/pull/8"] })).toContain("settled already");
    expect(store.threadRequest(agent.id, request).result).toBe("The footer shows the year again.");
  });
});
