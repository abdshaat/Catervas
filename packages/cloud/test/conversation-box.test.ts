import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAND_IN_HEADER } from "../../daemon/src/sockets.js";
import { applyOutbound, chatContainersOn, containerOwner, conversationContainerId, RemoteBox, type OutboundRoute } from "../src/conversation-box.js";
import { PROXIED, TOOLS_HOST } from "../src/proxy.js";
import { AgentSaves } from "../src/agent-files.js";
import { StandInBox } from "./stand-in-box.js";
import { agentSettings, workspaceCaps } from "./worker.js";

/*
 * A computer for each conversation, card 1 (owner, 9 December 2026): each conversation's container is held by an
 * object of its own, which starts it from the conversation's own saves, puts it to sleep, and keeps its place in the
 * counts of containers awake.
 */
type Answer = { status: number; body: any };
const worker = (exports as unknown as { default: Fetcher }).default;

async function call(who: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await worker.fetch(`https://catervas.test${path}`, {
    method,
    headers: { [STAND_IN_HEADER]: who, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? undefined : JSON.parse(text) };
}

async function until<T>(check: () => Promise<T> | T, ms = 8_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

let made = 0;
async function agentWithConversations(count: number) {
  const group = await call("ada", "POST", "/api/groups", { name: `Chat boxes ${++made}` });
  const id = (await call("ada", "POST", "/api/agents", { name: "Max", harness: { id: "claude-code" }, groupId: group.body.id })).body.id as string;
  const sessions: string[] = [];
  for (let at = 0; at < count; at++) sessions.push((await call("ada", "POST", `/api/agents/${id}/sessions`)).body.id as string);
  const agent = env.AGENTS.get(env.AGENTS.idFromName(id));
  const workspace = env.WORKSPACES.get(env.WORKSPACES.idFromName(group.body.id as string));
  return { id, groupId: group.body.id as string, sessions, agent, workspace };
}

// Read from the stand-in's list, never through `StandInBox.for`, which drops the object's wait for the container's end.
const boxOf = (agentId: string, sessionId: string) => StandInBox.all.get(env.CONVERSATION_BOXES.idFromName(conversationContainerId(agentId, sessionId)).toString()) ?? ({ running: false } as StandInBox);

beforeEach(() => {
  agentSettings.chatContainers = true;
});

afterEach(() => {
  agentSettings.chatContainers = false;
  delete workspaceCaps.workspace;
});

describe("a container for each conversation", () => {
  it("names each conversation's container apart from the agent's own", () => {
    const id = conversationContainerId("agt_1", "ses_2");
    expect(containerOwner(id)).toEqual({ agentId: "agt_1", sessionId: "ses_2" });
    expect(containerOwner("agt_1")).toEqual({ agentId: "agt_1", sessionId: null });
  });

  it("is used only where the deployment binds the objects and switches it on", () => {
    expect(chatContainersOn({})).toBe(false);
    expect(chatContainersOn({ CONVERSATION_BOXES: {} })).toBe(false);
    expect(chatContainersOn({ CONVERSATION_BOXES: {}, CHAT_CONTAINERS: "off" })).toBe(false);
    expect(chatContainersOn({ CONVERSATION_BOXES: {}, CHAT_CONTAINERS: "on" })).toBe(true);
  });

  it("starts no conversation's container while the deployment has not switched it on", async () => {
    const { id, sessions, agent } = await agentWithConversations(1);
    agentSettings.chatContainers = false;
    // Awaited in a try, not handed to `rejects`: an RPC call's promise handed on that way is reported as unhandled.
    let refusal = "";
    try {
      await agent.wakeConversation(sessions[0]!);
    } catch (error) {
      refusal = (error as Error).message;
    }
    expect(refusal).toMatch(/no containers of their own/);
    expect(boxOf(id, sessions[0]!).running).toBe(false);
  });

  it("starts a container for each conversation, each counted as awake on its own", async () => {
    const { id, sessions, agent, workspace } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    expect(await agent.wakeConversation(first)).toMatchObject({ woke: true, from: "empty" });
    expect(await agent.wakeConversation(second)).toMatchObject({ woke: true, from: "empty" });
    expect(boxOf(id, first).running).toBe(true);
    expect(boxOf(id, second).running).toBe(true);
    expect(boxOf(id, first)).not.toBe(boxOf(id, second));
    // Each container was told whose it is, and holds the agent's settings, but its own key.
    const [a, b] = [boxOf(id, first).starts.at(-1)!, boxOf(id, second).starts.at(-1)!];
    expect(a.env.CATERVAS_CONVERSATION).toBe(first);
    expect(b.env.CATERVAS_AGENT).toBe(id);
    expect(a.env.CATERVAS_BOX_KEY).not.toBe(b.env.CATERVAS_BOX_KEY);
    expect(a.env.ANTHROPIC_API_KEY).toBe("stand-in");
    const running = await workspace.containersRunning();
    expect(running).toEqual(expect.arrayContaining([conversationContainerId(id, first), conversationContainerId(id, second)]));
    expect(await agent.conversationBoxes()).toEqual([
      { sessionId: first, awake: true },
      { sessionId: second, awake: true },
    ]);
    // Waking an awake conversation again starts nothing new.
    expect(await agent.wakeConversation(first)).toMatchObject({ woke: true });
    expect(boxOf(id, first).starts).toHaveLength(1);
  });

  it("sleeps into the conversation's own saves, gives its place back, and wakes with its files", async () => {
    const { id, sessions, agent, workspace } = await agentWithConversations(1);
    const [session] = sessions as [string];
    await agent.wakeConversation(session);
    const box = boxOf(id, session);
    box.disk.project.set("notes.md", "only in this conversation");
    box.disk.home.set(".config/memory.md", "remembered");
    expect(await agent.sleepConversation(session)).toEqual({ slept: true });
    expect(box.running).toBe(false);
    expect(await workspace.containersRunning()).not.toContain(conversationContainerId(id, session));
    // The saves are the conversation's own, apart from the agent's.
    expect((await new AgentSaves(env.FILES, id, session).list()).map((save) => save.kind).sort()).toEqual(["home", "project-full"]);
    expect(await new AgentSaves(env.FILES, id).list()).toEqual([]);
    expect(await agent.wakeConversation(session)).toMatchObject({ woke: true, from: "saves" });
    expect(box.disk.project.get("notes.md")).toBe("only in this conversation");
    expect(box.disk.home.get(".config/memory.md")).toBe("remembered");
    await agent.sleepConversation(session);
  });

  it("keeps to the workspace's cap, one place for each conversation's container", async () => {
    const { id, sessions, agent, workspace } = await agentWithConversations(2);
    const [first, second] = sessions as [string, string];
    // A new conversation can wake the agent's own container too: that keeps its place, and one more is allowed.
    workspaceCaps.workspace = (await workspace.containersRunning()).length + 1;
    expect(await agent.wakeConversation(first)).toMatchObject({ woke: true });
    const refused = await agent.wakeConversation(second);
    expect(refused).toMatchObject({ refused: { full: "workspace" } });
    expect(boxOf(id, second).running).toBe(false);
    // Nothing waits for it yet, so it is not left on the list of those told of a freed place.
    expect(await workspace.containersWaiting()).not.toContain(conversationContainerId(id, second));
    await agent.sleepConversation(first);
    expect(await agent.wakeConversation(second)).toMatchObject({ woke: true });
    await agent.sleepConversation(second);
  });

  it("gives the place back and tells the conversation when its container stops without warning", async () => {
    const { id, sessions, agent, workspace } = await agentWithConversations(1);
    const [session] = sessions as [string];
    await agent.wakeConversation(session);
    // Killed from inside its object, as Cloudflare kills a container: the stand-in's end then runs in that object.
    await env.CONVERSATION_BOXES.get(env.CONVERSATION_BOXES.idFromName(conversationContainerId(id, session))).signal(9);
    expect(boxOf(id, session).running).toBe(false);
    await until(async () => !(await workspace.containersRunning()).includes(conversationContainerId(id, session)));
    const history = await until(async () => {
      const events = (await call("ada", "GET", `/api/agents/${id}/events?limit=500`)).body as { sessionId: string | null; event: { type: string; message?: string } }[];
      return events.find((each) => each.event.type === "error" && /conversation's container stopped without warning/.test(each.event.message ?? ""));
    });
    expect(history.sessionId).toBe(session);
  });

  it("keeps only the newest saves of each kind", async () => {
    const { id, sessions, agent } = await agentWithConversations(1);
    const [session] = sessions as [string];
    for (let round = 0; round < 3; round++) {
      await agent.wakeConversation(session);
      await agent.sleepConversation(session);
    }
    const kinds = (await new AgentSaves(env.FILES, id, session).list()).map((save) => save.kind);
    expect(kinds.filter((kind) => kind === "home")).toHaveLength(2);
    expect(kinds.filter((kind) => kind === "project-full")).toHaveLength(2);
  });

  it("is reached by the agent's object as a box like its own", async () => {
    const { id, sessions, agent } = await agentWithConversations(1);
    const [session] = sessions as [string];
    const stub = env.CONVERSATION_BOXES.get(env.CONVERSATION_BOXES.idFromName(conversationContainerId(id, session)));
    const remote = new RemoteBox(stub as never, () => agent.wakeConversation(session));
    expect(remote.running).toBe(false);
    await remote.start({ size: "standard-1", env: {}, labels: {} });
    expect(remote.running).toBe(true);
    const stats = (await (await remote.call("/stats")).json()) as { memory: unknown };
    expect(stats.memory).toBeDefined();
    await remote.destroy();
    expect(await remote.refresh()).toBe(false);
  });

  it("stops each conversation's container and forgets its saves when the agent is deleted", async () => {
    const { id, sessions, agent } = await agentWithConversations(1);
    const [session] = sessions as [string];
    await agent.wakeConversation(session);
    await agent.sleepConversation(session);
    await agent.wakeConversation(session);
    expect((await new AgentSaves(env.FILES, id, session).list()).length).toBeGreaterThan(0);
    expect((await call("ada", "DELETE", `/api/agents/${id}`)).status).toBe(204);
    expect(boxOf(id, session).running).toBe(false);
    expect(await new AgentSaves(env.FILES, id, session).list()).toEqual([]);
  });

  it("hands a container's outgoing calls out as the agent's object did before", async () => {
    const { id, groupId, agent } = await agentWithConversations(0);
    const routes = (await agent.outboundForTest()) as OutboundRoute[];
    const proxy = (to: string) => ({ entry: "AgentProxy", props: { agentId: id, groupId, to } });
    // The same hosts, schemes, props and order as the code before this change, for an agent on the workspace's key.
    expect(routes).toEqual([
      { host: "files.internal", scheme: "http", to: { entry: "AgentFiles", props: { agentId: id } } },
      ...PROXIED.model.map((host) => ({ host, scheme: "https", to: proxy("model") })),
      ...PROXIED.github.map((host) => ({ host, scheme: "https", to: proxy("github") })),
      // Since 12 December 2026: an OpenRouter key and a ChatGPT plan of the workspace's Model center.
      { host: "openrouter.ai", scheme: "https", to: proxy("openrouter") },
      { host: "chatgpt.com", scheme: "https", to: proxy("chatgpt") },
      { host: TOOLS_HOST, scheme: "http", to: proxy("tools") },
    ]);
    // A locked agent's allowed addresses come last, to the open route.
    expect((await call("ada", "PUT", `/api/agents/${id}/internet`, { locked: true, allow: ["pypi.org"] })).status).toBe(200);
    expect(((await agent.outboundForTest()) as OutboundRoute[]).at(-1)).toEqual({ host: "pypi.org", scheme: "https", to: proxy("open") });
  });

  it("applies each hand-over in order, calling each entrypoint on the deployment's exports", async () => {
    const handed: string[] = [];
    const container = {
      interceptOutboundHttps: async (host: string, fetcher: { made: string }) => void handed.push(`https ${host} ${fetcher.made}`),
      interceptOutboundHttp: async (host: string, fetcher: { made: string }) => void handed.push(`http ${host} ${fetcher.made}`),
    };
    const exports = {
      tag: "the deployment's exports",
      AgentFiles(this: { tag: string }, options: { props: { agentId: string } }) {
        return { made: `files:${options.props.agentId}:${this.tag === "the deployment's exports"}` };
      },
    };
    const routes: OutboundRoute[] = [
      { host: "files.internal", scheme: "http", to: { entry: "AgentFiles", props: { agentId: "agt_1" } } },
      // An entrypoint the deployment lacks is left out.
      { host: "api.anthropic.com", scheme: "https", to: { entry: "AgentProxy", props: { agentId: "agt_1", groupId: null, to: "model" } } },
    ];
    await applyOutbound(container as never, exports as never, routes);
    expect(handed).toEqual(["http files.internal files:agt_1:true"]);
  });
});
