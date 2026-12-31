import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { LiveConfig, McpServerSpec } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";
import type { ConnectorServing } from "../src/types.js";

const server = (name: string): McpServerSpec => ({ type: "http", name, url: `http://127.0.0.1:1/${name}`, headers: [] });
const BEFORE: LiveConfig = { hash: "before", mcpServers: [server("pages")], systemPrompt: "You run under Catervas.", programSettings: { old: true }, programServers: {} };
const AFTER: LiveConfig = { hash: "after", mcpServers: [server("pages"), server("mail")], systemPrompt: "You run under Catervas, with mail.", programSettings: { old: false }, programServers: { mail: { type: "claudeai-proxy" } } };

/** A program that opens the conversations "s1", "s2" and so on, and writes down what each opening was given. */
function program(serving: ConnectorServing | null = null) {
  const [from, to] = [new PassThrough(), new PassThrough()];
  const openings: { method: string; params: any }[] = [];
  let next = 1;
  const say = (message: object) => void from.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  let rest = "";
  to.on("data", (chunk) => {
    const lines = (rest + String(chunk)).split("\n");
    rest = lines.pop()!;
    for (const { id, method, params } of lines.map((line) => JSON.parse(line))) {
      if (method === "initialize") {
        say({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true }, sessionCapabilities: { close: {}, resume: {}, systemPrompt: {} } } } });
      } else if (method === "session/new" || method === "session/load" || method === "session/resume") {
        openings.push({ method, params });
        say({ id, result: { sessionId: params.sessionId ?? `s${next++}`, configOptions: [] } });
      } else say({ id, result: {} });
    }
  });
  const connection = new AcpConnection(from, to, () => undefined, "claude-code", BEFORE.mcpServers, BEFORE.systemPrompt, null, BEFORE.programSettings, BEFORE.programServers, serving);
  /** What the last opening was given, in the terms of a configuration. */
  const given = () => {
    const { params } = openings.at(-1)!;
    const options = params._meta?.claudeCode?.options ?? {};
    return { mcpServers: params.mcpServers, systemPrompt: params.systemPrompt?.content[0].text, programSettings: options.settings, programServers: options.mcpServers ?? {} };
  };
  return { connection, openings, given };
}

const without = ({ hash: _hash, ...rest }: LiveConfig) => rest;

// A change of connectors must not stop the agent's program. The runner is given the new configuration, and each
// conversation takes it when it opens.
describe("a configuration that changes while the program runs", () => {
  it("is what a conversation gets that opens after the change", async () => {
    const { connection, given } = program();
    await connection.start();
    connection.configure(BEFORE);
    await connection.newSession("/tmp", {});
    expect(given()).toEqual(without(BEFORE));
    connection.configure(AFTER);
    await connection.newSession("/tmp", {});
    expect(given()).toEqual(without(AFTER));
  });

  it("names each conversation that opened before the change, until that one was picked up again", async () => {
    const { connection, openings, given } = program();
    await connection.start();
    connection.configure(BEFORE);
    await connection.newSession("/tmp", {});
    await connection.newSession("/tmp", {});
    expect(connection.staleSessions()).toEqual([]);
    expect(connection.configure(AFTER)).toEqual(["s1", "s2"]);
    expect(connection.staleSessions()).toEqual(["s1", "s2"]);

    // A conversation at rest holds no configuration. It takes the new one when it is picked up.
    expect(await connection.rest("s1")).toBe("rested");
    expect(connection.staleSessions()).toEqual(["s2"]);
    await connection.loadSession("s1", "/tmp", {});
    expect(openings.at(-1)!.params.sessionId).toBe("s1");
    expect(given()).toEqual(without(AFTER));
    expect(connection.staleSessions()).toEqual(["s2"]);
  });

  it("leaves every conversation as it is when nothing changed", async () => {
    const { connection } = program();
    await connection.start();
    connection.configure(BEFORE);
    await connection.newSession("/tmp", {});
    expect(connection.configure({ ...BEFORE })).toEqual([]);
    expect(connection.staleSessions()).toEqual([]);
  });

  it("keeps the connector programs of a thread that still has another conversation open", async () => {
    const ended: string[] = [];
    const { connection } = program({ programs: () => [], endConversation: (thread) => void ended.push(thread), holds: () => false });
    await connection.start();
    // A thread without a message gets a new conversation after a change, and the old one is closed after that.
    await connection.newSession("/tmp", {}, "thread-1");
    await connection.newSession("/tmp", {}, "thread-1");
    expect(await connection.rest("s1")).toBe("rested");
    expect(ended).toEqual([]);
    expect(await connection.rest("s2")).toBe("rested");
    expect(ended).toEqual(["thread-1"]);
  });

  it("counts a conversation as changed only by the newest configuration", async () => {
    const { connection } = program();
    await connection.start();
    connection.configure(BEFORE);
    await connection.newSession("/tmp", {});
    connection.configure(AFTER);
    await connection.newSession("/tmp", {});
    // Back to the first one: the conversation that opened with it is current again, and the second one is not.
    expect(connection.configure(BEFORE)).toEqual(["s2"]);
  });
});
