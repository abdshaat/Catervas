import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { agentPaths, catervasHome, daemonPaths, setting } from "../src/paths.js";

afterEach(() => vi.unstubAllEnvs());

it("keeps an explicit home for both the database and the agent", () => {
  vi.stubEnv("CATERVAS_HOME", "/data/project");
  expect(agentPaths("agent").workspace).toBe("/data/project/agents/agent/workspace");
  expect(daemonPaths().db).toBe("/data/project/catervas.db");
  expect(setting("HOME", { HOME: "/user" })).toBeUndefined();
});

it("follows a directory link but never redirects data into a file or a broken link", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  const home = path.join(root, ".catervas");
  const target = path.join(root, "data");
  try {
    vi.stubEnv("HOME", root);
    vi.stubEnv("CATERVAS_HOME", undefined);
    expect(catervasHome()).toBe(home);
    fs.symlinkSync(target, home);
    expect(catervasHome()).toBe(home);
    fs.writeFileSync(target, "");
    expect(catervasHome()).toBe(home);
    fs.unlinkSync(target);
    fs.mkdirSync(target);
    expect(catervasHome()).toBe(fs.realpathSync(target));
    fs.unlinkSync(home);
    fs.mkdirSync(home);
    expect(catervasHome()).toBe(home);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("preserves a 100-byte socket path and shortens it at 101 bytes", () => {
  vi.stubEnv("TMPDIR", "/tmp");
  const suffix = "/agents/agent/run/runner.sock";
  const home = "/" + "a".repeat(99 - suffix.length);
  expect(agentPaths("agent", home).socket).toBe(home + suffix);
  const longer = home.slice(0, -1) + "é";
  const uid = process.getuid!();
  expect(agentPaths("agent", longer).socket).toBe(`/tmp/catervas-${uid}/agent.sock`);
  const temp = "/" + "x".repeat(82);
  vi.stubEnv("TMPDIR", temp);
  expect(agentPaths("agent", longer).socket).toBe(`${temp}/cv-${uid}/agent`);
  expect(agentPaths("agent", longer).journal).toBe(longer + "/agents/agent/run/journal.jsonl");
});
