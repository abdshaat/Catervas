import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { DEFAULT_WORKFLOWS, workflowSkill } from "@catervas/core";
import { COMPACTION_SUMMARY, CONTEXT_HOME, CONTEXT_TITLES, workflowSkillPath } from "../../daemon/src/context/delivery.js";
import { conversationContainerId } from "../src/conversation-box.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings } from "./worker.js";

/*
 * Delivery of the Context center's files to Cato in the cloud (card kcard_82613e87d2): before each conversation, the
 * agent's object writes PROJECT.md, MEMORY.md and CODEMAP.md into Goose's settings folder of the container that holds
 * the conversation, with the code map notes and the layout of Goose's summary, and turns Goose's memory extension off.
 */

type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;

async function call(method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: "ada", ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function until<T>(check: () => Promise<T> | T, ms = 10_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const ownBox = (agentId: string) => StandInBox.all.get(env.AGENTS.idFromName(agentId).toString())!;
const chatBox = (agentId: string, sessionId: string) => StandInBox.all.get(env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId)).toString());

let made = 0;
async function catoInWorkspace() {
  const groupId = (await call("POST", "/api/groups", { name: `Context delivery ${++made}` })).body.id as string;
  const agent = await call("POST", "/api/agents", { name: "Cato", harness: { id: "goose" }, groupId });
  expect(agent.status).toBe(201);
  return { groupId, id: agent.body.id as string };
}

async function fileId(groupId: string, kind: string): Promise<string> {
  const list = await call("GET", `/api/workspaces/${groupId}/context`);
  return (list.body.files as { id: string; kind: string }[]).find((file) => file.kind === kind)!.id;
}

async function workflowId(groupId: string, name: string): Promise<string> {
  const list = await call("GET", `/api/workspaces/${groupId}/context`);
  return (list.body.files as { id: string; kind: string; name: string }[]).find((file) => file.kind === "workflow" && file.name === name)!.id;
}

afterEach(() => {
  agentSettings.chatContainers = false;
});

describe("the context files in a Cato agent's container", () => {
  it("writes no empty file with an empty store, and writes a changed memory before the next conversation of the running container", async () => {
    const { groupId, id } = await catoInWorkspace();
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    const home = ownBox(id).disk.home;
    expect(home.has(CONTEXT_HOME.project)).toBe(false);
    expect(home.has(CONTEXT_HOME.memory)).toBe(false);
    expect(home.has(CONTEXT_HOME.codemap)).toBe(false);
    expect(home.get(CONTEXT_HOME.compaction)).toBe(COMPACTION_SUMMARY);

    const memory = await fileId(groupId, "memory");
    const saved = await call("PUT", `/api/workspaces/${groupId}/context/files/${memory}`, { items: [{ text: "Always answer in French.", kind: "person-rule" }] });
    expect(saved.status).toBe(200);
    const project = await fileId(groupId, "project");
    expect((await call("PUT", `/api/workspaces/${groupId}/context/files/${project}`, { text: "# Shop\n\nA small shop." })).status).toBe(200);
    // The container still runs from the first conversation, so the box program writes no files at a launch.
    const launches = ownBox(id).launches.length;
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(ownBox(id).launches.length).toBe(launches);
    expect(home.get(CONTEXT_HOME.memory)).toBe(`# ${CONTEXT_TITLES.memory}\n\n${saved.body.text}\n`);
    expect(home.get(CONTEXT_HOME.memory)).toContain("Always answer in French.");
    expect(home.get(CONTEXT_HOME.project)).toBe(`# ${CONTEXT_TITLES.project}\n\n# Shop\n\nA small shop.\n`);

    // Emptied again, the memory leaves the container at the next conversation.
    expect((await call("PUT", `/api/workspaces/${groupId}/context/files/${memory}`, { items: [] })).status).toBe(200);
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(home.has(CONTEXT_HOME.memory)).toBe(false);
  });

  it("writes a saved change into the awake container at once, for the running conversation's next step, and wakes no sleeping one", async () => {
    const { groupId, id } = await catoInWorkspace();
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    const home = ownBox(id).disk.home;
    const memory = await fileId(groupId, "memory");
    const saved = await call("PUT", `/api/workspaces/${groupId}/context/files/${memory}`, { items: [{ text: "Start every reply with KUMQUAT.", kind: "person-rule" }] });
    expect(saved.status).toBe(200);
    // No new conversation: the write comes from the save itself.
    await until(() => home.get(CONTEXT_HOME.memory) === `# ${CONTEXT_TITLES.memory}\n\n${saved.body.text}\n`);

    // A stopped agent's container is not started for a change; it gets the files when its next conversation opens.
    expect((await call("POST", `/api/agents/${id}/stop`)).status).toBe(200);
    const launches = ownBox(id).launches.length;
    expect((await call("PUT", `/api/workspaces/${groupId}/context/files/${memory}`, { items: [{ text: "Start every reply with PLUM.", kind: "person-rule" }] })).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ownBox(id).launches.length).toBe(launches);
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(ownBox(id).disk.home.get(CONTEXT_HOME.memory)).toContain("Start every reply with PLUM.");
  });

  it("turns Goose's memory extension off in the container's settings file, and it stays off after a restart", async () => {
    const { id } = await catoInWorkspace();
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    const box = ownBox(id);
    box.disk.home.set(CONTEXT_HOME.gooseSettings, "extensions:\n  memory:\n    enabled: true\n    type: builtin\n    name: memory\n");
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(box.disk.home.get(CONTEXT_HOME.gooseSettings)).toBe("extensions:\n  memory:\n    enabled: false\n    type: builtin\n    name: memory\n");
    expect((await call("POST", `/api/agents/${id}/stop`)).status).toBe(200);
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(ownBox(id).disk.home.get(CONTEXT_HOME.gooseSettings)).toContain("enabled: false");
  });

  it("writes the context into a conversation's own container before the conversation opens there", async () => {
    agentSettings.chatContainers = true;
    const { groupId, id } = await catoInWorkspace();
    const memory = await fileId(groupId, "memory");
    const saved = await call("PUT", `/api/workspaces/${groupId}/context/files/${memory}`, { items: [{ text: "Run the tests before each pull request.", kind: "person-rule" }] });
    const session = (await call("POST", `/api/agents/${id}/sessions`)).body.id as string;
    expect((await call("POST", `/api/agents/${id}/sessions/${session}/prompt`, { text: "hello" })).status).toBe(202);
    const box = await until(() => (chatBox(id, session)?.disk.home.has(CONTEXT_HOME.memory) ? chatBox(id, session) : undefined));
    expect(box.disk.home.get(CONTEXT_HOME.memory)).toBe(`# ${CONTEXT_TITLES.memory}\n\n${saved.body.text}\n`);
    expect(box.disk.home.has(CONTEXT_HOME.project)).toBe(false);
  });

  it("writes the three workflows as skills, and a changed workflow or base branch reaches the next conversation", async () => {
    const { groupId, id } = await catoInWorkspace();
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    const home = ownBox(id).disk.home;
    for (const name of ["fix-bug", "new-feature", "new-app"] as const) {
      expect(home.get(workflowSkillPath(name))).toBe(workflowSkill(name, DEFAULT_WORKFLOWS[name].text, "main"));
    }

    const bug = await workflowId(groupId, "fix-bug");
    expect((await call("PUT", `/api/workspaces/${groupId}/context/files/${bug}`, { text: "# Fix a bug\n\n1. Ask the person first." })).status).toBe(200);
    const project = await fileId(groupId, "project");
    expect((await call("PUT", `/api/workspaces/${groupId}/context/files/${project}`, { text: "# Shop\n\nBase branch: `development`" })).status).toBe(200);
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(home.get(workflowSkillPath("fix-bug"))).toBe(workflowSkill("fix-bug", "# Fix a bug\n\n1. Ask the person first.", "development"));
    expect(home.get(workflowSkillPath("new-app"))).toContain("The base branch of this project is `development`.");

    // A workflow over its limit is refused, and the skill keeps the saved text.
    const tooLong = await call("PUT", `/api/workspaces/${groupId}/context/files/${bug}`, { text: "w".repeat(6001) });
    expect(tooLong.status).toBe(413);
    expect((await call("POST", `/api/agents/${id}/sessions`)).status).toBe(201);
    expect(home.get(workflowSkillPath("fix-bug"))).toContain("1. Ask the person first.");
  });
});
