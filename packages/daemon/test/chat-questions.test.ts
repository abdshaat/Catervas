import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StoredEvent } from "@catervas/core";
import { startDaemon, type AgentView, type GroupView } from "../src/index.js";
import { WORKSPACE_TEXT } from "../src/workspace-mcp.js";
import { isAskInChatToolName, isSaveDraftToolName } from "../src/manager.js";
import { Client, tempHome } from "./helpers.js";

let home: string;
let client: Client;
let launch: GroupView;
let agent: AgentView;

type Asked = Extract<StoredEvent["event"], { type: "question.asked" }>;
type Answered = Extract<StoredEvent["event"], { type: "question.answered" }>;

const ofType = <T extends StoredEvent["event"]["type"]>(events: StoredEvent[], sessionId: string, type: T) =>
  events.filter((stored) => stored.sessionId === sessionId && stored.event.type === type).map((stored) => stored.event as Extract<StoredEvent["event"], { type: T }>);

const userWords = (events: StoredEvent[], sessionId: string) =>
  events
    .filter((stored) => stored.sessionId === sessionId && stored.event.type === "message.delta" && stored.event.role === "user")
    .map((stored) => (stored.event as { text: string }).text);

/** Answer a card through the dashboard's route, and give the status and Catervas's sentence. */
async function answer(sessionId: string, questionId: string, answers: unknown): Promise<{ status: number; error?: string }> {
  const response = await fetch(`${client.daemon.url}/api/agents/${agent.id}/sessions/${sessionId}/questions/${questionId}`, {
    method: "POST",
    headers: { authorization: `Bearer ${client.daemon.token}`, "content-type": "application/json" },
    body: JSON.stringify({ answers }),
  });
  const body = (await response.json()) as { error?: string };
  return { status: response.status, error: body.error };
}

/** Have the agent ask, through its harness, and give the card Catervas showed. */
async function ask(sessionId: string, questions: unknown): Promise<{ reply: string; card: Asked | undefined }> {
  const reply = await client.ask(agent.id, sessionId, `workspace-tool ask_in_chat ${JSON.stringify({ questions })}`);
  return { reply, card: ofType(await client.events(agent.id), sessionId, "question.asked").at(-1) };
}

beforeAll(async () => {
  home = tempHome();
  client = new Client(await startDaemon({ home, port: 0 }));
  launch = await client.call("POST", "/api/groups", { name: "launch" });
  agent = await client.createAgent({ name: "alice", groupId: launch.id });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("ask_in_chat", () => {
  it("is offered and explained to an agent in a workspace, beside ask_the_person", () => {
    expect(WORKSPACE_TEXT.tools().some((tool) => tool.name === "ask_in_chat")).toBe(true);
    expect(WORKSPACE_TEXT.instructions()).toMatch(/ask_in_chat/);
    expect(WORKSPACE_TEXT.instructions()).toMatch(/ask_the_person/);
  });

  it("asks nobody first, so that no approval for it is put on Waiting on you", () => {
    expect(isAskInChatToolName("mcp__catervas-workspace__ask_in_chat")).toBe(true);
    expect(isAskInChatToolName("catervas-workspace__ask_in_chat")).toBe(true);
    expect(isAskInChatToolName("mcp__catervas-workspace__ask_the_person")).toBe(false);
    expect(isAskInChatToolName("mcp__other__ask_in_chat")).toBe(false);
    expect(isAskInChatToolName("echo mcp__catervas-workspace__ask_in_chat")).toBe(false);
    expect(isAskInChatToolName(undefined)).toBe(false);
    // Visibility's draft tool asks nobody either: the person asked for the draft and reads it after.
    expect(isSaveDraftToolName("mcp__catervas-workspace__save_visibility_draft")).toBe(true);
    expect(isSaveDraftToolName("mcp__catervas-workspace__create_page")).toBe(false);
    expect(isSaveDraftToolName("mcp__other__save_visibility_draft")).toBe(false);
  });

  it("shows a card in the conversation, and sends the answers back as the person's next message there", async () => {
    const session = await client.newSession(agent.id);
    const { reply, card } = await ask(session.id, [
      { question: "Which colour should the logo be?", kind: "choice", choices: ["Blue", "Green", "Blue"] },
      { question: "Which pages need it?", kind: "choice", choices: ["Home", "Shop", "About"], multiple: true },
      { question: "Keep the old one too?", kind: "yes-no", choices: ["Maybe"] },
    ]);
    expect(reply).toMatch(/End your reply now/);
    expect(card?.questions).toEqual([
      { question: "Which colour should the logo be?", kind: "choice", choices: ["Blue", "Green"], multiple: false },
      { question: "Which pages need it?", kind: "choice", choices: ["Home", "Shop", "About"], multiple: true },
      { question: "Keep the old one too?", kind: "yes-no", choices: ["Yes", "No"], multiple: false },
    ]);
    // It is not an approval request, so nothing is put among the approvals.
    expect((await client.call<AgentView>("GET", `/api/agents/${agent.id}`)).pendingPermissions).toEqual([]);

    // A missing answer, or a choice the question does not offer, is refused, and the card stays open.
    expect((await answer(session.id, card!.id, [{ picked: ["Blue"] }, { picked: [] }, { picked: ["Yes"] }])).status).toBe(400);
    expect((await answer(session.id, card!.id, [{ picked: ["Red"] }, { picked: ["Home"] }, { picked: ["Yes"] }])).status).toBe(400);
    expect((await answer(session.id, card!.id, [{ picked: ["Blue", "Green"] }, { picked: ["Home"] }, { picked: ["Yes"] }])).status).toBe(400);

    const before = userWords(await client.events(agent.id), session.id).length;
    const sent = await answer(session.id, card!.id, [{ picked: ["Green"] }, { picked: ["Home", "Shop"], own: "and the blog" }, { picked: ["No"] }]);
    expect(sent.status).toBe(200);
    const events = await client.waitForEvents(agent.id, (all) => userWords(all, session.id).length > before && ofType(all, session.id, "question.answered").length > 0);
    expect(userWords(events, session.id).slice(before).join("")).toBe(
      "Which colour should the logo be?\nGreen\n\nWhich pages need it?\nHome, Shop. and the blog\n\nKeep the old one too?\nNo",
    );
    expect(ofType(events, session.id, "question.answered")).toEqual([
      expect.objectContaining<Partial<Answered>>({ id: card!.id, answers: [{ picked: ["Green"], own: null }, { picked: ["Home", "Shop"], own: "and the blog" }, { picked: ["No"], own: null }] }),
    ]);

    // A card is answered once.
    expect((await answer(session.id, card!.id, [{ picked: ["Blue"] }, { picked: ["Home"] }, { picked: ["Yes"] }])).status).toBe(409);
  });

  it("is listed on Waiting on you until it is answered, passed by in the chat, or its conversation deleted", async () => {
    const waiting = async () => (await client.call<AgentView>("GET", `/api/agents/${agent.id}`)).chatQuestions ?? [];
    const first = await client.newSession(agent.id);
    const { card } = await ask(first.id, [{ question: "Ship it today?", kind: "yes-no" }]);
    expect(await waiting()).toEqual([expect.objectContaining({ id: card!.id, sessionId: first.id, questions: card!.questions })]);
    // Answered on Waiting on you, through the same route as the chat's card: it leaves both at once.
    expect((await answer(first.id, card!.id, [{ picked: ["Yes"] }])).status).toBe(200);
    await client.waitForEvents(agent.id, (all) => ofType(all, first.id, "question.answered").length > 0);
    expect(await waiting()).toEqual([]);

    // The person writes in the chat instead of using the card, which closes it in the chat, and here too.
    const second = await client.newSession(agent.id);
    const passed = (await ask(second.id, [{ question: "Use the blue logo?", kind: "yes-no" }])).card!;
    expect((await waiting()).map((each) => each.id)).toEqual([passed.id]);
    await client.ask(agent.id, second.id, "hello");
    expect(await waiting()).toEqual([]);

    // A question whose conversation was deleted waits no more.
    const third = await client.newSession(agent.id);
    await ask(third.id, [{ question: "Keep the draft?", kind: "yes-no" }]);
    expect(await waiting()).toHaveLength(1);
    await client.call("DELETE", `/api/agents/${agent.id}/sessions/${third.id}`);
    expect(await waiting()).toEqual([]);
  });

  it("takes the person's own words instead of a choice", async () => {
    const session = await client.newSession(agent.id);
    const { card } = await ask(session.id, [{ question: "Which supplier?", kind: "choice", choices: ["Acme", "Globex"] }]);
    expect((await answer(session.id, card!.id, [{ picked: [], own: "  Neither, find a third  " }])).status).toBe(200);
    const events = await client.waitForEvents(agent.id, (all) => ofType(all, session.id, "question.answered").length > 0);
    expect(userWords(events, session.id).at(-1)).toBe("Which supplier?\nNeither, find a third");
  });

  it("refuses questions it cannot show, with a sentence the agent can act on", async () => {
    const session = await client.newSession(agent.id);
    expect((await ask(session.id, [{ question: "Pick", kind: "choice", choices: ["Only one"] }])).reply).toMatch(/two or more different "choices"/);
    expect((await ask(session.id, [])).reply).toMatch(/one or more questions/);
    expect((await ask(session.id, Array.from({ length: 5 }, () => ({ question: "Ok?", kind: "yes-no" })))).reply).toMatch(/at most 4/);
    expect(ofType(await client.events(agent.id), session.id, "question.asked")).toEqual([]);
  });

  it("holds answers given while the agent is still replying, and sends them once it has finished", async () => {
    const session = await client.newSession(agent.id);
    const { card } = await ask(session.id, [{ question: "Go on?", kind: "yes-no" }]);
    // The agent is busy with a long reply in the same conversation when the answer comes.
    await client.prompt(agent.id, session.id, "stream 20 50");
    await client.waitForEvents(agent.id, (all) => all.some((stored) => stored.sessionId === session.id && stored.event.type === "message.delta" && stored.event.role === "assistant" && stored.event.text === "chunk 1 "));
    expect((await answer(session.id, card!.id, [{ picked: ["Yes"] }])).status).toBe(200);
    const events = await client.waitForEvents(agent.id, (all) => userWords(all, session.id).includes("Go on?\nYes"), 15_000);
    const order = events.filter((stored) => stored.sessionId === session.id).map((stored) => stored.event);
    const lastChunk = order.findIndex((event) => event.type === "message.delta" && event.text === "chunk 20 ");
    const answerAt = order.findIndex((event) => event.type === "message.delta" && event.role === "user" && event.text === "Go on?\nYes");
    expect(lastChunk).toBeGreaterThan(-1);
    expect(answerAt).toBeGreaterThan(lastChunk);
  });
});

describe("ask_to_sign_in", () => {
  it("is offered and explained to an agent in a workspace, and asks nobody first", () => {
    expect(WORKSPACE_TEXT.tools().some((tool) => tool.name === "ask_to_sign_in")).toBe(true);
    expect(WORKSPACE_TEXT.instructions()).toMatch(/ask_to_sign_in/);
    expect(isAskInChatToolName("mcp__catervas-workspace__ask_to_sign_in")).toBe(true);
    expect(isAskInChatToolName("mcp__other__ask_to_sign_in")).toBe(false);
  });

  it("shows a Sign in card for a connector the agent holds, and sends the answer back in the conversation", async () => {
    const notes = await client.call<{ id: string }>("POST", "/api/connectors", { kind: "http", name: "notes", url: "https://notes.example.com/mcp", signIn: true });
    await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: notes.id });
    const session = await client.newSession(agent.id);
    const reply = await client.ask(agent.id, session.id, `workspace-tool ask_to_sign_in ${JSON.stringify({ connector: "notes", reason: "Sign in so that I can read your notes." })}`);
    expect(reply).toMatch(/button to sign in to notes/);
    const card = ofType(await client.events(agent.id), session.id, "question.asked").at(-1)!;
    expect(card.questions).toEqual([
      { question: "Sign in so that I can read your notes.", kind: "sign-in", choices: ["I signed in", "Not now"], multiple: false, connector: { name: "notes", title: "notes", workspace: false } },
    ]);
    expect(await answer(session.id, card.id, [{ picked: ["I signed in"] }])).toEqual({ status: 200, error: undefined });
    const events = await client.events(agent.id);
    expect(userWords(events, session.id).at(-1)).toBe("Sign in to notes (connector notes): I signed in");
    expect(ofType(events, session.id, "question.answered").at(-1)?.id).toBe(card.id);
  });

  it("refuses a connector the agent does not hold and the library cannot add from the chat, naming those it has", async () => {
    // Unknown, a program on this computer with a key, a service with no sign-in, and Slack, which needs Catervas's own app.
    for (const name of ["nosuch", "mongodb", "excalidraw", "slack"]) {
      const session = await client.newSession(agent.id);
      const reply = await client.ask(agent.id, session.id, `workspace-tool ask_to_sign_in ${JSON.stringify({ connector: name })}`);
      expect(reply).toMatch(new RegExp(`no connector named "${name}"; yours are notes.*Connectors tab`));
      expect(ofType(await client.events(agent.id), session.id, "question.asked")).toEqual([]);
    }
  });

  // Card kcard_8d973d82e8: a library service that signs in through the browser and needs no key can be added from the card.
  it("shows an Add and sign in card for a library service the agent does not hold yet, and tells the agent when its tools come", async () => {
    const session = await client.newSession(agent.id);
    const reply = await client.ask(agent.id, session.id, `workspace-tool ask_to_sign_in ${JSON.stringify({ connector: "notion", reason: "Add Notion so that I can read your notes." })}`);
    expect(reply).toMatch(/button to sign in to Notion/);
    const card = ofType(await client.events(agent.id), session.id, "question.asked").at(-1)!;
    expect(card.questions[0]).toMatchObject({ kind: "sign-in", connector: { name: "notion", title: "Notion", workspace: false, add: true } });
    // Nothing is given to the agent until the person presses the button.
    const view = await client.call<{ connectors: { name: string }[] }>("GET", `/api/agents/${agent.id}`);
    expect(view.connectors.some((each) => each.name === "notion")).toBe(false);
    expect(await answer(session.id, card.id, [{ picked: ["I signed in"] }])).toEqual({ status: 200, error: undefined });
    const words = userWords(await client.events(agent.id), session.id).at(-1)!;
    expect(words).toMatch(/^Sign in to Notion \(connector notion\): I signed in\nNotion is a new connector for you\. Its tools reach you after your next start\./);
  });

  it("refuses a connector with no sign-in page", async () => {
    const keyed = await client.call<{ id: string }>("POST", "/api/connectors", { kind: "http", name: "keyed", url: "https://keyed.example.com/mcp", signIn: false });
    await client.call("POST", `/api/agents/${agent.id}/connectors`, { connectorId: keyed.id });
    const session = await client.newSession(agent.id);
    const reply = await client.ask(agent.id, session.id, `workspace-tool ask_to_sign_in ${JSON.stringify({ connector: "keyed" })}`);
    expect(reply).toMatch(/has no sign-in page/);
  });
});
