import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readRecord, recordFiles, shareOf, type UsageRequest } from "../src/usage-records.js";
import { callLines, requestLines } from "./usage-lines.js";
import { tempHome } from "./helpers.js";

/** What Catervas reads from the session records of Claude Code, to count the tokens of each thread. */

const THREAD = "11111111-2222-4333-8444-555555555555";
let home: string;
beforeEach(() => void (home = tempHome()));
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const write = (name: string, text: string) => {
  const file = path.join(home, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const request = (change: Partial<UsageRequest> = {}): UsageRequest => ({ id: "r", at: 0, model: null, tools: [], input: 0, cacheWrite: 0, cacheRead: 900, output: 100, thinking: 0, ...change });

describe("reading a session record", () => {
  it("counts a request of several lines one time, with the tools of all its lines", async () => {
    const file = write("a.jsonl", requestLines("req_1", { tools: ["Bash", "Edit"], input: 2, cacheWrite: 10, cacheRead: 80, output: 8, thinking: 4 }));
    const part = await readRecord(file, "thread", 0);
    expect(part.requests).toEqual([
      { id: "req_1", at: Date.parse("2026-12-20T10:00:00.000Z"), model: "claude-opus-5-5", tools: ["Bash", "Edit"], input: 2, cacheWrite: 10, cacheRead: 80, output: 8, thinking: 4 },
    ]);
    expect(part).toMatchObject({ end: true, open: "req_1", next: 0, size: fs.statSync(file).size });
  });

  it("reads the last request again from its first line, because more lines of it can follow", async () => {
    const first = requestLines("req_1", { tools: ["Read"], cacheRead: 5 });
    const [thinking, bash] = requestLines("req_2", { tools: ["Bash"], cacheRead: 5 }).trimEnd().split("\n");
    const file = write("a.jsonl", `${first}${thinking}\n`);
    const before = await readRecord(file, "thread", 0);
    expect(before.requests.map((each) => each.id)).toEqual(["req_1", "req_2"]);
    expect(before.next).toBe(Buffer.byteLength(first));
    fs.appendFileSync(file, `${bash}\n`);
    const after = await readRecord(file, "thread", before.next);
    expect(after.requests).toMatchObject([{ id: "req_2", tools: ["Bash"] }]);
  });

  it("leaves a line that is not written to its end for the next time", async () => {
    const whole = requestLines("req_1", { cacheRead: 5 });
    const file = write("a.jsonl", whole + requestLines("req_2", { cacheRead: 5 }).slice(0, 80));
    expect((await readRecord(file, "thread", 0)).requests.map((each) => each.id)).toEqual(["req_1"]);
  });

  it("passes over lines that are damaged or tell nothing of tokens", async () => {
    const synthetic = JSON.stringify({ type: "assistant", timestamp: "2026-12-20T10:00:00.000Z", message: { id: "m", model: "<synthetic>", content: [], usage: { input_tokens: 0, output_tokens: 0 } } });
    const quoted = JSON.stringify({ type: "user", message: { content: 'a text with "assistant" and "usage"' } });
    const file = write("a.jsonl", `{"type":"assistant","usage":\n${synthetic}\n${quoted}\n${JSON.stringify({ type: "assistant", message: {}, note: "usage" })}\n${requestLines("req_1", { cacheRead: 5 })}`);
    expect((await readRecord(file, "thread", 0)).requests.map((each) => each.id)).toEqual(["req_1"]);
  });

  it("reads a long record in parts that together hold each request", async () => {
    const lines = Array.from({ length: 40 }, (_, at) => requestLines(`req_${at}`, { tools: ["Bash"], cacheRead: 5, text: "x".repeat(200) })).join("");
    const file = write("a.jsonl", lines);
    const seen = new Set<string>();
    let from = 0;
    let parts = 0;
    for (;;) {
      const part = await readRecord(file, "thread", from, { piece: 700, part: 3000 });
      parts += 1;
      for (const each of part.requests) seen.add(each.id);
      if (part.end) break;
      expect(part.next).toBeGreaterThan(from);
      from = part.next;
    }
    expect(seen.size).toBe(40);
    expect(parts).toBeGreaterThan(3);
  });

  it("passes over a line that is too long to keep, and counts what comes after it", async () => {
    const file = write("a.jsonl", `${requestLines("req_1", { cacheRead: 5 })}${"x".repeat(5_000)}\n${requestLines("req_2", { cacheRead: 5 })}`);
    const part = await readRecord(file, "thread", 0, { piece: 512, line: 2_000 });
    expect(part).toMatchObject({ end: true, open: "req_2" });
    expect(part.requests.map((request) => request.id)).toEqual(["req_1", "req_2"]);
    // The same when a part ends inside the long line.
    const ids: string[] = [];
    for (let from = 0, end = false; !end; ) {
      const each = await readRecord(file, "thread", from, { piece: 512, part: 1_024, line: 2_000 });
      ids.push(...each.requests.map((request) => request.id));
      ({ next: from, end } = each);
    }
    expect([...new Set(ids)]).toEqual(["req_1", "req_2"]);
  });

  it("reads the calls that made a summary of a long conversation", async () => {
    const file = write("calls.jsonl.record", callLines("req_9", { cacheRead: 200, output: 10 }));
    const part = await readRecord(file, "calls", 0);
    expect(part.requests).toMatchObject([{ id: "req_9", model: "claude-opus-5-5", cacheRead: 200, output: 10, tools: [] }]);
    expect(part).toMatchObject({ open: null, next: fs.statSync(file).size });
  });
});

describe("what a request worked on", () => {
  const shares = (each: UsageRequest, kind: "thread" | "subagent" | "calls" = "thread") => Object.fromEntries(shareOf(each, kind));

  it("gives the thinking part to reasoning and the rest to the tools in equal parts", () => {
    expect(shares(request({ thinking: 25, tools: ["Bash", "Edit", "mcp__github__list", "Read"] }))).toEqual({ reasoning: 0.25, shell: 0.1875, edits: 0.1875, connectors: 0.1875, read: 0.1875 });
  });
  it("gives a request without a tool to replies, and tools that nobody knows to other tools", () => {
    expect(shares(request())).toEqual({ replies: 1 });
    expect(shares(request({ tools: ["Agent", "Novel"] }))).toEqual({ subagents: 0.5, other: 0.5 });
  });
  it("never gives reasoning more than the whole request", () => {
    expect(shares(request({ thinking: 500 }))).toEqual({ reasoning: 1 });
    expect(shares(request({ output: 0 }))).toEqual({ replies: 1 });
  });
  it("counts a sub-agent and a summary whole", () => {
    expect(shares(request({ thinking: 50, tools: ["Bash"] }), "subagent")).toEqual({ subagents: 1 });
    expect(shares(request({ thinking: 50 }), "calls")).toEqual({ summaries: 1 });
  });
});

it("lists the records of an agent: threads, their sub-agents at any depth and their summaries", async () => {
  const at = `.claude/projects/-work`;
  write(`${at}/${THREAD}.jsonl`, "");
  write(`${at}/${THREAD}/subagents/agent-a1.jsonl`, "");
  write(`${at}/${THREAD}/subagents/agent-a1.meta.json`, JSON.stringify({ description: "Find the form", model: "claude-haiku-5-5" }));
  write(`${at}/${THREAD}/subagents/workflows/wf_1/agent-b2.jsonl`, "");
  write(`${at}/${THREAD}/subagents/model-calls/calls.jsonl.record`, "");
  write(`${at}/memory/MEMORY.md`, "");
  write(`.codex/sessions/2026/12/20/rollout-2026-12-20-${THREAD.replace("1", "2")}.jsonl`, "");
  expect((await recordFiles(home)).map(({ file, ...rest }) => ({ file: path.basename(file), ...rest })).sort((a, b) => a.file.localeCompare(b.file))).toEqual([
    { file: `${THREAD}.jsonl`, recordId: THREAD, subAgentId: "", kind: "thread", size: 0 },
    { file: "agent-a1.jsonl", recordId: THREAD, subAgentId: "a1", kind: "subagent", size: 0 },
    { file: "agent-b2.jsonl", recordId: THREAD, subAgentId: "b2", kind: "subagent", size: 0 },
    { file: "calls.jsonl.record", recordId: THREAD, subAgentId: "", kind: "calls", size: 0 },
  ]);
  expect(await recordFiles(home, "another")).toEqual([]);
});

it("gives others a turn while it looks at very many records", async () => {
  for (let at = 0; at < 1_000; at += 1) write(`.claude/projects/-work/${THREAD}/subagents/agent-${at}.jsonl`, "");
  let turns = 0;
  let going = true;
  const others = () => void (going && ((turns += 1), setImmediate(others)));
  others();
  expect(await recordFiles(home)).toHaveLength(1_000);
  going = false;
  expect(turns).toBeGreaterThan(4);
});
