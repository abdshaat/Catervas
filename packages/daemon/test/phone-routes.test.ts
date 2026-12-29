import { describe, expect, it } from "vitest";
import { ROUTE_ACCESS } from "../src/access.js";
import { PHONE_ROUTES, phoneRoute } from "../src/phones/phone-routes.js";
import { boot, tempHome } from "./helpers.js";
import { phoneCommands } from "../src/phones/phone-commands.js";
import { askedInput } from "../src/manager-shared.js";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import { buildTranscript } from "../../web/src/chatLogic.js";
import { TOOL_TEXT_LIMIT, phoneAgent, phoneAnswer, phoneEvent, phoneEvents, phoneLive } from "../src/phones/phone-views.js";

/* A phone controls agents from far away, so what it may ask is a short list, and everything else is refused. */
describe("what a phone may ask", () => {
  it("is this list. Read phone-routes.ts before you add to it", () => {
    expect([...PHONE_ROUTES].sort()).toEqual([
      "GET /api/agents",
      "GET /api/agents/:id",
      "GET /api/agents/:id/commands",
      "GET /api/agents/:id/plan",
      "GET /api/agents/:id/sessions",
      "GET /api/agents/:id/sessions/:session/about",
      "GET /api/agents/:id/sessions/:session/commands",
      "GET /api/agents/:id/sessions/:session/history",
      "GET /api/agents/:id/sessions/:session/sent/:event/:index/:piece",
      "GET /api/agents/:id/sessions/:session/steps/:event",
      "GET /api/groups",
      "GET /api/groups/:id/artifacts",
      "GET /api/groups/:id/artifacts/:artifact",
      "GET /api/groups/:id/given/:file/:piece",
      "GET /api/groups/:id/jobs",
      "GET /api/groups/:id/messages/search",
      "GET /api/groups/:id/threads",
      "GET /api/harnesses",
      "POST /api/agents/:id/permissions/:permission",
      "POST /api/agents/:id/plan/code",
      "POST /api/agents/:id/plan/sign-in",
      "POST /api/agents/:id/plan/stop",
      "POST /api/agents/:id/sessions",
      "POST /api/agents/:id/sessions/:session/cancel",
      "POST /api/agents/:id/sessions/:session/prompt",
      "POST /api/agents/:id/sessions/:session/questions/:question",
      "POST /api/agents/:id/sessions/:session/settle",
      "POST /api/agents/:id/sessions/:session/steer",
      "POST /api/agents/:id/sessions/:session/waiting/:message/take-back",
      "POST /api/agents/:id/start",
      "POST /api/agents/:id/stop",
      "POST /api/jobs/:id/run",
      "POST /api/new-workspace",
      "PUT /api/agents/:id/sessions/:session/choice",
      "PUT /api/agents/:id/uploads/:upload",
      "PUT /api/jobs/:id/switch",
    ]);
  });

  it("names only routes of Catervas, and none of this computer's own settings", () => {
    for (const route of PHONE_ROUTES) {
      expect(ROUTE_ACCESS[route], route).toBeDefined();
      expect(["machine", "open", "agent-secret"], route).not.toContain(ROUTE_ACCESS[route]);
    }
  });

  it("finds the route of an allowed call", () => {
    expect(phoneRoute("GET", "/api/agents")).toBe("GET /api/agents");
    expect(phoneRoute("POST", "/api/agents/ag_1/sessions/ses_2/prompt")).toBe("POST /api/agents/:id/sessions/:session/prompt");
    expect(phoneRoute("POST", "/api/agents/ag_1/permissions/perm_3")).toBe("POST /api/agents/:id/permissions/:permission");
    expect(phoneRoute("GET", "/api/agents/ag_1/sessions/ses_2/history?before=120")).toBe("GET /api/agents/:id/sessions/:session/history");
  });

  it.each([
    ["GET", "/api/phones"],
    ["PUT", "/api/phones"],
    ["DELETE", "/api/agents/ag_1"],
    ["PATCH", "/api/agents/ag_1"],
    ["POST", "/api/agents"],
    ["GET", "/api/agents/ag_1/export"],
    ["GET", "/api/agents/ag_1/model-center"],
    // The model and the effort of one thread have a route of their own. The mode, and the whole agent, are for the computer.
    ["PUT", "/api/agents/ag_1/options/mode"],
    ["PUT", "/api/agents/ag_1/sessions/ses_2/options/mode"],
    // Keys, and what a sign-in left behind, are for the computer only. So is everything that takes something away.
    ["POST", "/api/agents/ag_1/model-center/keys"],
    ["DELETE", "/api/agents/ag_1/claude-connectors/account"],
    ["PATCH", "/api/groups/grp_1"],
    ["DELETE", "/api/groups/grp_1"],
    ["POST", "/api/groups"],
    ["GET", "/api/items/page_1"],
    ["PUT", "/api/items/page_1/content"],
    ["DELETE", "/api/items/page_1"],
    ["PUT", "/api/jobs/job_1"],
    // An app from before 25 December 2026 still asks for the services of a workspace, which left with the connectors.
    ["GET", "/api/groups/grp_1/services"],
    ["POST", "/api/groups/grp_1/services/notion/sign-in"],
    ["POST", "/api/services/signed-in"],
    ["GET", "/api/agents/ag_1/terminal"],
    ["GET", "/api/stream"],
    ["GET", "/agent/ag_1/git"],
    ["POST", "/mcp/ag_1/x"],
    ["POST", "/api/auth"],
    // Ways to write an address that could end somewhere else.
    ["GET", "/api/agents/../phones"],
    ["GET", "/api/agents/.."],
    ["GET", "/api/agents/%2e%2e/phones"],
    ["GET", "/api/agents/ag_1?x=1"],
    ["GET", "/api/agents/ag_1#x"],
    ["GET", "/api/agents/ag_1/"],
    ["GET", "//evil.example/api/agents"],
    ["GET", "@evil.example/api/agents"],
    ["GET", "/api/agents\n"],
    ["get", "/api/agents"],
    ["GET", "/api/agents/ag_1/sessions/ses_2/history?before=1&x=2"],
    // Files are named by a number of the thread or an id, never by a place on the computer.
    ["GET", "/api/agents/ag_1/sessions/ses_2/sent/4/0/../0"],
    ["GET", "/api/agents/ag_1/sessions/ses_2/sent/4/0/0?path=x"],
    ["GET", "/api/groups/grp_1/given/file_1/0/more"],
    ["GET", "/api/groups/grp_1/files/file_1"],
    ["POST", "/api/agents/ag_1/uploads"],
    ["DELETE", "/api/agents/ag_1/uploads/0123456789abcdef01234567"],
    ["GET", "/api/groups/grp_1/messages/search"],
    ["GET", "/api/groups/grp_1/messages/search?words=menu&agent=ag_9"],
    ["GET", "/api/groups/grp_1/messages/search?words=a b"],
  ])("refuses %s %j", (method, path) => {
    expect(phoneRoute(method, path)).toBeNull();
  });
});

describe("a copy of Catervas that names no relay", () => {
  it("offers no phones and refuses to switch them on", async () => {
    const before = process.env.CATERVAS_PHONE_RELAY;
    delete process.env.CATERVAS_PHONE_RELAY;
    const client = await boot(tempHome(), undefined, { accounts: "http://127.0.0.1:9" });
    try {
      expect(await client.call("GET", "/api/phones")).toMatchObject({ offered: false, online: null });
      await expect(client.call("PUT", "/api/phones", { on: true })).rejects.toMatchObject({ status: 404 });
    } finally {
      if (before !== undefined) process.env.CATERVAS_PHONE_RELAY = before;
      await client.daemon.close();
    }
  });
});

describe("what a phone is shown", () => {
  const stored = (event: object) => ({ seq: 1, sessionId: "ses_1", ts: 1, event }) as never;

  it("gets the start of a long tool output, and the rest stays on the computer", () => {
    const long = "x".repeat(TOOL_TEXT_LIMIT * 3);
    const { event } = phoneEvent(stored({ type: "tool.update", id: "t", status: "ok", output: long })) as { event: { output: string } };
    expect(event.output.length).toBeLessThan(TOOL_TEXT_LIMIT + 60);
    expect(event.output).toContain("The rest is on your computer");
    const short = stored({ type: "tool.update", id: "t", status: "ok", output: { lines: 3 } });
    expect(phoneEvent(short)).toEqual(short);
  });

  describe("of the steps of an agent", () => {
    const history = "GET /api/agents/:id/sessions/:session/history";
    const events = (...all: AgentEvent[]): StoredEvent[] => all.map((event, at) => ({ seq: at + 1, sessionId: "ses_1", ts: 1, event }));
    const sent = (all: StoredEvent[]) => (phoneAnswer(history, { events: all, more: false }) as { events: StoredEvent[] }).events;
    /** All that a phone's screen reads: a thread's items without what goes into a step and what comes out of it. */
    const onScreen = (all: StoredEvent[]) => buildTranscript(all, "ses_1").items.map((item) => (item.kind === "tool" ? { ...item, input: 0, output: 0, changes: 0 } : item));
    const text = (words: string) => ({ content: [{ type: "content", content: { type: "text", text: words } }] });
    const step = (id: string, name: string, kind: "execute" | "other" | "switch_mode", output: string, status: "ok" | "failed" = "ok"): AgentEvent[] => [
      { type: "tool.call", id, name, kind, input: {} },
      { type: "tool.update", id, status: "running", ...(kind === "execute" && { name: `cat ${id}` }), input: { command: "cat " + "a".repeat(500) } },
      { type: "tool.update", id, status, output: text(output) },
    ];

    it("gets their names and how they ended, and not what they put out, which no screen of a phone shows", () => {
      const all = events({ type: "turn.start" }, ...step("t1", "Terminal", "execute", "y".repeat(3_000)), ...step("t2", "Terminal", "execute", "no", "failed"), ...step("t3", "mcp__catervas-workspace__read_page", "other", "z".repeat(3_000)), { type: "message.delta", role: "assistant", text: "Done." }, { type: "turn.end", reason: "done" });
      expect(sent(all).map((each) => each.seq)).toEqual(all.map((each) => each.seq));
      expect(onScreen(sent(all))).toEqual(onScreen(all));
      expect(sent(all).filter(({ event }) => "input" in event || "output" in event)).toEqual([]);
      expect(JSON.stringify(sent(all)).length).toBeLessThan(2_500);
    });

    it("gets a plan that waits for the person's yes, in what came out of the step too", () => {
      const all = events(...step("t1", "Approve Plan", "switch_mode", "1. Write hello.txt"), { type: "permission.request", id: "p1", tool: "Approve Plan", toolKind: "switch_mode", toolCallId: "t1", options: [] });
      expect(onScreen(sent(all)).find((item) => item.kind === "permission")).toMatchObject({ detail: "1. Write hello.txt" });
    });

    it("gets the card of a Notion page that a step made", () => {
      const all = events({ type: "turn.start" }, ...step("t1", "mcp__notion__notion-create-pages", "other", '{"title": "Plan", "url": "https://www.notion.so/Plan-0123456789abcdef0123456789abcdef"}'), { type: "turn.end", reason: "done" });
      expect(onScreen(sent(all)).filter((item) => item.kind === "outside")).toHaveLength(1);
      expect(onScreen(sent(all))).toEqual(onScreen(all));
    });

    it("gets the same while the agent works, and what came out of a step whose call it does not know", () => {
      const live = phoneEvents();
      const all = events({ type: "turn.start" }, ...step("t1", "Terminal", "execute", "y".repeat(3_000)));
      expect(all.map(live)).toEqual(sent(all));
      const unknown = events({ type: "tool.update", id: "t9", status: "ok", output: text("late") })[0]!;
      expect(live(unknown)).toEqual(unknown);
    });

    it("gets a plan whole, also when its number was the number of another step before", () => {
      const live = phoneEvents();
      const plan = { type: "tool.call", id: "t1", name: "Plan", kind: "switch_mode", input: { plan: "1. Look" } };
      const [, call, end] = events({ type: "tool.call", id: "t1", name: "Terminal", kind: "execute", input: {} }, plan, { type: "tool.update", id: "t1", status: "ok", output: text("1. Look") }).map((each) => [each, live(each)]);
      expect(call![1]).toEqual(call![0]);
      expect(end![1]).toEqual(end![0]);
    });

    it("gets a step of no known kind as before, because it can be a plan", () => {
      const [call, , end] = events({ type: "tool.call", id: "t1", name: "Plan", kind: "other" }, { type: "tool.update", id: "t1", status: "running" }, { type: "tool.update", id: "t1", status: "ok", output: text("1. Look") });
      const live = phoneEvents();
      live(call!);
      expect(live(end!)).toEqual(end);
    });
  });

  it("gets no raw report of the agent's program, and still its number", () => {
    expect(phoneEvent(stored({ type: "raw", harness: "codex", payload: { folder: "/home/maya/private" } }))).toEqual(stored({ type: "raw", harness: "codex", payload: null }));
  });

  it("gets of a thread's record only what a list of threads needs", () => {
    const record = { id: "ses_1", title: "Launch", live: true, resumable: true, createdAt: 1, lastActiveAt: 2, status: "done", waitingForResult: false };
    const more = { pushed: true, pullRequest: { url: "x" }, job: { runId: "run_1", name: "Nightly" }, choices: { model: "opus" }, options: [{ id: "mode" }] };
    expect(phoneAnswer("GET /api/agents/:id/sessions", [{ ...record, ...more }])).toEqual([record]);
    expect(phoneAnswer("POST /api/agents/:id/sessions", { ...record, ...more })).toEqual({ id: "ses_1" });
  });

  it("gets of the threads of a workspace only what its lists show, and of its requests one line that says what came of them", () => {
    const request = { id: "req_1", agentId: "ag_1", sessionId: "ses_1", words: "Correct the menu", code: true, state: "settled", result: "\n  Corrected in [the menu](https://example.com/1).\nThe second line.", pullRequests: [{ url: "x" }], createdAt: 1, endedAt: 2 };
    const open = { ...request, state: "open", result: null, endedAt: null };
    const earlier = { ...request, result: "The first try.", endedAt: 1 };
    const silent = { ...request, result: " ", endedAt: 3 };
    const thread = { agentId: "ag_1", sessionId: "ses_1", agentName: "Maya's agent", title: "Menu", lastActiveAt: 3, state: { settled: true }, settledByPersonAt: 4 };
    const all = [earlier, request, silent, open];
    const short = [
      { state: "settled", result: null, endedAt: 1 },
      { state: "settled", result: "Corrected in [the menu](https://example.com/1).", endedAt: 2 },
      { state: "settled", result: null, endedAt: 3 },
      { state: "open", result: null, endedAt: null },
    ];
    expect(phoneAnswer("GET /api/groups/:id/threads", { threads: [{ ...thread, requests: all, otherPullRequests: [{ url: "y" }] }] })).toEqual({ threads: [{ ...thread, requests: short }] });
    const closed = [request, { ...request, state: "closed", endedAt: 5 }];
    expect(phoneAnswer("GET /api/groups/:id/threads", { threads: [{ ...thread, requests: closed }] })).toMatchObject({ threads: [{ requests: [{ result: null }, { state: "closed", endedAt: 5 }] }] });
    const row = { agentId: "ag_1", sessionId: "ses_1", title: "Menu", lastActiveAt: 3 };
    expect(phoneAnswer("GET /api/groups/:id/threads", { threads: [row] })).toEqual({ threads: [row] });
  });

  it("gets the news of a changed thread with the thread as its lists show it", () => {
    const thread = { agentId: "ag_1", sessionId: "ses_1", agentName: "Maya's agent", title: "Menu", lastActiveAt: 3, state: { settled: true }, settledByPersonAt: 4, requests: [{ id: "req_1", words: "Correct the menu", state: "settled", result: "Done.\nMore.", endedAt: 2 }], otherPullRequests: [{ url: "y" }] };
    const news = { type: "threads", groupId: "grp_1", agentId: "ag_1", sessionId: "ses_1" };
    const [listed] = (phoneAnswer("GET /api/groups/:id/threads", { threads: [thread] }) as { threads: unknown[] }).threads;
    expect(phoneLive({ ...news, at: 7, thread, session: { id: "ses_1", options: ["private"] } })).toEqual({ ...news, thread: listed });
    expect(phoneLive({ ...news, at: 8, thread: null, session: null })).toEqual({ ...news, thread: null });
    expect(phoneLive(news)).toEqual(news);
  });

  it("gets with an approval what the call was given, and is told when that is only the start", () => {
    const asked = (extra: object) => ({ harness: { id: "claude-code" }, pendingPermissions: [{ id: "p", sessionId: "s", tool: "Write notes.md", options: [], ...extra }] }) as never;
    const short = askedInput({ input: { file_path: "notes.md", content: "Hello" } });
    expect(short).toEqual({ input: '{\n  "file_path": "notes.md",\n  "content": "Hello"\n}' });
    expect(phoneAgent(asked(short)).pendingPermissions).toEqual([{ id: "p", sessionId: "s", tool: "Write notes.md", options: [], ...short }]);
    const long = askedInput({ input: { content: "x".repeat(50_000) } });
    expect(long.input!.length).toBe(4_000);
    expect(phoneAgent(asked(long)).pendingPermissions[0]).toMatchObject({ inputCut: true });
    expect(phoneAgent(asked({ ...short, askedBy: "agent_1" })).pendingPermissions[0]).toMatchObject({ askedBy: "agent_1" });
    expect(phoneAgent(asked({ ...short, warnings: ["This deletes a branch on GitHub."] })).pendingPermissions[0]).toMatchObject({ warnings: ["This deletes a branch on GitHub."] });
    // A program that sends no input with its question, and a plan, which the thread shows whole.
    expect(askedInput({})).toEqual({});
    expect(askedInput({ input: { plan: "Do it" }, toolKind: "switch_mode" })).toEqual({});
  });

  it("gets the messages that wait for the agent, with the names of their files and no place on this computer", () => {
    const waiting = { id: "m1", sessionId: "s", text: "And the footer", files: [{ id: "0123456789abcdef01234567", name: "footer.png", bytes: 12, group: "picture" }], at: 5, problem: null, choices: [{ option: "model", value: "x" }] };
    const view = phoneAgent({ harness: { id: "claude-code" }, pendingPermissions: [], waitingMessages: [waiting] } as never) as { waitingMessages?: unknown };
    expect(view.waitingMessages).toEqual([{ id: "m1", sessionId: "s", text: "And the footer", files: [{ name: "footer.png", bytes: 12 }], problem: null }]);
  });

  it("hears only the kinds of change its screens use", () => {
    for (const type of ["first-use", "new-device", "spending", "chatgptConnectors", undefined]) expect(phoneLive({ type })).toBeNull();
    expect(phoneLive({ type: "removed", agentId: "ag_1", secret: "x" })).toEqual({ type: "removed", agentId: "ag_1" });
    // Of a sign-in, a page and the schedule it hears only that they changed.
    expect(phoneLive({ type: "claudeConnectors", agentId: "ag_1", account: "x" })).toEqual({ type: "plan", agentId: "ag_1" });
    expect(phoneLive({ type: "itemChanged", groupId: "grp_1", id: "page_1", entry: { name: "x" } })).toEqual({ type: "artifacts", groupId: "grp_1" });
    expect(phoneLive({ type: "jobs", jobs: [{ name: "x" }] })).toEqual({ type: "jobs" });
  });
});

describe("the / menu of a phone", () => {
  const option = (id: string, category: string, value: string, values: string[]) => ({ id, name: id, description: null, category, value, choices: values.map((each) => ({ value: each, name: each, description: null })) });
  const agent = (extra: object = {}) => ({ commands: [{ name: "compact", description: "x".repeat(900), hint: null, secret: "no" }], options: [option("mode", "mode", "auto", ["auto", "ask"]), option("effort", "thought_level", "low", ["low", "high"])], ...extra }) as never;

  it("holds the names, a short description and the choices, and nothing of the agent's mode", () => {
    const read = phoneCommands(agent(), null);
    expect(Object.keys(read.listed[0]!).sort()).toEqual(["description", "hint", "name"]);
    expect(read.listed[0]!.description.length).toBeLessThanOrEqual(201);
    expect(read.effort!.choices.map((each) => each.value)).toEqual(["low", "high"]);
    expect(JSON.stringify(read)).not.toContain("ask");
    expect(read.model).toBeNull();
  });
});

it("grants a browser the threads, artifacts and jobs of the main computer, and nothing that a phone alone may do", async () => {
  const { dashboardRoute } = await import("../src/phones/phone-routes.js");
  const taken = PHONE_ROUTES.filter((route) => {
    const [method, path] = route.split(" ") as [string, string];
    return dashboardRoute(method, path.replace(/:[a-z]+/g, "x1")) !== null;
  });
  expect(taken).toEqual([
    "GET /api/groups",
    "GET /api/agents",
    "GET /api/groups/:id/threads",
    "GET /api/agents/:id/sessions/:session/history",
    "POST /api/agents/:id/sessions",
    "POST /api/agents/:id/sessions/:session/prompt",
    "POST /api/agents/:id/sessions/:session/steer",
    "POST /api/agents/:id/sessions/:session/waiting/:message/take-back",
    "POST /api/agents/:id/sessions/:session/cancel",
    "POST /api/agents/:id/sessions/:session/settle",
    "POST /api/agents/:id/sessions/:session/questions/:question",
    "POST /api/agents/:id/permissions/:permission",
    "POST /api/agents/:id/start",
    "POST /api/agents/:id/stop",
    "GET /api/agents/:id/commands",
    "GET /api/agents/:id/sessions/:session/commands",
    "PUT /api/agents/:id/sessions/:session/choice",
    "PUT /api/agents/:id/uploads/:upload",
    "GET /api/agents/:id/sessions/:session/sent/:event/:index/:piece",
    "GET /api/groups/:id/given/:file/:piece",
    "GET /api/agents/:id/sessions/:session/steps/:event",
    "GET /api/agents/:id/sessions/:session/about",
    "GET /api/groups/:id/artifacts",
    "GET /api/groups/:id/artifacts/:artifact",
    "GET /api/groups/:id/jobs",
    "PUT /api/jobs/:id/switch",
    "POST /api/jobs/:id/run",
  ]);
  expect(dashboardRoute("POST", "/api/groups/g/services/mail/sign-in")).toBeNull();
  expect(dashboardRoute("GET", "/api/agents/a/plan")).toBeNull();
  expect(dashboardRoute("GET", "/api/groups/g/messages/search?words=menu")).toBe("GET /api/groups/:id/messages/search");
  expect(dashboardRoute("PUT", "/api/agents/a/options/mode")).toBeNull();
  expect(dashboardRoute("POST", "/api/new-workspace")).toBeNull();
  expect(dashboardRoute("GET", "/api/account")).toBeNull();
  expect(dashboardRoute("DELETE", "/api/jobs/j")).toBeNull();
});

it("shows a browser the steps, plans and problems of a thread, and no thought, no report and nothing of a subagent", async () => {
  const { visibleEvent } = await import("../src/phones/dashboard-calls.js");
  const shows = (event: object) => visibleEvent({ seq: 1, ts: 1, sessionId: "s", event } as never);
  for (const event of [
    { type: "message.delta", role: "assistant", text: "Hello" },
    { type: "tool.call", id: "t", name: "Read", kind: "read" },
    { type: "tool.update", id: "t", status: "ok" },
    { type: "plan.update", steps: [] },
    { type: "error", message: "It stopped." },
    { type: "question.asked", id: "q", questions: [] },
    { type: "item.changed", groupId: "g", itemId: "i", name: "Plan", kind: "page", made: true },
  ]) expect(shows(event), event.type).toBe(true);
  for (const event of [
    { type: "thought.delta", text: "Hm" },
    { type: "raw", harness: "codex", payload: {} },
    { type: "usage", inputTokens: 1, outputTokens: 1 },
    { type: "commands.update", commands: [] },
    { type: "options.update", options: [] },
    { type: "message.delta", role: "assistant", text: "x", parent: "t" },
    { type: "tool.call", id: "t", name: "Read", kind: "read", parent: "t0" },
  ]) expect(shows(event), event.type).toBe(false);
});

describe("the calls of a browser", () => {
  const thread = { agentId: "ag_1", sessionId: "ses_1", agentName: "Maya", title: "Menu", lastActiveAt: 3, state: { settled: false, reason: "idle", detail: null }, requests: [] };
  async function calls() {
    const { dashboardCalls } = await import("../src/phones/dashboard-calls.js");
    const asked: string[] = [];
    const taken = new Map<string, string>();
    const store = {
      browserReceipt: () => undefined,
      claimBrowserAction: (_device: string, once: string, _print: string, work: string) => (taken.has(once) ? false : (taken.set(once, work), true)),
      takeBrowserAction: (_device: string, once: string) => taken.get(once),
      finishBrowserAction() {},
    };
    const scope = { store, group: (id: string) => id === "grp_1", agent: (id: string) => id === "ag_1", job: (id: string) => id === "job_1" };
    const events = [
      { seq: 4, ts: 1, sessionId: "ses_1", event: { type: "thought.delta", text: "Hm" } },
      { seq: 5, ts: 1, sessionId: "ses_1", event: { type: "tool.call", id: "t", name: "Terminal", kind: "execute", input: { command: "cat .env" } } },
      { seq: 6, ts: 1, sessionId: "ses_1", event: { type: "tool.update", id: "t", status: "ok", output: "KEY=secret" } },
      // Its call came before what is read here.
      { seq: 7, ts: 1, sessionId: "ses_1", event: { type: "tool.update", id: "earlier", status: "ok", output: "KEY=secret" } },
      { seq: 8, ts: 1, sessionId: "ses_1", event: { type: "tool.call", id: "o", name: "Look", kind: "other", input: { path: ".env" } } },
      { seq: 9, ts: 1, sessionId: "ses_1", event: { type: "tool.call", id: "p", name: "Plan", kind: "switch_mode", input: { plan: "Read, then write" } } },
    ];
    const local = async (method: string, path: string) => {
      asked.push(`${method} ${path}`);
      if (path.endsWith("/threads")) return { status: 200, body: { threads: [thread, { ...thread, agentId: "ag_9" }] } };
      if (path.includes("/history")) return { status: 200, body: { events, more: true } };
      return { status: 200, body: { ok: true } };
    };
    return { asked, ...dashboardCalls(scope as never, "web_1", local as never) };
  }

  it("reach only the jobs and the artifacts of a workspace that the browser may see", async () => {
    const { answer, answerOnce, asked } = await calls();
    expect((await answer("PUT", "/api/jobs/job_9/switch", { on: false })).status).toBe(403);
    expect((await answerOnce("web_1", "once-1", "POST", "/api/jobs/job_9/run", undefined)).status).toBe(403);
    expect((await answer("GET", "/api/groups/grp_9/artifacts", undefined)).status).toBe(403);
    expect((await answer("GET", "/api/groups/grp_9/artifacts/page_1", undefined)).status).toBe(403);
    expect((await answerOnce("web_1", "once-2", "POST", "/api/agents/ag_9/sessions/s/settle", undefined)).status).toBe(403);
    expect((await answerOnce("web_2", "once-3", "POST", "/api/jobs/job_1/run", undefined)).status).toBe(403);
    expect(asked).toEqual([]);
    expect((await answer("PUT", "/api/jobs/job_1/switch", { on: false })).status).toBe(200);
    expect((await answerOnce("web_1", "once-4", "POST", "/api/jobs/job_1/run", undefined)).status).toBe(200);
    // The same press sent again does not run the job again.
    await answerOnce("web_1", "once-4", "POST", "/api/jobs/job_1/run", undefined);
    expect(asked).toEqual(["PUT /api/jobs/job_1/switch", "POST /api/jobs/job_1/run"]);
  });

  it("give the state of each thread, and the steps of one without what went into them or came out", async () => {
    const { answer } = await calls();
    expect((await answer("GET", "/api/groups/grp_1/threads", undefined)).body).toEqual({ threads: [thread] });
    const { body } = (await answer("GET", "/api/agents/ag_1/sessions/ses_1/history", undefined)) as { body: { events: StoredEvent[]; before: number } };
    expect(body.events.map((each) => each.event)).toEqual([
      { type: "tool.call", id: "t", name: "Terminal", kind: "execute" },
      { type: "tool.update", id: "t", status: "ok" },
      { type: "tool.update", id: "earlier", status: "ok" },
      { type: "tool.call", id: "o", name: "Look", kind: "other" },
      // The person reads a plan before they say yes to it.
      { type: "tool.call", id: "p", name: "Plan", kind: "switch_mode", input: { plan: "Read, then write" } },
    ]);
    // Earlier turns are read from before the first event, also when the browser is not shown that one.
    expect(body.before).toBe(4);
  });
});

describe("the calls of a browser for files, choices and search", () => {
  async function calls() {
    const { dashboardCalls } = await import("../src/phones/dashboard-calls.js");
    const asked: string[] = [];
    const answers: Record<string, { status: number; body: unknown }> = {
      search: { status: 200, body: { found: [{ agentId: "ag_1", sessionId: "ses_1" }, { agentId: "ag_9", sessionId: "ses_9" }] } },
      choice: { status: 400, body: { error: "This model is not offered." } },
      broken: { status: 500, body: { error: "EACCES /home/sam/uploads" } },
      large: { status: 413, body: { error: "That file is larger than 20 MB." } },
    };
    const scope = { store: {}, group: (id: string) => id === "grp_1", agent: (id: string) => id === "ag_1", job: () => false };
    const local = async (method: string, path: string) => {
      asked.push(`${method} ${path}`);
      return answers[Object.keys(answers).find((name) => path.includes(name)) ?? ""] ?? { status: 200, body: {} };
    };
    return { asked, answer: dashboardCalls(scope as never, "web_1", local as never).answer };
  }

  it("reach only the agents and the workspaces that the browser may see", async () => {
    const { answer, asked } = await calls();
    for (const [method, path, body] of [
      ["PUT", "/api/agents/ag_9/uploads/u1", { name: "a.md", size: 1, at: 0, data: "YQ==" }],
      ["PUT", "/api/agents/ag_9/sessions/s/choice", { what: "model", value: "x" }],
      ["GET", "/api/agents/ag_9/sessions/s/steps/4", undefined],
      ["GET", "/api/agents/ag_9/sessions/s/sent/4/0/0", undefined],
      ["GET", "/api/agents/ag_9/sessions/s/about", undefined],
      ["GET", "/api/agents/ag_9/commands", undefined],
      ["GET", "/api/groups/grp_9/given/f/0", undefined],
      ["GET", "/api/groups/grp_9/messages/search?words=menu", undefined],
    ] as const) expect((await answer(method, path, body)).status, path).toBe(403);
    expect(asked).toEqual([]);
  });

  it("find words only in the threads of agents that the browser may see", async () => {
    const { answer } = await calls();
    expect((await answer("GET", "/api/groups/grp_1/messages/search?words=menu", undefined)).body).toEqual({ found: [{ agentId: "ag_1", sessionId: "ses_1" }] });
  });

  it("say why a file or a choice was refused, and nothing of a fault inside the computer", async () => {
    const { answer } = await calls();
    const piece = { name: "a.md", size: 1, at: 0, data: "YQ==" };
    expect((await answer("PUT", "/api/agents/ag_1/sessions/s/choice", { what: "model", value: "x" })).body).toEqual({ error: "This model is not offered." });
    expect((await answer("PUT", "/api/agents/ag_1/uploads/large", piece)).body).toEqual({ error: "That file is larger than 20 MB." });
    expect(JSON.stringify((await answer("PUT", "/api/agents/ag_1/uploads/broken", piece)).body)).not.toContain("/home");
  });
});

it("keeps the private workspace briefing out of remote messages and history", () => {
  const stored = { seq: 1, ts: 1, sessionId: "s", event: { type: "message.delta" as const, role: "user" as const, text: "Check links\n\n<catervas-workspace>\nOnly the agent needs this\n</catervas-workspace>" } };
  expect(phoneEvent(stored).event).toMatchObject({text:"Check links"});
  expect(phoneLive({...stored,type:"event",agentId:"a"})?.event).toMatchObject({text:"Check links"});
});

it("restricts dashboard messages to text and decisions to their exact action", async () => {
  const { dashboardBody } = await import("../src/phones/phone-routes.js");
  const prompt = "POST /api/agents/:id/sessions/:session/prompt";
  expect(dashboardBody(prompt, {text:"Hello"})).toBe(true);
  expect(dashboardBody(prompt, {text:"Hello", files:["file"]})).toBe(false);
  expect(dashboardBody(prompt, {text:"", uploads:["0123456789abcdef01234567"]})).toBe(true);
  expect(dashboardBody(prompt, {text:" ", uploads:[]})).toBe(false);
  expect(dashboardBody(prompt, {text:"Hello", uploads:[{path:"/etc/passwd"}]})).toBe(false);
  expect(dashboardBody("PUT /api/agents/:id/uploads/:upload", {name:"a.md", size:1, at:0, data:"YQ=="})).toBe(true);
  expect(dashboardBody("PUT /api/agents/:id/uploads/:upload", {name:"a.md", size:1, at:0, data:"YQ==", folder:"/"})).toBe(false);
  expect(dashboardBody("PUT /api/agents/:id/sessions/:session/choice", {what:"model", value:"x"})).toBe(true);
  expect(dashboardBody("PUT /api/agents/:id/sessions/:session/choice", {what:"model", value:"x", mode:"auto"})).toBe(false);
  expect(dashboardBody("POST /api/agents/:id/permissions/:permission", {optionId:"no"})).toBe(true);
  expect(dashboardBody("POST /api/agents/:id/permissions/:permission", {optionId:"no", remember:true})).toBe(false);
  expect(dashboardBody("POST /api/agents/:id/sessions", {mode:"auto"})).toBe(false);
  // A new thread in the place of one that is gone keeps that one's mode, and a phone chooses none.
  expect(dashboardBody("POST /api/agents/:id/sessions", {inPlaceOf:"ses_1"})).toBe(true);
  expect(dashboardBody("POST /api/agents/:id/sessions", undefined)).toBe(true);
  expect(dashboardBody("POST /api/agents/:id/sessions", {inPlaceOf:"ses_1", mode:"auto"})).toBe(false);
  expect(dashboardBody("POST /api/agents/:id/sessions/:session/settle", {quiet:true})).toBe(false);
  expect(dashboardBody("PUT /api/jobs/:id/switch", {on:false})).toBe(true);
  expect(dashboardBody("PUT /api/jobs/:id/switch", {on:"no"})).toBe(false);
  expect(dashboardBody("PUT /api/jobs/:id/switch", {on:true, name:"x"})).toBe(false);
  expect(dashboardBody("GET /api/groups/:id/artifacts", {})).toBe(false);
});
