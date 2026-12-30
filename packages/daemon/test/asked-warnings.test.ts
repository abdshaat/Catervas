import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import { startDaemon, type AgentView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * In the user test of 29 December 2026 the question for `git push --force` looked the same as the one for `git status`,
 * and an agent wrote into the folder of an agent that does not exist, because nothing said that the path was outside
 * its project.
 */
let home: string;
let client: Client;
let agent: AgentView;

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  // Off at first (question-settings.test.ts). Here the person wants a question each time.
  await client.call("PUT", "/api/question-settings", { dangers: true });
  agent = await client.createAgent({ name: "alice" });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** What the agent asks after a message, with its answers. The person says no to it. */
async function asked(text: string) {
  const session = await client.newSession(agent.id);
  await client.prompt(agent.id, session.id, text);
  const view = await client.waitForAgent(agent.id, (each) => each.pendingPermissions.some((permission) => permission.sessionId === session.id));
  const permission = view.pendingPermissions.find((each) => each.sessionId === session.id)!;
  await client.call("POST", `/api/agents/${agent.id}/permissions/${permission.id}`, { optionId: "reject" });
  const events = await client.waitForEvents(agent.id, (all) => all.some((stored) => stored.sessionId === session.id && stored.event.type === "turn.end"));
  const kept = events.map((stored) => stored.event).find((event) => event.type === "permission.request" && event.id === permission.id);
  return { warnings: permission.warnings, kinds: permission.options.map((option) => option.kind), kept: kept?.type === "permission.request" ? kept.warnings : null };
}

describe("a question about a dangerous step", () => {
  it("carries a plain warning, which the thread keeps, and no answer for the next times", async () => {
    const force = await asked("tool-asks git push --force origin main");
    expect(force.warnings).toEqual([expect.stringMatching(/history of a branch on GitHub/)]);
    expect(force.kept).toEqual(force.warnings);
    expect(force.kinds).toEqual(["allow_once", "reject_once"]);
  });

  it("leaves an ordinary step as it was", async () => {
    const plain = await asked("tool-asks git push origin main");
    expect(plain.warnings).toBeUndefined();
    expect(plain.kinds).toEqual(["allow_always", "allow_once", "reject_once"]);
  });

  it("knows the agent's own project folder", async () => {
    const folder = agentPaths(agent.id, home).workspace;
    // The folders of a test lie in the temporary folder of the computer, which is no danger. So the test asks for one that is not there.
    expect(await asked(`change ${JSON.stringify({ path: "/home/nobody/ag_typo/data.json", new: "x" })}`)).toMatchObject({ warnings: [expect.stringMatching(/outside the project folder/)] });
    expect((await asked(`change ${JSON.stringify({ path: path.join(folder, "data.json"), new: "x" })}`)).warnings).toBeUndefined();
  });
});
