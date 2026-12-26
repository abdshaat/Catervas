import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import {
  afterFailedSend,
  answeredMessage,
  buildTranscript,
  needsSignIn,
  refusedMessage,
  seal,
} from "../src/chatLogic.js";

function history(session: string, events: AgentEvent[]): StoredEvent[] {
  return events.map((event, index) => ({ seq: index + 1, sessionId: session, ts: 0, event }));
}

describe("a request to leave plan mode", () => {
  const ask: AgentEvent = {
    type: "permission.request",
    id: "p1",
    tool: "Approve Plan",
    toolKind: "switch_mode",
    toolCallId: "t1",
    options: [{ id: "yes", label: "Yes", kind: "allow_once" }],
  };

  it("carries the plan when it came in what went into the tool", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "tool.call", id: "t1", name: "Approve Plan", kind: "switch_mode", input: { plan: "1. Write hello.txt" } },
        ask,
      ]),
      "s1",
    );
    expect(items.find((item) => item.kind === "permission")).toMatchObject({ detail: "1. Write hello.txt" });
  });

  it("carries the plan when it came as text content, as Claude Code sends it", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "tool.call", id: "t1", name: "Approve Plan", kind: "switch_mode", input: {} },
        {
          type: "tool.update",
          id: "t1",
          status: "running",
          output: { content: [{ type: "content", content: { type: "text", text: "1. Write hello.txt" } }] },
        },
        ask,
      ]),
      "s1",
    );
    expect(items.find((item) => item.kind === "permission")).toMatchObject({ detail: "1. Write hello.txt" });
  });
});

describe("building a conversation from events", () => {
  it("joins the pieces of a message into one message", () => {
    const { items, busy } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "hello" },
        { type: "turn.start" },
        { type: "message.delta", role: "assistant", text: "Hi " },
        { type: "message.delta", role: "assistant", text: "there" },
        { type: "turn.end", reason: "done" },
      ]),
      "s1",
    );
    expect(items.map((item) => [item.kind, "text" in item ? item.text : ""])).toEqual([
      ["user", "hello"],
      ["assistant", "Hi there"],
    ]);
    expect(busy).toBe(false);
  });

  it("shows a tool call and its later updates as one row", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "tool.call", id: "t1", name: "run ls", kind: "execute", input: { command: "ls" } },
        { type: "tool.update", id: "t1", status: "running", name: "run ls -la" },
        { type: "tool.update", id: "t1", status: "ok", output: "a b" },
      ]),
      "s1",
    );
    expect(items).toHaveLength(1);
    // The row carries the name the harness settled on.
    expect(items[0]).toMatchObject({ kind: "tool", name: "run ls -la", status: "ok", output: "a b" });
  });

  it("keeps an approval request open until it is answered", () => {
    const request: AgentEvent = {
      type: "permission.request",
      id: "p1",
      tool: "run ls",
      options: [{ id: "allow", label: "Allow", kind: "allow_once" }],
    };
    const open = buildTranscript(history("s1", [{ type: "turn.start" }, request]), "s1");
    expect(open.items[0]).toMatchObject({ kind: "permission" });
    expect("choice" in open.items[0]!).toBe(false);
    expect(open.busy).toBe(true);

    const answered = buildTranscript(
      history("s1", [request, { type: "permission.resolved", id: "p1", choice: "allow" }]),
      "s1",
    );
    expect(answered.items[0]).toMatchObject({ kind: "permission", choice: "allow" });
  });

  it("leaves out events that belong to another conversation", () => {
    const events = [
      ...history("s1", [{ type: "message.delta", role: "assistant", text: "one" }]),
      ...history("s2", [{ type: "message.delta", role: "assistant", text: "two" }]),
    ];
    expect(buildTranscript(events, "s2").items).toMatchObject([{ text: "two" }]);
  });

  it("says so when a turn was stopped or failed", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "error", message: "The harness stopped." },
        { type: "turn.end", reason: "cancelled" },
      ]),
      "s1",
    );
    expect(items.map((item) => item.kind)).toEqual(["error", "notice"]);
  });
});

describe("an agent's seal", () => {
  it("changes the initials on a rename and keeps the colour of the agent", () => {
    const before = seal("billing-backend", "ag_1");
    expect(before.letters).toBe("BB");
    expect(seal("solo", "ag_1")).toEqual({ letters: "SO", hue: before.hue });
    expect(seal("billing-backend", "ag_2").hue).not.toBe(before.hue);
  });
});

describe("an error in the conversation", () => {
  const authFailed: AgentEvent[] = [
    { type: "message.delta", role: "user", text: "hi" },
    { type: "turn.start" },
    { type: "error", message: "Authentication required" },
    { type: "turn.end", reason: "error" },
  ];

  it("is shown as a sign-in problem while nothing has worked since", () => {
    const { items } = buildTranscript(history("s1", authFailed), "s1");
    expect(items[1]).toMatchObject({ kind: "error", signIn: true, resolved: false });
  });

  it("counts as dealt with once the agent replies after it", () => {
    const { items } = buildTranscript(
      history("s1", [
        ...authFailed,
        { type: "message.delta", role: "user", text: "hey" },
        { type: "turn.start" },
        { type: "message.delta", role: "assistant", text: "Hey, what can I help you with today?" },
        { type: "turn.end", reason: "done" },
      ]),
      "s1",
    );
    expect(items.find((item) => item.kind === "error")).toMatchObject({ signIn: true, resolved: true });
  });

  it("stays a warning when the next attempt fails too", () => {
    const { items } = buildTranscript(
      history("s1", [...authFailed, { type: "message.delta", role: "user", text: "again" }, ...authFailed.slice(1)]),
      "s1",
    );
    expect(items.filter((item) => item.kind === "error").every((item) => item.kind === "error" && !item.resolved)).toBe(true);
  });
});

describe("a message the harness refused", () => {
  it("is found when the conversation ends with it and an error", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "Fix the login page" },
        { type: "turn.start" },
        { type: "error", message: "Authentication required" },
        { type: "turn.end", reason: "done" },
      ]),
      "s1",
    );
    expect(refusedMessage(items)).toBe("Fix the login page");
  });

  it("is not found once the agent has replied to it", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "Fix the login page" },
        { type: "message.delta", role: "assistant", text: "Done." },
        { type: "turn.end", reason: "done" },
      ]),
      "s1",
    );
    expect(refusedMessage(items)).toBeNull();
  });

  it("counts as taken up once the agent has worked on it, even if an error came after", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "Fix the login page" },
        { type: "turn.start" },
        { type: "message.delta", role: "assistant", text: "Looking." },
        { type: "error", message: "Something broke" },
        { type: "turn.end", reason: "error" },
      ]),
      "s1",
    );
    expect(answeredMessage(items)).toBe("Fix the login page");
    expect(refusedMessage(items)).toBeNull();
  });

  it("does not count as taken up when only an error followed it", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "Fix the login page" },
        { type: "error", message: "Authentication required" },
      ]),
      "s1",
    );
    expect(answeredMessage(items)).toBeNull();
  });

  it("is not found while the agent has not answered yet", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "Fix the login page" },
        { type: "turn.start" },
      ]),
      "s1",
    );
    expect(refusedMessage(items)).toBeNull();
  });
});

describe("a message that could not be sent", () => {
  it("goes back in the empty message box", () => {
    expect(afterFailedSend("Please fix the login page", "")).toBe("Please fix the login page");
  });

  it("is put before anything typed since, so nothing is lost", () => {
    expect(afterFailedSend("First message", "and another thought")).toBe(
      "First message\nand another thought",
    );
  });
});


describe("turns in a conversation", () => {
  it("shows two messages from the person as two, when the agent's turn between them said nothing", () => {
    const { items } = buildTranscript(
      history("s", [
        { type: "message.delta", role: "user", text: "first" },
        { type: "turn.start" },
        { type: "turn.end", reason: "end" },
        { type: "message.delta", role: "user", text: "second" },
        { type: "turn.start" },
      ] as AgentEvent[]),
      "s",
    );
    expect(items.filter((item) => item.kind === "user").map((item) => (item as { text: string }).text)).toEqual(["first", "second"]);
  });

  it("keeps a reply written in several pieces as one", () => {
    const { items } = buildTranscript(
      history("s", [
        { type: "turn.start" },
        { type: "message.delta", role: "assistant", text: "Hel" },
        { type: "message.delta", role: "assistant", text: "lo" },
        { type: "turn.end", reason: "end" },
      ] as AgentEvent[]),
      "s",
    );
    expect(items.filter((item) => item.kind === "assistant")).toMatchObject([{ text: "Hello" }]);
  });

  it("marks a tool that was still waiting or running when its turn ended as not finished", () => {
    const { items } = buildTranscript(
      history("s", [
        { type: "turn.start" },
        { type: "tool.call", id: "t1", name: "Read", kind: "read" },
        { type: "tool.call", id: "t2", name: "Edit", kind: "edit" },
        { type: "tool.update", id: "t2", status: "running" },
        { type: "tool.call", id: "t3", name: "Grep", kind: "search" },
        { type: "tool.update", id: "t3", status: "ok" },
        { type: "turn.end", reason: "cancelled" },
      ] as AgentEvent[]),
      "s",
    );
    expect(items.filter((item) => item.kind === "tool").map((item) => (item as { status: string }).status)).toEqual([
      "unfinished",
      "unfinished",
      "ok",
    ]);
  });
});

describe("needsSignIn", () => {
  const at = (seq: number, event: Record<string, unknown>) => ({ seq, sessionId: "s", at: seq, event }) as unknown as StoredEvent;
  it("is true after a sign-in refusal, until a reply", () => {
    const refused = [at(1, { type: "message.delta", role: "user", text: "hi" }), at(2, { type: "error", message: "Authentication required" })];
    expect(needsSignIn(refused)).toBe(true);
    expect(needsSignIn([...refused, at(3, { type: "message.delta", role: "assistant", text: "Hello" })])).toBe(false);
    expect(needsSignIn([at(1, { type: "error", message: "The network is down" })])).toBe(false);
    expect(needsSignIn([])).toBe(false);
  });
});

describe("a file the agent gave with give_file", () => {
  const file: AgentEvent = { type: "file.given", groupId: "grp_a", fileId: "file_1", name: "budget (edited).xlsx", bytes: 2048, fileType: "application/x", note: "Added a total." };
  const says = (text: string): AgentEvent => ({ type: "message.delta", role: "assistant", text });

  it("is shown under the agent's reply, after what it wrote once the call was made", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "Add a column" },
        { type: "turn.start" },
        says("Working on it. "),
        { type: "tool.call", id: "t1", name: "give_file", kind: "other" },
        file,
        { type: "tool.update", id: "t1", status: "ok" },
        says("Here is the workbook."),
        { type: "turn.end", reason: "done" },
        { type: "message.delta", role: "user", text: "Thanks" },
      ]),
      "s1",
    );
    expect(items.map((item) => item.kind)).toEqual(["user", "assistant", "tool", "assistant", "file", "user"]);
    expect(items[4]).toMatchObject({ kind: "file", groupId: "grp_a", fileId: "file_1", name: "budget (edited).xlsx", bytes: 2048, note: "Added a total." });
  });

  it("is shown at the end while the reply is still being written", () => {
    const { items, busy } = buildTranscript(history("s1", [{ type: "turn.start" }, file, says("Still writing")]), "s1");
    expect(busy).toBe(true);
    expect(items.map((item) => item.kind)).toEqual(["assistant", "file"]);
  });

  it("is shown as a picture only when Catervas kept it as one", () => {
    const picture: AgentEvent = { ...file, name: "chart.png", fileType: "image/png" };
    const { items } = buildTranscript(history("s1", [{ type: "turn.start" }, picture, file, { type: "turn.end", reason: "done" }]), "s1");
    expect(items.map((item) => item.kind === "file" && item.picture)).toEqual([true, false]);
  });
});

describe("what the agent made or changed during its reply", () => {
  const says = (text: string): AgentEvent => ({ type: "message.delta", role: "assistant", text });
  const changed = (itemId: string, name: string, made: boolean): AgentEvent => ({ type: "item.changed", groupId: "grp_a", itemId, name, kind: "page", made });

  it("shows an item the agent showed with show_in_chat as a card, which a change in the same reply turns into a change", () => {
    const shown = (itemId: string, name: string): AgentEvent => ({ type: "item.shown", groupId: "grp_a", itemId, name, kind: "page" });
    const { items } = buildTranscript(
      history("s1", [
        { type: "turn.start" },
        shown("page_1", "Plan"),
        shown("page_2", "Notes"),
        changed("page_2", "Notes", false),
        shown("page_1", "Plan"),
        says("Here it is."),
        { type: "turn.end", reason: "done" },
      ]),
      "s1",
    );
    expect(items.filter((item) => item.kind === "item")).toEqual([
      expect.objectContaining({ itemId: "page_1", name: "Plan", made: false, shown: true }),
      expect.objectContaining({ itemId: "page_2", made: false, shown: false }),
    ]);
  });

  it("shows each workspace item once under the reply, made if it was made in that reply, with its latest name", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "turn.start" },
        changed("page_1", "Notes", true),
        changed("page_1", "Launch notes", false),
        changed("page_2", "Plan", false),
        says("Done."),
        { type: "turn.end", reason: "done" },
        { type: "turn.start" },
        changed("page_1", "Launch notes", false),
        { type: "turn.end", reason: "done" },
      ]),
      "s1",
    );
    expect(items.filter((item) => item.kind === "item")).toEqual([
      expect.objectContaining({ itemId: "page_1", name: "Launch notes", made: true }),
      expect.objectContaining({ itemId: "page_2", name: "Plan", made: false }),
      expect.objectContaining({ itemId: "page_1", made: false }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(["assistant", "item", "item", "item"]);
  });

  it("shows a Notion page a write made, from the address in Notion's answer, and nothing for a read", () => {
    const answer = JSON.stringify({ pages: [{ id: "2a9b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d", url: "https://www.notion.so/2a9b3c4d5e6f4a1b8c2d3e4f5a6b7c8d", properties: { title: "Follow-up" } }] });
    const { items } = buildTranscript(
      history("s1", [
        { type: "turn.start" },
        { type: "tool.call", id: "t1", name: "mcp__notion__notion-create-pages", kind: "other", input: {} },
        { type: "tool.update", id: "t1", status: "ok", output: { content: [{ type: "content", content: { type: "text", text: answer } }], raw: [{ type: "text", text: answer }] } },
        { type: "tool.call", id: "t2", name: "mcp__notion__notion-fetch", kind: "other", input: {} },
        { type: "tool.update", id: "t2", status: "ok", output: { raw: "https://www.notion.so/Other-11112222333344445555666677778888" } },
        says("Made it."),
        { type: "turn.end", reason: "done" },
      ]),
      "s1",
    );
    expect(items.filter((item) => item.kind === "outside")).toEqual([
      expect.objectContaining({ link: { service: "notion", url: "https://www.notion.so/2a9b3c4d5e6f4a1b8c2d3e4f5a6b7c8d", title: "Notion page" } }),
    ]);
  });
});

describe("a message sent into the agent's work", () => {
  it("is shown whole and marked where the agent read it, and the agent's words after it start a new bubble", () => {
    const { items, busy } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "do five steps" },
        { type: "turn.start" },
        { type: "message.delta", role: "assistant", text: "Step one is done. " },
        { type: "message.delta", role: "user", text: "skip the rest", steer: true },
        { type: "message.delta", role: "assistant", text: "Stopping after step one." },
      ]),
      "s1",
    );
    expect(busy).toBe(true);
    expect(items.map((item) => [item.kind, "text" in item ? item.text : null, item.kind === "user" ? item.steered ?? null : null])).toEqual([
      ["user", "do five steps", null],
      ["assistant", "Step one is done. ", null],
      ["user", "skip the rest", true],
      ["assistant", "Stopping after step one.", null],
    ]);
  });

  it("is never joined to a message of the person's just before it", () => {
    const { items } = buildTranscript(
      history("s1", [
        { type: "message.delta", role: "user", text: "do five steps" },
        { type: "turn.start" },
        { type: "message.delta", role: "user", text: "and be quick", steer: true },
      ]),
      "s1",
    );
    expect(items.filter((item) => item.kind === "user").map((item) => ("text" in item ? item.text : null))).toEqual(["do five steps", "and be quick"]);
  });
});

it("distinguishes a Catervas prompt from identical words a person sent", () => {
  const text = "Continue with the open requests of this thread";
  const { items } = buildTranscript(history("s", [
    { type: "message.delta", role: "user", text },
    { type: "message.delta", role: "user", text, automatic: "openRequests" },
  ]), "s");
  expect(items).toHaveLength(2);
  expect(items[0]).not.toHaveProperty("automatic");
  expect(items[1]).toMatchObject({ automatic: "openRequests" });
});

describe("a command to the agent's program", () => {
  const sent = (text: string): AgentEvent[] => [{ type: "message.delta", role: "user", text }, { type: "turn.start" }];
  const notices = (events: AgentEvent[]) => buildTranscript(history("s1", events), "s1").items.flatMap((item) => (item.kind === "notice" ? [item.text] : []));

  it("says that it is done when the program ends it with no words, so that it does not look lost", () => {
    expect(notices([...sent("/rename Login"), { type: "turn.end", reason: "done" }])).toEqual(["Done."]);
  });

  it("says nothing more when the program answered, failed or was stopped", () => {
    expect(notices([...sent("/context"), { type: "message.delta", role: "assistant", text: "12%" }, { type: "turn.end", reason: "done" }])).toEqual([]);
    expect(notices([...sent("/compact"), { type: "error", message: "no" }, { type: "turn.end", reason: "error" }])).toEqual([]);
    expect(notices([...sent("/compact"), { type: "turn.end", reason: "cancelled" }])).toEqual(["Stopped."]);
  });

  it("does not call an ordinary message with no answer done", () => {
    expect(notices([...sent("hello"), { type: "turn.end", reason: "done" }])).toEqual([]);
    expect(notices([...sent("/home/notes.md says no"), { type: "turn.end", reason: "done" }])).toEqual([]);
  });
});

it("keeps model evidence on the reply that reported it", () => {
  const { items } = buildTranscript(history("s", [
    { type: "message.delta", role: "assistant", text: "one", replyModel: "opus" },
    { type: "message.delta", role: "user", text: "next" },
    { type: "message.delta", role: "assistant", text: "two" },
  ]), "s");
  expect(items[0]).toMatchObject({ replyModel: "opus" });
  expect(items[2]).not.toHaveProperty("replyModel");
});
