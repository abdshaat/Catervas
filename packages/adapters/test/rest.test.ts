import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { AcpConnection } from "../src/acp.js";

/** A program that answers each request at once, but closes a conversation only when the test says so. */
function program() {
  const [from, to] = [new PassThrough(), new PassThrough()];
  const asked: string[] = [];
  let close = () => {};
  const answer = (id: number, result: unknown) => void from.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
  let rest = "";
  to.on("data", (chunk) => {
    const lines = (rest + String(chunk)).split("\n");
    rest = lines.pop()!;
    for (const { id, method } of lines.map((line) => JSON.parse(line))) {
      asked.push(method);
      if (method === "initialize") answer(id, { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } });
      else if (method === "session/close") close = () => answer(id, {});
      else if (method === "session/new") answer(id, { sessionId: "s1" });
      else if (id !== undefined) answer(id, {});
    }
  });
  return { connection: new AcpConnection(from, to, () => undefined, "fake"), asked, close: () => close() };
}

it("a conversation that closes slowly is opened again only after it closed", async () => {
  const { connection, asked, close } = program();
  await connection.start();
  await connection.newSession("/tmp", {});
  expect(connection.canRest()).toBe(true);
  const resting = connection.rest("s1");
  const loading = connection.loadSession("s1", "/tmp", {});
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(asked).not.toContain("session/load");
  close();
  expect(await resting).toBe("rested");
  await loading;
  expect(asked.indexOf("session/load")).toBeGreaterThan(asked.indexOf("session/close"));
});
