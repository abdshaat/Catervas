import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import { agentPaths, type RunnerAddress, type RunnerLaunch, type StoredEvent } from "@catervas/core";
import { RunnerClient } from "../src/runner-client.js";
import type { Store } from "../src/store.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * A runner writes every event into its journal and keeps it there until its agent starts again. A long run makes the
 * journal large, so neither the runner nor Catervas may go through all of it to find the few events that are missing.
 */

/** More than one text can hold in Node.js. */
const HUGE = 600 * 1024 * 1024;
const event = (seq: number, message = `event ${seq}`): string => JSON.stringify({ seq, sessionId: null, ts: 1, event: { type: "error", message } });

/** A journal of `size` bytes and then these lines. The first part is a hole in the file, so it takes no room on the disk. */
function writeJournal(file: string, size: number, lines: string[]): void {
  fs.writeFileSync(file, "");
  fs.truncateSync(file, size);
  fs.appendFileSync(file, "\n" + lines.join("\n"));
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
  function startRunner(startSeq: number, write: (journal: string) => void): { address: RunnerAddress; journal: string } {
    const home = tempHome();
    const address: RunnerAddress = { kind: "unix", path: path.join(home, "r.sock"), token: "secret" };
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
        if (Date.now() > deadline || fs.existsSync(address.kind === "unix" ? address.path : "")) throw error;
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

  it("sends the events that are missing from a journal too large for one text, past a broken line", async () => {
    const { address } = startRunner(9, (file) => writeJournal(file, HUGE, [event(5), event(6), event(7), '{"seq":8,"sess', event(9), ""]));
    expect(await comeBack(address, 9)).toEqual([]);
    expect(await comeBack(address, 6)).toEqual([7, 9]);
  }, 30_000);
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
