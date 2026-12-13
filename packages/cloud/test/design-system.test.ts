import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FRAME_POLICY } from "../../daemon/src/design-system.js";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import type { ProxyProps } from "../src/proxy.js";
import { StandInRunner } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

type Answer = { status: number; body: any; headers: Headers };
const worker = (exports as unknown as { default: Fetcher }).default;
const proxyFor = (props: ProxyProps) => (exports as unknown as { TestAgentProxy: (options: { props: ProxyProps }) => Fetcher }).TestAgentProxy({ props });

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text === "" ? undefined : JSON.parse(text);
  } catch {
    // The frame answers HTML, which is kept as text.
  }
  return { status: response.status, body: parsed, headers: response.headers };
}

async function until<T>(check: () => Promise<T> | T, ms = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Which workspace each agent of the tests is in, so that its tool calls reach the proxy as its container's would. */
const workspaceOf = new Map<string, string>();

beforeEach(() => {
  agentSettings.idleMs = 60_000;
  StandInRunner.callTool = async (agentId, connector, tool, args, headers = {}) => {
    const answer = await proxyFor({ agentId, groupId: workspaceOf.get(agentId) ?? null, to: "tools" }).fetch(`http://catervas.internal/${connector}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
    });
    const read = (await answer.json()) as { result?: { content: { text: string }[] }; error?: { message: string } };
    return read.result?.content[0]?.text ?? read.error?.message ?? `status ${answer.status}`;
  };
});

afterEach(() => {
  StandInRunner.callTool = null;
  agentSettings.idleMs = 1_000;
});

let made = 0;
/** A workspace of Ada's with Bo in it as a Member, and Ann, an agent who asks before acting. */
async function workspace() {
  const groupId = (await call("ada", "POST", "/api/groups", { name: `Designs ${++made}` })).body.id as string;
  await call("ada", "POST", `/api/groups/${groupId}/invitations`, { email: "bo@example.com", role: "member" });
  await call("bo", "GET", "/api/me");
  const created = await call("ada", "POST", "/api/agents", { name: `Ann ${made}`, harness: { id: "goose" }, groupId });
  expect(created.status).toBe(201);
  const agentId = created.body.id as string;
  workspaceOf.set(agentId, groupId);
  return { groupId, agentId };
}

/** Call a workspace tool as the agent's container would, and read the answer's JSON part. */
async function tool(agentId: string, groupId: string, name: string, args: Record<string, unknown>): Promise<any> {
  const answer = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = ((await answer.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  return JSON.parse(text.split("\n\n---")[0]!);
}

// The Design System came to installed Catervas first (owner, 7 December 2026); card kcard_aa0d84a057 brings it to the cloud.
describe("the Design System in the cloud", () => {
  it("is offered, and serves its library to the people of the workspace only", async () => {
    expect((await call("ada", "GET", "/api/host")).body).toMatchObject({ designSystem: true });
    const { groupId } = await workspace();
    expect((await call("bo", "GET", `/api/groups/${groupId}/design-systems`)).body).toMatchObject({ systems: [] });
    const made = await call("bo", "POST", `/api/groups/${groupId}/design-systems`, { name: "Acme web" });
    expect(made.status).toBe(200);
    const library = await call("ada", "GET", `/api/groups/${groupId}/design-systems`);
    expect(library.body.systems.map((each: { name: string }) => each.name)).toEqual(["Acme web"]);
    expect((await call("ada", "GET", `/api/groups/${groupId}/design-systems/stamp`)).body.stamp).toEqual(expect.any(Number));
    // Someone outside the workspace reaches nothing of it.
    expect((await call("cy", "GET", `/api/groups/${groupId}/design-systems`)).status).toBe(403);
    expect((await call("cy", "POST", `/api/groups/${groupId}/design-systems`, { name: "Mine" })).status).toBe(403);
  });

  it("runs a component in the closed frame, under its own protective headers", async () => {
    const { groupId, agentId } = await workspace();
    const written = await tool(agentId, groupId, "write_design_system", {
      section: "components",
      items: [{ name: "Primary button", html: "<button class='b'>Go</button>", css: ".b { color: var(--ds-color-ink) }" }],
    });
    expect(JSON.stringify(written.open)).toContain(`/workspaces/${groupId}/design-system/`);
    await tool(agentId, groupId, "write_design_system", { section: "colours", items: [{ name: "Ink", light: "#14161a", dark: "#f4f4f4" }] });
    const systemId = (await call("ada", "GET", `/api/groups/${groupId}/design-systems`)).body.systems[0].id as string;
    const view = await call("bo", "GET", `/api/groups/${groupId}/design-systems/${systemId}`);
    const button = (view.body.entries as { id: string; name: string }[]).find((entry) => entry.name === "Primary button")!;
    const frame = await call("bo", "GET", `/api/groups/${groupId}/design-systems/${systemId}/frame/${button.id}`);
    expect(frame.status).toBe(200);
    expect(frame.headers.get("content-security-policy")).toBe(FRAME_POLICY);
    expect(frame.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(frame.headers.get("cache-control")).toBe("no-store");
    expect(frame.headers.get("content-type")).toContain("text/html");
    expect(frame.body).toContain("<button class='b'>Go</button>");
    expect(frame.body).toContain("--ds-color-ink: #14161a;");
    expect((await call("cy", "GET", `/api/groups/${groupId}/design-systems/${systemId}/frame/${button.id}`)).status).toBe(403);
  });

  it("lets an asking agent fill the design system without asking the person, and lists its tools", async () => {
    const { groupId, agentId } = await workspace();
    const listed = await proxyFor({ agentId, groupId, to: "tools" }).fetch("http://catervas.internal/workspace", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const names = ((await listed.json()) as { result: { tools: { name: string }[] } }).result.tools.map((each) => each.name);
    expect(names).toEqual(expect.arrayContaining(["read_design_system", "write_design_system", "comment_on_design_system"]));

    const session = (await call("ada", "POST", `/api/agents/${agentId}/sessions`)).body.id as string;
    expect((await call("ada", "POST", `/api/agents/${agentId}/sessions/${session}/prompt`, { text: "designsystem #1F6FEB" })).status).toBe(202);
    const colour = await until(async () => {
      const systems = (await call("ada", "GET", `/api/groups/${groupId}/design-systems`)).body.systems as { id: string }[];
      if (systems.length === 0) return undefined;
      const view = await call("ada", "GET", `/api/groups/${groupId}/design-systems/${systems[0]!.id}`);
      return (view.body.entries as { name: string; data: { light?: string } }[]).find((entry) => entry.name === "Brand");
    });
    expect(colour.data.light).toBe("#1F6FEB");
    // Catervas answered the harness's own question, so nobody was asked.
    const pending = (await call("ada", "GET", `/api/agents/${agentId}`)).body.pendingPermissions as unknown[];
    expect(pending).toEqual([]);
    expect((await tool(agentId, groupId, "read_design_system", {})).css).toContain("--ds-color-brand: #1F6FEB;");
  });

  // The largest picture or font the Design System takes is a 3,000,000-character data address in one row. A Durable
  // Object's database takes a value of up to 8 MB, so the cloud keeps the same limit as a person's own computer.
  it("keeps the largest picture a person may drop in, and frames it back", async () => {
    const { groupId } = await workspace();
    const systemId = (await call("ada", "POST", `/api/groups/${groupId}/design-systems`, { name: "Big" })).body.id as string;
    const head = "data:image/png;base64,";
    const dataUrl = head + "A".repeat(3_000_000 - head.length);
    const saved = await call("bo", "POST", `/api/groups/${groupId}/design-systems/${systemId}/entries`, { section: "assets", name: "Hero", data: { kind: "picture", dataUrl } });
    expect(saved.status).toBe(200);
    const view = await call("bo", "GET", `/api/groups/${groupId}/design-systems/${systemId}`);
    const hero = (view.body.entries as { name: string; data: { dataUrl?: string } }[]).find((entry) => entry.name === "Hero")!;
    expect(hero.data.dataUrl).toHaveLength(3_000_000);
    // One character more is refused in plain words, before anything is kept.
    const over = await call("bo", "POST", `/api/groups/${groupId}/design-systems/${systemId}/entries`, { section: "assets", name: "Huge", data: { kind: "picture", dataUrl: `${dataUrl}A` } });
    expect(over.status).toBe(400);
  });

  it("sends a person's request to the workspace's agent as a card given to it", async () => {
    const { groupId } = await workspace();
    const made = await call("ada", "POST", `/api/groups/${groupId}/design-systems`, { name: "Acme app" });
    const systemId = made.body.id as string;
    const sent = await call("bo", "POST", `/api/groups/${groupId}/design-systems/${systemId}/ask`, { text: "Add a dark look." });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ cardId: expect.any(String), agent: expect.any(String) });
    const card = await call("ada", "GET", `/api/groups/${groupId}/kanban/cards/${sent.body.cardId}`);
    expect(card.status).toBe(200);
    expect(JSON.stringify(card.body)).toContain("Add a dark look.");
  });
});
