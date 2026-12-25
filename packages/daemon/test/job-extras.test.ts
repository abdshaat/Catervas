import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths } from "@catervas/core";
import type { AgentView } from "../src/index.js";
import type { JobDetail, JobRunEntry } from "../src/job-book.js";
import { startDaemon } from "../src/index.js";
import { Client, sleep, tempHome } from "./helpers.js";

/**
 * A job's own model and skills: its runs open with them on top of the agent's, and an ordinary chat with the same agent
 * never sees them. Owner's decision of 23 November 2026, page "Spec: agents that only run jobs". A job's own connectors
 * left with Catervas's connectors on 25 December 2026: a run uses the services its agent connected with its own program.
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

describe("a job's own model and skills", () => {
  it("are kept with the job, and offered from the shelf", async () => {
    const made = await client.call<JobDetail>("POST", `/api/agents/${agent.id}/jobs`, save({ model: "large", skills: ["skill-hunting"] }));
    expect(made).toMatchObject({ model: "large", skills: ["skill-hunting"] });
    expect(made.models?.map((each) => each.value)).toContain("large");
    expect(made.shelf?.skills.map((each) => each.name)).toContain("skill-hunting");
    // Left out of a save, they stay as they were; null puts the model back to the agent's own.
    const saved = await client.call<JobDetail>("PUT", `/api/jobs/${made.id}`, { name: made.name, schedule: { days: "every day", time: "12:00" }, steps: [step("describe")], model: null });
    expect(saved).toMatchObject({ model: null, skills: ["skill-hunting"] });
  });

  it("refuses a model the agent does not offer, and a skill not on the shelf", async () => {
    await expect(client.call("POST", `/api/agents/${agent.id}/jobs`, save({ model: "huge" }))).rejects.toThrow(/"huge" is not a model the agent that runs this job offers/);
    await expect(client.call("POST", `/api/agents/${agent.id}/jobs`, save({ skills: ["nowhere"] }))).rejects.toThrow(/no skill called "nowhere" on the shelf/);
  });

  it("gives a run its model and skills, and an ordinary chat none of them", async () => {
    const made = await client.call<JobDetail>("POST", `/api/agents/${agent.id}/jobs`, save({ model: "large", skills: ["skill-hunting"] }));
    await client.call("POST", `/api/jobs/${made.id}/run`);
    const run = await lastRun(made.id);
    expect(run.state).toBe("done");
    const told = JSON.parse(run.reports[0]!.summary) as { model: string; skills: string[] };
    expect(told.model).toBe("large");
    expect(told.skills).toEqual([expect.stringMatching(/^\.catervas\/job-skills\/run_[a-z0-9]+\/skill-hunting\/SKILL\.md$/)]);

    // The skills were lent for the run alone, and are taken back when it ends.
    const lent = path.join(agentPaths(agent.id, home).workspace, ".catervas", "job-skills");
    expect(fs.existsSync(lent) ? fs.readdirSync(lent) : []).toEqual([]);

    // An ordinary chat with the same agent is not given the job's model.
    const chat = (await client.newSession(agent.id)).id;
    expect(await client.ask(agent.id, chat, "model")).toBe("small");
  });

  it("runs a job with none of its own as before, with the agent's own model", async () => {
    const made = await client.call<JobDetail>("POST", `/api/agents/${agent.id}/jobs`, save());
    expect(made).toMatchObject({ model: null, skills: [] });
    await client.call("POST", `/api/jobs/${made.id}/run`);
    const told = JSON.parse((await lastRun(made.id)).reports[0]!.summary) as { model: string; skills: string[] };
    expect(told.model).toBe("small");
    expect(told.skills).toEqual([]);
  });

  it("still gives a run's conversation the job's model and skills when it is picked up after Catervas was restarted", async () => {
    // Until 23 November 2026 Catervas kept what a run was given only in memory. After a restart of Catervas, a run's
    // conversation that the agent's program had to pick up again (because the agent was started again too) went
    // on without it.
    const made = await client.call<JobDetail>("POST", `/api/agents/${agent.id}/jobs`, {
      ...save({ model: "large", skills: ["skill-hunting"] }),
      steps: [{ ...step("until back"), key: "wait" }, step("describe")],
    });
    await client.call("POST", `/api/jobs/${made.id}/run`);
    await client.waitForAgent(agent.id, (view) => view.activity === "busy");
    await client.daemon.close();
    client = await boot(home);
    // The agent's program starts again, so the run's conversation must be picked up from what it kept.
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    // The skills lent to the run are still there for the steps that are left. The first step's message named them.
    const lent = path.join(agentPaths(agent.id, home).workspace, ".catervas", "job-skills");
    const [runFolder, ...others] = fs.readdirSync(lent);
    expect(others).toEqual([]);
    expect(fs.existsSync(path.join(lent, runFolder!, "skill-hunting", "SKILL.md"))).toBe(true);
    const fake = path.join(agentPaths(agent.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "back"), "");
    const run = await lastRun(made.id);
    expect(run.state).toBe("done");
    expect((JSON.parse(run.reports.at(-1)!.summary) as { model: string }).model).toBe("large");
    fs.rmSync(path.join(fake, "back"), { force: true });
  }, 60_000);
});
