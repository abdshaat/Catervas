import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import type { AgentView } from "../src/index.js";
import type { JobDetail, JobRunEntry } from "../src/job-book.js";
import { startDaemon } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * A job's own model, connectors and skills: its runs open with them on top of the agent's, and an ordinary chat
 * with the same agent never sees them. Owner's decision of 23 November 2026, page "Spec: agents that only run jobs".
 */

let home: string;
let client: Client;
let agent: AgentView;

const step = (fake: string) => ({ key: "look", kind: "task", title: "Look", instructions: `Say what you were given.\nfake: ${fake}` });
const save = (extra: Record<string, unknown> = {}) => ({
  name: `Research ${Math.random().toString(36).slice(2, 7)}`,
  schedule: { days: "every day", time: "12:00" },
  steps: [step("describe")],
  ...extra,
});

async function lastRun(jobId: string): Promise<JobRunEntry> {
  for (let tries = 0; tries < 600; tries++) {
    const [run] = await client.call<JobRunEntry[]>("GET", `/api/jobs/${jobId}/runs`);
    if (run && run.endedAt !== null) return run;
    await sleep(25);
  }
  throw new Error("The run did not end.");
}

/** Every start of Catervas uses the same port, as a real one does, so that the agent still reaches it after a restart. */
let port = 0;
async function boot(at: string): Promise<Client> {
  const daemon = await startDaemon({ home: at, port });
  port = daemon.port;
  return new Client(daemon);
}

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
  // A program that names itself after the key it was started with.
  const program = path.join(home, "search-mcp.cjs");
  fs.writeFileSync(program, `
    require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method } = JSON.parse(line);
      const result = method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: process.env.SEARCH_KEY, version: "1" } } : {};
      if (id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
    });
  `);
  await client.call("POST", "/api/connectors", { kind: "stdio", name: "search", command: process.execPath, args: [program], secrets: ["SEARCH_KEY"] });
  await client.call("POST", "/api/connectors", { kind: "http", name: "notes", url: "http://127.0.0.1:9/mcp", signIn: true });
  await client.call("POST", "/api/skills", { name: "skill-hunting", description: "How to find new skills.", body: "# Skill hunting\n\nLook in three places." });
  agent = await client.createAgent({ name: "researcher" });
  // A first conversation tells Catervas which models the agent's program offers.
  await client.ask(agent.id, (await client.newSession(agent.id)).id, "hello");
}, 120_000);

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a job's own model, connectors and skills", () => {
  it("are kept with the job, offered from the shelf, and say which keys it still needs", async () => {
    const made = await client.call<JobDetail>("POST", `/api/agents/${agent.id}/jobs`, save({ model: "large", connectors: ["search"], skills: ["skill-hunting"] }));
    expect(made).toMatchObject({ model: "large", connectors: ["search"], skills: ["skill-hunting"], missingKeys: { search: ["SEARCH_KEY"] } });
    expect(made.models?.map((each) => each.value)).toContain("large");
    expect(made.shelf?.connectors.map((each) => each.name)).toEqual(expect.arrayContaining(["search", "notes"]));
    expect(made.shelf?.skills.map((each) => each.name)).toContain("skill-hunting");
    const keyed = await client.call<JobDetail>("PUT", `/api/jobs/${made.id}/connectors/search/keys`, { SEARCH_KEY: "paid-123" });
    expect(keyed.missingKeys).toEqual({});
    // Left out of a save, they stay as they were; null puts the model back to the agent's own.
    const saved = await client.call<JobDetail>("PUT", `/api/jobs/${made.id}`, { name: made.name, schedule: { days: "every day", time: "12:00" }, steps: [step("describe")], model: null });
    expect(saved).toMatchObject({ model: null, connectors: ["search"], skills: ["skill-hunting"] });
  });

  it("refuses a model the agent does not offer, a connector or skill not on the shelf, and a connector signed in through the browser", async () => {
    await expect(client.call("POST", `/api/agents/${agent.id}/jobs`, save({ model: "huge" }))).rejects.toThrow(/"huge" is not a model the agent that runs this job offers/);
    await expect(client.call("POST", `/api/agents/${agent.id}/jobs`, save({ connectors: ["nowhere"] }))).rejects.toThrow(/no connector called "nowhere" on the shelf/);
    await expect(client.call("POST", `/api/agents/${agent.id}/jobs`, save({ skills: ["nowhere"] }))).rejects.toThrow(/no skill called "nowhere" on the shelf/);
    await expect(client.call("POST", `/api/agents/${agent.id}/jobs`, save({ connectors: ["notes"] }))).rejects.toThrow(/signed in through the browser/);
  });

  it("gives a run its model, connectors with the job's keys, and skills, and an ordinary chat none of them", async () => {
    const made = await client.call<JobDetail>("POST", `/api/agents/${agent.id}/jobs`, save({ model: "large", connectors: ["search"], skills: ["skill-hunting"] }));
    await client.call("PUT", `/api/jobs/${made.id}/connectors/search/keys`, { SEARCH_KEY: "paid-456" });
    await client.call("POST", `/api/jobs/${made.id}/run`);
    const run = await lastRun(made.id);
    expect(run.state).toBe("done");
    const told = JSON.parse(run.reports[0]!.summary) as { model: string; connectors: string[]; skills: string[]; programs: string[] };
    expect(told.model).toBe("large");
    expect(told.connectors).toContain("search");
    expect(told.programs).toContain("search is paid-456");
    expect(told.skills).toEqual([expect.stringMatching(/^\.catervas\/job-skills\/run_[a-z0-9]+\/skill-hunting\/SKILL\.md$/)]);

    // The skills were lent for the run alone, and are taken back when it ends.
    const lent = path.join(agentPaths(agent.id, home).workspace, ".catervas", "job-skills");
    expect(fs.existsSync(lent) ? fs.readdirSync(lent) : []).toEqual([]);

    // An ordinary chat with the same agent is given neither the job's model nor its connectors.
    const chat = (await client.newSession(agent.id)).id;
    expect(await client.ask(agent.id, chat, "model")).toBe("small");
    const names = (JSON.parse(await client.ask(agent.id, chat, "connectors")) as { name: string }[]).map((each) => each.name);
    expect(names).not.toContain("search");
  });

  it("runs a job with none of its own as before, with the agent's own model", async () => {
    const made = await client.call<JobDetail>("POST", `/api/agents/${agent.id}/jobs`, save());
    expect(made).toMatchObject({ model: null, connectors: [], skills: [] });
    await client.call("POST", `/api/jobs/${made.id}/run`);
    const told = JSON.parse((await lastRun(made.id)).reports[0]!.summary) as { model: string; connectors: string[]; skills: string[] };
    expect(told.model).toBe("small");
    expect(told.connectors).not.toContain("search");
    expect(told.skills).toEqual([]);
  });
  it("still gives a run's conversation the job's connectors when it is picked up after Catervas was restarted", async () => {
    // Until 23 November 2026 Catervas kept a run's connectors only in memory. After a restart of Catervas, a run's
    // conversation that the agent's program had to pick up again (because the agent was started again too) went
    // on without them.
    const made = await client.call<JobDetail>("POST", `/api/agents/${agent.id}/jobs`, {
      ...save({ connectors: ["search"] }),
      steps: [{ ...step("until back"), key: "wait" }, step("describe")],
    });
    await client.call("PUT", `/api/jobs/${made.id}/connectors/search/keys`, { SEARCH_KEY: "paid-789" });
    await client.call("POST", `/api/jobs/${made.id}/run`);
    await client.waitForAgent(agent.id, (view) => view.activity === "busy");
    await client.daemon.close();
    client = await boot(home);
    // The agent's program starts again, so the run's conversation must be picked up from what it kept.
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const fake = path.join(agentPaths(agent.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "back"), "");
    const run = await lastRun(made.id);
    expect(run.state).toBe("done");
    const told = JSON.parse(run.reports.at(-1)!.summary) as { connectors: string[]; programs: string[] };
    expect(told.connectors).toContain("search");
    expect(told.programs).toContain("search is paid-789");
    fs.rmSync(path.join(fake, "back"), { force: true });
  }, 60_000);
});
