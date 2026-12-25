import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { askedBy, atOnce, counted, fewAtOnce, held, inRow, inTurns } from "../src/asker.js";
import { buildCodemap } from "../src/context/codemap/map.js";
import { sizeOfItem } from "../src/design-system-modules.js";
import { WorkspaceItems } from "../src/items.js";
import { respond, type McpServerSetup } from "../src/mcp-server.js";
import { soundPng } from "../src/page-export.js";
import { listSkillFiles } from "../src/skill-files.js";
import { Store } from "../src/store.js";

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
      await askedBy(who, async () => (held(ms), inRow(() => null)));
      return performance.now() - start;
    };
    const [long, short, person] = await Promise.all([wait("ag_long", 800), wait("ag_short", 100), wait("", 5_000)]);
    expect(long).toBeGreaterThan(900);
    expect(short).toBeLessThan(500);
    expect(person).toBeLessThan(500);
  });

  it("rests also after many short calls, which go one after the other", async () => {
    const short = () => {
      for (const end = performance.now() + 25; performance.now() < end; );
    };
    const start = performance.now();
    await askedBy("ag_many", () => Promise.all(Array.from({ length: 40 }, () => inRow(short))));
    // One second of work, of which half is free. The other half is a quarter of the time.
    expect(performance.now() - start).toBeGreaterThan(1_700);
  });

  it("has the time of counted work inside other counted work counted one time", async () => {
    const work = () => {
      for (const end = performance.now() + 600; performance.now() < end; );
    };
    const start = performance.now();
    await askedBy("ag_twice", async () => {
      await inRow(() => counted(work));
      await inRow(() => null);
    });
    // The rest after 600 ms is 400 ms. Counted two times it was 2.8 s.
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("goes on with its next call when the one before ended, also after a wait, but not for one that waits for a person", async () => {
    const seen: string[] = [];
    const slow = async (name: string) => {
      seen.push(`${name} begins`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      seen.push(`${name} ends`);
    };
    await askedBy("ag_waits", () => Promise.all([inRow(() => slow("one")), inRow(() => slow("two"))]));
    expect(seen).toEqual(["one begins", "one ends", "two begins", "two ends"]);
    seen.length = 0;
    await askedBy("ag_waits", () => Promise.all([inRow(() => slow("one"), true), inRow(() => slow("two"))]));
    expect(seen.slice(0, 2)).toEqual(["one begins", "two begins"]);
    // A call that fails does not stop the row.
    const failed = askedBy("ag_waits", () => Promise.allSettled([inRow(() => Promise.reject(new Error("no"))), inRow(() => 7)]));
    expect((await failed).map((each) => each.status)).toEqual(["rejected", "fulfilled"]);
  });

  it("can have only so many calls in its row", async () => {
    const all = await askedBy("ag_flood", () => Promise.allSettled(Array.from({ length: 200 }, () => inRow(() => null))));
    expect(all.filter((each) => each.status === "rejected")).toHaveLength(150);
  });
});

describe("artifacts inside each other", () => {
  it("go only so deep, also when a chain moves into another one", () => {
    const store = new Store(":memory:");
    store.saveGroup({ id: "grp_a", name: "A", ownerId: "owner", createdAt: 1 } as unknown as Parameters<Store["saveGroup"]>[0]);
    const items = new WorkspaceItems(store);
    const chain = (name: string, length: number) => {
      const ids: string[] = [];
      for (let at = 0; at < length; at += 1) ids.push(items.createPage("grp_a", `${name} ${at}`, "Bot", "", ids.at(-1) ?? null).id);
      return ids;
    };
    const long = chain("Long", 20);
    expect(() => items.createPage("grp_a", "One more", "Bot", "", long.at(-1))).toThrow("at most 20 deep");
    const short = chain("Short", 5);
    expect(() => store.pages.place(short[0]!, long[15]!)).toThrow("at most 20 deep");
    store.pages.place(short[0]!, long[14]!);
    expect(store.pages.parentOf(short[0]!)).toBe(long[14]);
  });
});

describe("questions to another service", () => {
  it("go out a few at once, and go on after one that fails", async () => {
    const few = fewAtOnce(3);
    let now = 0;
    let most = 0;
    const all = await Promise.allSettled(
      Array.from({ length: 20 }, (_, at) =>
        few(async () => {
          most = Math.max(most, ++now);
          await new Promise((resolve) => setTimeout(resolve, 2));
          now -= 1;
          if (at % 5 === 0) throw new Error("no answer");
          return at;
        }),
      ),
    );
    expect(most).toBe(3);
    expect(all.filter((each) => each.status === "fulfilled")).toHaveLength(16);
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

describe("a page that changes during a search", () => {
  it("is read as it is after somebody brings its old version back", () => {
    const store = new Store(":memory:");
    store.saveGroup({ id: "grp_a", name: "A", ownerId: "owner", createdAt: 1 } as unknown as Parameters<Store["saveGroup"]>[0]);
    const items = new WorkspaceItems(store);
    // Nothing is kept of a page before it is read the first time.
    const page = items.createPage("grp_a", "P", "Bot", "first text word");
    const search = items.searchSteps("grp_a", "word");
    search.next();
    items.writePage("grp_a", page.id, "second text word", "Bot");
    while (!search.next().done);
    items.restoreVersion(page.id, 1, "grp_a", "Bot");
    expect(store.pages.markdown(page.id).trim()).toBe("first text word");
  });
});

describe("the size of a design system's item", () => {
  it("counts the files that came with it", () => {
    expect(sizeOfItem({ react: "12345", width: 9, modules: { links: {}, files: [{ path: "a.ts", code: "123", links: {} }, { path: "b.ts", code: "12", links: {} }] } })).toBe(10);
    expect(sizeOfItem({ html: "123", modules: null })).toBe(3);
  });
});

describe("the folder of a skill", () => {
  it("is read only up to a number of folders", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-skill-"));
    fs.writeFileSync(path.join(folder, "SKILL.md"), "# A skill");
    for (let at = 0; at < 510; at += 1) fs.mkdirSync(path.join(folder, `f${at}`));
    const { files, more } = listSkillFiles(folder);
    fs.rmSync(folder, { recursive: true });
    expect(files.map((file) => file.path)).toEqual(["SKILL.md"]);
    expect(more).toBe(true);
  });
});
