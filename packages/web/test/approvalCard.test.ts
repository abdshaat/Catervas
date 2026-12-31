import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { Answers } from "../src/Answers";
import { AskedStep } from "../src/AskedStep";
import { ItemRow, Permission, Tool } from "../src/Chat";
import { buildTranscript, type ChatItem } from "../src/chatLogic";
import { inProject, replyCheckpoints } from "../src/chatSteps";
import { fieldsOf } from "../src/phoneWords";
import { rowLine } from "../src/stepRow";
import { Working } from "../src/Working";

/* The approvals and the steps of the chat, after the user test of 29 December 2026. */

const options = [
  { id: "yes", label: "Yes", kind: "allow_once" as const },
  { id: "no", label: "No", kind: "reject_once" as const },
];
const at = (events: AgentEvent[]): StoredEvent[] => events.map((event, index) => ({ seq: index + 1, sessionId: "s1", ts: 1_000 * (index + 1), event }));
const read = (...events: AgentEvent[]) => buildTranscript(at([{ type: "message.delta", role: "user", text: "Go" }, { type: "turn.start" }, ...events]), "s1");
const found = <K extends ChatItem["kind"]>(items: ChatItem[], kind: K) => items.find((item) => item.kind === kind) as Extract<ChatItem, { kind: K }>;
const agent = { id: "ag_1", name: "alice", workspacePath: "/home/ann/agents/ag_1/workspace", pendingPermissions: [] } as unknown as AgentView;
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const card = (item: ChatItem) => renderToStaticMarkup(createElement(Permission, { item: item as Extract<ChatItem, { kind: "permission" }>, agent, sessionId: "s1" }));
/** The line of a step, without what a click on it opens. */
const row = (item: ChatItem) => words(renderToStaticMarkup(createElement(Tool, { item: item as Extract<ChatItem, { kind: "tool" }>, agent, sessionId: "s1" })).split("</summary>")[0]!);
const step = (choice: string | null | undefined, name = "npm test", kind: "execute" | "other" | "edit" = "execute"): AgentEvent[] => [
  { type: "tool.call", id: "t1", name, kind, input: {} },
  { type: "permission.request", id: "p1", tool: name, toolKind: kind, toolCallId: "t1", options },
  ...(choice === undefined ? [] : [{ type: "permission.resolved" as const, id: "p1", choice }, { type: "tool.update" as const, id: "t1", status: choice === "yes" ? ("ok" as const) : ("failed" as const) }]),
];

describe("an approval in the chat", () => {
  it("says in plain words what the agent asks to do", () => {
    expect(words(card(found(read(...step(undefined, "catervas-workspace: list_artifacts", "other")).items, "permission")))).toContain("alice is asking to look through the workspace");
    expect(words(card(found(read(...step(undefined)).items, "permission")))).toContain("alice is asking to run this command npm test");
  });

  it("shows the plan in the colour of ordinary text", () => {
    const { items } = read({ type: "tool.call", id: "t1", name: "Approve Plan", kind: "switch_mode", input: { plan: "1. Write hello.txt" } }, { type: "permission.request", id: "p1", tool: "Approve Plan", toolKind: "switch_mode", toolCallId: "t1", options });
    const html = card(found(items, "permission"));
    expect(words(html)).toContain("alice is asking to begin the work of its plan");
    expect(html).toMatch(/<div class="[^"]*max-h-80[^"]* text-ink[ "]/);
  });

  it("offers a no with a reason, but not where nobody can take it", () => {
    const answers = (sessionId: string | null, given = options) => words(renderToStaticMarkup(createElement(Answers, { agent, permission: { id: "p1", sessionId, options: given } })));
    expect(answers("s1")).toBe("Yes No No, and say why");
    expect(answers(null)).toBe("Yes No");
    // A program with a no of its own for this keeps its words, and has no second one.
    expect(answers("s1", [options[0]!, { id: "cancel", label: "No, and tell Codex what to do differently", kind: "reject_once" }])).toBe("Yes No, and tell Codex what to do differently");
    expect(answers("s1", [options[0]!])).toBe("Yes");
  });
});

describe("an answered step", () => {
  it("is one line, which says what the person answered", () => {
    const yes = read(...step("yes"));
    expect(found(yes.items, "permission").told).toBe(true);
    expect(row(found(yes.items, "tool"))).toBe("Done Ran npm test You allowed it");
    const no = read(...step("no"));
    expect(row(found(no.items, "tool"))).toBe("You said no Run this command npm test");
  });

  it("keeps its own line where the chat has no row of the step, and where nobody answered", () => {
    const [call, asks, answer] = step("yes") as [AgentEvent, AgentEvent, AgentEvent];
    expect(found(read({ ...call, parent: "agent_1" } as AgentEvent, asks, answer).items, "permission").told).toBeUndefined();
    expect(found(read(...step(null)).items, "permission").told).toBeUndefined();
    expect(found(read(...step(undefined)).items, "permission").told).toBeUndefined();
  });

  it("says a step in plain words, with the place of a file in the project", () => {
    const { items } = read({ type: "tool.call", id: "t1", name: "Write /home/ann/agents/ag_1/workspace/notes/plan.md", kind: "edit", input: {} }, { type: "tool.update", id: "t1", status: "ok" });
    expect(row(found(items, "tool"))).toBe("Done Wrote notes/plan.md");
    const own = read({ type: "tool.call", id: "t1", name: "catervas-workspace: create_artifact", kind: "other" }, { type: "tool.update", id: "t1", status: "ok" });
    expect(row(found(own.items, "tool"))).toBe("Done Made an artifact");
  });
});

describe("what the agent does now", () => {
  it("says for how long it works", () => {
    expect(read().since).toBe(2_000);
    expect(read({ type: "turn.end", reason: "done" }).since).toBeNull();
    expect(words(renderToStaticMarkup(createElement(Working, { since: Date.now() - 125_000 })))).toMatch(/^Working… 2 min [5-7] s$/);
    expect(words(renderToStaticMarkup(createElement(Working, { since: null })))).toBe("Working…");
  });

  it("shows a reply as the words of the agent alone, with no line about the model under it", () => {
    const shown = (...events: AgentEvent[]) => {
      const item = found(read(...events, { type: "turn.end", reason: "done" }).items, "assistant");
      return words(renderToStaticMarkup(createElement(ItemRow, { item, agent, sessionId: "s1" })));
    };
    // The program named the model of the reply, with the reply itself or in its report of the use.
    expect(shown({ type: "message.delta", role: "assistant", text: "It is done.", replyModel: "claude-haiku-5-5" })).toBe("It is done.");
    expect(shown({ type: "message.delta", role: "assistant", text: "It is done." }, { type: "model.report", model: "claude-haiku-5-5", source: "usage" })).toBe("It is done.");
    // The program named none.
    expect(shown({ type: "message.delta", role: "assistant", text: "It is done." })).toBe("It is done.");
  });
});

describe("an approval outside the thread", () => {
  it("names a subagent, on Home and on Waiting on you", () => {
    const html = (more: object) => words(renderToStaticMarkup(createElement(AskedStep, { permission: { tool: "git status", toolKind: "execute", ...more }, className: "max-h-40", who: "alice" } as never)));
    expect(html({})).toBe("alice wants to run this command git status");
    expect(html({ askedBy: "agent_1" })).toBe("A subagent of alice wants to run this command git status");
  });

  it("shows a phone what goes to a service, without code marks", () => {
    expect(fieldsOf({ tool: "mail: send_email", toolKind: "other", input: '{"to":"ann@example.com"}' })).toEqual([{ name: "To", value: "ann@example.com" }]);
    expect(fieldsOf({ tool: "catervas-workspace: list_artifacts", toolKind: "other", input: '{"deleted":false}' })).toEqual([]);
    expect(fieldsOf({ tool: "ls", toolKind: "execute", input: '{"command":"ls"}' })).toEqual([]);
    // The lines of a change are only in what was given.
    expect(fieldsOf({ tool: "Edit a.txt", toolKind: "edit", input: '{"new_string":"x"}' })).toEqual([{ name: "", value: '{"new_string":"x"}' }]);
  });
});

describe("the files of a step", () => {
  const project = "/home/ann/agents/ag_1/workspace";

  it("go by their place in the project, and outside of it by their whole path", () => {
    expect(inProject(`Write ${project}/notes/prices.md`, project)).toBe("Write notes/prices.md");
    expect(inProject(`Write ${project}/../secret.txt`, project)).toBe(`Write ${project}/../secret.txt`);
    expect(inProject("Write /tmp/note.txt", project)).toBe("Write /tmp/note.txt");
  });

  it("have the short name in Checkpoints too, where a long name is cut", () => {
    const deep = `${project}/${"a-long-folder/".repeat(5)}`;
    const { steps } = replyCheckpoints(at([{ type: "message.delta", role: "user", text: "Go" }, { type: "turn.start" }, { type: "tool.call", id: "t1", name: `Write ${deep}prices.md`, kind: "edit" }, { type: "tool.update", id: "t1", status: "ok" }]), "s1", deep.slice(0, -1));
    expect(steps[0]!.title).toBe("Write prices.md");
  });

  it("are only counted as files when the program names none of them", () => {
    expect(rowLine({ name: "Editing files", toolKind: "edit", status: "running" }, project)).toEqual({ words: "Changing files", exact: null });
    expect(rowLine({ name: `cat ${project}/a.txt`, toolKind: "execute", status: "ok" }, project)).toEqual({ words: "Ran", exact: `cat ${project}/a.txt` });
  });
});

it("shows a long answer whole, because its end says what it allows", () => {
  const label = "Yes, and don't ask again when it wants to change a job that exists already";
  const html = renderToStaticMarkup(createElement(Answers, { agent, permission: { id: "p1", sessionId: "s1", options: [{ id: "always", label, kind: "allow_always" as const }, ...options] } }));
  expect(words(html)).toContain(label);
  expect(html).not.toContain("truncate");
});
