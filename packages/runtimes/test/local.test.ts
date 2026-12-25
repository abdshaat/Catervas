import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, describe, expect, it, vi } from "vitest";
import { agentPaths, type AgentSpec } from "@catervas/core";
import { LocalRuntime, detectToolchains } from "../src/index.js";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-runtime-"));
const realHome = path.join(scratch, "real-home");
const catervasHome = path.join(scratch, "catervas");
fs.mkdirSync(path.join(realHome, ".cargo"), { recursive: true });
fs.mkdirSync(path.join(realHome, ".rustup"), { recursive: true });
fs.mkdirSync(path.join(realHome, ".nvm"), { recursive: true });

afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

function agent(overrides: Partial<AgentSpec> = {}): AgentSpec {
  return {
    id: "ag_test",
    ownerId: "owner",
    name: "tester",
    harness: { id: "fake" },
    runtime: { type: "local", packages: [] },
    settings: {},
    toolchains: null,
    approvals: "ask",
    autostart: false,
    ...overrides,
  };
}

const hostEnv = {
  PATH: "/usr/bin:/bin",
  HOME: realHome,
  GH_TOKEN: "host-github-token",
  ANTHROPIC_API_KEY: "host-model-key",
  HTTPS_PROXY: "http://proxy.local:8080",
};

describe("toolchain detection", () => {
  it("finds the toolchains that exist and points at their real locations", () => {
    const found = detectToolchains(realHome, {});
    expect(found.map((toolchain) => toolchain.id)).toEqual(["rust", "nvm"]);
    expect(found[0]!.env).toEqual({
      CARGO_HOME: path.join(realHome, ".cargo"),
      RUSTUP_HOME: path.join(realHome, ".rustup"),
    });
  });

  it("respects a location the user has already chosen", () => {
    const custom = path.join(scratch, "custom-cargo");
    fs.mkdirSync(custom);
    const rust = detectToolchains(realHome, { CARGO_HOME: custom })[0]!;
    expect(rust.env.CARGO_HOME).toBe(custom);
  });
});

describe("the environment of a local agent", () => {
  const runtime = new LocalRuntime({ catervasHome, hostEnv, realHome });
  const home = path.join(catervasHome, "agents", "ag_test", "home");

  it("points HOME and the config directories into the agent's own profile", () => {
    const env = runtime.buildEnv(agent());
    expect(env.HOME).toBe(home);
    expect(env.XDG_CONFIG_HOME).toBe(path.join(home, ".config"));
    // The agent's own ssh comes first, and the rest of the path is kept as it was.
    expect(env.PATH).toBe(`${path.join(home, ".catervas", "bin")}:/usr/bin:/bin`);
  });

  it("leaves out every login a command-line tool or the system could offer, even when all are set", () => {
    const names = [
      "GH_TOKEN", "GITHUB_TOKEN", "VERCEL_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN", "AWS_ACCESS_KEY_ID",
      "AWS_SECRET_ACCESS_KEY", "AWS_PROFILE", "GOOGLE_APPLICATION_CREDENTIALS", "KUBECONFIG", "DOCKER_CONFIG",
      "DOCKER_HOST", "SSH_AUTH_SOCK", "DBUS_SESSION_BUS_ADDRESS", "GNOME_KEYRING_CONTROL", "XDG_RUNTIME_DIR",
      "GIT_ASKPASS", "GIT_CONFIG_GLOBAL", "NETLIFY_AUTH_TOKEN", "SUPABASE_ACCESS_TOKEN", "CLOUDSDK_CONFIG",
    ];
    const everything = new LocalRuntime({
      catervasHome,
      realHome,
      hostEnv: { ...hostEnv, ...Object.fromEntries(names.map((name) => [name, `host-${name}`])) },
    });
    const env = everything.buildEnv(agent());
    for (const name of names) expect(env[name], name).toBeUndefined();
    expect(Object.values(env).join("\n")).not.toContain("host-");
  });

  it("gives git no settings from the machine and ssh only the agent's own files", () => {
    const env = runtime.buildEnv(agent());
    expect(env.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(env.GIT_SSH_COMMAND).toBe(`'${path.join(home, ".catervas", "bin", "ssh")}'`);
  });

  it("leaves out keys and tokens from the user's own environment", () => {
    const env = runtime.buildEnv(agent());
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.HTTPS_PROXY).toBe("http://proxy.local:8080");
  });

  it("lets the agent see every detected toolchain by default", () => {
    const env = runtime.buildEnv(agent());
    expect(env.CARGO_HOME).toBe(path.join(realHome, ".cargo"));
    expect(env.NVM_DIR).toBe(path.join(realHome, ".nvm"));
  });

  it("hides toolchains that were switched off for the agent", () => {
    const env = runtime.buildEnv(agent({ toolchains: ["nvm"] }));
    expect(env.CARGO_HOME).toBeUndefined();
    expect(env.NVM_DIR).toBe(path.join(realHome, ".nvm"));
  });
});

describe("an out-of-date record of which processes belong to an agent", () => {
  const runtime = new LocalRuntime({ catervasHome, hostEnv, realHome });
  const strangers: ChildProcess[] = [];
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** A program of its own, in a group of its own, that has nothing to do with any agent. */
  function stranger(extraArgument?: string): ChildProcess {
    const child = spawn(
      process.execPath,
      ["-e", "setTimeout(() => {}, 60000)", ...(extraArgument ? [extraArgument] : [])],
      { detached: true, stdio: "ignore" },
    );
    strangers.push(child);
    return child;
  }

  afterAll(() => {
    for (const child of strangers) {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
  });

  function writePidFile(runnerPid: number, harnessPid: number | null) {
    const paths = agentPaths("ag_test", catervasHome);
    fs.mkdirSync(paths.run, { recursive: true });
    fs.writeFileSync(paths.pid, JSON.stringify({ runnerPid, harnessPid }));
    return paths;
  }

  it("is not trusted when its numbers now belong to an unrelated program", async () => {
    const unrelated = stranger();
    const paths = writePidFile(unrelated.pid!, unrelated.pid!);

    expect(await runtime.isRunning(agent())).toBe(false);
    expect(fs.existsSync(paths.pid)).toBe(false);

    // Stopping the agent does not touch the program, even from a record that is put back.
    writePidFile(unrelated.pid!, unrelated.pid!);
    await runtime.stop(agent());
    await sleep(200);
    expect(alive(unrelated.pid!)).toBe(true);
    expect(fs.existsSync(paths.pid)).toBe(false);
  });

  it("is also removed when the runner it names is gone", async () => {
    const gone = stranger();
    process.kill(gone.pid!, "SIGKILL");
    await new Promise((resolve) => gone.once("exit", resolve));
    const paths = writePidFile(gone.pid!, null);
    expect(await runtime.isRunning(agent())).toBe(false);
    expect(fs.existsSync(paths.pid)).toBe(false);
  });

  it("still stops the agent's own runner, and does not fail if the runner is already gone by then", async () => {
    const paths = agentPaths("ag_test", catervasHome);
    // The runner is recognised by the agent's own launch file in its command line.
    const runner = stranger(paths.launch);
    const harness = stranger();
    writePidFile(runner.pid!, harness.pid!);
    expect(await runtime.isRunning(agent())).toBe(true);

    // The runner exits between being looked at and being asked to stop.
    const kill = process.kill.bind(process);
    const spy = vi.spyOn(process, "kill").mockImplementation(((pid: number, name?: string | number) => {
      if (pid === runner.pid && name === "SIGTERM") {
        kill(pid, "SIGKILL");
        throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
      }
      return kill(pid, name as NodeJS.Signals);
    }) as typeof process.kill);
    try {
      await expect(runtime.stop(agent())).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    expect(fs.existsSync(paths.pid)).toBe(false);
  });
});

describe("running one command for a job's Run code step", () => {
  const runtime = new LocalRuntime({ catervasHome, hostEnv, realHome });
  const spec = agent({ id: "ag_code" });
  const cwd = () => {
    const folder = agentPaths(spec.id, catervasHome).workspace;
    fs.mkdirSync(folder, { recursive: true });
    return folder;
  };

  it("stops the command and what it started once it runs too long", async () => {
    const started = Date.now();
    const result = await runtime.run(spec, "sh", ["-c", "sleep 5 & sleep 5; echo never"], { cwd: cwd(), timeoutMs: 300 });
    expect(result).toMatchObject({ code: null, timedOut: true });
    expect(result.output).not.toContain("never");
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("stops the command when it is told to", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 200);
    const result = await runtime.run(spec, "sh", ["-c", "sleep 5"], { cwd: cwd(), signal: stop.signal });
    expect(result.code).toBeNull();
    expect(result.timedOut).toBeUndefined();
  });

  it("stops what the command left running in the background once it ends", async () => {
    const started = Date.now();
    const result = await runtime.run(spec, "sh", ["-c", "sleep 30 & echo left"], { cwd: cwd(), timeoutMs: 60_000 });
    expect(result).toMatchObject({ code: 0 });
    expect(result.output).toContain("left");
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("answers a command line by line, and ends its input when nothing more is to say", async () => {
    const talk = await runtime.run(spec, "sh", ["-c", "while read line; do echo got $line; done; echo end"], {
      cwd: cwd(), timeoutMs: 20_000, input: "one\n", reply: (line) => (line === "got one" ? "two\n" : line === "got two" ? null : undefined),
    });
    expect(talk).toMatchObject({ code: 0, output: "got one\ngot two\nend\n" });
  });

  it("keeps only the end of a long output", async () => {
    const result = await runtime.run(spec, "sh", ["-c", "seq 1 20000"], { cwd: cwd(), outputLimit: 100 });
    expect(result.code).toBe(0);
    expect(result.output.length).toBe(100);
    expect(result.output.trim().endsWith("20000")).toBe(true);
  });
});

describe("the first local agent under a long installation path", () => {
  const id = "ag_0123456789";
  const home = path.join(scratch, "h".repeat(110));

  it("keeps existing socket paths when they fit, and measures a long temporary path in bytes", () => {
    const tmp = vi.spyOn(os, "tmpdir").mockReturnValue("/short");
    try {
      const uid = process.getuid?.() ?? 0;
      expect(agentPaths(id, "/home").socket).toBe(path.join("/home", "agents", id, "run", "runner.sock"));
      expect(agentPaths(id, home).socket).toBe(path.join("/short", "catervas-" + uid, id + ".sock"));
      const dir = "/" + "é".repeat(36);
      tmp.mockReturnValue(dir);
      const socket = agentPaths(id, home).socket;
      expect(Buffer.byteLength(socket)).toBeLessThanOrEqual(100);
      expect(socket).toBe(path.join(dir, "cv-" + uid, id));
      expect(agentPaths("ag_1123456789", home).socket).not.toBe(socket);
    } finally {
      tmp.mockRestore();
    }
  });

  it("explains a temporary folder that cannot fit before it launches a program", async () => {
    const tmp = vi.spyOn(os, "tmpdir").mockReturnValue(home);
    try {
      const runtime = new LocalRuntime({ catervasHome: home, hostEnv, realHome });
      await expect(runtime.start(agent({ id }), { command: "fake", args: [], env: {}, cwd: home },
        { harnessId: "fake", protocol: "acp", startSeq: 0, mcpServers: [] })).rejects.toThrow(/shorter.*TMPDIR/);
      expect(fs.existsSync(agentPaths(id, home).launch)).toBe(false);
    } finally {
      tmp.mockRestore();
    }
  });
});
