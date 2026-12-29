import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentView, SessionView } from "@catervas/daemon";

// No browser chooses the panel width on the server.
vi.mock("../src/chatPanelChoice", () => ({ usePanelChoice: () => ({ open: false, available: false, working: 0 }) }));

const file = { id: "0123456789abcdef01234567", name: "prices.csv", bytes: 2048, group: "table" };
const message = { id: "m1", sessionId: "s", text: "Use the new prices", files: [] as unknown[], at: 1, problem: null as string | null, choices: [] };
const thread = { id: "s", live: true, resumable: false, createdAt: 1, title: "Prices", status: "working" };
const base = { id: "a", name: "Alex", state: "running", harness: { id: "fake" }, group: { id: "g" }, canSteer: true, jobsOnly: false, pendingPermissions: [], options: [], commands: [], waitingMessages: [] };
const working = [{ seq: 1, sessionId: "s", ts: 0, event: { type: "turn.start" } }];

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
});
afterEach(() => vi.unstubAllGlobals());

async function chat(agent: object, session: object = thread, events: unknown[] = working): Promise<string> {
  const { Chat } = await import("../src/Chat");
  const { store } = await import("../src/store");
  Object.assign(store.snapshot(), { agents: [{ ...base, ...agent }], sessions: { a: [session] }, selectedSession: { a: "s" }, groups: [{ id: "g", name: "West", items: [] }] });
  return renderToStaticMarkup(createElement(Chat, { agent: { ...base, ...agent } as unknown as AgentView, sessions: [session as SessionView], sessionId: "s", events: events as never, embedded: true }));
}
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the card of a waiting message", () => {
  it("shows a message that waits at the service, with its file and a way to send it now", async () => {
    const html = await chat({ waitingMessages: [{ ...message, files: [file] }] });
    expect(html).toContain("Use the new prices");
    expect(html).toContain("prices.csv");
    expect(html).toContain('aria-label="Send this message now"');
    expect(plain(html)).toContain("Waiting for Alex to finish");
  });

  it("says that a command cannot go now, and why", async () => {
    const html = await chat({ waitingMessages: [{ ...message, text: "/compact" }] });
    expect(html).not.toContain('aria-label="Send this message now"');
    expect(plain(html)).toMatch(/command.*starts? (after|when)/i);
  });

  it("says that the agent reads it only after the answer, while an approval waits", async () => {
    const permission = { id: "p", sessionId: "s", tool: "run a command", toolKind: "execute", options: [{ id: "y", label: "Yes", kind: "allow_once" }], askedAt: 1 };
    const words = plain(await chat({ waitingMessages: [message], pendingPermissions: [permission] }));
    expect(words).toMatch(/Alex waits for your answer above/);
    expect(words).not.toContain("Waiting for Alex to finish");
    // A question of another thread changes nothing here.
    expect(plain(await chat({ waitingMessages: [message], pendingPermissions: [{ ...permission, sessionId: "other" }] }))).toContain("Waiting for Alex to finish");
  });

  it("says why a message did not go, and offers to try again", async () => {
    const html = await chat({ waitingMessages: [{ ...message, problem: "The usage limit was reached." }] }, { ...thread, status: null }, []);
    expect(plain(html)).toContain("The usage limit was reached.");
    expect(html).toContain('aria-label="Send this message now"');
  });
});

describe("the card of the model check", () => {
  const option = { id: "model", name: "Model", category: "model", value: "opus", description: null, choices: [{ value: "default", name: "Default", description: null }, { value: "opus", name: "Opus", description: null }] };
  const paused = { ...thread, status: null, options: [option], choices: { model: "opus" }, modelPause: { option: "model", wanted: "opus", reported: "haiku-9" } };

  it("does not say that a message is paused when the message was answered", async () => {
    const html = await chat({ options: [option] }, paused, []);
    const words = plain(html);
    expect(words).not.toContain("Message paused");
    expect(words).toMatch(/another model/i);
    // Nothing is there to cancel, so no button says so.
    expect(html).not.toMatch(/>Cancel<\/button>/);
  });

  it("always offers a way on, also when the program reported a model that is not on its list", async () => {
    const words = plain(await chat({ options: [option] }, paused, []));
    expect(words).toContain("Use Opus");
    expect(words).toMatch(/Let the program choose/);
  });

  it("offers to take the words back when a message waits for the choice", async () => {
    const html = await chat({ options: [option], waitingMessages: [message] }, paused, []);
    expect(plain(html)).toContain("Message paused");
    expect(plain(html)).toMatch(/Take the message back/);
  });
});
