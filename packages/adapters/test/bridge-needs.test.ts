import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentPaths, type AgentSpec } from "@catervas/core";
import { bridgeDir, getAdapter, type HarnessAdapter, manifestAdapter } from "../src/index.js";

/**
 * A helper can need a newer copy of the program than the one on the computer. claude-agent-acp hands a conversation
 * its connectors in a way that Claude Code knows only since 2.1.328, so an older one could open no conversation, and
 * the helper's own words for it named a variable that a person using Catervas never set.
 */
describe("a helper that needs a newer program", () => {
  let home: string;
  const helper = { package: "made-up-helper", version: "2.0.0" };
  const adapter = manifestAdapter({
    id: "personal",
    displayName: "Personal",
    binaries: ["personal"],
    launch: { kind: "bridge", ...helper, needs: { version: "2.1.328", update: "personal update" } },
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "catervas-needs-"));
    // The helper is in place already, so that no test runs npm.
    const root = path.join(bridgeDir(home, helper), "node_modules", helper.package);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ bin: "helper.js" }));
    fs.writeFileSync(path.join(root, "helper.js"), "");
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const start = (which: HarnessAdapter, version: string | null) =>
    which.materialize({ agent: {} as AgentSpec, paths: agentPaths("ag_1", home), catervasHome: home, detected: { path: "/usr/bin/personal", version } });

  it("refuses an older program with the command that updates it", async () => {
    for (const version of ["2.1.327", "2.0.999", "1.9.400"]) {
      await expect(start(adapter, version)).rejects.toThrow(
        `Personal ${version} is too old for this version of Catervas, which needs 2.1.328 or newer. Run "personal update" on this computer, then start the agent again.`,
      );
    }
  });

  it("starts the needed version, a newer one, and one that does not tell its version", async () => {
    for (const version of ["2.1.328", "2.1.1000", "2.2.0", "3.0.0", null]) {
      expect((await start(adapter, version)).args[0]).toContain("made-up-helper-2.0.0");
    }
  });

  it("asks for Claude Code 2.1.328, which its helper needs", async () => {
    await expect(start(getAdapter("claude-code")!, "2.1.327")).rejects.toThrow(/^Claude Code 2\.1\.327 is too old .* 2\.1\.328 .*"claude update"/);
  });
});
