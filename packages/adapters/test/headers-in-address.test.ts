import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CONVERSATION_PLACEHOLDER, type McpServerSpec } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";

// On 13 December 2026 Cato on a Claude subscription said 'MCP server "catervas-workspace" failed to start' for
// each of Catervas's connectors. Goose 1.62.0's claude-acp hands the connectors to Claude Code with every header
// value replaced by a name such as "${GOOSE_CLIENT_SECRET_2192c67e…}", which Claude Code cannot fill in, so the
// daemon got no secret and refused. The address reaches Claude Code unchanged, so the secret and the conversation
// go there too.

/** A stand-in harness that answers the handshake and opens conversations, and keeps what it was asked. */
function standIn(name: string) {
  const toHarness = new PassThrough();
  const fromHarness = new PassThrough();
  const asked: { method: string; params: any }[] = [];
  let buffer = "";
  toHarness.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id === undefined || message.method === undefined) continue;
      asked.push({ method: message.method, params: message.params });
      const result =
        message.method === "initialize"
          ? { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } }, agentInfo: { name } }
          : message.method === "session/new"
            ? { sessionId: "s1" }
            : {};
      fromHarness.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n");
    }
  });
  return { toHarness, fromHarness, asked };
}

const servers: McpServerSpec[] = [
  {
    type: "http",
    name: "catervas-workspace",
    url: "http://127.0.0.1:4777/agent/ag_1/workspace",
    headers: [
      { name: "Authorization", value: "Bearer agent-secret" },
      { name: "X-Catervas-Conversation", value: CONVERSATION_PLACEHOLDER },
    ],
  },
  { type: "http", name: "catervas-jobs", url: "http://127.0.0.1:4777/agent/ag_1/jobs", headers: [{ name: "Authorization", value: "Bearer agent-secret" }] },
  { name: "files", command: "node", args: ["gate.mjs"], env: [{ name: "CATERVAS_GATE_SECRET", value: "agent-secret" }] },
];

async function opened(harnessId: string): Promise<any[]> {
  const harness = standIn(harnessId);
  const connection = new AcpConnection(harness.fromHarness, harness.toHarness, () => undefined, harnessId, servers);
  await connection.start();
  await connection.newSession("/work", {}, "conv_7");
  return harness.asked.find((each) => each.method === "session/new")!.params.mcpServers;
}

describe("Catervas's connectors for Goose", () => {
  it("carry the agent's secret and the conversation in their address, beside the headers", async () => {
    const [workspace, jobs, files] = await opened("goose");
    const address = new URL(workspace.url);
    expect(address.pathname).toBe("/agent/ag_1/workspace");
    expect(address.searchParams.get("catervas_key")).toBe("agent-secret");
    expect(address.searchParams.get("catervas_conversation")).toBe("conv_7");
    expect(workspace.headers).toEqual([
      { name: "Authorization", value: "Bearer agent-secret" },
      { name: "X-Catervas-Conversation", value: "conv_7" },
    ]);
    expect(new URL(jobs.url).searchParams.get("catervas_key")).toBe("agent-secret");
    expect(new URL(jobs.url).searchParams.has("catervas_conversation")).toBe(false);
    // A program on the computer gets its secret in its environment, which Goose passes on unchanged.
    expect(files).toEqual(servers[2]);
  });

  it("are left as they were for a harness that passes headers on", async () => {
    const [workspace] = await opened("claude-code");
    expect(workspace.url).toBe("http://127.0.0.1:4777/agent/ag_1/workspace");
  });
});
