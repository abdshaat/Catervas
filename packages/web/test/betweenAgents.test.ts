import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import type { AgentView, SessionView, WorkspaceThread } from "@catervas/daemon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskedStep } from "../src/AskedStep";
import { answerFor, threadsFor } from "../src/betweenAgentsLogic";
import { Chat } from "../src/Chat";
import { ChatPanel } from "../src/ChatPanel";
import { buildTranscript } from "../src/chatLogic";
import { mergedOverview, replyCheckpoints } from "../src/chatSteps";
import { sentLine } from "../src/phoneWords";
import { store } from "../src/store";
import { subagentsOf } from "../src/subagents";

/* What a person sees of the work between agents, and of what a reply left out (user test, 29 December 2026). */

// No browser chooses the panel width on the server, and the panel is drawn by itself here.
vi.mock("../src/chatPanelChoice", () => ({ usePanelChoice: () => ({ open: false, available: false, working: 0 }) }));

const alice = { id: "ag_1", name: "alice", state: "running", group: { id: "g" }, workspacePath: "/w", options: [], pendingPermissions: [], chatQuestions: [] } as unknown as AgentView;
const bob = { ...alice, id: "ag_2", name: "bob" } as AgentView;
const session = { id: "s1", live: true, resumable: true, createdAt: 1 } as unknown as SessionView;
const thread = (more: Record<string, unknown> = {}) =>
  ({ agentId: "ag_1", agentName: "alice", sessionId: "s1", title: "Dark mode", createdAt: 1, lastActiveAt: 1, requests: [], otherPullRequests: [], state: { settled: false, reason: "idle", detail: null }, ...more }) as unknown as WorkspaceThread;
const request = (words: string, more: Record<string, unknown> = {}) => ({ id: `req_${words}`, agentId: "ag_1", sessionId: "s1", words, code: true, state: "open", result: null, pullRequests: [], createdAt: 5_000, endedAt: null, ...more });
const at = (events: AgentEvent[]): StoredEvent[] => events.map((event, index) => ({ seq: index + 1, sessionId: "s1", ts: 1_000 * (index + 1), event }));
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const turn = (asked: string, said: string, ...steps: AgentEvent[]): AgentEvent[] => [{ type: "message.delta", role: "user", text: asked }, { type: "turn.start" }, ...steps, { type: "message.delta", role: "assistant", text: said }, { type: "turn.end", reason: "done" }];
const ran = (name: string, status: "ok" | "failed" = "ok"): AgentEvent[] => [{ type: "tool.call", id: name, name, kind: "execute" }, { type: "tool.update", id: name, status }];

let state: ReturnType<typeof store.snapshot>;
beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  state = { ...store.snapshot(), agents: [alice, bob], threads: { g: [thread()] } };
  vi.spyOn(store, "snapshot").mockImplementation(() => state);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const chat = (events: AgentEvent[]) => renderToStaticMarkup(createElement(Chat, { agent: alice, sessions: [session], sessionId: "s1", events: at(events) }));
const panel = (events: AgentEvent[], own: WorkspaceThread | null = thread()) => {
  const held = at(events);
  const { items, busy } = buildTranscript(held, "s1");
  return words(renderToStaticMarkup(createElement(ChatPanel, { agent: alice, items, events: held, sessionId: "s1", overview: mergedOverview(null, held, "s1"), subagents: subagentsOf(held, "s1", busy, false), thread: own, onOpenSubagent: () => {}, onClose: () => {} })));
};

describe("work that one agent gives to another", () => {
  const gave: AgentEvent[] = [
    { type: "tool.call", id: "h1", name: "catervas-workspace: hand_to_agent", kind: "other", input: { agent: "bob", request: "Review pull request 1" } },
    { type: "tool.update", id: "h1", status: "ok", output: { content: [{ type: "content", content: { type: "text", text: "bob has the work in a new thread (ses_9)." } }] } },
  ];
  const handed = { agentId: "ag_2", agentName: "bob", sessionId: "ses_9", words: "Review pull request 1", state: "working", result: null };

  it("shows in the chat with its state, and opens the other thread", () => {
    state = { ...state, threads: { g: [thread({ handed: [handed] })] } };
    const html = chat(turn("Ask bob", "bob has it.", ...gave));
    expect(words(html)).toContain("Gave work to bob: Review pull request 1 Working");
    expect(html).toContain('title="Open the thread of bob"');
  });

  it("shows its result once it is finished", () => {
    state = { ...state, threads: { g: [thread({ handed: [{ ...handed, state: "settled", result: "One test fails." }] })] } };
    expect(words(chat(turn("Ask bob", "bob has it.", ...gave)))).toContain("Gave work to bob: Review pull request 1 Finished One test fails.");
  });

  it("is in the panel too", () => {
    expect(panel(turn("Ask bob", "bob has it.", ...gave), thread({ handed: [handed] }))).toContain("Work for other agents · 1 Gave work to bob: Review pull request 1 Working");
  });

  it("names the agent that gave it, with a way back to its thread", () => {
    state = { ...state, threads: { g: [thread({ handedFrom: { agentId: "ag_2", agentName: "bob", sessionId: "ses_9" } })] } };
    const html = chat(turn("bob, another agent of this workspace, hands you this work with hand_to_agent. Catervas recorded it as this thread's request.\n\nReview pull request 1.\n\nDo it, and settle the request with settle_request and its result when it is finished.", "Done."));
    expect(words(html)).toContain("Work from bob Review pull request 1.");
    expect(html).toContain("Open the thread of bob");
  });

  it("names its reply by the work, not by the words of Catervas around it", () => {
    const events = turn("bob, another agent of this workspace, hands you this work with hand_to_agent. Catervas recorded it as this thread's request.\n\nReview pull request 1.\n\nDo it, and settle the request with settle_request and its result when it is finished.", "Done.", ...ran("ls"));
    expect(replyCheckpoints(at(events), "s1").task).toBe("Review pull request 1.");
  });
});

it("shows on a phone what another agent gave, and not only that a message came", () => {
  expect(sentLine({ from: "bob", label: "Work from bob", body: "Review pull request 1." })).toBe("Work from bob: Review pull request 1.");
  expect(sentLine({ from: null, label: "From Catervas", body: "Go on." })).toBe("Catervas sent a message.");
  expect(sentLine(undefined)).toBe("Catervas sent a message.");
});

describe("an answer for another agent", () => {
  const NAME = "Use in another thread";

  it("has a button below the last reply", () => {
    const html = chat([...turn("Review it", "The first reply."), ...turn("Again", "The second reply.")]);
    expect(html.split(NAME)).toHaveLength(2);
    expect(html.indexOf("The second reply.")).toBeLessThan(html.indexOf(NAME));
  });

  it("has none without another agent to talk to, and none while the agent works", () => {
    expect(chat(turn("Review it", "Fine.").slice(0, -1))).not.toContain(NAME);
    state = { ...state, agents: [alice, { ...bob, jobsOnly: true } as AgentView, { ...bob, id: "ag_3", group: { id: "other" } } as AgentView] };
    expect(chat(turn("Review it", "Fine."))).not.toContain(NAME);
  });
});

describe("the claim about another agent", () => {
  const claims = turn("Fix it", "The bob agent found no issues.", ...ran("npm test"));

  it("is in the chat once the threads are known", () => {
    expect(words(chat(claims))).toContain("bob got no work from this thread.");
    state = { ...state, threads: {} };
    expect(words(chat(claims))).not.toContain("got no work");
  });
});

describe("the points of a message", () => {
  const list = "Please correct these:\n1. The heading\n2) The button\n- The colour of the link";

  it("stay in the panel when the agent recorded fewer requests", () => {
    const shown = panel(turn(list, "Both are done.", ...ran("ls")));
    expect(shown).toContain("Your last message has 3 points, and the agent recorded no request for them. Compare them with its reply. The heading The button The colour of the link");
    expect(panel(turn(list, "Both are done.", ...ran("ls")), thread({ requests: [request("The heading")] }))).toContain("Your last message has 3 points, and the agent recorded 1 request for them.");
    expect(panel(turn("Do three things: 1) the heading 2) the button 3) the link", "Done.", ...ran("ls")))).toContain("Your last message has 3 points");
  });

  it("are not repeated when they are recorded, while the agent works, or where there is no list", () => {
    const recorded = ["The heading", "The button", "The link"].map((each) => request(each));
    expect(panel(turn(list, "Done.", ...ran("ls")), thread({ requests: recorded }))).not.toContain("Your last message has");
    expect(panel(turn(list, "Done.", ...ran("ls")).slice(0, -1))).not.toContain("Your last message has");
    expect(panel(turn("Correct the heading in 1.2 and 1.3", "Done.", ...ran("ls")))).not.toContain("Your last message has");
    expect(panel(turn("Why?\n```\n- a\n- b\n```", "So.", ...ran("ls")))).not.toContain("Your last message has");
    // The agent had recorded these before the person wrote this message.
    expect(panel(turn(list, "Done.", ...ran("ls")), thread({ requests: recorded.map((each) => ({ ...each, createdAt: 0 })) }))).toContain("the agent recorded no request for them");
  });
});

describe("the steps of code work", () => {
  it("say what Catervas saw of them", () => {
    const work = turn("Add dark mode", "Done.", ...ran("git worktree add ../d -b dark-mode"), ...ran("npm test"));
    expect(panel(work, thread({ requests: [request("Add dark mode")] }))).toContain("Steps of the code work Seen: A recorded request Seen: A branch of its own Seen: A run of the tests Not seen: A pull request Not seen: The merge");
    expect(panel(turn("Add it", "Done.", ...ran("npm test", "failed")))).toContain("Not seen: A recorded request Not seen: A branch of its own Failed: The last run of the tests did not succeed");
    const pull = { repo: "o/r", number: 4, url: "https://github.com/o/r/pull/4", state: "merged" };
    expect(panel(work, thread({ requests: [request("Add dark mode", { state: "settled", pullRequests: [pull] })] }))).toContain("Seen: A pull request Seen: The merge");
  });

  it("are not there for other work", () => {
    expect(panel(turn("List the files", "Done.", ...ran("ls")), thread({ requests: [request("List", { code: false })] }))).not.toContain("Steps of the code work");
  });
});

describe("a subagent", () => {
  it("is not one of the agents of the workspace", () => {
    const events = turn("Ask bob", "Done.", { type: "tool.call", id: "a1", name: "Task", kind: "think", input: { description: "Review", prompt: "Review it" } }, { type: "tool.update", id: "a1", status: "ok" });
    const line = "These are helpers inside this thread, not other agents of the workspace.";
    expect(panel(events)).toContain(line);
    state = { ...state, agents: [alice] };
    expect(panel(events)).not.toContain(line);
  });
});

it("says why the agent asks, in the agent's own words", () => {
  const permission = { tool: "find / -name notes", toolKind: "execute" as const, input: JSON.stringify({ command: "find / -name notes", description: "Look for the document" }) };
  expect(words(renderToStaticMarkup(createElement(AskedStep, { permission, className: "", who: "alice" })))).toContain("The agent's reason: Look for the document");
});

describe("where an answer can go", () => {
  it("is to the threads of other agents that go on, the newest first", () => {
    const threads = [
      thread({ agentId: "ag_2", sessionId: "old", title: "Old", lastActiveAt: 1 }),
      thread({ agentId: "ag_2", sessionId: "new", title: "New", lastActiveAt: 9 }),
      thread({ agentId: "ag_2", sessionId: "done", state: { settled: true } }),
      thread({ agentId: "ag_2", sessionId: "empty", title: null }),
      thread({ agentId: "ag_9", sessionId: "elsewhere" }),
      thread(),
    ];
    expect(threadsFor(threads, [bob]).map((each) => each.sessionId)).toEqual(["new", "old"]);
  });

  it("names where it comes from, so that the next reply can speak of that agent", () => {
    const sent = answerFor("bob", "PR 1", "One test fails.\n");
    expect(sent).toBe("bob wrote in the thread “PR 1”:\n\nOne test fails.\n\n");
    expect(words(chat(turn(sent, "bob found one problem.", ...ran("ls"))))).not.toContain("got no work");
  });
});
