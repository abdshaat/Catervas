import { describe, expect, it } from "vitest";
import {
  ProviderRegistry,
  cleanOfSecret,
  compatibilityTable,
  runCapabilityChecks,
  type AdapterOutcome,
  type ProviderAdapter,
} from "../src/index.js";

const SECRET = "sk-ant-api03-a-made-up-key-0000000000";
const pass: AdapterOutcome = { status: "passed", detail: "ok" };

function adapter(over: Partial<ProviderAdapter> = {}): ProviderAdapter {
  return {
    protocol: "anthropic-messages",
    authenticate: async () => pass,
    callTool: async () => pass,
    renew: async () => ({ status: "unsupported", detail: "A key does not expire." }),
    isolation: async () => pass,
    ...over,
  };
}
const input = { workspaceId: "grp_1", sourceId: "msrc_1", secret: SECRET, now: () => 5 };

describe("provider capability checks", () => {
  it("keeps a successful login apart from a successful tool call", async () => {
    const result = await runCapabilityChecks(adapter({ callTool: async () => ({ status: "failed", detail: "The model did not call the tool." }) }), input);
    expect(result.results.authentication.status).toBe("passed");
    expect(result.results.toolUse.status).toBe("failed");
    expect(result.usable).toBe(false);
  });

  it("rejects an invalid key once and leaves the other checks untested", async () => {
    const result = await runCapabilityChecks(adapter({ authenticate: async () => ({ status: "failed", detail: `Refused ${SECRET}` }) }), input);
    expect(result.usable).toBe(false);
    expect(result.results.toolUse.status).toBe("untested");
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("is usable when login and tool use passed and nothing failed", async () => {
    const result = await runCapabilityChecks(adapter(), input);
    expect(result).toMatchObject({ version: 1, usable: true, workspaceId: "grp_1", sourceId: "msrc_1" });
    expect(result.results.renewal.status).toBe("unsupported");
  });

  it("counts an adapter that throws as failed and hides the secret in its message", async () => {
    const result = await runCapabilityChecks(
      adapter({ authenticate: async () => { throw new Error(`fetch failed for key ${SECRET}`); } }),
      input,
    );
    expect(result.results.authentication).toMatchObject({ status: "failed", at: 5 });
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("fails an integration whose isolation check fails", async () => {
    const result = await runCapabilityChecks(adapter({ isolation: async () => ({ status: "failed", detail: "Another workspace could use it." }) }), input);
    expect(result.usable).toBe(false);
  });

  it("hides a shortened echo of a key and any other key-like text", () => {
    expect(cleanOfSecret(`bad key ${SECRET.slice(0, 12)}… and sk-live-abcdefghijk`, SECRET)).not.toMatch(/sk-ant-api0|sk-live/);
    expect(cleanOfSecret("x".repeat(500), SECRET)).toHaveLength(240);
  });
});

describe("the registry and the compatibility table", () => {
  it("takes one adapter for each protocol, and a new protocol joins without other changes", () => {
    const registry = new ProviderRegistry();
    registry.register(adapter());
    expect(() => registry.register(adapter())).toThrow(/already registered/);
    registry.register(adapter({ protocol: "openai-compatible-custom" }));
    expect(registry.protocols()).toEqual(["anthropic-messages", "openai-compatible-custom"]);
  });

  it("claims nothing before a real check ran, and marks the subscription that a provider forbids", async () => {
    const empty = compatibilityTable();
    expect(empty.every((row) => Object.values(row.results).every((status) => status === "untested"))).toBe(true);
    expect(empty.find((row) => row.integration === "Claude subscription")?.subscriptionBlocked).toBe(true);
    const capability = await runCapabilityChecks(adapter(), input);
    const table = compatibilityTable({ "Anthropic API key": capability });
    expect(table.find((row) => row.integration === "Anthropic API key")?.results.toolUse).toBe("passed");
  });
});
