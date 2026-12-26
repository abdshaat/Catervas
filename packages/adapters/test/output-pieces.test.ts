import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";

/** What Catervas records of these updates of one conversation. */
async function recorded(updates: object[]): Promise<AgentEvent[]> {
  const from = new PassThrough();
  const events: AgentEvent[] = [];
  new AcpConnection(from, new PassThrough(), (_, event) => void events.push(event), "codex", []);
  for (const update of updates) from.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update } }) + "\n");
  await new Promise((resolve) => setImmediate(resolve));
  return events;
}

const begin = (toolCallId: string, status = "in_progress") => ({ sessionUpdate: "tool_call", toolCallId, title: "npm test", kind: "execute", status, rawInput: { command: "npm test" } });
const piece = (toolCallId: string, more: object = {}) => ({
  sessionUpdate: "tool_call_update", toolCallId, _meta: { terminal_output_delta: { data: "one more line\n", terminal_id: toolCallId } }, ...more,
});
const end = (toolCallId: string, status = "completed") => ({ sessionUpdate: "tool_call_update", toolCallId, status, rawOutput: { formatted_output: "all", exit_code: 0 } });

describe("the pieces of a running command's output, which Codex sends one by one", () => {
  it("are not recorded, however many there are", async () => {
    const events = await recorded([begin("c1"), ...Array.from({ length: 10_000 }, () => piece("c1")), end("c1")]);
    expect(events).toEqual(await recorded([begin("c1"), end("c1")]));
    expect(events.filter((event) => event.type === "tool.update")).toHaveLength(2);
  });

  it.each([
    ["the first word that the command runs", [begin("c1", "pending"), piece("c1")]],
    ["a command that begins again", [begin("c1"), begin("c1", "pending"), piece("c1")]],
    ["a command that was not named before", [piece("c1")]],
    ["a new status", [begin("c1"), piece("c1", { status: "failed" })]],
    ["a piece after the end", [begin("c1"), end("c1"), piece("c1")]],
    ["a title", [begin("c1"), piece("c1", { title: "npm run test" })]],
    ["output", [begin("c1"), piece("c1", { content: [] })]],
    ["a raw output", [begin("c1"), piece("c1", { rawOutput: null })]],
    ["an input", [begin("c1"), piece("c1", { rawInput: { command: "ls" } })]],
    ["a field that Catervas does not know", [begin("c1"), piece("c1", { news: 1 })]],
    ["a mark that Catervas does not know", [begin("c1"), piece("c1", { _meta: { terminal_output_delta: {}, news: 1 } })]],
    ["no mark at all", [begin("c1"), piece("c1", { _meta: undefined })]],
    ["the end of its terminal", [begin("c1"), piece("c1", { _meta: { terminal_exit: { exit_code: 0 } } })]],
  ])("are passed on as before with %s", async (_, updates) => {
    const [all, without] = [await recorded(updates), await recorded(updates.slice(0, -1))];
    expect(all.length).toBe(without.length + 1);
    expect(all.at(-1)!.type).toBe("tool.update");
  });

  describe("while the time goes on", () => {
    afterEach(() => void vi.restoreAllMocks());

    /** The number of events for pieces that come at these times, in seconds after the command began. */
    const passedOn = async (seconds: number[]) => {
      const times = [0, ...seconds];
      const from = new PassThrough();
      const events: AgentEvent[] = [];
      new AcpConnection(from, new PassThrough(), (_, event) => void events.push(event), "codex", []);
      const clock = vi.spyOn(Date, "now");
      for (const [index, second] of times.entries()) {
        clock.mockReturnValue(1_800_000_000_000 + second * 1000);
        const update = index === 0 ? begin("c1") : piece("c1");
        from.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update } }) + "\n");
        await new Promise((resolve) => setImmediate(resolve));
      }
      return events.length - (await recorded([begin("c1")])).length;
    };

    it("one is passed on every five seconds, because a thread that sends nothing is closed with its commands", async () => {
      expect(await passedOn(Array.from({ length: 600 }, (_, index) => (index + 1) / 10))).toBe(12);
    });

    it("each is passed on when they come seldom", async () => {
      expect(await passedOn([20, 40, 60])).toBe(3);
    });

    it("one is passed on when the clock was set back", async () => {
      expect(await passedOn([-3600, -3599])).toBe(1);
    });
  });

  it("leave each call as it was before this change, on 500 mixed orders", async () => {
    let seed = 7;
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    /** The state of each call after all events, as a reader of them has it. */
    const states = (events: AgentEvent[]) => {
      const calls: Record<string, object> = {};
      for (const event of events) if (event.type === "tool.call" || event.type === "tool.update") {
        const said = Object.fromEntries(Object.entries(event).filter(([key, value]) => value !== undefined && key !== "type"));
        calls[event.id] = { ...(event.type === "tool.update" && calls[event.id]), ...said };
      }
      return calls;
    };
    for (let round = 0; round < 500; round++) {
      const updates = Array.from({ length: 30 }, () => {
        const id = `c${random(3)}`;
        return [begin(id), begin(id, "pending"), end(id), end(id, "failed"), piece(id), piece(id), piece(id), piece(id, { status: "in_progress" }), piece(id, { title: `t${random(9)}` })][random(9)]!;
      });
      // A mark that Catervas does not know makes it pass on every piece, which is what it did before.
      const before = updates.map((update) => ("_meta" in update ? { ...update, _meta: { ...update._meta, before: true } } : update));
      const [now, then] = [await recorded(updates), await recorded(before)];
      expect(states(now)).toEqual(states(then));
      expect(now.length).toBeLessThanOrEqual(then.length);
    }
  });
});
