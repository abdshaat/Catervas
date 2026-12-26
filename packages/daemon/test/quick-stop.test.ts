import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { fakeAgentPath } from "@catervas/adapters";
import type { RunnerLaunch } from "@catervas/core";
import { tempHome } from "./helpers.js";

const program = fileURLToPath(new URL("../../runner/dist/main.js", import.meta.url));
const EVENTS = 3_000;

describe.skipIf(process.platform === "win32")("a runner that is asked to stop", () => {
  const started: { runner: ChildProcess; home: string }[] = [];

  afterEach(() => {
    for (const { runner, home } of started.splice(0)) {
      runner.kill("SIGKILL");
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  /** A runner with `events` events in its journal, and a reader that is connected to it and asked for all of them. */
  async function attached(events: number) {
    const home = tempHome();
    const socketPath = path.join(home, "r.sock");
    const journal = path.join(home, "journal.jsonl");
    fs.writeFileSync(journal, Array.from({ length: events }, (_, at) => JSON.stringify({ seq: at + 1, sessionId: null, ts: 1, event: { type: "error", message: "x".repeat(200) } }) + "\n").join(""));
    const launch: RunnerLaunch = {
      agentId: "ag_stop", harnessId: "fake", protocol: "acp", command: process.execPath, args: [fakeAgentPath],
      env: { PATH: process.env.PATH ?? "", HOME: home }, cwd: home, listen: { kind: "unix", path: socketPath, token: "secret" }, journal,
      pidFile: path.join(home, "runner.pid"), logDir: path.join(home, "logs"), startSeq: events, approvals: "ask", mcpServers: [],
    };
    fs.writeFileSync(path.join(home, "launch.json"), JSON.stringify(launch));
    const runner = spawn(process.execPath, [program, "--launch", path.join(home, "launch.json")], { stdio: "ignore" });
    started.push({ runner, home });
    const ended = once(runner, "exit").then(([code]) => ({ code: code as number, at: performance.now() }));
    for (let tries = 0; tries < 1000 && !(fs.existsSync(path.join(home, "logs/runner.log")) && fs.readFileSync(path.join(home, "logs/runner.log"), "utf8").includes("harness ready")); tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const socket = net.connect(socketPath);
    let text = "";
    let exitRead = 0;
    socket.on("data", (chunk) => {
      text += String(chunk);
      if (exitRead === 0 && text.endsWith("}\n") && text.lastIndexOf('{"t":"exit"') >= 0) exitRead = performance.now();
    });
    const closed = once(socket, "close");
    await once(socket, "connect");
    const send = (frame: object) => void socket.write(JSON.stringify(frame) + "\n");
    send({ t: "auth", token: "secret" });
    send({ t: "attach", after: 0 });
    const frames = async () => {
      await closed;
      return text.trim().split("\n").map((line) => JSON.parse(line) as { t: string; seq?: number });
    };
    return { runner, socket, ended, frames, exitRead: () => exitRead, sent: () => text.length };
  }

  it("ends as soon as its last word is read, and not a fixed time after it", async () => {
    const waits: number[] = [];
    for (let round = 0; round < 5; round++) {
      const { runner, ended, frames, exitRead, sent } = await attached(1);
      while (sent() === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      runner.kill("SIGTERM");
      expect((await frames()).at(-1)!.t).toBe("exit");
      const { code, at } = await ended;
      expect(code).toBe(0);
      waits.push(at - exitRead());
    }
    // It was 200 ms each time. The best of five says it, also on a computer that is busy.
    expect(Math.min(...waits)).toBeLessThan(150);
  });

  it("gives a slow reader every event and the end", async () => {
    const { runner, socket, ended, frames, sent } = await attached(EVENTS);
    while (sent() === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    socket.pause();
    runner.kill("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 30));
    socket.resume();
    const all = await frames();
    expect(all.filter((frame) => frame.t === "event").map((frame) => frame.seq)).toEqual(Array.from({ length: EVENTS }, (_, at) => at + 1));
    expect(all.at(-1)!.t).toBe("exit");
    expect((await ended).code).toBe(0);
  });

  it("does not wait for a reader that never reads", async () => {
    const { runner, socket, ended, sent } = await attached(EVENTS);
    while (sent() === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    socket.pause();
    runner.kill("SIGTERM");
    expect((await ended).code).toBe(0);
    socket.destroy();
  });
});
