import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";

// claude-agent-acp 0.116.0 sends the answer of a command such as /context two times, as two whole messages
// that differ only in the empty lines at the end (checked 24 December 2026 with Claude Code 2.1.354). The stand-in does the same.

const FAKE = fileURLToPath(new URL("../assets/fake-agent.mjs", import.meta.url));
const started: { child: ChildProcess; home: string }[] = [];

async function answersTo(text: string): Promise<string[]> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-command-answer-"));
  const child = spawn(process.execPath, [FAKE], { env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude") }, stdio: ["pipe", "pipe", "ignore"] });
  started.push({ child, home });
  const events: AgentEvent[] = [];
  const connection = new AcpConnection(child.stdout!, child.stdin!, (_session, event) => events.push(event), "fake");
  await connection.start();
  const { sessionId } = await connection.newSession(home, {});
  await connection.prompt(sessionId, text);
  return events.flatMap((event) => (event.type === "message.delta" && event.role === "assistant" ? [event.text] : []));
}

afterEach(() => {
  for (const { child, home } of started.splice(0)) {
    child.kill();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

describe("the answer of a command", () => {
  it("is kept once when the program sends the whole of it two times", async () => {
    const answers = await answersTo("/context");
    expect(answers).toHaveLength(1);
    expect(answers[0]).toContain("Context Usage");
  });

  it("keeps short equal pieces, which a skill's reply can hold", async () => {
    expect(await answersTo("/pieces ha ha")).toEqual(["ha", "ha"]);
  });

  it("keeps two equal messages of an ordinary reply", async () => {
    expect(await answersTo("context")).toHaveLength(2);
  });
});
