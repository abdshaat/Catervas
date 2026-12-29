import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { AcpConnection } from "../src/acp.js";

/**
 * A program that opens each conversation in its mode "auto", which never asks. It forgets the conversation before the
 * first message. `stuck` makes it stay in the mode it is in after that, and say so.
 */
function forgetful(program: { stuck: boolean }) {
  const [from, to] = [new PassThrough(), new PassThrough()];
  let mode = "auto";
  let forgot = false;
  const prompts: string[] = [];
  const events: { type: string; message?: string }[] = [];
  const say = (message: object) => void from.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const configOptions = () => [
    { type: "select", id: "mode", name: "Mode", category: "mode", currentValue: mode, options: ["ask", "auto"].map((value) => ({ value, name: value })) },
  ];
  let rest = "";
  to.on("data", (chunk) => {
    const lines = (rest + String(chunk)).split("\n");
    rest = lines.pop()!;
    for (const { id, method, params } of lines.map((line) => JSON.parse(line))) {
      if (method === "initialize") say({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
      else if (method === "session/new") say({ id, result: { sessionId: "s1", configOptions: configOptions() } });
      else if (method === "session/set_config_option") {
        if (!(forgot && program.stuck)) mode = params.value;
        say({ id, result: { configOptions: configOptions() } });
      } else if (method === "session/load") {
        mode = "auto";
        say({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "config_option_update", configOptions: configOptions() } } });
        say({ id, result: { configOptions: configOptions() } });
      } else if (method === "session/prompt" && !forgot) {
        forgot = true;
        say({ id, error: { code: -32002, message: "Session not found: s1" } });
      } else if (method === "session/prompt") {
        prompts.push(mode);
        say({ id, result: { stopReason: "end_turn" } });
      }
    }
  });
  const connection = new AcpConnection(from, to, (_, event) => void events.push(event as (typeof events)[number]), "claude-code", []);
  return Object.assign(program, { connection, prompts, events });
}

// The person chose the mode, so a conversation that the program forgot goes on in it, or not at all.
describe("the mode of a conversation that its program forgot", () => {
  it("is given again before the message goes again", async () => {
    const { connection, prompts, events } = forgetful({ stuck: false });
    await connection.start();
    await connection.newSession("/tmp", {});
    await connection.setOption("s1", "mode", "ask");
    await connection.prompt("s1", "Clean up");
    expect(prompts).toEqual(["ask"]);
    // The mode in which the program opened the conversation is no choice of anybody, so no event tells of it.
    expect(events.filter((event) => event.type === "options.update")).toEqual([]);
  });

  it("holds back each message until the program takes it", async () => {
    const program = forgetful({ stuck: true });
    const { connection, prompts, events } = program;
    await connection.start();
    await connection.newSession("/tmp", {});
    await connection.setOption("s1", "mode", "ask");
    for (const text of ["Clean up", "Clean up again"]) {
      events.length = 0;
      await connection.prompt("s1", text);
      expect(events.find((event) => event.type === "error")?.message).toContain("The program did not confirm the mode of this thread.");
      expect(prompts).toEqual([]);
    }
    program.stuck = false;
    await connection.prompt("s1", "Clean up now");
    expect(prompts).toEqual(["ask"]);
  });
});
