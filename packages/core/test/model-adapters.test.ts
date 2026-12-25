import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anthropicAdapter, openAiAdapter, runCapabilityChecks, type HttpFetch } from "../src/index.js";

// A fixture provider that follows the OpenAI chat protocol, and one that follows Anthropic's. Real HTTP, no real keys.
const GOOD = "sk-good-key-for-the-fixture-0000";
let server: http.Server;
let base: string;
let seenAuth: string[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const key = String(req.headers.authorization ?? "").replace("Bearer ", "") || String(req.headers["x-api-key"] ?? "");
      seenAuth.push(key);
      const reply = (status: number, json: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(json));
      };
      if (key !== GOOD) return reply(401, { error: { message: `bad key ${key}` } });
      if (req.url?.endsWith("/models")) return reply(200, { data: [] });
      if (req.url?.endsWith("/chat/completions")) {
        return reply(200, { choices: [{ message: { tool_calls: [{ function: { name: "record_word", arguments: JSON.stringify({ word: "catervas" }) } }] } }] });
      }
      if (req.url?.endsWith("/v1/messages")) return reply(200, { content: [{ type: "tool_use", name: "record_word", input: { word: "catervas" } }] });
      reply(404, {});
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const real: HttpFetch = async (url, init) => {
  const response = await fetch(url, init);
  return { status: response.status, text: () => response.text() };
};
// Sends the provider's own address to the fixture, so that the adapter's paths are exercised.
const toFixture: HttpFetch = (url, init) => real(url.replace(/^https:\/\/[^/]+(\/api)?/, base), init);

describe("model key adapters", () => {
  it("a key provider completes a tool call (OpenAI and Anthropic protocols)", async () => {
    for (const adapter of [openAiAdapter(toFixture), anthropicAdapter(toFixture)]) {
      const found = await runCapabilityChecks(adapter, { workspaceId: "w1", sourceId: "s", secret: GOOD });
      expect([found.results.authentication.status, found.results.toolUse.status]).toEqual(["passed", "passed"]);
    }
  });

  it("an invalid key fails once, clearly, and never shows in the result", async () => {
    const bad = "sk-bad-key-that-must-not-leak-1234";
    seenAuth = [];
    const found = await runCapabilityChecks(openAiAdapter(toFixture), { workspaceId: "w1", sourceId: "s1", secret: bad });
    expect(found.results.authentication.status).toBe("failed");
    expect(found.results.toolUse.status).toBe("untested");
    expect(found.usable).toBe(false);
    expect(JSON.stringify(found)).not.toContain(bad);
    expect(seenAuth).toEqual([bad]);
  });

  it("flags a key that another workspace also holds", async () => {
    const found = await runCapabilityChecks(openAiAdapter(toFixture), { workspaceId: "w1", sourceId: "s", secret: GOOD, otherWorkspaceSecret: GOOD });
    expect(found.results.isolation.status).toBe("failed");
    expect(found.usable).toBe(false);
  });
});
