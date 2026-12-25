import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentView, SessionView } from "../src/index.js";
import { MODEL_CHECK } from "../src/thread-model.js";
import { Client, boot, tempHome } from "./helpers.js";

let home: string;
let client: Client;

const modelOf = async (agentId: string) =>
  client.ask(agentId, (await client.newSession(agentId)).id, "model");
const choose = (agentId: string, settings: Record<string, string>) =>
  client.call<AgentView>("PATCH", `/api/agents/${agentId}`, { settings });

beforeAll(async () => {
  home = tempHome();
  client = await boot(home);
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("a harness's own options", () => {
  it("are learned from the harness when a conversation opens", async () => {
    const agent = await client.createAgent();
    expect(agent.options).toEqual([]);
    await client.newSession(agent.id);
    expect((await client.agent(agent.id)).options).toEqual([
      {
        id: "model",
        name: "Model",
        description: "Which model answers.",
        category: "model",
        value: "default",
        choices: [
          { value: "default", name: "Default (automatic)", description: null },
          { value: "small", name: "Small", description: "Quick and cheap." },
          { value: "large", name: "Large", description: "Slower and more capable." },
        ],
      },
      expect.objectContaining({ id: "effort", name: "Effort", category: "thought_level" }),
      expect.objectContaining({ id: "mode", name: "Mode" }),
    ]);
  });

  it("can be chosen per agent, and apply to that agent's next conversation", async () => {
    const first = await client.createAgent();
    const second = await client.createAgent();
    expect(await modelOf(first.id)).toBe("small");

    const chosen = await choose(first.id, { model: "large" });
    expect(chosen.options[0]!.value).toBe("large");
    expect(await modelOf(first.id)).toBe("large");
    // The other agent on the same harness keeps its own choice.
    expect(await modelOf(second.id)).toBe("small");
  });

  it("are still applied after the agent is restarted", async () => {
    const agent = await client.createAgent();
    await client.newSession(agent.id);
    await choose(agent.id, { model: "large" });
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await modelOf(agent.id)).toBe("large");
    expect((await client.agent(agent.id)).options[0]!.value).toBe("large");
  });

  it("never send an unavailable model or silently use the default", async () => {
    const agent = await client.createAgent();
    await choose(agent.id, { model: "enormous", unknown: "x" });
    const thread = await client.newSession(agent.id);
    expect(thread.modelPause).toMatchObject({ wanted: "enormous" });
    await expect(client.prompt(agent.id, thread.id, "model")).rejects.toMatchObject({ status: 412 });
    await setThreadOption(agent.id, thread.id, "model", "default");
    expect(await client.ask(agent.id, thread.id, "model")).toBe("small");
  });

  it("carry over to a duplicate", async () => {
    const agent = await client.createAgent();
    await choose(agent.id, { model: "large" });
    const copy = await client.call<AgentView>("POST", `/api/agents/${agent.id}/duplicate`);
    expect(await modelOf(copy.id)).toBe("large");
  });
});

const setOption = (agentId: string, option: string, value: string) =>
  client.call<AgentView>("PUT", `/api/agents/${agentId}/options/${option}`, { value });
const setThreadOption = (agentId: string, sessionId: string, option: string, value: string) =>
  client.call<SessionView>("PUT", `/api/agents/${agentId}/sessions/${sessionId}/options/${option}`, { value });
const threadOf = async (agentId: string, sessionId: string) =>
  (await client.call<SessionView[]>("GET", `/api/agents/${agentId}/sessions`)).find((each) => each.id === sessionId)!;

describe("choosing the model and effort from the chat", () => {

  it("changes a thread's model for an agent of a workspace that runs on its program's own sign-in", async () => {
    // Nothing is saved in its Model center, so the program's own models are the ones on offer. The service refused them
    // and pointed to a list in the Model center that was empty.
    const group = await client.call<{ id: string }>("POST", "/api/groups", { name: "Harbour Bakery" });
    const agent = await client.createAgent({ groupId: group.id });
    const session = await client.newSession(agent.id);
    expect((await client.agent(agent.id)).modelPicks).toBeUndefined();
    expect((await setThreadOption(agent.id, session.id, "model", "large")).choices).toMatchObject({ model: "large" });
    expect(await client.ask(agent.id, session.id, "model")).toBe("large");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, session.id, "model")).toBe("large");
  });

  it("makes the agent's choice what new threads open with, and leaves open threads as they are", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    expect(await client.ask(agent.id, session.id, "model")).toBe("small");

    const changed = await setOption(agent.id, "model", "large");
    expect(changed.options.find((option) => option.id === "model")!.value).toBe("large");
    // Each thread keeps its own model (owner, 19 December 2026).
    expect(await client.ask(agent.id, session.id, "model")).toBe("small");
    expect(await modelOf(agent.id)).toBe("large");
  });

  it("is kept as the agent's choice for new conversations and after a restart", async () => {
    const agent = await client.createAgent();
    await client.newSession(agent.id);
    await setOption(agent.id, "model", "large");
    expect(await modelOf(agent.id)).toBe("large");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await modelOf(agent.id)).toBe("large");
  });

  it("offers each thread the effort levels that follow its own model", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    const levels = async () =>
      (await threadOf(agent.id, session.id)).options!.find((option) => option.id === "effort")!.choices.map((c) => c.value);
    expect(await levels()).toEqual(["low", "medium"]);
    await setThreadOption(agent.id, session.id, "model", "large");
    expect(await levels()).toEqual(["low", "medium", "high"]);
    await setThreadOption(agent.id, session.id, "effort", "high");
    expect(await client.ask(agent.id, session.id, "effort")).toBe("high");
  });

  it("refuses a choice the harness does not offer", async () => {
    const agent = await client.createAgent();
    await client.newSession(agent.id);
    await expect(setOption(agent.id, "model", "enormous")).rejects.toThrow();
    await expect(setOption(agent.id, "colour", "blue")).rejects.toThrow();
  });
});

describe("a model and an effort for each thread", () => {
  it("runs two threads of one agent on two models, and changes only the thread it is chosen in", async () => {
    const agent = await client.createAgent();
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);

    const view = await setThreadOption(agent.id, first.id, "model", "large");
    expect(view.choices?.model).toBe("large");
    expect(await client.ask(agent.id, first.id, "model")).toBe("large");
    expect(await client.ask(agent.id, second.id, "model")).toBe("small");
    // The agent's own choice for new threads does not move.
    expect((await client.agent(agent.id)).options.find((option) => option.id === "model")!.value).toBe("default");
    expect(await modelOf(agent.id)).toBe("small");
    expect((await threadOf(agent.id, second.id)).choices?.model).toBe("default");
  });

  it("opens each thread again on its own model after a restart", async () => {
    const agent = await client.createAgent();
    const first = await client.newSession(agent.id);
    const second = await client.newSession(agent.id);
    await setThreadOption(agent.id, first.id, "model", "large");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, first.id, "model")).toBe("large");
    expect(await client.ask(agent.id, second.id, "model")).toBe("small");
  });

  it("keeps the choice of a thread that is not open, and gives it when the thread is picked up again", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    await setThreadOption(agent.id, session.id, "model", "large");
    expect(await client.ask(agent.id, session.id, "model")).toBe("large");
  });

  it("leaves the agent's model for new threads alone when a thread on another model is picked up again", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await setThreadOption(agent.id, session.id, "model", "large");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, session.id, "model")).toBe("large");
    expect((await client.agent(agent.id)).options.find((option) => option.id === "model")!.value).toBe("default");
    expect(await modelOf(agent.id)).toBe("small");
  });

  it("opens a thread again on its effort when only its own model offers that effort", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await setThreadOption(agent.id, session.id, "model", "large");
    await setThreadOption(agent.id, session.id, "effort", "high");
    await client.call("POST", `/api/agents/${agent.id}/restart`);
    expect(await client.ask(agent.id, session.id, "model")).toBe("large");
    expect(await client.ask(agent.id, session.id, "effort")).toBe("high");
  });

  it("refuses a mode, a choice the harness does not offer and an unknown thread", async () => {
    const agent = await client.createAgent();
    const session = await client.newSession(agent.id);
    await expect(setThreadOption(agent.id, session.id, "mode", "plan")).rejects.toThrow();
    await expect(setThreadOption(agent.id, session.id, "model", "enormous")).rejects.toThrow();
    await expect(setThreadOption(agent.id, "ses_unknown", "model", "large")).rejects.toThrow();
  });
});

it("sends a named choice even when Default describes the same model", async () => {
  const agent = await client.createAgent();
  await choose(agent.id, { model: "small" });
  const thread = await client.newSession(agent.id);
  expect(await client.ask(agent.id, thread.id, "raw-model")).toBe("small");
});

it("holds a thread after a different reply model until an explicit choice, even across restart", async () => {
  const agent = await client.createAgent();
  const thread = await client.newSession(agent.id);
  await setThreadOption(agent.id, thread.id, "model", "large");
  await client.ask(agent.id, thread.id, "other-model");
  expect((await threadOf(agent.id, thread.id)).choices?.model).toBe("large");
  await expect(client.prompt(agent.id, thread.id, "model")).rejects.toThrow(/small/);
  await client.call("POST", `/api/agents/${agent.id}/restart`);
  await expect(client.prompt(agent.id, thread.id, "model")).rejects.toThrow(/small/);
  await setThreadOption(agent.id, thread.id, "model", "small");
  expect(await client.ask(agent.id, thread.id, "model")).toBe("small");
});

for (const message of ["usage-model", "reroute-model"]) {
  it(`pauses on a different model from ${message} without changing the selection`, async () => {
    const agent = await client.createAgent();
    const thread = await client.newSession(agent.id);
    await setThreadOption(agent.id, thread.id, "model", "large");
    await client.ask(agent.id, thread.id, message);
    expect((await threadOf(agent.id, thread.id)).modelPause).toMatchObject({ wanted: "large", reported: "small" });
    await setThreadOption(agent.id, thread.id, "model", "large");
    expect(await client.ask(agent.id, thread.id, "raw-model")).toBe("large");
  });
}

it("withholds the next prompt if the program no longer confirms the model", async () => {
  const agent = await client.createAgent();
  const thread = await client.newSession(agent.id);
  await setThreadOption(agent.id, thread.id, "model", "large");
  await client.ask(agent.id, thread.id, "deny-next-choice");
  await expect(client.prompt(agent.id, thread.id, "do not send")).rejects.toThrow(/confirm/);
  expect((await threadOf(agent.id, thread.id)).modelPause).toMatchObject({ wanted: "large" });
  expect((await client.events(agent.id)).some(({ event }) =>
    event.type === "message.delta" && event.text === "do not send")).toBe(false);
  await setThreadOption(agent.id, thread.id, "model", "large");
  expect(await client.ask(agent.id, thread.id, "raw-model")).toBe("large");
});

for (const restart of [false, true]) {
  it(`continues a thread from before the model check on its saved model, and asks nothing${restart ? ", also after a restart" : ""}`, async () => {
    const agent = await client.createAgent();
    const thread = await client.newSession(agent.id);
    await setThreadOption(agent.id, thread.id, "model", "large");
    // An older Catervas kept the model alone, with no mark of a check.
    const { db } = (client.daemon.manager as unknown as { store: { db: { prepare(sql: string): { run(...values: string[]): { changes: number } } } } }).store;
    expect(db.prepare("DELETE FROM session_choices WHERE session_id = ? AND option_id = ?").run(thread.id, MODEL_CHECK).changes).toBe(1);
    if (restart) await client.call("POST", `/api/agents/${agent.id}/restart`);

    expect((await threadOf(agent.id, thread.id)).modelPause).toBeUndefined();
    expect(await client.ask(agent.id, thread.id, "raw-model")).toBe("large");
    expect((await threadOf(agent.id, thread.id)).modelPause).toBeUndefined();
    // From its first message on, the thread is watched as any other.
    await client.ask(agent.id, thread.id, "other-model");
    expect((await threadOf(agent.id, thread.id)).modelPause).toMatchObject({ wanted: "large", reported: "small" });
  });
}
