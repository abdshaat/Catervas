import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { AcpConnection } from "../src/acp.js";

/** A program that answers each request at once, but closes a conversation only when the test says so. */
function program(firstAlone?: () => number) {
  const [from, to] = [new PassThrough(), new PassThrough()];
  const asked: string[] = [];
  let close = () => {};
  let refusing = false;
  const answer = (id: number, result: unknown) => void from.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
  let rest = "";
  to.on("data", (chunk) => {
    const lines = (rest + String(chunk)).split("\n");
    rest = lines.pop()!;
    for (const { id, method } of lines.map((line) => JSON.parse(line))) {
      asked.push(method);
      if (method === "initialize") answer(id, { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } });
      else if (method === "session/close") close = () => answer(id, {});
      else if (method === "session/new" && refusing) {
        refusing = false;
        from.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: "no" } }) + "\n");
      } else if (method === "session/new") answer(id, { sessionId: "s1" });
      else if (id !== undefined) answer(id, {});
    }
  });
  const connection = new AcpConnection(from, to, () => undefined, "fake", [], undefined, null, undefined, {}, null, firstAlone);
  return { connection, asked, close: () => close(), refuse: () => void (refusing = true) };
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

it("the first conversation opens alone when its connectors have to start, and the others follow together", async () => {
  const { connection, asked } = program(() => 300);
  await connection.start();
  const opens = () => asked.filter((method) => method === "session/new").length;
  const began = Date.now();
  const all = Promise.all([1, 2, 3].map(() => connection.newSession("/tmp", {})));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(opens()).toBe(1);
  await all;
  expect(opens()).toBe(3);
  expect(Date.now() - began).toBeGreaterThanOrEqual(290);
  const later = Date.now();
  await connection.newSession("/tmp", {});
  expect(Date.now() - later).toBeLessThan(200);
});

it("when the first conversation does not open, the next one takes its place", async () => {
  const { connection, asked, refuse } = program(() => 200);
  await connection.start();
  refuse();
  const [first, second] = await Promise.allSettled([connection.newSession("/tmp", {}), connection.newSession("/tmp", {})]);
  expect([first.status, second.status]).toEqual(["rejected", "fulfilled"]);
  expect(asked.filter((method) => method === "session/new")).toHaveLength(2);
});
