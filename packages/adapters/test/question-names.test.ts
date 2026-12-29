import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import type { AgentEvent } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";

// Codex's bridge (2.6.0) asks about the tool of a service with the id of the call alone, so the person saw the id.

it("names the step of a question that gives only the id of its call, with what the call was given", async () => {
  const fromProgram = new PassThrough();
  const events: AgentEvent[] = [];
  const connection = new AcpConnection(fromProgram, new PassThrough(), (_session, event) => events.push(event), "fake");
  const send = (message: object) => fromProgram.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const update = (toolCallId: string, more: object) => send({ method: "session/update", params: { sessionId: "s", update: { toolCallId, ...more } } });
  const ask = (id: number, toolCall: object) => send({ id, method: "session/request_permission", params: { sessionId: "s", toolCall, options: [] } });

  update("call_1", { sessionUpdate: "tool_call", title: "mail.send_email", kind: "execute", status: "in_progress", rawInput: { to: "ann@example.com" } });
  ask(1, { toolCallId: "call_1", kind: "execute", status: "pending" });
  // What the question itself says comes first.
  ask(2, { toolCallId: "call_1", title: "Send an email", kind: "execute", rawInput: { to: "bob@example.com" } });
  // Of a call that ended, or that nobody told of, only the id is known.
  update("call_1", { sessionUpdate: "tool_call_update", status: "completed" });
  ask(3, { toolCallId: "call_1", kind: "execute" });

  const asked = () => events.filter((event) => event.type === "permission.request");
  await expect.poll(() => asked().length).toBe(3);
  expect(asked().map((event) => [event.tool, event.input])).toEqual([
    ["mail.send_email", { to: "ann@example.com" }],
    ["Send an email", { to: "bob@example.com" }],
    ["call_1", undefined],
  ]);
  void connection;
});

it("names the subagent that asks, and the files that Codex names beside its question", async () => {
  const fromProgram = new PassThrough();
  const events: AgentEvent[] = [];
  const connection = new AcpConnection(fromProgram, new PassThrough(), (_session, event) => events.push(event), "fake");
  const send = (message: object) => fromProgram.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const update = (toolCallId: string, more: object) => send({ method: "session/update", params: { sessionId: "s", update: { toolCallId, ...more } } });
  const ask = (id: number, toolCall: object) => send({ id, method: "session/request_permission", params: { sessionId: "s", toolCall, options: [] } });

  ask(1, { toolCallId: "call_1", title: "ls", kind: "execute", _meta: { claudeCode: { toolName: "Bash", parentToolUseId: "agent_1" } } });
  // A question without the mark belongs to the subagent whose call it is about.
  update("call_2", { sessionUpdate: "tool_call", title: "ls", kind: "execute", status: "pending", _meta: { claudeCode: { parentToolUseId: "agent_2" } } });
  ask(2, { toolCallId: "call_2", title: "ls", kind: "execute" });
  ask(3, { toolCallId: "call_3", title: "Edit files", kind: "edit", locations: [{ path: "/home/ann/a.txt" }, { path: "/w/b.txt", line: 3 }] });

  const asked = () => events.filter((event) => event.type === "permission.request");
  await expect.poll(() => asked().length).toBe(3);
  expect(asked().map((event) => [event.askedBy, event.files])).toEqual([
    ["agent_1", undefined],
    ["agent_2", undefined],
    [undefined, ["/home/ann/a.txt", "/w/b.txt"]],
  ]);
  void connection;
});
