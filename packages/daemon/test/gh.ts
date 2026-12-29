import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { agentPaths } from "@catervas/core";
import type { AgentView } from "../src/index.js";
import type { Client } from "./helpers.js";

/**
 * Run the `gh` that Catervas gives an agent, in a folder of its own, and give what it printed and what it said went
 * wrong. A stand-in for the real gh, later on the path, prints the sign-in it was handed. Like the real one, it has a
 * sign-in of its own after "gh auth login", which the file "own-gh-login" in the agent's home stands for.
 */
export async function runAgentGh(client: Client, home: string, agent: AgentView, folder: string, args: string[]): Promise<{ output: string; errors: string; code: number | null }> {
  const fakeDir = fs.mkdtempSync(path.join(home, "fake-gh-"));
  for (const tool of ["sed", "git", "grep"]) {
    fs.symlinkSync(execFileSync("sh", ["-c", `command -v ${tool}`]).toString().trim(), path.join(fakeDir, tool));
  }
  // gh takes the sign-in for an address other than github.com, as the stand-in's is, from GH_ENTERPRISE_TOKEN.
  const standIn = [
    "#!/bin/sh",
    'if [ "$1 $2" = "auth token" ]; then [ -f "$HOME/own-gh-login" ] && echo own; exit; fi',
    'echo "token=$GH_TOKEN$GH_ENTERPRISE_TOKEN"',
    "",
  ].join("\n");
  fs.writeFileSync(path.join(fakeDir, "gh"), standIn, { mode: 0o755 });
  const secret = await client.secretOf(agent.id);
  const ownBin = path.join(agentPaths(agent.id, home).home, ".catervas", "bin");
  return new Promise((resolve, reject) => {
    const gh = spawn("gh", args, {
      cwd: folder,
      env: {
        PATH: [ownBin, fakeDir].join(":"),
        HOME: agentPaths(agent.id, home).home,
        CATERVAS_DAEMON_URL: client.daemon.url,
        CATERVAS_AGENT_ID: agent.id,
        CATERVAS_AGENT_SECRET: secret,
      },
    });
    let output = "";
    let errors = "";
    gh.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    gh.stderr.on("data", (chunk: Buffer) => (errors += chunk.toString()));
    gh.on("error", reject);
    gh.on("exit", (code) => resolve({ output: output.trim(), errors: errors.trim(), code }));
  });
}
