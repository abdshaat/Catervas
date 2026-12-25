import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { modelKindOfKey } from "@catervas/core";
import { AcpConnection } from "../src/acp.js";

function program(methods = ["oauth-personal", "gemini-api-key"]) {
  const input = new PassThrough();
  const output = new PassThrough();
  let authenticated = "";
  const models = ["gemini-flash", "gemini-pro", "other"];
  const sessions = new Map<string, string>();
  output.on("data", (line) => {
    const { id, method, params } = JSON.parse(String(line));
    const sessionId = params.sessionId ?? String(sessions.size);
    if (method === "authenticate") authenticated = params.methodId;
    if (method === "session/new") sessions.set(sessionId, models[0]!);
    if (method === "session/set_config_option") sessions.set(sessionId, params.value);
    const result = method === "initialize" ? { authMethods: methods.map(id => ({ id })) }
      : { sessionId, configOptions: [{ type: "select", id: "model", currentValue: sessions.get(sessionId),
          options: models.map(value => ({ value })) }] };
    queueMicrotask(() => input.write(JSON.stringify({ id, result, jsonrpc: "2.0" }) + "\n"));
  });
  return { connection: new AcpConnection(input, output, () => {}, "gemini"), authenticated: () => authenticated };
}

it("recognises both Google key formats", () => {
  expect(modelKindOfKey("AQ.example")).toBe("google");
  expect(modelKindOfKey("AIza-example")).toBe("google");
});

it("refuses an Antigravity installation without API key access", async () => {
  await expect(program(["oauth-personal"]).connection.start()).rejects.toThrow(/API key/);
});

it("uses key access only and restricts each thread to its own available Gemini models", async () => {
  const { connection, authenticated } = program();
  await connection.start();
  expect(authenticated()).toBe("gemini-api-key");
  const first = await connection.newSession("/", { model: "gemini-pro" });
  const second = await connection.newSession("/", {});
  expect(first.options[0]?.value).toBe("gemini-pro");
  expect(second.options[0]?.value).toBe("gemini-flash");
  expect(first.options[0]?.choices.map(c => c.value)).toEqual(["gemini-flash", "gemini-pro"]);
  await expect(connection.setOption(first.sessionId, "model", "other")).rejects.toThrow(/Gemini/);
  await expect(connection.newSession("/", { model: "gemini-gone" })).rejects.toThrow(/Gemini/);
});
