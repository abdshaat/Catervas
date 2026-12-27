import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";

// The updates of claude-agent-acp 0.116.0 on 26 December 2026, when the 5-hour limit refused a turn that Claude Code
// had started by itself after its subagent ended. No message was open.

const WORDS = "You've hit your 5-hour limit · resets 1:50am (America/New_York)";
const limit = (status: string, more = {}) => ({ sessionUpdate: "usage_update", used: 170571, size: 1000000, _meta: { "_claude/rateLimit": { status, resetsAt: 1798267800, rateLimitType: "five_hour", overageStatus: "rejected", isUsingOverage: false, ...more } } });
const words = (parent?: string, text = WORDS) => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text }, ...(parent && { _meta: { claudeCode: { parentToolUseId: parent } } }) });
const ended = (meta = {}) => ({ sessionUpdate: "usage_update", used: 170571, size: 1000000, cost: { amount: 129.45, currency: "USD" }, _meta: { "_claude/origin": { kind: "task-notification" }, ...meta } });

async function after(updates: object[]): Promise<AgentEvent[]> {
  const fromProgram = new PassThrough();
  const events: AgentEvent[] = [];
  new AcpConnection(fromProgram, new PassThrough(), (_session, event) => events.push(event), "claude-code");
  for (const update of updates) fromProgram.write(`${JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update } })}\n`);
  await new Promise((resolve) => setTimeout(resolve, 30));
  return events;
}
const errors = (events: AgentEvent[]) => events.flatMap((event) => (event.type === "error" ? [event.message] : []));
const SAID = "Usage limit reached: the model refuses more work for now. It resets at 2026-12-26 06:50 UTC.";

describe("a turn of the program's own that the usage limit refuses", () => {
  it("is reported as a limit, once the turn has ended", async () => {
    const events = await after([limit("rejected"), words("toolu_helper"), words(), ended()]);
    expect(errors(events)).toEqual([SAID]);
    // Said last, so that the conversation is no longer listed as at work when Catervas acts on it.
    const waits = events.findLastIndex((event) => event.type === "waiting.update");
    expect(events[waits]).toEqual({ type: "waiting.update", items: [] });
    expect(events.findIndex((event) => event.type === "error")).toBeGreaterThan(waits);
  });

  it("is reported when the limit is named only in the turn's last update", async () => {
    expect(errors(await after([words(), ended(limit("rejected")._meta)]))).toEqual([SAID]);
  });

  it("is reported once when several subagents end at the same limit", async () => {
    expect(errors(await after([limit("rejected"), words(), ended(), words(), ended()]))).toEqual([SAID]);
  });

  it("is reported again when a later limit refuses it", async () => {
    expect(errors(await after([limit("rejected"), words(), ended(), limit("allowed"), limit("rejected"), words(), ended()]))).toHaveLength(2);
  });

  it("is not reported when only a subagent was refused, or the turn was answered, or the plan pays for more", async () => {
    expect(errors(await after([limit("rejected"), words("toolu_helper")]))).toEqual([]);
    expect(errors(await after([limit("rejected"), words(undefined, "The helper stopped. I go on by myself."), ended()]))).toEqual([]);
    expect(errors(await after([limit("allowed"), words(), ended()]))).toEqual([]);
    expect(errors(await after([limit("rejected", { isUsingOverage: true }), words(), ended()]))).toEqual([]);
  });
});
