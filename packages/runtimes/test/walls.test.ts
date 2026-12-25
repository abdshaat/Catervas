import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentPaths, type AgentSpec } from "@catervas/core";
import { DockerRuntime, addressFrom, checkSocketFolder, settingsFor } from "../src/index.js";

/* What an agent in a container, or another user of the computer, can and cannot change for Catervas (25 December 2026). */

let home: string;
beforeEach(() => void (home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-walls-"))));
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const agent = { id: "ag_box", ownerId: "owner", name: "box", harness: { id: "fake" }, runtime: { type: "docker", packages: [] }, settings: {}, toolchains: null, approvals: "ask", autostart: false } as unknown as AgentSpec;
const address = (port: number) => ({ kind: "tcp", host: "127.0.0.1", port, token: "t" });

describe("the address of a container's runner", () => {
  it("is kept outside what the container sees, and that one counts", () => {
    const paths = agentPaths(agent.id, home);
    const runtime = new DockerRuntime({ catervasHome: home, hostEnv: {} });
    fs.mkdirSync(paths.run, { recursive: true });
    fs.writeFileSync(path.join(paths.run, "address.json"), JSON.stringify(address(4001)));
    // A container that ran before the update has only this one.
    expect(runtime.address(agent)).toEqual(address(4001));
    fs.mkdirSync(paths.kept, { recursive: true });
    fs.writeFileSync(path.join(paths.kept, "address.json"), JSON.stringify(address(4002)));
    expect(runtime.address(agent)).toEqual(address(4002));
    for (const shared of [paths.home, paths.workspace, paths.run, paths.logs]) expect(path.relative(shared, paths.kept).startsWith("..")).toBe(true);
  });

  it("leads to no socket and no other computer", () => {
    for (const wrong of [{ kind: "unix", path: "/run/other.sock" }, { ...address(4001), host: "10.0.0.5" }, { ...address(4001), port: "4001" }, { ...address(70_000) }, { kind: "tcp", host: "127.0.0.1", port: 1 }, null, []]) {
      expect(() => addressFrom(JSON.stringify(wrong))).toThrow(/cannot find the address/);
    }
    expect(() => addressFrom("{")).toThrow(/cannot find the address/);
    expect(() => addressFrom(null)).toThrow(/cannot find the address/);
  });
});

describe("the settings of a short container", () => {
  it("are named in the docker command, with their values in its environment", () => {
    const { args, env } = settingsFor({ CATERVAS_AGENT_SECRET: "s3cret", HOME: "/home/agent", LANG: "C.UTF-8" }, { LANG: "C.UTF-8" });
    expect(args).toEqual(["-e", "CATERVAS_AGENT_SECRET", "-e", "HOME=/home/agent", "-e", "LANG"]);
    expect(env).toEqual({ CATERVAS_AGENT_SECRET: "s3cret" });
  });
});

describe.skipIf(process.platform === "win32")("the folder for sockets with a long path", () => {
  it("is this user's own real folder, closed to everybody else", () => {
    const folder = path.join(home, "sockets");
    expect(() => checkSocketFolder(folder)).not.toThrow();
    expect(fs.existsSync(folder)).toBe(false);
    checkSocketFolder(folder, true);
    fs.chmodSync(folder, 0o777);
    checkSocketFolder(folder);
    expect(fs.statSync(folder).mode & 0o777).toBe(0o700);
    fs.symlinkSync(folder, path.join(home, "link"));
    expect(() => checkSocketFolder(path.join(home, "link"))).toThrow(/another user of this computer made it/);
    expect(() => checkSocketFolder(path.join(home, "link"), true)).toThrow();
  });
});
