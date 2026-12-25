import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, type AgentView, type GroupView, type SessionView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/**
 * A thread shows every pull request that it opened (owner, 25 December 2026). A security audit opened nine and the
 * dashboard showed only the first, whose merge had settled the thread's one request.
 */

let home: string;
let client: Client;
let workspace: GroupView;
let agent: AgentView;

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0, threadContinueMs: 600_000 }));
  workspace = await client.call("POST", "/api/groups", { name: "launch" });
  agent = await client.createAgent({ name: "alice", groupId: workspace.id });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const url = (number: number, repo = "catervas/site") => `https://github.com/${repo}/pull/${number}`;
/** A command as Claude Code reports it: its text comes after the call began. */
const run = (session: string, command: string, output: string, more: object = {}) =>
  client.ask(agent.id, session, `shell-late ${JSON.stringify({ command, output, ...more })}`);
const view = async (id: string) => (await client.call<SessionView[]>("GET", `/api/agents/${agent.id}/sessions`)).find((each) => each.id === id)! as SessionView & { pullRequests?: { number: number; url: string }[] };

describe("the pull requests that a thread's commands open", () => {
  it("notices one whose command comes after the call began, as Claude Code sends it", async () => {
    const session = await client.newSession(agent.id);
    await run(session.id, "gh pr create --fill", `${url(1)}\n`);
    expect((await view(session.id)).pullRequest).toMatchObject({ number: 1 });
  });

  it("notices one that a later line of a script opens", async () => {
    const session = await client.newSession(agent.id);
    await run(session.id, "cat > /tmp/pr.md <<'E'\nWhat changed\nE\ngh pr create --base development --body-file /tmp/pr.md", `${url(2)}\n`);
    expect((await view(session.id)).pullRequest).toMatchObject({ number: 2 });
  });

  it("keeps every one of several, from one command or from many, in any repository", async () => {
    const session = await client.newSession(agent.id);
    await run(session.id, "gh pr create --fill", `remote: https://github.com/catervas/site/pull/new/x\n${url(3)}\nsome other line`);
    await run(session.id, "gh pr create -R catervas/docs --fill\ngh pr create -R catervas/relay --fill", `remote:\n${url(4, "catervas/docs")}\nremote:\n${url(5, "catervas/relay")}`);
    expect((await view(session.id)).pullRequests?.map((pull) => pull.url)).toEqual([url(3), url(4, "catervas/docs"), url(5, "catervas/relay")]);
  });
});
