import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const listsOf = async (agentId: string) =>
  (await client.events(agentId)).filter((stored) => stored.event.type === "commands.update").length;

describe("a harness's slash commands", () => {
  it("are learned from the harness when a conversation opens", async () => {
    const agent = await client.createAgent();
    expect(agent.commands).toEqual([]);
    await client.newSession(agent.id);
    const learned = await client.waitForAgent(agent.id, (view) => view.commands.length > 0);
    expect(learned.commands).toEqual([
      { name: "hello", description: "Say hello without asking the model", hint: null },
      { name: "echo", description: "Repeat what follows", hint: "text to repeat" },
      { name: "context", description: "Show what fills the context", hint: null },
      { name: "quiet", description: "Do something and say nothing", hint: null },
      { name: "logout", description: "Sign out of the program", hint: null },
      { name: "$tidy", description: "A skill, named the way Codex names skills", hint: null },
    ]);
  });

  it("reach the harness when typed at the start of a message", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "/hello")).toBe("hello from a command");
    expect(await client.ask(agent.id, session.id, "/echo two words")).toBe("two words");
  });

  it("are kept when the harness lists them while picking a conversation up again", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.waitForAgent(agent.id, (view) => view.commands.length > 0);
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    const before = await listsOf(agent.id);

    // Writing in the old conversation picks it up again. Codex lists its
    // commands during that, when everything else the harness says is ignored.
    expect(await client.ask(agent.id, session.id, "/hello")).toBe("hello from a command");
    expect(await listsOf(agent.id)).toBe(before + 1);
    expect((await client.agent(agent.id)).commands).toHaveLength(6);
  });

  it("stay on offer while the agent is stopped, because a message wakes it, and after it starts", async () => {
    const agent = await client.createAgent();
    await client.newSession(agent.id);
    await client.waitForAgent(agent.id, (view) => view.commands.length > 0);
    await client.call("POST", `/api/agents/${agent.id}/stop`);
    expect((await client.agent(agent.id)).commands).toHaveLength(6);
    await client.call("POST", `/api/agents/${agent.id}/start`);
    // The last list is offered at once, before a new conversation is opened.
    expect((await client.waitForAgent(agent.id, (view) => view.state === "running")).commands).toHaveLength(6);
  });
  it("are answered once, although Claude Code's bridge sends the answer of /context two times", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const answer = await client.ask(agent.id, session.id, "/context");
    expect(answer.match(/Context Usage/g)).toHaveLength(1);
  });
});
