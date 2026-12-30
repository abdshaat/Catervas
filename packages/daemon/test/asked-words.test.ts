import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentPaths, type StoredEvent } from "@catervas/core";
import { startDaemon, type AgentView, type GroupView } from "../src/index.js";
import { Client, tempHome } from "./helpers.js";

/*
 * What a person reads in an approval, and the reason that they give with a no. In the user test of 29 December 2026
 * the approvals held long paths and code, a change of a job looked like a new job, and a no had no place for words.
 */
let home: string;
let client: Client;
let group: GroupView;
let agent: AgentView;

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  group = await client.call<GroupView>("POST", "/api/groups", { name: "shop" });
  agent = await client.createAgent({ name: "alice", groupId: group.id });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const ended = (sessionId: string) => (all: StoredEvent[]) => all.some((stored) => stored.sessionId === sessionId && stored.event.type === "turn.end");
const saidIn = (events: StoredEvent[], sessionId: string) => events.flatMap(({ event, sessionId: own }) => (own === sessionId && event.type === "message.delta" && event.role === "assistant" ? [event.text] : [])).join("");

/** What waits for the person after the agent asks a question of this form. */
async function asks(form: object, of: AgentView = agent) {
  const session = await client.newSession(of.id);
  await client.prompt(of.id, session.id, `asks ${JSON.stringify(form)}`);
  const view = await client.waitForAgent(of.id, (each) => each.pendingPermissions.some((permission) => permission.sessionId === session.id));
  const permission = view.pendingPermissions.find((each) => each.sessionId === session.id)!;
  const answer = (optionId: string, note?: string) => client.call("POST", `/api/agents/${of.id}/permissions/${permission.id}`, { optionId, ...(note !== undefined && { note }) });
  return { session, permission, answer };
}

describe("an approval", () => {
  it("names a file of the project by its place in it, and any other file by its whole path", async () => {
    const folder = agentPaths(agent.id, home).workspace;
    const own = await asks({ title: `Write ${folder}/notes/plan.md`, kind: "edit", input: { file_path: `${folder}/notes/plan.md`, content: "x" } });
    expect(own.permission.tool).toBe("Write notes/plan.md");
    await own.answer("reject");
    const search = await asks({ title: `grep -n "x" ${folder}/src`, kind: "search", input: { pattern: "x", path: `${folder}/src` } });
    expect(search.permission.tool).toBe('grep -n "x" src');
    await search.answer("reject");
    for (const place of ["/home/nobody/plan.md", `${folder}/../home/.bashrc`]) {
      const outside = await asks({ title: `Write ${place}`, kind: "edit", input: { file_path: place, content: "x" } });
      expect(outside.permission.tool).toBe(`Write ${place}`);
      await outside.answer("reject");
    }
    // A command is never changed.
    const command = await asks({ title: `rm ${folder}/a.txt`, kind: "execute", input: { command: `rm ${folder}/a.txt` } });
    expect(command.permission.tool).toBe(`rm ${folder}/a.txt`);
    await command.answer("reject");
  });

  it("has answers in plain words, and the program still gets the answer that it knows", async () => {
    const plan = await asks({
      title: "Approve Plan",
      kind: "switch_mode",
      options: [
        { optionId: "exit-plan-bypass", name: "Yes, and bypass permissions", kind: "allow_always" },
        { optionId: "reject", name: "No, keep planning", kind: "reject_once" },
      ],
    });
    expect(plan.permission.options.map((option) => option.label)).toEqual(["Yes, and never ask me again", "No, keep planning"]);
    await plan.answer("exit-plan-bypass");
    const events = await client.waitForEvents(agent.id, ended(plan.session.id));
    expect(saidIn(events, plan.session.id)).toContain("It is done.");
  });

  it("names the subagent that asks", async () => {
    const asked = await asks({ title: "ls", kind: "execute", input: { command: "ls" }, subagent: "Count files" });
    expect(asked.permission.askedBy).toMatch(/^toolu_agent_/);
    await asked.answer("reject");
  });

  it("warns of a file outside the project that Codex names only beside its question", async () => {
    await client.call("PUT", "/api/question-settings", { dangers: true });
    const session = await client.newSession(agent.id);
    await client.prompt(agent.id, session.id, `change ${JSON.stringify({ form: "codex", path: "/home/nobody/data.json", new: "x" })}`);
    const view = await client.waitForAgent(agent.id, (each) => each.pendingPermissions.some((permission) => permission.sessionId === session.id));
    const permission = view.pendingPermissions.find((each) => each.sessionId === session.id)!;
    expect(permission.warnings).toEqual([expect.stringMatching(/outside the project folder/)]);
    expect(permission.options.map((option) => option.kind)).not.toContain("allow_always");
    await client.call("POST", `/api/agents/${agent.id}/permissions/${permission.id}`, { optionId: "reject" });
    await client.call("PUT", "/api/question-settings", { dangers: false });
  });
});

describe("the approval of a job", () => {
  const steps = [{ key: "look", kind: "task", instructions: "Read the new tickets." }];

  it("tells the new job in plain words", async () => {
    const input = { name: "Evening check", schedule: { days: "weekdays", time: "18:00" }, steps };
    const { permission, answer } = await asks({ title: "catervas-workspace: create_job", toolName: "mcp__catervas-workspace__create_job", input });
    expect(permission.input).toBe("Name: Evening check\nWhen: on weekdays at 18:00\nSteps:\n1. Task: Read the new tickets.");
    await answer("reject");
  });

  it("says that a changed job exists already, and what it is now", async () => {
    const made = await client.call<{ id: string }>("POST", `/api/groups/${group.id}/jobs`, { name: "Morning check", schedule: { days: [1, 2, 3, 4, 5], time: "09:00" }, steps, runner: agent.id });
    const { permission, answer } = await asks({ title: "catervas-workspace: update_job", toolName: "mcp__catervas-workspace__update_job", input: { job: made.id, name: "Morning check", schedule: { days: "weekdays", time: "08:00" }, steps } });
    expect(permission.input).toBe("Job: Morning check\nWhen: on weekdays at 08:00 (now: on weekdays at 09:00)\nSteps: no change");
    await answer("reject");
  });

  it("is not told in the words of the program itself", async () => {
    // Only Catervas writes the words for a job. A tool of another service with the same name shows what it was given.
    const { permission, answer } = await asks({ title: "other: create_job", toolName: "mcp__other__create_job", input: { name: "Evening check" } });
    expect(JSON.parse(permission.input!)).toEqual({ name: "Evening check" });
    await answer("reject");
  });
});

describe("a no with a reason", () => {
  const form = { title: "npm test", kind: "execute", input: { command: "npm test" } };

  it("reaches the agent while it goes on, as a message of the person", async () => {
    const { session, answer } = await asks(form);
    await answer("reject", "  Use pnpm.  ");
    const events = await client.waitForEvents(agent.id, ended(session.id));
    expect(saidIn(events, session.id)).toContain("steered: Use pnpm.. It is not done.");
    expect(events.filter(({ sessionId, event }) => sessionId === session.id && event.type === "message.delta" && event.role === "user").at(-1)!.event).toMatchObject({ text: "Use pnpm.", steer: true });
  });

  it("starts the next reply when the no ends this one", async () => {
    const { session, answer } = await asks({ title: "Approve Plan", kind: "switch_mode", ends: true });
    await answer("reject", "echo smaller steps");
    const events = await client.waitForEvents(agent.id, (all) => all.filter((stored) => stored.sessionId === session.id && stored.event.type === "turn.end").length === 2);
    expect(events.filter(({ sessionId, event }) => sessionId === session.id && event.type === "message.delta" && event.role === "user").at(-1)!.event).toMatchObject({ text: "echo smaller steps" });
  });

  it("waits for the end of the reply of a program that reads nothing while it works", async () => {
    const other = await client.createAgent({ name: "bob" });
    const fake = path.join(agentPaths(other.id, home).home, ".fake");
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, "no-steer"), "");
    await client.call("POST", `/api/agents/${other.id}/restart`);
    await client.waitForAgent(other.id, (each) => each.state === "running");
    const { session, answer } = await asks(form, other);
    await answer("reject", "echo Use pnpm");
    const events = await client.waitForEvents(other.id, (all) => all.filter((stored) => stored.sessionId === session.id && stored.event.type === "turn.end").length === 2);
    expect(saidIn(events, session.id)).toContain("It is not done.");
    expect(events.filter(({ sessionId, event }) => sessionId === session.id && event.type === "message.delta" && event.role === "user").at(-1)!.event).toMatchObject({ text: "echo Use pnpm" });
  });

  it("is refused beside a yes, and the step keeps waiting", async () => {
    const { permission, answer } = await asks(form);
    await expect(answer("allow", "but be careful")).rejects.toMatchObject({ status: 400 });
    expect((await client.agent(agent.id)).pendingPermissions.map((each) => each.id)).toContain(permission.id);
    await answer("reject");
  });
});
