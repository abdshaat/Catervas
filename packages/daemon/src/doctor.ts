import { execFile } from "node:child_process";
import type { DiscordLink } from "./discord-bridge.js";
import type { GitHub } from "./github.js";
import type { AgentManager } from "./manager.js";
import { updateLine, type UpdateNews } from "./update-check.js";

/** One finding of the setup check, in words fit to show a person. */
export interface Finding {
  /** "ok" is fine, "problem" needs attention, "note" is worth knowing. */
  level: "ok" | "problem" | "note";
  text: string;
}

function available(program: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(program, ["--version"], { timeout: 5_000 }, (error) => {
      // Some programs answer --version with an error. Only "not found" means missing.
      resolve(!error || (error as NodeJS.ErrnoException).code !== "ENOENT");
    });
  });
}

/** Look over a running Catervas and say what is fine and what is not. */
export async function runChecks(
  manager: AgentManager,
  github: GitHub,
  discord: DiscordLink,
  dashboardPresent: boolean,
  update?: UpdateNews,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const add = (level: Finding["level"], text: string) => findings.push({ level, text });

  const major = Number(process.versions.node.split(".")[0]);
  if (major >= 22) add("ok", `Node.js ${process.versions.node} is new enough.`);
  else add("problem", `Node.js ${process.versions.node} is too old. Catervas needs version 22 or newer.`);

  const newer = update && updateLine(update);
  if (newer) add("note", newer);
  else if (update?.current && update.checkedAt !== null) add("ok", `Catervas ${update.current} is the newest release.`);
  else if (update?.current) add("ok", `This is Catervas ${update.current}.`);

  const needs: [string, string][] = [
    ["git", "Without it, repositories cannot be copied and agents cannot use GitHub."],
    ["npm", "Without it, Catervas cannot fetch the helper that Claude Code and Codex need."],
    ["lsof", "Without it, Catervas only sees what an agent serves inside its own block of ports."],
  ];
  for (const [program, consequence] of needs) {
    if (await available(program)) add("ok", `The ${program} program is installed.`);
    else add(program === "lsof" ? "note" : "problem", `The ${program} program was not found. ${consequence}`);
  }

  const harnesses = await manager.harnesses(true);
  const usable = harnesses.filter((harness) => harness.installed && harness.supported);
  for (const harness of harnesses) {
    if (!harness.installed) add("note", `${harness.name} is not installed.`);
    else if (!harness.supported) add("note", `${harness.name} is installed, but Catervas cannot run it yet.`);
    else add("ok", `${harness.name} ${harness.version ?? ""} is installed and can be used.`.replace("  ", " "));
  }
  if (usable.length === 0) {
    add("problem", "No agent program was found, so no agent can start. Open the dashboard and press Install Claude Code or Install Codex.");
  }

  if (github.available) add("ok", "GitHub sign-in is set up.");
  else add("note", "GitHub sign-in has no app of your own yet. Catervas shows the steps for one the first time you press Connect GitHub.");

  const link = discord.status();
  if (link.state === "on") add("ok", `Discord is connected, in the server ${link.serverName}.`);
  else if (link.state === "waiting") {
    add("note", "The Discord bot is connected but has not been invited into a server yet.");
  } else if (link.problem) add("problem", `Discord is not connected: ${link.problem}`);
  else add("note", "Discord is not connected. It is optional, and is set up in the dashboard.");
  if (link.state === "on" && link.problem) add("problem", link.problem);

  if (dashboardPresent) add("ok", "The dashboard is built and being served.");
  else add("problem", "The dashboard has not been built. Run the build, then start Catervas again.");

  const agents = manager.list();
  const running = agents.filter((agent) => agent.state === "running").length;
  add("ok", `${agents.length} agent${agents.length === 1 ? "" : "s"}, ${running} running.`);
  for (const agent of agents) {
    if (agent.state === "error") {
      add("problem", `${agent.name} stopped with a problem: ${agent.error ?? "no reason was recorded"}`);
    }
    for (const connector of agent.connectors) {
      if (connector.missing.length > 0) {
        add("note", `${agent.name}'s connector "${connector.name}" still needs a key.`);
      }
      if (connector.signedIn === false) {
        add("note", `${agent.name} is not signed in to "${connector.name}".`);
      }
    }
  }
  return findings;
}
