import fs from "node:fs";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { daemonPaths } from "@catervas/core";
import { CLOSE_GRACE_MS } from "../src/index.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeEach(async () => {
  home = tempHome();
  client = await boot(home);
});

afterEach(async () => {
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("closing the daemon", () => {
  it("ends even while the dashboard and a client that never finishes its request stay connected", async () => {
    // A connection that stayed open once kept Catervas from ending: it stopped answering but never ended.
    const { hostname, port, host } = new URL(client.daemon.url);
    const socket = new WebSocket(`ws://${host}/api/stream`, { headers: { authorization: `Bearer ${client.daemon.token}` } });
    socket.on("error", () => undefined);
    await new Promise((resolve) => socket.once("open", resolve));
    const half = net.connect(Number(port), hostname);
    half.on("error", () => undefined);
    await new Promise<void>((resolve) => half.once("connect", resolve));
    half.write(`POST /api/agents HTTP/1.1\r\nhost: ${host}\r\nauthorization: Bearer ${client.daemon.token}\r\ncontent-type: application/json\r\ncontent-length: 1000\r\n\r\n{`);

    await client.destroyAll();
    const started = Date.now();
    await client.daemon.close();
    expect(Date.now() - started).toBeLessThan(CLOSE_GRACE_MS + 2000);
    // Only a daemon that has finished closing says it is no longer running.
    expect(fs.existsSync(daemonPaths(home).info)).toBe(false);
    socket.close();
    half.destroy();
  }, 20000);
});
