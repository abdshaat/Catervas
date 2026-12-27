import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import { agentPaths, type RunnerAddress, type RunnerLaunch, type StoredEvent } from "@catervas/core";
import { linesOf, missingEvents } from "../src/manager.js";
import { RunnerClient } from "../src/runner-client.js";
import type { Store } from "../src/store.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * A runner writes every event into its journal and keeps it there until its agent starts again. A long run makes the
 * journal large, and most often every event of it is saved already, so finding that out must cost little.
 */

const event = (seq: number, message = `event ${seq}`): string => JSON.stringify({ seq, sessionId: null, ts: 1, event: { type: "error", message } });

/** More than one text can hold in Node.js. */
const HUGE = 600 * 1024 * 1024;
/** A journal of `size` bytes and then these lines. The first part is a hole in the file, so it takes no room on the disk. */
function writeJournal(file: string, size: number, lines: string[]): void {
  fs.writeFileSync(file, "");
  fs.truncateSync(file, size);
  fs.appendFileSync(file, "\n" + lines.join("\n"));
}

/**
 * A free port that no other test gets meanwhile. The runner opens it only after its large journal is written, and the
 * tests beside this one ask the system for any free port. The system gives those from 32768 up, so this one is below.
 */
async function freePort(): Promise<number> {
  for (;;) {
    const port = 28_000 + Math.floor(Math.random() * 4_000);
    const free = await new Promise<boolean>((resolve) => {
      const server = net.createServer().once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

describe.skipIf(process.platform === "win32")("a runner that Catervas comes back to", () => {
  const bundle = fileURLToPath(new URL("../../runner/dist/runner.bundle.cjs", import.meta.url));
  const started: { runner: ChildProcess; home: string }[] = [];

  afterEach(() => {
    for (const { runner, home } of started.splice(0)) {
      runner.kill("SIGKILL");
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  /** A runner whose last event has the number `startSeq`, and whose journal is as `write` leaves it. */
  function startRunner(startSeq: number, write: (journal: string) => void, port?: number): { address: RunnerAddress; journal: string } {
    const home = tempHome();
    const address: RunnerAddress = port === undefined ? { kind: "unix", path: path.join(home, "r.sock"), token: "secret" } : { kind: "ws", host: "127.0.0.1", port, token: "secret" };
    const journal = path.join(home, "journal.jsonl");
    write(journal);
    const launch: RunnerLaunch = {
      agentId: "ag_journal",
      harnessId: "fake",
      protocol: "acp",
      command: process.execPath,
      args: [fakeAgentPath],
      env: { PATH: process.env.PATH ?? "", HOME: home },
      cwd: home,
      listen: address,
      journal,
      pidFile: path.join(home, "runner.pid"),
      logDir: path.join(home, "logs"),
      startSeq,
      approvals: "ask",
      mcpServers: [],
    };
    const file = path.join(home, "launch.json");
    fs.writeFileSync(file, JSON.stringify(launch));
    started.push({ runner: spawn(process.execPath, [bundle, "--launch", file], { stdio: "ignore" }), home });
    return { address, journal };
  }

  /** Connect as Catervas does after its own restart, and give the events that come before the first answer. */
  async function comeBack(address: RunnerAddress, after: number): Promise<number[]> {
    const events: StoredEvent[] = [];
    const deadline = Date.now() + 10_000;
    for (;;) {
      try {
        const client = await RunnerClient.connect(address, after, (connected) => connected.on("event", (sent) => events.push(sent)));
        expect(await client.request("status", {})).toMatchObject({ ready: true });
        client.close();
        return events.map((stored) => stored.seq);
      } catch (error) {
        // The runner does not listen yet. It can begin to between the refusal and this line, so only the refusal itself tells.
        if (Date.now() > deadline || !["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }

  it("does not open its journal when Catervas has every event", async () => {
    const { address, journal } = startRunner(7, (file) => fs.writeFileSync(file, event(7) + "\n"));
    expect(await comeBack(address, 7)).toEqual([]);
    fs.rmSync(journal);
    expect(await comeBack(address, 7)).toEqual([]);
    expect(await comeBack(address, 9)).toEqual([]);
  }, 30_000);

  it("sends the events that are missing, past a broken line, from a journal of any size", async () => {
    const lines = [event(5), event(6), event(7), '{"seq":8,"sess', event(9), ""];
    for (const size of [0, HUGE]) {
      const { address } = startRunner(9, (file) => writeJournal(file, size, lines));
      expect(await comeBack(address, 9)).toEqual([]);
      expect(await comeBack(address, 6)).toEqual([7, 9]);
    }
  }, 30_000);

  it.each(["a socket", "a WebSocket"])("sends each event once and in order from a very large journal over %s, while the agent writes more", async (over) => {
    const port = over === "a socket" ? undefined : await freePort();
    const { address } = startRunner(20_000, (file) => writeJournal(file, HUGE, [...Array.from({ length: 20_000 }, (_, index) => event(index + 1, "words ".repeat(50))), ""]), port);
    await comeBack(address, 20_000);
    const first = await RunnerClient.connect(address, 20_000, () => {});
    const { sessionId } = (await first.request("session.new", {})) as { sessionId: string };
    const events: StoredEvent[] = [];
    await first.request("session.prompt", { sessionId, text: `/pieces ${"word ".repeat(3_000)}` });
    const second = await RunnerClient.connect(address, 0, (connected) => connected.on("event", (sent) => events.push(sent)));
    // What is asked after the events is answered after them.
    await second.request("status", {});
    expect(events.length).toBeGreaterThanOrEqual(20_000);
    const deadline = Date.now() + 10_000;
    while (events.at(-1)?.event.type !== "turn.end" && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events.length).toBeGreaterThan(23_000);
    expect(events.every((stored, index) => stored.seq === index + 1)).toBe(true);
    first.close();
    second.close();
  }, 60_000);
});

describe.skipIf(process.platform === "win32")("the last events of an agent that stopped", () => {
  let home: string;
  let client: Client;
  let store: Store;

  beforeAll(async () => {
    home = tempHome();
    client = await boot(home);
    store = (client.daemon.manager as unknown as { store: Store }).store;
  });
  afterAll(async () => {
    await client.destroyAll();
    await client.daemon.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** An agent that stopped, with the place of its journal and the number of its last saved event. */
  async function stoppedAgent(name: string): Promise<{ id: string; journal: string; saved: number }> {
    const { id } = await client.createAgent({ name });
    const session = await client.newSession(id);
    await client.ask(id, session.id, "echo hello");
    await client.call("POST", `/api/agents/${id}/stop`);
    return { id, journal: agentPaths(id, home).journal, saved: store.maxSeq(id) - store.seqOffset(id) };
  }
  const messages = async (id: string) => (await client.events(id)).flatMap((stored) => (stored.event.type === "error" ? [stored.event.message] : []));

  it("are saved without a question to the database for each event that is saved already", async () => {
    const { id, journal, saved } = await stoppedAgent("long run");
    const old = Array.from({ length: 5_000 }, (_, index) => event(Math.max(1, saved - 4_999 + index), "saved before"));
    fs.writeFileSync(journal, [...old, event(saved + 1, "first missing"), event(saved + 2, "last missing"), '{"seq":' + (saved + 3) + ',"sess'].join("\n"));
    const asked = vi.spyOn(store, "maxSeq");
    await client.call("POST", `/api/agents/${id}/start`);
    expect(asked.mock.calls.length).toBeLessThan(200);
    asked.mockRestore();
    expect(await messages(id)).toEqual(["first missing", "last missing"]);
  }, 60_000);

  it("are saved from a journal too large for one text", async () => {
    const { id, journal, saved } = await stoppedAgent("very long run");
    writeJournal(journal, HUGE, [event(saved, "saved before"), event(saved + 1, "missing"), ""]);
    await client.call("POST", `/api/agents/${id}/start`);
    expect(await messages(id)).toEqual(["missing"]);
  }, 60_000);
});

/** The way of finding the missing events before: every line is read as an event, and the last saved number is asked for each time. */
function* everyLineRead(text: string, saved: () => number): Generator<StoredEvent> {
  for (const line of text.split("\n")) {
    let stored: StoredEvent | null = null;
    try {
      stored = JSON.parse(line) as StoredEvent | null;
    } catch {
      // A line that is no event.
    }
    if (typeof stored !== "object" || stored === null || !Number.isSafeInteger(stored.seq)) continue;
    if (typeof stored.event !== "object" || stored.event === null || typeof stored.event.type !== "string") continue;
    if (stored.sessionId !== null && typeof stored.sessionId !== "string") continue;
    if (stored.seq <= saved() || stored.seq > saved() + 10_000_000) continue;
    yield stored;
  }
}

/** Numbers that look random and are the same in every run of the test. */
function dice(start: number): (sides: number) => number {
  let state = start;
  return (sides) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % sides;
  };
}

/** A journal as no runner should leave it: numbers that jump, repeat or begin again, cut lines, empty ones and foreign text. */
function strangeJournal(roll: (sides: number) => number): string {
  const lines: string[] = [];
  let seq = roll(30);
  for (let count = roll(60); count > 0; count--) {
    const kind = roll(20);
    if (kind === 0) seq = roll(40);
    else if (kind === 1) seq += roll(12);
    else if (kind !== 2) seq += 1;
    const whole = event(seq, "é漢😀 word ".repeat(roll(4)));
    const others = [
      whole.slice(0, roll(whole.length)),
      whole.slice(0, roll(whole.length)) + event(seq + 1),
      "",
      "  ",
      "null",
      "[1]",
      `{"seq":${seq},`,
      `{"seq":${seq}}`,
      `{"seq":-${seq},"sessionId":null,"ts":1,"event":{"type":"error","message":"below nothing"}}`,
      `{"seq":0${seq},"sessionId":null,"ts":1,"event":{"type":"error","message":"no number"}}`,
      `{"seq":${seq}.5,"sessionId":null,"ts":1,"event":{"type":"error","message":"half"}}`,
      `{"seq":1e1,"sessionId":null,"ts":1,"event":{"type":"error","message":"ten"}}`,
      `{"seq":99999999999999999999,"sessionId":null,"ts":1,"event":{"type":"error","message":"far"}}`,
      `{"seq":20000000,"sessionId":null,"ts":1,"event":{"type":"error","message":"too far"}}`,
      `{ "seq": ${seq}, "sessionId": null, "ts": 1, "event": { "type": "error", "message": "with spaces" } }`,
      `{"ts":1,"sessionId":"s","event":{"type":"error","message":"another order"},"seq":${seq}}`,
      whole + "\r",
      " " + whole,
    ];
    lines.push(roll(4) === 0 ? others[roll(others.length)]! : whole);
  }
  return lines.join("\n") + (roll(2) === 0 ? "\n" : "");
}

describe("the missing events of a journal", () => {
  /** Save as Catervas does: the last number rises with each event, but not when an event cannot be saved. */
  function saveAll(find: (saved: () => number) => Iterable<StoredEvent>, start: number): { events: StoredEvent[]; asked: number } {
    let last = start;
    let asked = 0;
    const events: StoredEvent[] = [];
    for (const stored of find(() => (asked++, last))) {
      events.push(stored);
      if (stored.seq % 7 !== 0) last = Math.max(last, stored.seq);
    }
    return { events, asked };
  }

  it("are the same as when every line is read, for 20,000 strange journals", () => {
    let found = 0;
    for (let number = 0; number < 20_000; number++) {
      const roll = dice(number);
      const text = strangeJournal(roll);
      const start = roll(70);
      const before = saveAll((saved) => everyLineRead(text, saved), start).events;
      const now = saveAll((saved) => missingEvents(linesOf(Buffer.from(text)), saved, () => false), start).events;
      if (JSON.stringify(now) !== JSON.stringify(before)) expect({ number, start, text, events: now }).toEqual({ number, start, text, events: before });
      found += before.length;
    }
    expect(found).toBeGreaterThan(50_000);
  });

  it("cost one question for the last saved number, and one more for each event that is missing", () => {
    const text = Array.from({ length: 1_000 }, (_, index) => event(index + 1)).join("\n");
    expect(saveAll((saved) => missingEvents(linesOf(Buffer.from(text)), saved, () => false), 1_000)).toEqual({ events: [], asked: 1 });
    const { events, asked } = saveAll((saved) => missingEvents(linesOf(Buffer.from(text)), saved, () => false), 990);
    expect(events.map((stored) => stored.seq)).toEqual([991, 992, 993, 994, 995, 996, 997, 998, 999, 1_000]);
    expect(asked).toBe(11);
  });

  it("end when the time is over, also among the saved ones", () => {
    const text = Array.from({ length: 1_000 }, (_, index) => event(index + 1)).join("\n");
    let lines = 0;
    expect([...missingEvents(linesOf(Buffer.from(text)), () => 990, () => ++lines > 500)]).toEqual([]);
    expect(lines).toBe(501);
    expect([...missingEvents(linesOf(null), () => 0, () => false)]).toEqual([]);
  });
});
