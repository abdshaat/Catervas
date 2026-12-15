import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REPAIR_LIMIT, cardBranch } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { Store } from "../../daemon/src/store.js";
import type { ProxyProps } from "../src/proxy.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

/*
 * The fixed steps around Cato's work on a card in the cloud (card kcard_d059620fee), the same as on the installed
 * version (daemon test/context-fixed-steps.test.ts). The steps run their commands in the agent's container through the
 * box program's /run. Here the stand-in box answers those commands as a container holding the card's worktree would:
 * the worktree is found, verify passes or fails, gh lists no pull request and opens one. The finished check 6 runs
 * through the Worker and the proxy, with the conversation's header.
 */

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function until<T>(check: () => Promise<T> | T, ms = 15_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function tool(agentId: string, groupId: string, conversation: string, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; refused: boolean }> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "x-catervas-conversation": conversation },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = (await answer.json()) as any;
  return { text: body.result?.content?.[0]?.text ?? body.error?.message ?? "", refused: body.result?.isError === true || body.error !== undefined };
}

const inWorkspace = <T>(groupId: string, work: (store: Store) => T): Promise<T> =>
  runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance: unknown) => work((instance as { workspace: { store: Store } }).workspace.store));

let made = 0;
async function workspace(): Promise<{ groupId: string; agentId: string }> {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Steps ${++made}` })).body.id as string;
  const agentId = (await call("ada", "POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId })).body.id as string;
  const list = (await call("ada", "GET", `/api/workspaces/${groupId}/context`)).body as { files: { id: string; kind: string }[] };
  const project = list.files.find((file) => file.kind === "project")!;
  expect((await call("ada", "PUT", `/api/workspaces/${groupId}/context/files/${project.id}`, { text: "# Shop\n\nThe base branch is `main`.\n\nVerify command: `pnpm test`\n" })).status).toBe(200);
  return { groupId, agentId };
}

/** A container that holds the card's worktree with one commit, whose verify passes or fails. */
function container(cardId: string, verify: "passes" | "fails"): void {
  const head = "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b";
  StandInBox.runs = (command, args) => {
    if (command !== "timeout") return null;
    const [, program, ...rest] = args;
    if (program === "sh" && rest[0] === "-c" && rest[1]?.includes("worktree list") && rest[3] === cardBranch(cardId)) return { code: 0, output: `folder=/workspace/shop-${cardId}\ncheckedout=1\n` };
    if (program === "sh" && rest[0] === "-c" && rest[1]?.includes("rev-list")) return { code: 0, output: `head=${head}\norigin=https://github.com/acme/shop.git\nahead=1\nuncommitted=0\n` };
    if (program === "sh" && rest[0] === "-c" && rest[1] === "pnpm test") {
      return verify === "passes" ? { code: 0, output: "Tests: 4 passed" } : { code: 1, output: "ok 1\nok 2\nok 3\nok 4\nFAIL invoice.test.ts: expected 21, got 0\nTests: 1 failed, 4 passed" };
    }
    if (program === "gh" && rest[0] === "pr" && rest[1] === "list") return { code: 0, output: "[]" };
    if (program === "git" && rest[0] === "push") return { code: 0, output: "" };
    if (program === "gh" && rest[0] === "pr" && rest[1] === "create") return { code: 0, output: "https://github.com/acme/shop/pull/9\n" };
    return { code: 0, output: "" };
  };
}

beforeEach(() => {
  agentSettings.idleMs = 60_000;
  StandInBox.ran.length = 0;
});

afterEach(() => {
  StandInBox.runs = null;
  agentSettings.idleMs = 1_000;
});

describe("the fixed steps around Cato's work in the cloud", () => {
  it("refuses Cato's finish with a check open, and opens the pull request that the conversation forgot (finished check 6)", async () => {
    const { groupId, agentId } = await workspace();
    const card = (await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Show tax on invoices", description: "- [ ] The total shows the tax\n- [ ] A test covers it", assignee: agentId })).body
      .id as string;
    const conversation = await until(() => inWorkspace(groupId, (store) => store.teamConversation(agentId, `card:${card}`)));

    // The conversation ends a reply with a commit on the card's branch and no pull request.
    container(card, "passes");
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${conversation}/prompt`, { text: "I committed the tax." })).status).toBe(202);
    const comment = await until(async () => {
      const detail = (await call("ada", "GET", `/api/groups/${groupId}/kanban/cards/${card}`)).body as { comments: { body: string }[] };
      return detail.comments.find((each) => each.body.startsWith("Catervas opened the pull request"));
    });
    expect(comment.body).toMatch(/https:\/\/github\.com\/acme\/shop\/pull\/9, because the conversation ended with commits on card\/kcard_\w+ and no pull request\. Verify: `pnpm test` passed/);
    const create = StandInBox.ran.find((each) => each.args[1] === "gh" && each.args[3] === "create")!;
    expect(create.args.slice(2, 11)).toEqual(["pr", "create", "--repo", "acme/shop", "--base", "main", "--head", cardBranch(card), "--title"]);
    expect(create.cwd).toBe(`/workspace/shop-${card}`);
    expect(StandInBox.ran.some((each) => each.args[1] === "git" && each.args[2] === "push")).toBe(true);
    // Every command had a time limit.
    expect(StandInBox.ran.every((each) => each.command === "timeout" && Number(each.args[0]) > 0)).toBe(true);

    // Cato tries to finish the card with its checks open: both ways are refused.
    expect(await tool(agentId, groupId, conversation, "move_board_card", { card, column: "Done" })).toMatchObject({ refused: true, text: expect.stringMatching(/cannot be finished yet: 2 acceptance checks are not passed/) });
    expect(await tool(agentId, groupId, conversation, "finish_task", { card, note: "Built." })).toMatchObject({ refused: true, text: expect.stringMatching(/cannot be finished yet/) });

    // A person's move is never refused.
    const columns = (await call("ada", "GET", `/api/groups/${groupId}/kanban`)).body.columns as { id: string; name: string }[];
    const done = columns.find((column) => column.name === "Done")!;
    expect((await call("ada", "POST", `/api/groups/${groupId}/kanban/cards/${card}/move`, { columnId: done.id })).status).toBe(200);
  });

  it(`gives Cato only the failing lines, and stops the card's work after ${REPAIR_LIMIT} failed repairs`, async () => {
    const { groupId, agentId } = await workspace();
    const card = (await call("ada", "POST", `/api/groups/${groupId}/kanban/cards`, { title: "Show the rate", description: "- [ ] The page shows the rate", assignee: agentId })).body.id as string;
    const conversation = await until(() => inWorkspace(groupId, (store) => store.teamConversation(agentId, `card:${card}`)));
    container(card, "fails");

    const failed = await tool(agentId, groupId, conversation, "open_pull_request", { title: "Show the rate", body: "Shows it." });
    expect(failed.text).toContain("Catervas ran the verify command `pnpm test`");
    expect(failed.text).toContain("FAIL invoice.test.ts: expected 21, got 0");
    expect(failed.text).not.toContain("ok 1");
    expect(failed.text).toContain("No pull request was opened.");

    // The stand-in never repairs anything: each reply that ends on the failed commit uses a repair, until Catervas stops.
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${conversation}/prompt`, { text: "Done for now." })).status).toBe(202);
    const detail = await until(async () => {
      const read = (await call("ada", "GET", `/api/groups/${groupId}/kanban/cards/${card}`)).body as { assignee: { kind: string } | null; comments: { body: string }[] };
      return read.comments.some((each) => each.body.startsWith("Catervas stopped the work on this card")) ? read : null;
    }, 30_000);
    expect(detail.assignee).toMatchObject({ kind: "owner" });
    expect(detail.comments.find((each) => each.body.startsWith("Catervas stopped"))!.body).toMatch(/verify \(`pnpm test`\) failed after 3 repairs/);
    expect(StandInBox.ran.some((each) => each.args[1] === "gh" && each.args[3] === "create")).toBe(false);
    expect((await tool(agentId, groupId, conversation, "open_pull_request", { title: "x", body: "y" })).text).toMatch(/stopped the work/);
  });
});
