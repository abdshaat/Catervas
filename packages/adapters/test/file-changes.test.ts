import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import type { AgentEvent } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";

// Before an agent program asks to change a file, its bridge tells the change: Claude Code's with an update of the call,
// Codex's with the call itself. Catervas dropped what came with the call, so a change of Codex never reached the chat.

const FAKE = fileURLToPath(new URL("../assets/fake-agent.mjs", import.meta.url));
const started: { child: ChildProcess; home: string }[] = [];

async function told(what: Record<string, unknown>): Promise<unknown[]> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-changes-"));
  const child = spawn(process.execPath, [FAKE], { cwd: home, env: { ...process.env, HOME: home }, stdio: ["pipe", "pipe", "ignore"] });
  started.push({ child, home });
  const events: AgentEvent[] = [];
  const connection = new AcpConnection(child.stdout!, child.stdin!, (_session, event) => events.push(event), "fake");
  await connection.start();
  const { sessionId } = await connection.newSession(home, {});
  await connection.prompt(sessionId, `change ${JSON.stringify({ ...what, ask: false })}`);
  return events.flatMap((event) => (event.type === "tool.update" ? ((event.output as { content?: unknown[] } | undefined)?.content ?? []) : []));
}

afterEach(() => {
  for (const { child, home } of started.splice(0)) {
    child.kill();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

it("passes on the change of a file that Codex tells with the call itself", async () => {
  expect(await told({ form: "codex", path: "a.txt", new: "one\n" })).toEqual([{ type: "diff", path: expect.stringMatching(/a\.txt$/), oldText: null, newText: "one\n", _meta: { kind: "add" } }]);
});

it("passes on the change of a file that Claude Code tells with an update", async () => {
  expect(await told({ path: "a.txt", new: "one\n" })).toEqual([{ type: "diff", path: expect.stringMatching(/a\.txt$/), oldText: null, newText: "one\n" }]);
});
