import net from "node:net";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { Tunnel } from "../src/tunnel.js";

/**
 * The desktop app talks to Catervas inside Linux over the standard input and output of one program. These tests put
 * two ends of that connection together through plain streams, and carry real network connections over it.
 */
const servers: net.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

function serve(handler: (socket: net.Socket) => void): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer({ allowHalfOpen: true }, (socket) => {
      // A connection that the other end breaks off, as a test does on purpose, is no fault of this server.
      socket.on("error", () => undefined);
      handler(socket);
    });
    servers.push(server);
    server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port));
  });
}

/** Two ends of one connection. The far end reaches programs of its own computer, as `catervas desktop` does. */
function pair(chunk?: number) {
  const there = new PassThrough();
  const back = new PassThrough();
  const near = new Tunnel((bytes) => void there.write(bytes));
  const far = new Tunnel((bytes) => void back.write(bytes), { reach: true });
  const feed = (from: PassThrough, to: Tunnel) =>
    from.on("data", (data: Buffer) => {
      if (chunk === undefined) to.take(data);
      else for (let at = 0; at < data.length; at += chunk) to.take(data.subarray(at, at + chunk));
    });
  feed(there, far);
  feed(back, near);
  return { near, far, there, back };
}

const all = async (stream: AsyncIterable<Buffer>) => {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part);
  return Buffer.concat(parts);
};

describe("the connection of the desktop app", () => {
  it("carries a request and its answer, also when they arrive in single bytes", async () => {
    const port = await serve((socket) => socket.on("data", (data) => socket.end(`answer to ${data}`)));
    for (const chunk of [undefined, 1]) {
      const { near } = pair(chunk);
      const stream = await near.open(port);
      stream.end("hello");
      expect((await all(stream)).toString()).toBe("answer to hello");
    }
  });

  it("keeps several connections apart, and carries more than one window of bytes in full", async () => {
    const port = await serve((socket) => socket.pipe(socket));
    const { near } = pair();
    const sizes = [3_000_000, 10, 1_500_001];
    const answers = await Promise.all(
      sizes.map(async (size, index) => {
        const stream = await near.open(port);
        stream.end(Buffer.alloc(size, index + 1));
        return all(stream);
      }),
    );
    answers.forEach((answer, index) => {
      expect(answer.length).toBe(sizes[index]);
      expect(answer.every((byte) => byte === index + 1)).toBe(true);
    });
  });

  it("holds back a sender whose reader is slow, and lets the other connections go on", async () => {
    const flood = await serve((socket) => void socket.write(Buffer.alloc(20_000_000)));
    const quick = await serve((socket) => void socket.end("quick"));
    const { near, back } = pair();
    let carried = 0;
    back.on("data", (data: Buffer) => (carried += data.length));
    const slow = await near.open(flood);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(carried).toBeLessThan(3_000_000);
    expect((await all(await near.open(quick))).toString()).toBe("quick");
    slow.destroy();
  });

  it("says when nothing answers at a port", async () => {
    const port = await serve(() => undefined);
    await new Promise((resolve) => servers.pop()!.close(resolve));
    const { near } = pair();
    await expect(near.open(port)).rejects.toThrow(/refused/i);
  });

  it("does not let the far end open connections on this computer", async () => {
    let reached = false;
    const port = await serve(() => (reached = true));
    const { far } = pair();
    await expect(far.open(port)).rejects.toThrow();
    expect(reached).toBe(false);
  });

  it("carries messages beside the connections, and ends every connection when it closes", async () => {
    const port = await serve(() => undefined);
    const { near, far } = pair();
    const heard: unknown[] = [];
    near.on("message", (message) => heard.push(message));
    far.send({ type: "ready", port: 4777 });
    const stream = await near.open(port);
    expect(heard).toEqual([{ type: "ready", port: 4777 }]);
    const ended = new Promise<Error>((resolve) => stream.once("error", resolve));
    near.close();
    expect((await ended).message).toMatch(/closed/);
    await expect(near.open(port)).rejects.toThrow(/closed/);
  });

  it("closes on bytes that are not its own", () => {
    const { near } = pair();
    let closed = false;
    near.on("close", () => (closed = true));
    near.take(Buffer.from("Welcome to Ubuntu 24.04 LTS\n"));
    expect(closed).toBe(true);
  });
});
