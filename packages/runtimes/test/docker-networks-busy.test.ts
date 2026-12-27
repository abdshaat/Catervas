import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentSpec } from "@catervas/core";
import { DockerRuntime } from "../src/index.js";

// Docker's own address ranges hold about 30 networks. When they are used up, as while Docker still takes the networks
// of a large deleted workspace away, each network needs a free block of Catervas's range. A stand-in `docker` gives
// each block to one network only, and refuses a taken one with the words of the real one.

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-busy-"));
const bin = path.join(scratch, "bin");
const at = (name: string) => path.join(scratch, name);
fs.mkdirSync(bin);
fs.writeFileSync(
  path.join(bin, "docker"),
  `#!/bin/sh
echo "$*" >> '${at("calls")}'
case "$1 $2" in
  "network inspect")
    [ "$3" = -f ] || exit 1
    ls '${at("listed")}' | tr _ / ;;
  "network ls") ls '${at("listed")}' ;;
  "network create")
    if [ "$3" != --subnet ]; then echo "all predefined address pools have been fully subnetted" >&2; exit 1; fi
    [ -e '${at("full")}' ] && { echo "invalid pool request: Pool overlaps with other one on this address space" >&2; exit 1; }
    block=$(echo "$4" | tr / _)
    # Docker needs a moment, in which another program can ask for the same block.
    sleep 0.1
    if ! mkdir '${at("taken")}'/"$block" 2>/dev/null; then echo "invalid pool request: Pool overlaps with other one on this address space" >&2; exit 1; fi
    mkdir '${at("listed")}'/"$block" ;;
  "run "*) echo ran ;;
  "stop "*) while [ ! -e '${at("closed")}' ]; do sleep 0.02; done; rm -f '${at("full")}' ;;
esac
`,
  { mode: 0o755 },
);
vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(scratch, { recursive: true, force: true });
});

const agent = (id: string) => ({ id, ports: null, runtime: { type: "docker", packages: [] } }) as unknown as AgentSpec;
const taken = () => fs.readdirSync(at("taken")).sort();
const command = (runtime: DockerRuntime, id: string) => runtime.run(agent(id), "true", [], { cwd: scratch }).then((result) => result.output.trim());

let runtime: DockerRuntime;
beforeEach(() => {
  for (const name of ["calls", "taken", "listed", "full", "closed", "home"]) fs.rmSync(at(name), { recursive: true, force: true });
  for (const name of ["taken", "listed"]) fs.mkdirSync(at(name));
  runtime = new DockerRuntime({ catervasHome: at("home") });
});

describe("the networks of agents when Docker's own ranges are used up", () => {
  it("never share a block, however many are made at the same moment", async () => {
    const ids = ["ag_a", "ag_b", "ag_c", "ag_d"];
    expect(await Promise.all(ids.map((id) => command(runtime, id)))).toEqual(ids.map(() => "ran"));
    expect(taken()).toEqual(["10.213.0.0_26", "10.213.0.128_26", "10.213.0.192_26", "10.213.0.64_26"]);
  });

  it("pass over a block that Docker refuses though no network names it, as while it takes one away", async () => {
    fs.mkdirSync(path.join(at("taken"), "10.213.0.0_26"));
    expect(await command(runtime, "ag_a")).toBe("ran");
    expect(taken()).toEqual(["10.213.0.0_26", "10.213.0.64_26"]);
  });

  it("wait for the containers that Docker still takes away when no block can be had", async () => {
    fs.writeFileSync(at("full"), "");
    const id = "a1".repeat(32);
    fs.mkdirSync(at("home/containers-leaving"), { recursive: true });
    fs.writeFileSync(at(`home/containers-leaving/${id}`), JSON.stringify({ agentId: "ag_gone", name: "catervas-ag_gone" }));
    const ran = command(new DockerRuntime({ catervasHome: at("home") }), "ag_a");
    expect(await Promise.race([ran.catch(() => "refused"), new Promise((resolve) => setTimeout(() => resolve("waits"), 2_500))])).toBe("waits");
    fs.writeFileSync(at("closed"), "");
    expect(await ran).toBe("ran");
  });

  it("are refused, as before, when no block can be had and Docker takes no container away", async () => {
    fs.writeFileSync(at("full"), "");
    await expect(command(runtime, "ag_a")).rejects.toThrow(/would not make its network|no addresses left/);
  });
});
