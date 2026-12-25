import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { askedBy, atOnce, held, inTurns, rested } from "../src/asker.js";
import { buildCodemap } from "../src/context/codemap/map.js";
import { respond, type McpServerSetup } from "../src/mcp-server.js";
import { soundPng } from "../src/page-export.js";

/* One agent, or one repository, must not take the time or the memory of all others (25 December 2026). */

const call = (id: number) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "read", arguments: {} } });
const setup = (work: () => unknown) =>
  ({ name: "t", title: "T", instructions: "", tools: () => [{ name: "read", description: "", inputSchema: {} }], call: async () => work() }) as unknown as McpServerSetup<null>;

describe("a list of calls in one request", () => {
  it("is done one after the other, with a turn for other work", async () => {
    let turns = 0;
    const beat = setInterval(() => (turns += 1), 1);
    const seen: number[] = [];
    const { answer } = await respond(setup(() => {
      seen.push(turns);
      for (const end = performance.now() + 10; performance.now() < end; );
      return "fine";
    }), null, Array.from({ length: 10 }, (_, at) => call(at + 1)));
    clearInterval(beat);
    expect(answer).toHaveLength(10);
    expect(seen.at(-1)).toBeGreaterThan(3);
  });

  it("holds at most twenty calls, and stops when its answers are too long together", async () => {
    expect((await respond(setup(() => "fine"), null, Array.from({ length: 21 }, (_, at) => call(at + 1)))).status).toBe(400);
    let made = 0;
    const { answer } = await respond(setup(() => ((made += 1), "x".repeat(4_000_000))), null, Array.from({ length: 6 }, (_, at) => call(at + 1)));
    expect(made).toBe(3);
    expect(answer).toHaveLength(6);
    expect((answer as { error?: unknown }[]).filter((each) => each.error)).toHaveLength(3);
  });
});

describe("an agent that held Catervas for long", () => {
  it("rests before its next call, and nobody else does", async () => {
    const wait = async (who: string, ms: number) => {
      const start = performance.now();
      await askedBy(who, async () => (held(ms), rested()));
      return performance.now() - start;
    };
    const [long, short, person] = await Promise.all([wait("ag_long", 300), wait("ag_short", 100), wait("", 5_000)]);
    expect(long).toBeGreaterThan(800);
    expect(short).toBeLessThan(500);
    expect(person).toBeLessThan(500);
  });
});

describe("work in steps", () => {
  it("gives the same answer with turns and without", async () => {
    function* count() {
      let sum = 0;
      for (let at = 1; at <= 5; at += 1) {
        yield;
        sum += at;
      }
      return sum;
    }
    expect(await inTurns(count())).toBe(15);
    expect(atOnce(count())).toBe(15);
  });
});

describe("the code map of a repository with very many folders", () => {
  it("is made in a few seconds", () => {
    const files = Array.from({ length: 20_000 }, (_, at) => ({ path: `src/f${at}/lib/a.py`, size: 9, text: null }));
    const start = performance.now();
    const map = buildCodemap({
      repository: "o/r",
      branch: "main",
      commit: "abcdef1234567",
      files,
      parsed: new Map(files.map((file) => [file.path, { names: ["a"], imports: [] }])),
      indexBudget: 4_000,
      structureBudget: () => 3_000,
      notePath: (area) => `~/${area}.md`,
    });
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(map.index.length).toBeLessThanOrEqual(4_000);
    expect(map.notes.length).toBeGreaterThan(0);
  });
});

describe("a picture of an export", () => {
  const chunk = (type: string, body: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    return Buffer.concat([length, Buffer.from(type, "latin1"), body, Buffer.alloc(4)]);
  };
  const head = (size: number) => {
    const body = Buffer.alloc(13);
    body.writeUInt32BE(size, 0);
    body.writeUInt32BE(size, 4);
    body.set([8, 2], 8);
    return chunk("IHDR", body);
  };
  const png = (heads: Buffer[], dots: number) => Buffer.concat([Buffer.alloc(8), ...heads, chunk("IDAT", zlib.deflateSync(Buffer.alloc(dots))), chunk("IEND", Buffer.alloc(0))]);

  it("is only one that holds what its size says", async () => {
    expect(await soundPng(png([head(10)], 310), 10, 10)).toBe(true);
    expect(await soundPng(png([head(10), head(28_000)], 310), 10, 10)).toBe(false);
    expect(await soundPng(png([head(10)], 50_000_000), 10, 10)).toBe(false);
  });
});
