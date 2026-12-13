import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDaemon, WHITEBOARD_CONNECTOR, type AgentView } from "../src/index.js";
import { connectorCaller } from "../src/mcp-server.js";
import { Client, tempHome } from "./helpers.js";

// Goose 1.62.0 on a Claude subscription hands Catervas's connectors to Claude Code with every header value
// replaced by a name Claude Code cannot fill in, so the secret and the conversation also come in the address.
const MASKED = "${GOOSE_CLIENT_SECRET_387dcd57a121476c854bbc43de800954}";

let client: Client;
let agent: AgentView;

beforeAll(async () => {
  client = new Client(await startDaemon({ home: tempHome(), port: 0 }));
  agent = await client.createAgent({ name: "cato" });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
});

async function list(url: string, authorization: string): Promise<number> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  return response.status;
}

describe("a connector's secret in its address", () => {
  it("lets a call in whose headers were masked", async () => {
    const servers: { name: string; url: string; headers: { name: string; value: string }[] }[] = await client.connectors(agent.id);
    const server = servers.find((each) => each.name === WHITEBOARD_CONNECTOR)!;
    const secret = server.headers[0]!.value.replace(/^Bearer\s+/, "");
    expect(await list(server.url, MASKED)).toBe(401);
    expect(await list(`${server.url}?catervas_key=${encodeURIComponent(secret)}`, MASKED)).toBe(200);
    expect(await list(`${server.url}?catervas_key=wrong`, `Bearer ${secret}`)).toBe(401);
  });

  it("is read before the headers, and so is the conversation", () => {
    expect(
      connectorCaller({
        headers: { authorization: MASKED, "x-catervas-conversation": MASKED },
        query: { catervas_key: "s", catervas_conversation: "conv_7" },
      }),
    ).toEqual({ secret: "s", conversation: "conv_7" });
    expect(connectorCaller({ headers: { authorization: "Bearer s", "x-catervas-conversation": "conv_7" }, query: {} })).toEqual({
      secret: "s",
      conversation: "conv_7",
    });
  });
});
