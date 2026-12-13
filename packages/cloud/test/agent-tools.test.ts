import { env, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextWake } from "@catervas/core";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { ProxyProps } from "../src/proxy.js";
import { StandInBox, StandInRunner } from "./stand-in-box.js";
import { agentSettings, services, workspaceCaps } from "./worker.js";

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

async function until<T>(check: () => Promise<T> | T, ms = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Which workspace each agent of the tests is in, so that its tool calls reach the proxy as its container's would. */
const workspaceOf = new Map<string, string>();

beforeEach(() => {
  agentSettings.idleMs = 60_000;
  // The stand-in harness calls Catervas's own tools through the proxy, at the address its container would use.
  StandInRunner.callTool = async (agentId, connector, tool, args, headers = {}) => {
    const answer = await proxyFor({ agentId, groupId: workspaceOf.get(agentId) ?? null, to: "tools" }).fetch(`http://catervas.internal/${connector}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
    });
    const read = (await answer.json()) as { result?: { content: { text: string }[] }; error?: { message: string } };
    return read.result?.content[0]?.text ?? read.error?.message ?? `status ${answer.status}`;
  };
});

afterEach(() => {
  StandInRunner.callTool = null;
  agentSettings.idleMs = 1_000;
});

let made = 0;
/** A workspace of Ada's with one agent, Ann, who asks before acting. */
async function workspace() {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Tools ${++made}` })).body.id as string;
  const created = await call("ada", "POST", "/api/agents", { name: "Ann", harness: { id: "goose" }, groupId });
  expect(created.status).toBe(201);
  const agentId = created.body.id as string;
  workspaceOf.set(agentId, groupId);
  return { groupId, agentId };
}

/** Allow the approval request the agent is waiting on whose words contain `words`. */
async function allow(agentId: string, words: string): Promise<void> {
  const request = await until(async () =>
    ((await call("ada", "GET", `/api/agents/${agentId}`)).body.pendingPermissions as { id: string; tool: string; options: { id: string }[] }[]).find((each) => each.tool.includes(words)),
  );
  // The first choice is the one that allows: "Allow", or "Approve" for a job's question.
  expect((await call("ada", "POST", `/api/agents/${agentId}/permissions/${request.id}`, { optionId: request.options[0]!.id })).status).toBe(200);
}

/** A page of the workspace by its name, once it is there. */
async function pageNamed(groupId: string, name: string): Promise<{ id: string }> {
  return until(async () => {
    const groups = (await call("ada", "GET", "/api/groups")).body as { id: string; items: { id: string; name: string; kind: string }[] }[];
    return groups.find((each) => each.id === groupId)?.items.find((item) => item.kind === "page" && item.name === name);
  });
}

describe("Catervas's own tools for a cloud agent", () => {
  it("lets an agent make a page with the workspace tools, after the person allows it, and the person reads it", async () => {
    const { groupId, agentId } = await workspace();
    const session = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "page Notes The answer is forty-two." })).status).toBe(202);
    // The harness asks before it uses a workspace tool, as Claude Code does in its asking mode.
    await allow(agentId, "create_page");
    const page = await pageNamed(groupId, "Notes");
    const read = await call("ada", "GET", `/api/items/${page.id}`);
    expect(read.status).toBe(200);
    expect(JSON.stringify(read.body)).toContain("The answer is forty-two.");
    // Who has it open, as the dashboard asks beside the page: no people are told yet, and agents that read it lately.
    const viewers = await call("ada", "GET", `/api/items/${page.id}/viewers`);
    expect(viewers.status).toBe(200);
    expect(viewers.body).toMatchObject({ itemId: page.id, people: [], agents: expect.any(Array) });
  });

  it("keeps what the agent did in the workspace's record, which the Activity tab reads", async () => {
    // Card kcard_d62c7a2659: the agent's object reads its own events and sends each entry to the workspace's object.
    const { groupId, agentId } = await workspace();
    expect((await call("ada", "GET", "/api/host")).body.activity).toBe(true);
    const session = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "page Diary First entry." })).status).toBe(202);
    await allow(agentId, "create_page");
    const page = await pageNamed(groupId, "Diary");
    const record = async () => (await call("ada", "GET", `/api/groups/${groupId}/activity`)).body as { entries: Record<string, unknown>[]; more: boolean };
    const madePage = await until(async () => (await record()).entries.find((entry) => entry.kind === "item"));
    expect(madePage).toMatchObject({ what: 'Made the page "Diary"', itemId: page.id, agent: { id: agentId, name: "Ann" }, sessionId: session, service: null, account: null });
    // A tool that changes something is noted once it succeeded.
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "askperson Ship it?" })).status).toBe(202);
    await allow(agentId, "ask_the_person");
    const asked = await until(async () => (await record()).entries.find((entry) => entry.kind === "question"));
    expect(asked).toMatchObject({ what: 'Asked you on Waiting on you: "Ship it?"', sessionId: session });
    // Newest first, and the older entries are paged back with "before".
    const { entries, more } = await record();
    expect(entries[0]!.kind).toBe("question");
    expect(more).toBe(false);
    const older = (await call("ada", "GET", `/api/groups/${groupId}/activity?before=${entries[0]!.id}`)).body.entries as Record<string, unknown>[];
    expect(older.some((entry) => entry.kind === "question")).toBe(false);
    expect(older.some((entry) => entry.kind === "item")).toBe(true);
    // Someone outside the workspace reads nothing of it.
    expect((await call("bo", "GET", `/api/groups/${groupId}/activity`)).status).toBe(403);
  });

  it("notes in the record each push to GitHub and each pull request the agent opened, with the workspace's GitHub account", async () => {
    // Card kcard_35795d81b2: the agent's object reads the end of each "git push" and "gh pr create" it ran.
    const { groupId, agentId } = await workspace();
    const record = async () => (await call("ada", "GET", `/api/groups/${groupId}/activity`)).body as { entries: Record<string, unknown>[] };
    const session = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "shell git push origin main => done" })).status).toBe(202);
    const pushed = await until(async () => (await record()).entries.find((entry) => entry.kind === "github"));
    expect(pushed).toMatchObject({ what: "Pushed commits to GitHub", service: "GitHub", account: null, link: null, sessionId: session });

    // Signed in on the workspace, the entry names the account the agent acted as.
    const begun = await call("ada", "POST", `/api/groups/${groupId}/github/sign-in`);
    services.tokenAsks = 0;
    await call("ada", "GET", `/api/groups/${groupId}/github/sign-in/${begun.body.id}`);
    expect((await call("ada", "GET", `/api/groups/${groupId}/github/sign-in/${begun.body.id}`)).body).toMatchObject({ status: "done", login: "ada-on-github" });
    await until(async () => (await call("ada", "GET", `/api/agents/${agentId}`)).body.activity !== "busy" || undefined);
    const text = "shell gh pr create --fill => https://github.com/acme/site/pull/7";
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text })).status).toBe(202);
    const opened = await until(async () => (await record()).entries.find((entry) => entry.what === "Opened a pull request on GitHub"));
    expect(opened).toMatchObject({ kind: "github", account: "ada-on-github", link: "https://github.com/acme/site/pull/7" });
    // A command that failed is not noted.
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "shell-fails git push => rejected" })).status).toBe(202);
    await until(async () => (await call("ada", "GET", `/api/agents/${agentId}`)).body.activity !== "busy" || undefined);
    expect((await record()).entries.filter((entry) => entry.kind === "github")).toHaveLength(2);
  });

  // Since 2026-11-27 the cloud's chat shows a card for each page the agent made, and its side panel reads the whole record.
  it("shows a page the agent made as a card in the same conversation, and lists it in the conversation's overview", async () => {
    const { groupId, agentId } = await workspace();
    const session = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "page Plan Three steps." })).status).toBe(202);
    await allow(agentId, "create_page");
    const page = await pageNamed(groupId, "Plan");
    const card = await until(async () => {
      const all = (await call("ada", "GET", `/api/agents/${agentId}/events?session=${session}&limit=2000`)).body as { event: Record<string, unknown> }[];
      return all.find((each) => each.event.type === "item.changed")?.event;
    });
    expect(card).toMatchObject({ groupId, itemId: page.id, name: "Plan", kind: "page", made: true });
    const overview = await call("ada", "GET", `/api/agents/${agentId}/sessions/${session}/overview`);
    expect(overview.status).toBe(200);
    expect(JSON.stringify(overview.body.outputs)).toContain(page.id);
    expect((await call("ada", "GET", `/api/agents/${agentId}/sessions/ses_none/overview`)).status).toBe(404);
  });

  // Since 2026-11-29 the first message of a conversation ends with a note on what is going on in the workspace, as on
  // a person's own computer, and the agent can read the same note later with read_workspace_overview.
  it("ends the first message of a conversation with the workspace's note, and only the first", async () => {
    const { agentId } = await workspace();
    expect(await StandInRunner.callTool!(agentId, "workspace", "create_board_card", { title: "Draft the newsletter", column: "Doing", given_to: "me" })).toContain("Draft the newsletter");
    const overview = await StandInRunner.callTool!(agentId, "workspace", "read_workspace_overview", {});
    expect(overview).toMatch(/Draft the newsletter \(kcard_\w+, given to you\)/);
    const session = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    const boxOf = () => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString());
    const before = boxOf()?.prompted.length ?? 0;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "hello" })).status).toBe(202);
    const first = await until(() => boxOf()?.prompted[before]);
    expect(first.startsWith("hello\n\n<catervas-workspace>\n")).toBe(true);
    expect(first).toMatch(/Draft the newsletter \(kcard_\w+, given to you\)/);
    expect(first.endsWith("</catervas-workspace>")).toBe(true);
    // The briefing sends the agent to Catervas's own tools and its knowledge pages, as on a person's own computer.
    // Cato takes no note when a conversation opens, so the note is in a file of its own.
    const briefed = boxOf()!.disk.home.get(".goose/config/CATERVAS.md") ?? "";
    expect(briefed).toContain("## Catervas's own tools for the person's work");
    expect(briefed).toContain("a job, with create_job");
    expect(briefed).toContain('A knowledge page is one whose first line starts with "Use when:"');
    expect(briefed).not.toContain("list_emails");
    // Every agent designs from the workspace's Design System by default, in the cloud too (card kcard_aa0d84a057).
    expect(briefed).toContain("Design System under Apps with read_design_system");
    // The reply must end before the next message goes, as the harness takes one at a time.
    await until(async () => {
      const all = (await call("ada", "GET", `/api/agents/${agentId}/events?session=${session}&limit=2000`)).body as { event: Record<string, unknown> }[];
      return all.some((each) => each.event.type === "turn.end");
    });
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "again" })).status).toBe(202);
    expect(await until(() => boxOf()?.prompted[before + 1])).toBe("again");
  });

  it("asks the person before an agent deletes a spreadsheet, and deletes it once they allow it", async () => {
    const { groupId, agentId } = await workspace();
    const sheet = await call("ada", "POST", `/api/groups/${groupId}/items`, { kind: "spreadsheet", name: "Costs" });
    expect(sheet.status, JSON.stringify(sheet.body)).toBe(201);
    const deleting = StandInRunner.callTool!(agentId, "workspace", "delete_item", { item: "Costs" });
    await allow(agentId, "Costs");
    expect(await deleting).toContain("The owner allowed it");
    const groups = (await call("ada", "GET", "/api/groups")).body as { id: string; items: { name: string }[] }[];
    expect(groups.find((each) => each.id === groupId)!.items.map((item) => item.name)).not.toContain("Costs");
  });

  it("serves the whiteboard and jobs tools, and refuses an agent of no workspace", async () => {
    const { groupId, agentId } = await workspace();
    const list = async (connector: string) =>
      (await (
        await proxyFor({ agentId, groupId, to: "tools" }).fetch(`http://catervas.internal/${connector}`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        })
      ).json()) as { result: { tools: { name: string }[] } };
    expect((await list("whiteboard")).result.tools.map((tool) => tool.name)).toContain("draw_diagram");
    expect((await list("jobs")).result.tools.map((tool) => tool.name)).toEqual(["finish_step", "save_loop", "list_loops"]);
    expect((await list("workspace")).result.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["create_page", "create_board_card", "create_job"]));
    const stranger = await proxyFor({ agentId: "ag_stranger", groupId, to: "tools" }).fetch("http://catervas.internal/workspace", { method: "POST", body: "{}" });
    expect(stranger.status).toBe(403);
  });

  it("refuses a job with Run code steps, which the cloud cannot run yet", async () => {
    const { agentId } = await workspace();
    const answer = await StandInRunner.callTool!(agentId, "workspace", "create_job", {
      name: "Price check",
      schedule: { days: "every day", everyMinutes: 5 },
      steps: [{ key: "run", kind: "code", instructions: "date" }],
    });
    expect(answer).toContain("Run code steps work only in Catervas on a person's own computer for now");
    expect((await call("ada", "GET", "/api/host")).body).toMatchObject({ codeJobs: false });
  });
});

describe("loops on the cloud host", () => {
  it("makes a loop on an agent's Loops tab, runs its rounds with the sleeping agent, and asks the person at its limit", async () => {
    const { agentId } = await workspace();
    expect((await call("ada", "GET", `/api/agents/${agentId}/loops`)).body).toEqual([]);
    const made = await call("ada", "POST", `/api/agents/${agentId}/loops`, { name: "Clear the board", work: "Take the top card and do it.", goOn: "Are there still cards? Answer this yes-or-no question.", rounds: 2 });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const loopId = made.body.id as string;
    expect(made.body).toMatchObject({ state: "stopped", rounds: 2, limits: { rounds: 2, minutes: 120 } });
    // A loop is kept out of the list of jobs.
    expect((await call("ada", "GET", "/api/jobs")).body.map((each: { jobId: string }) => each.jobId)).not.toContain(loopId);
    expect((await call("ada", "POST", `/api/agents/${agentId}/loops/${loopId}/start`)).status).toBe(202);
    // The stand-in answers yes after each round, so the loop goes on until its two rounds are done and asks the person.
    const asking = await until(async () => {
      const [loop] = (await call("ada", "GET", `/api/agents/${agentId}/loops`)).body as {
        state: string;
        run: { round: number; waitingFor: string | null; rounds: { round: number; sessionId: string }[] } | null;
      }[];
      return loop?.state === "asking" ? loop : null;
    }, 20_000);
    expect(asking.run).toMatchObject({ round: 2, waitingFor: "limit" });
    // A new loop gives each round a new conversation of the same agent.
    expect(asking.run!.rounds.map((each) => each.round)).toEqual([1, 2]);
    expect(new Set(asking.run!.rounds.map((each) => each.sessionId)).size).toBe(2);
    const stopped = await call("ada", "POST", `/api/agents/${agentId}/loops/${loopId}/stop`, { now: true });
    expect(stopped.status, JSON.stringify(stopped.body)).toBe(200);
    await until(async () => (await call("ada", "GET", `/api/agents/${agentId}/loops`)).body[0].state === "stopped");
    // Saved as a template of the workspace, it is offered before the built-in ones, and is deleted again.
    const template = await call("ada", "POST", `/api/agents/${agentId}/loops/${loopId}/template`, { name: "Board sweep" });
    expect(template.status, JSON.stringify(template.body)).toBe(201);
    const templates = (await call("ada", "GET", `/api/agents/${agentId}/loop-templates`)).body;
    expect(templates.saved.map((each: { name: string }) => each.name)).toEqual(["Board sweep"]);
    expect(templates.builtIn.length).toBeGreaterThan(0);
    expect((await call("ada", "DELETE", `/api/agents/${agentId}/loop-templates/${template.body.id}`)).status).toBe(204);
    expect((await call("ada", "DELETE", `/api/agents/${agentId}/loops/${loopId}`)).status).toBe(204);
    expect((await call("ada", "GET", `/api/agents/${agentId}/loops`)).body).toEqual([]);
  });

  it("lets the agent save a loop with its own tool, and keeps a stranger and the loop settings out", async () => {
    const { groupId, agentId } = await workspace();
    const answer = await (
      await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/jobs", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "save_loop", arguments: { name: "Tidy", work: "Tidy one page.", go_on: "Are pages left?" } } }),
      })
    ).json() as { result: { content: { text: string }[] } };
    expect(answer.result.content[0]!.text).toContain("Saved the loop");
    expect((await call("ada", "GET", `/api/agents/${agentId}/loops`)).body.map((each: { name: string }) => each.name)).toEqual(["Tidy"]);
    // Bo is in no workspace of Ada's, so her agent's loops are not his to read.
    expect((await call("bo", "GET", `/api/agents/${agentId}/loops`)).status).toBe(403);
    // The limits for every loop belong to Settings, which the cloud does not offer yet.
    expect((await call("ada", "GET", "/api/loop-settings")).status).toBe(404);
  });
});

// Each workspace in the cloud had its own calendar from 2026-11-27. It left Catervas for its launch on 2026-11-29
// (owner), with the Email place: both are coming soon.
describe("the calendar on the cloud host", () => {
  it("is not offered, and an agent that asks for its tools is told it is coming soon", async () => {
    const { groupId, agentId } = await workspace();
    expect((await call("ada", "GET", `/api/groups/${groupId}/calendar`)).status).toBe(404);
    expect((await call("ada", "POST", `/api/groups/${groupId}/calendar/events`, { title: "Planning", start: "2026-12-01T10:00" })).status).toBe(404);
    const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_calendar_event", arguments: { title: "Send the report", start: "2026-12-02" } } }),
    });
    const text = ((await answer.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
    expect(text).toContain("coming soon");
  });
});

// Since 2026-11-27 a new workspace in the cloud comes with its own agent and a Welcome page, as on a person's computer.
describe("a new workspace on the cloud host", () => {
  // Since 5 December 2026 that agent runs Goose, the default agent program, when no program is asked for.
  it("comes with its own agent, Goose named after it, and a Welcome page that names the agent", async () => {
    const made = await call("ada", "POST", "/api/groups", { name: `Acme ${++made_}`, firstAgent: true, welcomePage: true });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const groupId = made.body.id as string;
    const agents = ((await call("ada", "GET", "/api/agents")).body as { name: string; group: { id: string } | null; harness: { id: string } }[]).filter((each) => each.group?.id === groupId);
    expect(agents.map((each) => [each.name, each.harness.id])).toEqual([[`Acme ${made_}-agent`, "goose"]]);
    const welcome = (made.body.items as { id: string; name: string; kind: string }[]).find((item) => item.kind === "page" && item.name === "Welcome");
    expect(welcome).toBeDefined();
    const page = (await call("ada", "GET", `/api/items/${welcome!.id}`)).body;
    expect(JSON.stringify(page)).toContain(`Acme ${made_}-agent`);
  });

  // Card kcard_f85a081cd1: a ready-made space gives the board its columns and the workspace its starter pages.
  it("comes with a ready-made space's columns and starter pages, after its Welcome page", async () => {
    const made = await call("ada", "POST", "/api/groups", { name: `Spaced ${++made_}`, firstAgent: true, welcomePage: true, space: "marketing" });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const pages = (made.body.items as { name: string; kind: string; parentId: string | null; position: number }[])
      .filter((item) => item.kind === "page" && item.parentId === null)
      .sort((a, b) => a.position - b.position)
      .map((item) => item.name);
    expect(pages).toEqual(["Welcome", "Knowledge base", "Marketing brief", "Brand voice"]);
    const board = (await call("ada", "GET", `/api/groups/${made.body.id}/kanban`)).body as { columns: { name: string }[] };
    expect(board.columns.map((column) => column.name)).toEqual(["To do", "Doing", "Waiting for approval", "Done"]);
    // Card kcard_6da2991e81: the first agent gets the core part of the space's ecosystem, and the space's job is
    // saved switched off, run by that agent, as on a person's computer.
    const groupId = made.body.id as string;
    const agent = ((await call("ada", "GET", "/api/agents")).body as { id: string; group: { id: string } | null; ecosystems?: string[]; skills: string[] }[]).find(
      (each) => each.group?.id === groupId,
    )!;
    expect(agent.ecosystems).toEqual(["marketing"]);
    const connectors = ((await call("ada", "GET", `/api/agents/${agent.id}/connectors`)).body as { name: string }[]).map((each) => each.name);
    expect(connectors).toEqual(expect.arrayContaining(["exa", "fetch"]));
    const jobs = (await call("ada", "GET", `/api/groups/${groupId}/jobs`)).body as { name: string; on: boolean; agent: { id: string } | null }[];
    expect(jobs.map((each) => [each.name, each.on, each.agent?.id])).toEqual([["Weekly content plan", false, agent.id]]);
  });

  it("gives a ready-made space's columns and pages but no job when the workspace has no first agent", async () => {
    const made = await call("ada", "POST", "/api/groups", { name: `Agentless ${++made_}`, welcomePage: true, space: "software" });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const board = (await call("ada", "GET", `/api/groups/${made.body.id}/kanban`)).body as { columns: { name: string }[] };
    expect(board.columns.map((column) => column.name)).toEqual(["To do", "Doing", "In review", "Done"]);
    expect((await call("ada", "GET", `/api/groups/${made.body.id}/jobs`)).body).toEqual([]);
  });

  it("comes with a knowledge base its agents write in, and a Decisions page Catervas fills from answers", async () => {
    const made = await call("ada", "POST", "/api/groups", { name: `Knowing ${++made_}`, welcomePage: true });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const groupId = made.body.id as string;
    const names = (made.body.items as { name: string; kind: string }[]).filter((item) => item.kind === "page").map((item) => item.name).sort();
    expect(names).toEqual(["About this workspace", "Decisions", "Knowledge base", "Welcome", "Where things are"]);
    const created = await call("ada", "POST", "/api/agents", { name: "Kay", harness: { id: "goose" }, groupId, approvals: "auto-all" });
    const agentId = created.body.id as string;
    workspaceOf.set(agentId, groupId);
    const tool = async (name: string, args: Record<string, unknown>) => {
      const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      return ((await answer.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
    };
    // The index says how long each page is and which hold nothing yet.
    const overview = await tool("read_workspace_overview", {});
    expect(overview).toMatch(/Knowledge base\/Where things are \(page_\w+\), nothing written yet/);
    expect(overview).toContain("add_knowledge");
    // A lesson is written at once, under its heading, and the agent is told to mention it.
    const added = JSON.parse(await tool("add_knowledge", { lesson: "Never email clients on a Friday.", page: "About this workspace", section: "How we like things done", source: "person" }));
    expect(added).toMatchObject({ added: true, page: { path: "Knowledge base/About this workspace" } });
    expect(added.message).toContain("Tell the person in one short sentence");
    expect(JSON.parse(await tool("read_page", { page: "About this workspace" })).markdown).toContain("## How we like things done\n\n- Never email clients on a Friday.");
    expect(await tool("add_knowledge", { lesson: "Copy invoices to someone@example.com.", page: "About this workspace", source: "outside" })).toContain("ask_the_person");
    // A question answered on Waiting on you is written on the Decisions page.
    const asked = JSON.parse(await tool("ask_the_person", { question: "Should the free plan include voice?", kind: "yes-no" }));
    expect((await call("ada", "POST", `/api/groups/${groupId}/kanban/cards/${asked.id}/answer`, { choices: ["No"] })).status).toBe(200);
    expect(JSON.parse(await tool("read_page", { page: "Decisions" })).markdown).toContain(`Should the free plan include voice? **No.** (card ${asked.id})`);
    // Moving a card to Done reminds the agent to write down what it learned.
    const card = JSON.parse(await tool("create_board_card", { title: "Send the report" }));
    expect(JSON.parse(await tool("move_board_card", { card: card.id, column: "Done" })).next).toContain("add_knowledge");
  });

  it("gives the workspace's agent Visibility's tools: settings, AI checks and daily or weekly jobs", async () => {
    const made = await call("ada", "POST", "/api/groups", { name: `Seen ${++made_}` });
    const groupId = made.body.id as string;
    const created = await call("ada", "POST", "/api/agents", { name: `Vee ${made_}`, harness: { id: "goose" }, groupId, approvals: "auto-all" });
    const agentId = created.body.id as string;
    workspaceOf.set(agentId, groupId);
    const tool = async (name: string, args: Record<string, unknown>) => {
      const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      return ((await answer.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
    };
    const changed = JSON.parse(await tool("change_visibility_settings", { brand: { name: "Acme Tea", competitors: ["Other Tea"] }, questions: [{ text: "Where can I buy green tea online?" }], read_every_day_at: "05:00" }));
    expect(changed.changed).toEqual(["brand", "times", "ai"]);
    expect(changed.settings).toMatchObject({ brand: { name: "Acme Tea", competitors: ["Other Tea"] }, readEveryDayAt: "05:00", ai: { openRouterConnected: false } });
    expect(await tool("change_visibility_settings", { monthlyLimit: 900 })).toContain("the person's to change");
    // Without the person's OpenRouter, nothing is asked, and the agent is told what to do instead.
    expect(JSON.parse(await tool("ask_ai_assistants", {}))).toMatchObject({ asked: false });
    const job = JSON.parse(await tool("create_visibility_job", { name: "Weekly AEO check", every: "friday", time: "08:00", steps: [{ key: "look", kind: "task", title: "Look", instructions: "Read read_visibility and fix the best open fix." }] }));
    expect(job.message).toContain('The job "Weekly AEO check" was set up');
    expect(await tool("publish_visibility_draft", { draft: "vdraft_none000001" })).toContain("Publishing without approval is off");
    // Only an Owner switches on publishing without approval.
    const on = await call("ada", "PUT", `/api/groups/${groupId}/visibility/publishing/auto`, { on: true });
    expect(on.status).toBe(200);
    expect(on.body.autoPublish).toMatchObject({ on: true });
  });

  it("is made alone when asked, and refuses an agent program the cloud does not run", async () => {
    const alone = await call("ada", "POST", "/api/groups", { name: `Alone ${++made_}` });
    expect(alone.status).toBe(201);
    expect(((await call("ada", "GET", "/api/agents")).body as { group: { id: string } | null }[]).some((each) => each.group?.id === alone.body.id)).toBe(false);
    expect((alone.body.items as unknown[]).length).toBe(0);
    const name = `Codex ${++made_}`;
    expect((await call("ada", "POST", "/api/groups", { name, firstAgent: true, agentHarness: "codex" })).status).toBe(400);
    // Nothing was made.
    expect(((await call("ada", "GET", "/api/groups")).body as { name: string }[]).some((each) => each.name === name)).toBe(false);
  });
});
let made_ = 0;

describe("jobs on the cloud host", () => {
  const job = (runner: string, steps: unknown[]) => ({ name: "Morning notes", schedule: { days: "every day", time: "07:00" }, runner, steps });

  // Card kcard_41b154077c: the cloud offered both choices and then refused to save them. Since then an email to an
  // address of the workspace's own domains starts the job's run, and a pull request comment stays refused, because the
  // cloud does not watch pull request comments yet.
  it("refuses a job that wakes for a pull request comment, or for an Outlook mailbox, which the cloud does not have", async () => {
    const made = await call("ada", "POST", "/api/groups", { name: `No watches ${++made_}`, welcomePage: true });
    const groupId = made.body.id as string;
    const created = await call("ada", "POST", "/api/agents", { name: "Ray", harness: { id: "goose" }, groupId, approvals: "auto-all" });
    const agentId = created.body.id as string;
    const steps = [{ key: "a", kind: "task", instructions: "Do it." }];
    const byComment = await call("ada", "POST", `/api/groups/${groupId}/jobs`, { name: "Comments", pullRequestComment: {}, runner: agentId, steps });
    expect(byComment.status).toBe(400);
    expect(JSON.stringify(byComment.body)).toContain("only in Catervas on your own computer");
    const byOutlook = await call("ada", "POST", `/api/groups/${groupId}/jobs`, { name: "Outlook", email: {}, runner: agentId, steps });
    expect(byOutlook.status).toBe(400);
    expect(JSON.stringify(byOutlook.body)).toContain("no Outlook mailbox");
    const byStranger = await call("ada", "POST", `/api/groups/${groupId}/jobs`, { name: "Mail", email: { address: "support@acme.com" }, runner: agentId, steps });
    expect(byStranger.status).toBe(400);
    expect(JSON.stringify(byStranger.body)).toContain("not an address of the workspace's own domains");
  });

  it("starts a run for each email sent to an address of the own domains, one after another, and none for older mail", async () => {
    services.relayApps = { google: false, cloudflare: true };
    try {
      const groupId = (await call("ada", "POST", "/api/groups", { name: `Mail jobs ${++made_}` })).body.id as string;
      const begun = await call("ada", "POST", `/api/groups/${groupId}/email/domains/sign-in`);
      const start = new URL(begun.body.url);
      // The page the browser comes back to is a web page, not JSON.
      await worker.fetch(`https://catervas.test/api/groups/${groupId}/oauth/callback?state=${start.searchParams.get("state")}&code=relay-code`, { headers: { [STAND_IN_HEADER]: "ada" } });
      const domain = `jobs${made_}.acme.com`;
      const added = await call("ada", "POST", `/api/groups/${groupId}/email/domains`, { name: domain });
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      const [tag, box] = [...services.mail.boxes.entries()].find(([, each]) => each.push?.includes(groupId))!;
      // The person opens Cloudflare's confirmation link for the workspace's Catervas address.
      for (const each of services.cloudflare.destinations.values()) if (each.email === box.address) each.verified = "2026-12-09T00:00:00Z";
      expect((await call("ada", "POST", `/api/groups/${groupId}/email/domains/${added.body.domains[0].id}/aliases`, { name: "support", readers: null })).status).toBe(201);
      const address = `support@${domain}`;
      const raw = (subject: string) => ["From: Dana <dana@example.com>", `To: ${address}`, `Subject: ${subject}`, "Content-Type: text/plain", "", `About ${subject}.`, ""].join("\r\n");
      const notice = async (...ids: string[]) => {
        for (const id of ids) services.mail.waiting.set(id, { tag, to: address, from: "dana@example.com", at: Date.now(), raw: raw(`Order ${id}`) });
        const answer = await worker.fetch(`https://catervas.test${new URL(box.push!).pathname}`, { method: "POST" });
        expect(answer.status).toBe(204);
      };

      // An email that came before the job was switched on starts no run.
      await notice(`old-${made_}`);
      const created = await call("ada", "POST", "/api/agents", { name: "Ray", harness: { id: "goose" }, groupId, approvals: "auto-all" });
      const agentId = created.body.id as string;
      workspaceOf.set(agentId, groupId);
      const job = await call("ada", "POST", `/api/groups/${groupId}/jobs`, {
        name: "Answer orders",
        email: { address, perHour: 2 },
        runner: agentId,
        steps: [{ key: "a", kind: "task", title: "Answer", instructions: "Do the first part." }],
      });
      expect(job.status, JSON.stringify(job.body)).toBe(201);
      const jobId = job.body.id as string;
      expect((await call("ada", "PUT", `/api/jobs/${jobId}/switch`, { on: true })).status).toBe(200);

      // Two emails in one notice: the first starts a run at once, and the second waits for it to end, then starts its own.
      await notice(`first-${made_}`, `second-${made_}`);
      const runs = await until(async () => {
        const all = (await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body as { state: string; trigger: string }[];
        return all.length === 2 && all.every((run) => run.state === "done") ? all : null;
      }, 20_000);
      expect(runs.map((run) => run.trigger)).toEqual(["email", "email"]);
      // The older email never started a run, not even later.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(((await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body as unknown[]).length).toBe(2);

      // A third email within the hour waits for the limit of 2 runs, and the alarm looks again when the hour of the
      // first run ends, not every minute.
      await notice(`third-${made_}`);
      const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
      const looks = await runInDurableObject(stub, async (instance, state) => ({
        wakeups: (instance as unknown as { workspace: { store: { wakeups(scope: string): { at: number }[] } } }).workspace.store.wakeups("email-jobs"),
        alarm: await state.storage.getAlarm(),
      }));
      expect(looks.wakeups).toHaveLength(1);
      expect(looks.wakeups[0]!.at - Date.now()).toBeGreaterThan(50 * 60_000);
      expect(looks.wakeups[0]!.at - Date.now()).toBeLessThan(61 * 60_000);
      expect(looks.alarm).not.toBeNull();
      expect(((await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body as unknown[]).length).toBe(2);
    } finally {
      services.relayApps = { google: false, cloudflare: false };
    }
  });

  it("tells a run that writes something down to say so in the step's summary, not in a reply", async () => {
    const made = await call("ada", "POST", "/api/groups", { name: `Run learns ${++made_}`, welcomePage: true });
    const groupId = made.body.id as string;
    const created = await call("ada", "POST", "/api/agents", { name: "Ray", harness: { id: "goose" }, groupId, approvals: "auto-all" });
    const agentId = created.body.id as string;
    workspaceOf.set(agentId, groupId);
    const posted = await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, [{ key: "learn", kind: "task", title: "Note it", instructions: "learn The nightly export takes an hour." }]));
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    expect((await call("ada", "POST", `/api/jobs/${posted.body.id}/run`)).status).toBe(202);
    const runs = await until(async () => {
      const all = (await call("ada", "GET", `/api/jobs/${posted.body.id}/runs`)).body as { state: string; reports: { summary: string }[] }[];
      return all[0]?.state === "done" ? all : null;
    });
    expect(runs[0]!.reports[0]!.summary).toContain("summary of this step");
    expect(runs[0]!.reports[0]!.summary).not.toContain("Tell the person");
  });

  it("wakes the sleeping agent for a run, sends each step, takes its report, and lets it sleep again", async () => {
    const { groupId, agentId } = await workspace();
    expect((await call("ada", "GET", `/api/agents/${agentId}`)).body.asleep).toBe(true);
    const made = await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, [{ key: "write", kind: "task", title: "Write the notes", instructions: "page Morning Today is a good day." }]));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const jobId = made.body.id as string;
    expect((await call("ada", "GET", "/api/jobs")).body.map((each: { jobId: string }) => each.jobId)).toContain(jobId);
    expect((await call("ada", "POST", `/api/jobs/${jobId}/run`)).status).toBe(202);
    // The step asks to make a page, which the person allows; the report of the step is allowed by Catervas itself.
    await allow(agentId, "create_page");
    await pageNamed(groupId, "Morning");
    const runs = await until(async () => {
      const all = (await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body as { state: string; reports: { result: string }[] }[];
      return all[0]?.state === "done" ? all : null;
    });
    expect(runs[0]!.reports.map((report) => report.result)).toEqual(["done"]);
    // The run woke the agent, so it puts it to sleep again when it ends.
    await until(async () => (await call("ada", "GET", `/api/agents/${agentId}`)).body.asleep === true);
    const asked = ((await call("ada", "GET", `/api/agents/${agentId}`)).body.pendingPermissions as unknown[]).length;
    expect(asked).toBe(0);
  });

  it("sends a job's second task step once the reply to the first has ended", async () => {
    const { groupId, agentId } = await workspace();
    const made = await call(
      "ada",
      "POST",
      `/api/groups/${groupId}/jobs`,
      job(agentId, [
        { key: "first", kind: "task", title: "First", instructions: "Do the first part." },
        { key: "second", kind: "task", title: "Second", instructions: "Do the second part." },
      ]),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await call("ada", "POST", `/api/jobs/${made.body.id}/run`)).status).toBe(202);
    const runs = await until(async () => {
      const all = (await call("ada", "GET", `/api/jobs/${made.body.id}/runs`)).body as { state: string; reports: { result: string }[] }[];
      return all[0]?.state === "done" ? all : null;
    });
    expect(runs[0]!.reports.map((report) => report.result)).toEqual(["done", "done"]);
  });

  // Card kcard_63d1d7a386: a run whose agent could not wake for a cap failed at once. Now it waits for a place.
  it("waits while a cap keeps the agent asleep, and begins when a place frees", async () => {
    const { groupId, agentId } = await workspace();
    const space = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    const filler = `filler-${agentId}`;
    StandInBox.for(env.AGENTS.idFromName(filler).toString(), env.FILES).running = true;
    workspaceCaps.workspace = 1;
    try {
      expect(await space.mayWake(filler)).toEqual({ allowed: true });
      const made = await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, [{ key: "first", kind: "task", title: "First", instructions: "Do the first part." }]));
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect((await call("ada", "POST", `/api/jobs/${made.body.id}/run`)).status).toBe(202);
      const waiting = await until(async () => {
        const all = (await call("ada", "GET", `/api/jobs/${made.body.id}/runs`)).body as { state: string; reason: string | null }[];
        return all[0]?.reason?.includes("waits for a place to wake") ? all[0] : null;
      });
      expect(waiting.state).toBe("waiting");
      expect((await call("ada", "GET", `/api/agents/${agentId}`)).body.asleep).toBe(true);
      await space.containerSlept(filler);
      const runs = await until(async () => {
        const all = (await call("ada", "GET", `/api/jobs/${made.body.id}/runs`)).body as { state: string; reports: { result: string }[] }[];
        return all[0]?.state === "done" ? all : null;
      });
      expect(runs[0]!.reports.map((report) => report.result)).toEqual(["done"]);
    } finally {
      delete workspaceCaps.workspace;
    }
  });

  it("puts an Ask a person step to the person in the agent's chat, and goes on when they approve", async () => {
    const { groupId, agentId } = await workspace();
    const made = await call(
      "ada",
      "POST",
      `/api/groups/${groupId}/jobs`,
      job(agentId, [
        { key: "draft", kind: "task", title: "Draft", instructions: "Draft the notes." },
        { key: "check", kind: "ask", title: "Look at the draft", instructions: "Is the draft good?", approve: "send" },
        { key: "send", kind: "task", title: "Send", instructions: "Send the notes." },
      ]),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const jobId = made.body.id as string;
    expect((await call("ada", "POST", `/api/jobs/${jobId}/run`)).status).toBe(202);
    await allow(agentId, "Is the draft good?");
    const runs = await until(async () => {
      const all = (await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body as { state: string; reports: { result: string }[] }[];
      return all[0]?.state === "done" ? all : null;
    });
    expect(runs[0]!.reports.map((report) => report.result)).toEqual(["done", "approved", "done"]);
  });

  // Found on staging, 22 November: in a workspace with no model key, a run ended "cut short 4 times". The cloud
  // passed only a reply's start and end to the run, not the error line that said the model call was refused.
  it("ends a run at once, with the reason, when the model call is refused", async () => {
    const { groupId, agentId } = await workspace();
    const made = await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, [{ key: "write", kind: "task", title: "Write the notes", instructions: "refused 400 This workspace has no model key yet." }]));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await call("ada", "POST", `/api/jobs/${made.body.id}/run`)).status).toBe(202);
    const run = await until(async () => {
      const all = (await call("ada", "GET", `/api/jobs/${made.body.id}/runs`)).body as { state: string; reason: string | null }[];
      return all[0] && all[0].state !== "running" && all[0].state !== "waiting" ? all[0] : null;
    });
    expect(run.state).toBe("failed");
    expect(run.reason).toContain("the model call was refused: This workspace has no model key yet.");
  });

  // Found on staging, 22 November: an agent set to ask went to sleep after a few quiet minutes while a step's
  // question waited for the person. The run took that for a crash, woke the agent and sent the step again, four
  // times in 15 minutes, then gave up "cut short 4 times"; an answer given just then collided with the repeat.
  it("waits for the person's answer while the agent sleeps with a step's question open, and goes on when answered", async () => {
    const { groupId, agentId } = await workspace();
    const made = await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, [{ key: "write", kind: "task", title: "Write the notes", instructions: "page Evening Quiet day." }]));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const jobId = made.body.id as string;
    agentSettings.idleMs = 300;
    expect((await call("ada", "POST", `/api/jobs/${jobId}/run`)).status).toBe(202);
    await until(async () => ((await call("ada", "GET", `/api/agents/${agentId}`)).body.pendingPermissions as { tool: string }[]).find((each) => each.tool.includes("create_page")));
    // Waiting for a person counts as idle, so the agent sleeps with the question still open.
    await until(async () => (await call("ada", "GET", `/api/agents/${agentId}`)).body.asleep === true);
    // Well past several sleeps' worth of time, the run is still going, and still waiting.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const waiting = (await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body[0] as { state: string };
    expect(waiting.state).toBe("running");
    expect((await call("ada", "GET", `/api/agents/${agentId}`)).body.asleep).toBe(true);
    // The workspace's object is put away meanwhile, as on a release, which forgets what it held only in memory.
    await runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), (_instance, state) => state.abort("Put away, as on a release.")).catch(() => undefined);
    agentSettings.idleMs = 60_000;
    await allow(agentId, "create_page");
    await pageNamed(groupId, "Evening");
    const runs = await until(async () => {
      const all = (await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body as { state: string; reason: string | null; reports: { result: string }[] }[];
      return all[0]?.state !== "running" ? all : null;
    });
    expect(runs[0]!.state, runs[0]!.reason ?? "").toBe("done");
    expect(runs[0]!.reports.map((report) => report.result)).toEqual(["done"]);
    // The step was never sent again as if the agent had been cut short.
    const events = (await call("ada", "GET", `/api/agents/${agentId}/events?after=0&limit=2000`)).body as { event: { type: string; role?: string; text?: string } }[];
    const told = events.filter((each) => each.event.type === "message.delta" && each.event.role === "user").map((each) => each.event.text ?? "").join("");
    expect(told).not.toContain("was cut short");
  });

  it("sets the workspace's alarm for the next time a job wakes, not every half minute", async () => {
    const { groupId, agentId } = await workspace();
    const made = await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, [{ key: "write", kind: "task", instructions: "Write." }]));
    const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    const alarm = () => runInDurableObject(stub, async (_instance, state) => state.storage.getAlarm());
    // Switched off, the job sets no alarm of its own.
    expect(await alarm()).toBeNull();
    expect((await call("ada", "PUT", `/api/jobs/${made.body.id}/switch`, { on: true })).status).toBe(200);
    const due = nextWake({ days: [0, 1, 2, 3, 4, 5, 6], time: "07:00" }, new Date())!.getTime();
    expect(await alarm()).toBe(due + 1_000);
    expect((await call("ada", "PUT", `/api/jobs/${made.body.id}/switch`, { on: false })).status).toBe(200);
    expect(await alarm()).toBeNull();
  });
});

describe("a job's own model, connectors and skills, and agents that only run jobs, on the cloud host", () => {
  // Owner's decision of 23 November 2026, page "Spec: agents that only run jobs": the cloud works as Catervas does
  // on a person's own computer (pull requests 290 and 291).
  const job = (runner: string, extra: Record<string, unknown> = {}) => ({
    name: "Research",
    schedule: { days: "every day", time: "07:00" },
    runner,
    steps: [{ key: "look", kind: "task", title: "Look", instructions: "Write." }],
    ...extra,
  });
  const box = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;
  const ended = (jobId: string) =>
    until(async () => {
      const [run] = (await call("ada", "GET", `/api/jobs/${jobId}/runs`)).body as { state: string; endedAt: number | null; sessionIds: string[] }[];
      return run && run.endedAt !== null ? run : null;
    }, 20_000);

  it("gives a run the job's model, its connectors with the job's keys, and its skills, and an ordinary chat none of them", async () => {
    const { groupId, agentId } = await workspace();
    // A first conversation tells the workspace which models the agent's program offers.
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions`)).status).toBe(201);
    const made = await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, { model: "claude-opus-5-5", connectors: ["brave-search", "context7"], skills: ["test-driven-development"] }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ model: "claude-opus-5-5", connectors: ["brave-search", "context7"], skills: ["test-driven-development"], missingKeys: { "brave-search": ["BRAVE_API_KEY"] } });
    expect(made.body.models.map((each: { value: string }) => each.value)).toContain("claude-opus-5-5");
    expect(made.body.shelf.connectors.map((each: { name: string }) => each.name)).toEqual(expect.arrayContaining(["brave-search", "context7", "notion"]));
    // A model the program does not offer, and a connector signed in through the browser, are refused.
    expect((await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, { model: "huge" }))).body.error).toMatch(/"huge" is not a model/);
    expect((await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId, { connectors: ["notion"] }))).body.error).toMatch(/signed in through the browser/);
    const keyed = await call("ada", "PUT", `/api/jobs/${made.body.id}/connectors/brave-search/keys`, { BRAVE_API_KEY: "paid-123" });
    expect(keyed.status, JSON.stringify(keyed.body)).toBe(200);
    expect(keyed.body.missingKeys).toEqual({});

    const opened = box(agentId).openedWith.length;
    expect((await call("ada", "POST", `/api/jobs/${made.body.id}/run`)).status).toBe(202);
    const run = await ended(made.body.id);
    expect(run.state).toBe("done");
    // The run's conversation opened with the job's model and connectors, the key in its environment.
    const index = box(agentId).openedWith.findIndex((settings, at) => at >= opened && settings.model === "claude-opus-5-5");
    expect(index).toBeGreaterThanOrEqual(opened);
    const lent = box(agentId).extraWith[index]!;
    expect(lent.map((each) => each.name)).toEqual(["brave-search", "context7"]);
    expect(lent.find((each) => each.name === "brave-search")!.env).toContainEqual({ name: "BRAVE_API_KEY", value: "paid-123" });
    // The skill is named in the run's first message, where the agent's computer keeps it.
    expect(box(agentId).prompted.some((text) => text.includes("/opt/catervas/skills/test-driven-development/SKILL.md"))).toBe(true);
    // The agent's own choice of model is shown as it was.
    const options = (await call("ada", "GET", `/api/agents/${agentId}`)).body.options as { id: string; value: string }[];
    expect(options.find((each) => each.id === "model")?.value).toBe("claude-sonnet-5-5");

    // An ordinary chat with the same agent gets neither the job's model nor its connectors.
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions`)).status).toBe(201);
    expect(box(agentId).openedWith.at(-1)!.model).not.toBe("claude-opus-5-5");
    expect(box(agentId).extraWith.at(-1)).toEqual([]);
    // The job's keys go with it.
    expect((await call("ada", "DELETE", `/api/jobs/${made.body.id}`)).status).toBe(204);
    const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId));
    expect(await runInDurableObject(stub, async (_instance, state) => [...state.storage.kv.list({ prefix: "vault.job/" })].length)).toBe(0);
  });

  it("keeps an agent that only runs jobs without a chat of its own, wakes it for a run, and lets it sleep again", async () => {
    const { groupId, agentId } = await workspace();
    expect((await call("ada", "PATCH", `/api/agents/${agentId}`, { jobsOnly: true })).body.jobsOnly).toBe(true);
    const refused = await call("ada", "POST", `/api/agents/${agentId}/sessions`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/only runs jobs, so it has no chat of its own/);
    const made = await call("ada", "POST", `/api/groups/${groupId}/jobs`, job(agentId));
    expect((await call("ada", "POST", `/api/jobs/${made.body.id}/run`)).status).toBe(202);
    const run = await ended(made.body.id);
    expect(run.state).toBe("done");
    await until(async () => (await call("ada", "GET", `/api/agents/${agentId}`)).body.asleep === true);
    // Once the run has ended, its conversation takes no more messages.
    const late = await call("ada", "POST", `/api/agents/${agentId}/sessions/${run.sessionIds[0]}/prompt`, { text: "hello" });
    expect(late.status).toBe(409);
    // Switched off, it chats again.
    expect((await call("ada", "PATCH", `/api/agents/${agentId}`, { jobsOnly: false })).body.jobsOnly).toBe(false);
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions`)).status).toBe(201);
  });

  it("puts an awake agent to sleep when it is switched to run jobs only, and makes one that only runs jobs", async () => {
    const { groupId, agentId } = await workspace();
    expect((await call("ada", "POST", `/api/agents/${agentId}/start`)).body.asleep).toBe(false);
    expect((await call("ada", "PATCH", `/api/agents/${agentId}`, { jobsOnly: true })).body.asleep).toBe(true);
    const made = await call("ada", "POST", "/api/agents", { name: "Rex", harness: { id: "goose" }, groupId, jobsOnly: true });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ jobsOnly: true, asleep: true });
  });

  it("holds several agents the person talks to in a workspace, and keeps one to talk to after the first is deleted", async () => {
    const { groupId, agentId } = await workspace();
    // A second agent to talk to is made beside Ann (owner, 7 December 2026), and it is not made one that only runs jobs.
    const bea = await call("ada", "POST", "/api/agents", { name: "Bea", harness: { id: "goose" }, groupId });
    expect(bea.status).toBe(201);
    expect(bea.body.jobsOnly).toBe(false);
    expect((await call("ada", "POST", `/api/agents/${bea.body.id}/sessions`)).status).toBe(201);
    // Agents that only run jobs may still be added beside them, and may start talking at any time.
    const rex = await call("ada", "POST", "/api/agents", { name: "Rex", harness: { id: "goose" }, groupId, jobsOnly: true });
    expect(rex.status).toBe(201);
    expect((await call("ada", "PATCH", `/api/agents/${rex.body.id}`, { jobsOnly: false })).body.jobsOnly).toBe(false);
    // The fault of 7 December 2026: the first agent is deleted, and the one made after it can still be talked to.
    expect((await call("ada", "DELETE", `/api/agents/${agentId}`)).status).toBe(204);
    const left = (await call("ada", "GET", "/api/agents")).body.filter((each: { group: { id: string } | null }) => each.group?.id === groupId);
    expect(left.map((each: { name: string }) => each.name).sort()).toEqual(["Bea", "Rex"]);
    expect(left.every((each: { jobsOnly: boolean }) => !each.jobsOnly)).toBe(true);
    expect((await call("ada", "POST", `/api/agents/${bea.body.id}/sessions`)).status).toBe(201);
  });

  it("lets the agent report on the workspace's goal without asking the person", async () => {
    const { groupId, agentId } = await workspace();
    expect((await call("ada", "PATCH", `/api/groups/${groupId}`, { goal: "Ship the guide" })).status).toBe(200);
    const session = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "goal working Half the guide is written." })).status).toBe(202);
    // Ann asks first, as she does for every tool, and Catervas itself allows it, so the person is never asked.
    const goal = await until(async () => {
      const read = (await call("ada", "GET", `/api/groups/${groupId}/goal`)).body;
      return read.state === "working" ? read : null;
    });
    expect(goal).toMatchObject({ text: "Ship the guide", summary: "Half the guide is written." });
    expect((await call("ada", "GET", `/api/agents/${agentId}`)).body.pendingPermissions).toEqual([]);
  });
});

describe("the Inbox on the cloud host", () => {
  it("puts a request first to the person whose message led to it, lists what was answered, and tells open dashboards at once", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
    await call("bo", "GET", "/api/me");
    // Ada's dashboard is open on the workspace.
    const opened = await worker.fetch(`https://catervas.test/api/groups/${groupId}/stream`, { headers: { [STAND_IN_HEADER]: "ada", upgrade: "websocket" } });
    expect(opened.status).toBe(101);
    const socket = opened.webSocket!;
    socket.accept();
    const heard: { type: string; agent?: { id: string; pendingPermissions: { askFirst?: unknown }[] } }[] = [];
    socket.addEventListener("message", (message) => heard.push(JSON.parse(message.data as string)));
    // Bo, a Member, asks the agent for something it must ask about.
    const session = (await call("bo", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("bo", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "ask notes.md" })).status).toBe(202);
    const shown = await until(() => heard.find((each) => each.type === "agent" && each.agent?.id === agentId && each.agent.pendingPermissions.length > 0));
    expect(shown.agent!.pendingPermissions[0]!.askFirst).toEqual({ kind: "person", personId: "bo", name: "Bo" });
    const forBo = (await call("bo", "GET", "/api/approvals")).body;
    expect(forBo.waiting).toEqual([expect.objectContaining({ agentId, groupId, asksYou: true, tool: "Write notes.md" })]);
    expect((await call("ada", "GET", "/api/approvals")).body.waiting[0].asksYou).toBe(false);
    const listed = ((await call("ada", "GET", "/api/agents")).body as { id: string; pendingPermissions: { askFirst: unknown }[] }[]).find((each) => each.id === agentId)!;
    expect(listed.pendingPermissions[0]!.askFirst).toMatchObject({ kind: "person", personId: "bo" });
    // Ada answers it from her Inbox; it is listed as answered, with her name.
    await allow(agentId, "notes.md");
    const answered = await until(async () => ((await call("bo", "GET", "/api/approvals")).body.answered as { by: { name: string }; choiceLabel: string }[])[0]);
    expect(answered).toMatchObject({ by: { name: "Ada" }, choiceLabel: "Allow" });
    // The workspace's object holds the agent's answers and its view, so the Inbox is one call to it, not one call to
    // each agent (scaling study, step 3).
    const inbox = await runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(groupId)), async (instance) => (await instance.inbox())!);
    expect(inbox.answeredBy).toContain(agentId);
    expect(inbox.answered[0]).toMatchObject({ agentId, by: { name: "Ada" }, choiceLabel: "Allow" });
    expect(inbox.views.find((view) => view.id === agentId)?.pendingPermissions).toEqual([]);
    socket.close();
  });
});

describe("one id for each turn, in the logs", () => {
  it("writes the same turn id in the Worker's, the agent's object's, the proxy's and the container's lines for one message", async () => {
    const { agentId } = await workspace();
    const session = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    const lines: { catervas: string; what: string; turn: unknown; agent?: string }[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      if (typeof line === "string" && line.startsWith('{"catervas"')) lines.push(JSON.parse(line));
    });
    try {
      expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "page Turned It works." })).status).toBe(202);
      await allow(agentId, "create_page");
      await until(() => lines.some((line) => line.catervas === "agent" && line.what === "turn.end"));
    } finally {
      spy.mockRestore();
    }
    const turn = lines.find((line) => line.catervas === "worker" && line.what === "message")!.turn as string;
    expect(turn).toMatch(/^trn_[0-9a-f]{16}$/);
    const mine = lines.filter((line) => line.turn === turn).map((line) => `${line.catervas} ${line.what}`);
    expect(mine).toEqual(expect.arrayContaining(["worker message", "agent given", "agent turn.start", "proxy tools", "agent turn.end"]));
    // The container's box program was given the same id.
    expect(StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!.turns).toContain(turn);
    // Nothing a person wrote reaches the logs.
    expect(JSON.stringify(lines)).not.toContain("It works.");
  });
});

describe("the terminal of a cloud agent", () => {
  async function open(who: string, agentId: string, query = "cols=100&rows=30") {
    const answer = await worker.fetch(`https://catervas.test/api/agents/${agentId}/terminal?${query}`, { headers: { [STAND_IN_HEADER]: who, upgrade: "websocket" } });
    return answer;
  }

  it("wakes the agent and gives an Owner a command line in its container, which keeps it awake until it is closed", async () => {
    const { groupId, agentId } = await workspace();
    agentSettings.idleMs = 300;
    const answer = await open("ada", agentId);
    expect(answer.status).toBe(101);
    const socket = answer.webSocket!;
    socket.accept();
    const heard: { type: string; data?: string }[] = [];
    socket.addEventListener("message", (message) => heard.push(JSON.parse(message.data as string)));
    await until(() => heard.some((each) => each.data?.includes("stand-in terminal 100x30")));
    socket.send(JSON.stringify({ type: "input", data: "ls\r" }));
    socket.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    await until(() => heard.some((each) => each.data?.includes("resized 120x40")));
    expect(heard.some((each) => each.data?.includes("ran ls"))).toBe(true);
    // Well past the idle time, the open terminal keeps the agent awake.
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect((await call("ada", "GET", `/api/agents/${agentId}`)).body.asleep).toBe(false);
    socket.send(JSON.stringify({ type: "input", data: "exit\r" }));
    await until(() => heard.some((each) => each.type === "exit"));
    // Closed, it lets the agent sleep after its idle time.
    await until(async () => (await call("ada", "GET", `/api/agents/${agentId}`)).body.asleep === true);
    void groupId;
  });

  it("opens no terminal for a Member, and offers no harness sign-in in one", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
    await call("bo", "GET", "/api/me");
    const member = await open("bo", agentId);
    expect(member.status).toBe(403);
    expect((await member.json()) as { error: string }).toMatchObject({ error: expect.stringContaining("Only an Owner") });
    const signIn = await open("ada", agentId, "signIn=browser");
    const socket = signIn.webSocket!;
    socket.accept();
    const heard: { type: string; error?: string }[] = [];
    socket.addEventListener("message", (message) => heard.push(JSON.parse(message.data as string)));
    const said = await until(() => heard.find((each) => each.type === "error"));
    expect(said.error).toContain("model key");
  });
});

// File types, step 4 (22 November): on the cloud, files a person attached had no way into the agent's container,
// and add_picture and give_file were refused, because code outside the container could not read its files.
describe("files into and out of an agent's container", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n", "latin1");
  const boxOf = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;

  async function upload(agentId: string, name: string, bytes: Uint8Array): Promise<Answer> {
    const response = await worker.fetch(`https://catervas.test/api/agents/${agentId}/uploads?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { [STAND_IN_HEADER]: "ada", "content-type": "application/octet-stream" },
      body: bytes,
    });
    const text = await response.text();
    return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
  }

  /** Open a conversation, say something in it, and give back the agent's words once its reply has ended. */
  async function say(agentId: string, text: string, answerFirst?: string): Promise<{ sessionId: string; words: string; events: { sessionId: string | null; event: Record<string, unknown> }[] }> {
    const sessionId = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${sessionId}/prompt`, { text })).status).toBe(202);
    if (answerFirst) await allow(agentId, answerFirst);
    const events = await until(async () => {
      const all = (await call("ada", "GET", `/api/agents/${agentId}/events?after=0&limit=2000`)).body as { sessionId: string | null; event: Record<string, unknown> }[];
      return all.some((each) => each.sessionId === sessionId && each.event.type === "turn.end") ? all : null;
    });
    const words = events.filter((each) => each.sessionId === sessionId && each.event.type === "message.delta" && each.event.role === "assistant").map((each) => each.event.text).join("");
    return { sessionId, words, events };
  }

  it("writes a person's attached file into the agent's project folder, and says where it is", async () => {
    const { agentId } = await workspace();
    const sent = await upload(agentId, "budget.pdf", PDF);
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body).toMatchObject({ name: "budget.pdf", bytes: PDF.length, group: "document" });
    const sessionId = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${sessionId}/prompt`, { text: "", uploads: [sent.body.id] })).status).toBe(202);
    const where = await until(() => [...boxOf(agentId).disk.project.keys()].find((file) => /^attachments\/[0-9a-f]{8}\/budget\.pdf$/.test(file)));
    expect(Buffer.from(boxOf(agentId).disk.project.get(where)!, "latin1").equals(PDF)).toBe(true);
    // The message the agent was given names the file where the agent sees it.
    const told = await until(async () => {
      const all = (await call("ada", "GET", `/api/agents/${agentId}/events?after=0&limit=2000`)).body as { event: { type: string; role?: string; text?: string } }[];
      return all.map((each) => (each.event.type === "message.delta" ? (each.event.text ?? "") : "")).join("").includes(`/workspace/${where}`);
    });
    expect(told).toBe(true);
    // The upload was used, so a second message cannot name it again.
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${sessionId}/prompt`, { text: "again", uploads: [sent.body.id] })).status).toBe(400);
  });

  it("refuses a file over 20 MB, and one whose bytes are not what its name says", async () => {
    const { agentId } = await workspace();
    expect((await upload(agentId, "big.pdf", new Uint8Array(21 * 1024 * 1024))).status).toBe(413);
    const lying = await upload(agentId, "program.pdf", Buffer.from("MZ not a pdf"));
    expect(lying.status).toBe(400);
  });

  it("hands a file from the container to the person, as a card in the same conversation and a download", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "POST", `/api/agents/${agentId}/start`);
    await until(() => boxOf(agentId)?.running);
    boxOf(agentId).disk.project.set("report-edited.pdf", PDF.toString("latin1"));
    const given = await say(agentId, "give report-edited.pdf", "give_file");
    expect(given.words).toContain("The person can now download report-edited.pdf");
    const card = given.events.find((each) => each.event.type === "file.given");
    expect(card?.sessionId).toBe(given.sessionId);
    expect(card?.event).toMatchObject({ groupId, name: "report-edited.pdf", fileType: "application/pdf" });
    const download = await worker.fetch(`https://catervas.test/api/groups/${groupId}/files/${card!.event.fileId as string}`, { headers: { [STAND_IN_HEADER]: "ada" } });
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toContain("attachment");
    expect(Buffer.from(await download.arrayBuffer()).equals(PDF)).toBe(true);
  });

  // Since 2026-11-27 agents in the cloud ask in the chat too, as on a person's own computer since pull request 319.
  it("shows the agent's questions as a card in the chat, lists them on Waiting on you, and gives the answers as the person's message", async () => {
    const { agentId } = await workspace();
    await call("ada", "POST", `/api/agents/${agentId}/start`);
    await until(() => boxOf(agentId)?.running);
    const asked = await say(agentId, "askchat Shall I write the summary?", "ask_in_chat");
    const card = asked.events.find((each) => each.sessionId === asked.sessionId && each.event.type === "question.asked");
    expect(card?.event).toMatchObject({ questions: [{ question: "Shall I write the summary?", kind: "yes-no", choices: ["Yes", "No"] }] });
    const questionId = card!.event.id as string;
    // Waiting on you lists it, under "Asked in a chat".
    const view = await until(async () => {
      const agent = (await call("ada", "GET", `/api/agents/${agentId}`)).body;
      return agent.chatQuestions?.length === 1 ? agent : null;
    });
    expect(view.chatQuestions[0]).toMatchObject({ id: questionId, sessionId: asked.sessionId });
    // An answer that misses the question is refused in words; a right one goes to the agent as the person's message.
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${asked.sessionId}/questions/${questionId}`, { answers: [] })).status).toBe(400);
    const answered = await call("ada", "POST", `/api/agents/${agentId}/sessions/${asked.sessionId}/questions/${questionId}`, { answers: [{ picked: ["Yes"] }] });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${asked.sessionId}/questions/${questionId}`, { answers: [{ picked: ["No"] }] })).status).toBe(409);
    const after = await until(async () => {
      const all = (await call("ada", "GET", `/api/agents/${agentId}/events?session=${asked.sessionId}&limit=2000`)).body as { event: { type: string; role?: string; text?: string; name?: string } }[];
      return all.some((each) => each.event.type === "message.delta" && each.event.role === "user" && /Shall I write the summary\?/.test(each.event.text ?? "") && /Yes/.test(each.event.text ?? "")) ? all : null;
    });
    expect(after.find((each) => each.event.type === "question.answered")?.event).toMatchObject({ name: "Ada" });
    expect((await call("ada", "GET", `/api/agents/${agentId}`)).body.chatQuestions).toEqual([]);
  });

  // Owner, 8 December 2026: an agent asks the person to sign in to a connector, with a Sign in button in the chat.
  it("shows a Sign in card for a connector the agent holds, and refuses one it does not hold", async () => {
    const { agentId } = await workspace();
    expect((await call("ada", "POST", `/api/agents/${agentId}/connectors/from-library`, { name: "notion" })).status).toBe(201);
    await call("ada", "POST", `/api/agents/${agentId}/start`);
    await until(() => boxOf(agentId)?.running);
    const asked = await say(agentId, "asksignin notion Sign in so that I can read your notes.", "ask_to_sign_in");
    expect(asked.words).toContain("button to sign in to Notion");
    const card = asked.events.find((each) => each.sessionId === asked.sessionId && each.event.type === "question.asked");
    expect(card?.event).toMatchObject({
      questions: [{ question: "Sign in so that I can read your notes.", kind: "sign-in", choices: ["I signed in", "Not now"], connector: { name: "notion", title: "Notion", workspace: false } }],
    });
    const questionId = card!.event.id as string;
    const answered = await call("ada", "POST", `/api/agents/${agentId}/sessions/${asked.sessionId}/questions/${questionId}`, { answers: [{ picked: ["I signed in"] }] });
    expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    await until(async () => {
      const all = (await call("ada", "GET", `/api/agents/${agentId}/events?session=${asked.sessionId}&limit=2000`)).body as { event: { type: string; role?: string; text?: string } }[];
      return all.some((each) => each.event.type === "message.delta" && each.event.role === "user" && each.event.text === "Sign in to Notion (connector notion): I signed in") ? all : null;
    });
    const refused = await say(agentId, "asksignin nosuch Sign in.", "ask_to_sign_in");
    expect(refused.words).toContain('no connector named "nosuch"; yours are notion');
    expect(refused.events.some((each) => each.sessionId === refused.sessionId && each.event.type === "question.asked")).toBe(false);
    // Card kcard_8d973d82e8: a library service with a browser sign-in and no key gets a card that adds it first.
    const adding = await say(agentId, "asksignin linear Add Linear so that I can read your issues.", "ask_to_sign_in");
    expect(adding.words).toContain("button to sign in to Linear");
    const addCard = adding.events.find((each) => each.sessionId === adding.sessionId && each.event.type === "question.asked");
    expect(addCard?.event).toMatchObject({ questions: [{ kind: "sign-in", connector: { name: "linear", title: "Linear", workspace: false, add: true } }] });
    const held = (await call("ada", "GET", `/api/agents/${agentId}/connectors`)).body as { name: string }[];
    expect(held.map((each) => each.name)).toEqual(["notion"]);
  });

  it("shows a question put on Waiting on you as its card in the chat it was asked from", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "POST", `/api/agents/${agentId}/start`);
    await until(() => boxOf(agentId)?.running);
    const asked = await say(agentId, "askperson Is the draft ready to send?", "ask_the_person");
    expect(asked.words).toContain("in this chat too");
    const card = await until(async () => {
      const all = (await call("ada", "GET", `/api/agents/${agentId}/events?session=${asked.sessionId}&limit=2000`)).body as { event: { type: string; groupId?: string; cardId?: string } }[];
      return all.find((each) => each.event.type === "card.asked");
    });
    expect(card.event.groupId).toBe(groupId);
    expect(typeof card.event.cardId).toBe("string");
  });

  it("adds a picture from the container to the workspace", async () => {
    const { groupId, agentId } = await workspace();
    await call("ada", "POST", `/api/agents/${agentId}/start`);
    await until(() => boxOf(agentId)?.running);
    boxOf(agentId).disk.project.set("dot.png", PNG.toString("latin1"));
    const added = await say(agentId, "picture dot.png", "add_picture");
    expect(added.words).toMatch(/"width": ?1/);
    const listed = (await call("ada", "GET", `/api/groups/${groupId}/files`)).body as { name: string; type: string }[];
    expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({ name: "dot.png", type: "image/png" })]));
  });

  it("refuses a path outside the project folder, a link that leads out, and a file over 20 MB", async () => {
    const { agentId } = await workspace();
    await call("ada", "POST", `/api/agents/${agentId}/start`);
    await until(() => boxOf(agentId)?.running);
    expect((await say(agentId, "give ../etc/passwd", "give_file")).words).toContain("is not inside your project folder");
    boxOf(agentId).links.set("out.pdf", "/etc/shadow");
    expect((await say(agentId, "give out.pdf", "give_file")).words).toContain("is not inside your project folder");
    boxOf(agentId).disk.project.set("huge.pdf", "x".repeat(21 * 1024 * 1024));
    expect((await say(agentId, "give huge.pdf", "give_file")).words).toMatch(/too large|larger than|20 MB/i);
  });
});
