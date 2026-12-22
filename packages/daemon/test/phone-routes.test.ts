import { describe, expect, it } from "vitest";
import { ROUTE_ACCESS } from "../src/access.js";
import { PHONE_ROUTES, phoneRoute } from "../src/phones/phone-routes.js";
import { boot, tempHome } from "./helpers.js";
import { TOOL_TEXT_LIMIT, phoneEvent, phoneLive } from "../src/phones/phone-views.js";

/* A phone controls agents from far away, so what it may ask is a short list, and everything else is refused. */
describe("what a phone may ask", () => {
  it("is this list. Read phone-routes.ts before you add to it", () => {
    expect([...PHONE_ROUTES].sort()).toEqual([
      "GET /api/agents",
      "GET /api/agents/:id",
      "GET /api/agents/:id/sessions",
      "GET /api/agents/:id/sessions/:session/history",
      "GET /api/groups",
      "GET /api/groups/:id/threads",
      "POST /api/agents/:id/permissions/:permission",
      "POST /api/agents/:id/sessions",
      "POST /api/agents/:id/sessions/:session/cancel",
      "POST /api/agents/:id/sessions/:session/prompt",
      "POST /api/agents/:id/sessions/:session/questions/:question",
      "POST /api/agents/:id/sessions/:session/settle",
      "POST /api/agents/:id/sessions/:session/steer",
      "POST /api/agents/:id/start",
      "POST /api/agents/:id/stop",
    ]);
  });

  it("names only routes of Catervas, and none of this computer's own settings", () => {
    for (const route of PHONE_ROUTES) {
      expect(ROUTE_ACCESS[route], route).toBeDefined();
      expect(["machine", "open", "agent-secret"], route).not.toContain(ROUTE_ACCESS[route]!.where);
    }
  });

  it("finds the route of an allowed call", () => {
    expect(phoneRoute("GET", "/api/agents")).toBe("GET /api/agents");
    expect(phoneRoute("POST", "/api/agents/ag_1/sessions/ses_2/prompt")).toBe("POST /api/agents/:id/sessions/:session/prompt");
    expect(phoneRoute("POST", "/api/agents/ag_1/permissions/perm_3")).toBe("POST /api/agents/:id/permissions/:permission");
    expect(phoneRoute("GET", "/api/agents/ag_1/sessions/ses_2/history?before=120")).toBe("GET /api/agents/:id/sessions/:session/history");
  });

  it.each([
    ["GET", "/api/phones"],
    ["PUT", "/api/phones"],
    ["DELETE", "/api/agents/ag_1"],
    ["PATCH", "/api/agents/ag_1"],
    ["POST", "/api/agents"],
    ["GET", "/api/agents/ag_1/export"],
    ["GET", "/api/agents/ag_1/model-center"],
    ["GET", "/api/agents/ag_1/terminal"],
    ["GET", "/api/stream"],
    ["GET", "/agent/ag_1/git"],
    ["POST", "/mcp/ag_1/x"],
    ["POST", "/api/auth"],
    // Ways to write an address that could end somewhere else.
    ["GET", "/api/agents/../phones"],
    ["GET", "/api/agents/.."],
    ["GET", "/api/agents/%2e%2e/phones"],
    ["GET", "/api/agents/ag_1?x=1"],
    ["GET", "/api/agents/ag_1#x"],
    ["GET", "/api/agents/ag_1/"],
    ["GET", "//evil.example/api/agents"],
    ["GET", "@evil.example/api/agents"],
    ["GET", "/api/agents\n"],
    ["get", "/api/agents"],
    ["GET", "/api/agents/ag_1/sessions/ses_2/history?before=1&x=2"],
  ])("refuses %s %j", (method, path) => {
    expect(phoneRoute(method, path)).toBeNull();
  });
});

describe("a copy of Catervas that names no relay", () => {
  it("offers no phones and refuses to switch them on", async () => {
    const before = process.env.CATERVAS_PHONE_RELAY;
    delete process.env.CATERVAS_PHONE_RELAY;
    const client = await boot(tempHome(), undefined, { accounts: "http://127.0.0.1:9" });
    try {
      expect(await client.call("GET", "/api/phones")).toMatchObject({ offered: false, on: false, online: null });
      await expect(client.call("PUT", "/api/phones", { on: true })).rejects.toMatchObject({ status: 404 });
    } finally {
      if (before !== undefined) process.env.CATERVAS_PHONE_RELAY = before;
      await client.daemon.close();
    }
  });
});

describe("what a phone is shown", () => {
  const stored = (event: object) => ({ seq: 1, sessionId: "ses_1", ts: 1, event }) as never;

  it("gets the start of a long tool output, and the rest stays on the computer", () => {
    const long = "x".repeat(TOOL_TEXT_LIMIT * 3);
    const { event } = phoneEvent(stored({ type: "tool.update", id: "t", status: "ok", output: long })) as { event: { output: string } };
    expect(event.output.length).toBeLessThan(TOOL_TEXT_LIMIT + 60);
    expect(event.output).toContain("The rest is on your computer");
    const short = stored({ type: "tool.update", id: "t", status: "ok", output: { lines: 3 } });
    expect(phoneEvent(short)).toEqual(short);
  });

  it("hears only the kinds of change its screens use", () => {
    for (const type of ["modelCenter", "itemChanged", "members", "presence", "jobs", "first-use", "spending", undefined]) expect(phoneLive({ type })).toBeNull();
    expect(phoneLive({ type: "removed", agentId: "ag_1", secret: "x" })).toEqual({ type: "removed", agentId: "ag_1" });
  });
});
