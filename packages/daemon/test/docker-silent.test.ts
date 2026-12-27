import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { startDaemon } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

// Docker can take a question and never answer it, as while its virtual machine starts or its disk is full. An agent that
// runs as an ordinary program of this computer needs only to know which ports Docker holds, and must not wait for that.

let home: string;
let client: Client;
/** The first port of this test run's agents. */
const base = Number(process.env.CATERVAS_PORT_BASE) || 24_000;
const silent = () => path.join(home, "silent");

beforeAll(async () => {
  home = tempHome();
  const bin = path.join(home, "bin");
  fs.mkdirSync(bin);
  // Docker's `ps` names the first block of ports that Catervas would give, or says nothing at all.
  fs.writeFileSync(
    path.join(bin, "docker"),
    `#!/bin/sh
case "$1" in
  info) echo 29 ;;
  ps) [ -e '${silent()}' ] && exec sleep 100; echo "127.0.0.1:${base}-${base + 19}->${base}-${base + 19}/tcp" ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  client = new Client(await startDaemon({ home, port: 0, portBase: base }));
}, 60_000);

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
}, 60_000);

it("makes an agent on this computer within seconds when Docker does not answer, and keeps off the ports it named before", async () => {
  expect(await client.call("GET", "/api/runtimes")).toContain("docker");
  const block = async () => {
    const agent = await client.createAgent();
    return Number(await client.ask(agent.id, (await client.newSession(agent.id)).id, "listen"));
  };
  // A server of the agent takes a port of its block.
  expect(await block()).toBeGreaterThanOrEqual(base + 20);
  fs.writeFileSync(silent(), "");
  const began = performance.now();
  expect(await block()).toBeGreaterThanOrEqual(base + 40);
  expect(performance.now() - began).toBeLessThan(20_000);
}, 120_000);
