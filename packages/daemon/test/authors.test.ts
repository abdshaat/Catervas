import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withoutWorkspaceNote, type StoredEvent } from "@catervas/core";
import { startDaemon, type AgentView, type Daemon, type GroupView } from "../src/index.js";
import { StandInPeople } from "../src/sockets.js";
import { Client, tempHome } from "./helpers.js";
import { buildTranscript } from "../../web/src/chatLogic.js";

/**
 * Authors on what people write, and the agent told who wrote: rule 3 of "People in a workspace" in the cloud
 * hosting plan. A person's message keeps their name, and in a workspace of several people opens with a line
 * naming them, in the form of a teammate's message. An approval's answer keeps the name of who gave it, and a
 * change to a connection keeps who made it.
 */

let home: string;
let daemon: Daemon;
let owner: Client;
let omar: Client;
let shared: GroupView;
let alone: GroupView;
let builder: AgentView;
let solo: AgentView;

beforeAll(async () => {
  home = tempHome();
  daemon = await startDaemon({
    home,
    port: 0,
    keyStore: null,
    sockets: { identity: new StandInPeople({ omar: { email: "omar@example.com", name: "Omar Haddad" } }) },
  });
  owner = new Client(daemon);
  omar = owner.as("omar");
  shared = await owner.call<GroupView>("POST", "/api/groups", { name: "Launch team" });
  alone = await owner.call<GroupView>("POST", "/api/groups", { name: "Just me" });
  await owner.call("POST", `/api/groups/${shared.id}/invitations`, { email: "omar@example.com" });
  await omar.call("GET", "/api/me");
  builder = await owner.createAgent({ groupId: shared.id });
  solo = await owner.createAgent({ groupId: alone.id });
  await owner.waitForAgent(builder.id, (view) => view.state === "running");
  await owner.waitForAgent(solo.id, (view) => view.state === "running");
}, 30_000);

afterAll(async () => {
  await owner.destroyAll();
  await daemon.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const userText = (events: StoredEvent[], sessionId: string) =>
  events.filter((each) => each.sessionId === sessionId && each.event.type === "message.delta" && each.event.role === "user").map((each) => (each.event as { text: string }).text);

describe("a message in a workspace several people share", () => {
  it("tells the agent who wrote it, and keeps the name for the chat", async () => {
    const session = await omar.newSession(builder.id);
    expect(await omar.ask(builder.id, session.id, "who")).toBe("from Omar Haddad (Member)");
    expect(await owner.ask(builder.id, session.id, "who")).toBe("from Owner (Owner)");
    const events = await owner.events(builder.id);
    const texts = userText(events, session.id);
    // The first message of the conversation also says who the workspace's people are.
    expect(texts[0]).toMatch(/^Message from Omar Haddad, a Member of this workspace:\nwho\n\n\(The people of the workspace "Launch team", as it is now: Owner \(Owner\), Omar Haddad \(Member\)\./);
    expect(texts[1]).toBe("Message from Owner, an Owner of this workspace:\nwho");
    // The chat shows each message without the line, with its writer's name beside it.
    const users = buildTranscript(events, session.id).items.filter((item) => item.kind === "user");
    expect(users.map((item) => (item.kind === "user" ? [item.text, item.author?.name] : null))).toEqual([
      ["who", "Omar Haddad"],
      ["who", "Owner"],
    ]);
    expect(users[0]).toMatchObject({ note: expect.stringContaining('"the person", it means the workspace\'s Owners') });
    expect(users[1]).not.toHaveProperty("note");
    // The conversation is named after the words typed, not the line.
    expect((await owner.call<{ id: string; title: string }[]>("GET", `/api/agents/${builder.id}/sessions`)).find((each) => each.id === session.id)?.title).toBe("who");
  });

  it("gives a command to the program as it was typed, and keeps the note on the people for the first real message", async () => {
    const session = await omar.newSession(builder.id);
    // With a line above it, the program would read the command as ordinary words.
    expect(await omar.ask(builder.id, session.id, "/echo two words")).toBe("two words");
    expect(await omar.ask(builder.id, session.id, "who")).toBe("from Omar Haddad (Member)");
    const events = await owner.events(builder.id);
    const texts = userText(events, session.id);
    expect(texts[0]).toBe("/echo two words");
    expect(texts[1]).toContain('(The people of the workspace "Launch team"');
    // The chat still shows who sent the command.
    const users = buildTranscript(events, session.id).items.filter((item) => item.kind === "user");
    expect(users.map((item) => (item.kind === "user" ? [item.text, item.author?.name] : null))).toEqual([
      ["/echo two words", "Omar Haddad"],
      ["who", "Omar Haddad"],
    ]);
  });
});

describe("a message in a workspace of one person", () => {
  it("reaches the agent as it was typed, as before", async () => {
    const session = await owner.newSession(solo.id);
    expect(await owner.ask(solo.id, session.id, "who")).toBe("from nobody named");
    const events = await owner.events(solo.id);
    // Since threads every first message in a workspace carries Catervas's note about the thread, but no person's line.
    expect(userText(events, session.id).map((text) => withoutWorkspaceNote(text).body)).toEqual(["who"]);
    expect(events.some((each) => each.event.type === "message.author")).toBe(false);
  });
});

describe("an approval's answer", () => {
  it("keeps the name of whoever gave it", async () => {
    const session = await owner.newSession(builder.id);
    await owner.prompt(builder.id, session.id, "tool");
    const waiting = await owner.waitForAgent(builder.id, (view) => view.pendingPermissions.length > 0);
    const request = waiting.pendingPermissions[0]!;
    await omar.call("POST", `/api/agents/${builder.id}/permissions/${request.id}`, { optionId: "allow" });
    const events = await owner.waitForEvents(builder.id, (all) => all.some((each) => each.sessionId === session.id && each.event.type === "turn.end"));
    expect(events.find((each) => each.event.type === "permission.answered")?.event).toEqual({
      type: "permission.answered",
      id: request.id,
      personId: "omar",
      name: "Omar Haddad",
      choice: "allow",
    });
    const permission = buildTranscript(events, session.id).items.find((item) => item.kind === "permission");
    expect(permission).toMatchObject({ choice: "allow", answeredBy: { personId: "omar", name: "Omar Haddad" } });
  });
});

describe("a change to a connection", () => {
  it("keeps who made it, newest first", async () => {
    const shelf = await owner.call<{ id: string }>("POST", "/api/connectors", {
      kind: "stdio",
      name: "notes",
      command: "notes-mcp",
    });
    await owner.call("POST", `/api/groups/${shared.id}/connectors`, { connectorId: shelf.id });
    await owner.call("DELETE", `/api/groups/${shared.id}/connectors/notes`);
    const changes = await omar.call<{ connector: string; change: string; personId: string; name: string }[]>("GET", `/api/groups/${shared.id}/connection-changes`);
    expect(changes.map((each) => [each.connector, each.change, each.name])).toEqual([
      ["notes", "removed", "Owner"],
      ["notes", "added", "Owner"],
    ]);
    // A change that was refused is not kept.
    await omar.call("POST", `/api/groups/${shared.id}/connectors`, { connectorId: shelf.id }).catch(() => undefined);
    expect(await owner.call<unknown[]>("GET", `/api/groups/${shared.id}/connection-changes`)).toHaveLength(2);
    expect(await owner.call("GET", `/api/agents/${builder.id}/connection-changes`)).toEqual([]);
  });
});

describe("the briefing on a workspace's people", () => {
  it("comes in the first message of each conversation, as the people are at that moment", async () => {
    const first = await omar.newSession(builder.id);
    expect(await omar.ask(builder.id, first.id, "people")).toBe('(The people of the workspace "Launch team", as it is now: Owner (Owner), Omar Haddad (Member).');
    // Someone who joins later is named in the next conversation.
    await owner.call("POST", `/api/groups/${shared.id}/invitations`, { email: "lina@example.com" });
    await daemon.manager.people.arrive({ id: "lina", email: "lina@example.com", name: "Lina" });
    const second = await owner.newSession(builder.id);
    expect(await owner.ask(builder.id, second.id, "people")).toBe('(The people of the workspace "Launch team", as it is now: Owner (Owner), Omar Haddad (Member), Lina (Member).');
    await owner.call("DELETE", `/api/groups/${shared.id}/members/lina`);
  });
});

describe("a page a person saves", () => {
  it("keeps their name on the page and on the version, and each person's sitting is a version of its own", async () => {
    const page = await owner.call<{ id: string; revision: number }>("POST", `/api/groups/${shared.id}/items`, { kind: "page", name: "Launch plan" });
    const save = (client: Client, revision: number, markdown: string) =>
      client.call<{ revision: number; updatedBy: string | null; updatedByPerson: { id: string; name: string } | null }>("PUT", `/api/items/${page.id}/content`, {
        content: { markdown, blocks: null },
        revision,
      });
    const byOmar = await save(omar, page.revision, "Omar's first line.");
    expect(byOmar).toMatchObject({ updatedBy: null, updatedByPerson: { id: "omar", name: "Omar Haddad" } });
    const again = await save(omar, byOmar.revision, "Omar's second line.");
    const byOwner = await save(owner, again.revision, "The owner's line.");
    expect(byOwner.updatedByPerson).toEqual({ id: "owner", name: "Owner" });
    const versions = await omar.call<{ number: number; madeBy: string | null; madeByPerson?: { id: string } }[]>("GET", `/api/items/${page.id}/versions`);
    // Omar's two saves are one sitting; the owner's save right after is a version of its own.
    expect(versions.map((each) => each.madeByPerson?.id ?? each.madeBy)).toEqual(["owner", "omar", "owner"]);
    // An agent's change names the agent, and the page no longer names a person as its last saver.
    daemon.manager.items.writePage(shared.id, page.id, "The agent's line.", "Builder");
    const read = await owner.call<{ updatedBy: string | null; updatedByPerson: unknown }>("GET", `/api/items/${page.id}`);
    expect(read).toMatchObject({ updatedBy: "Builder", updatedByPerson: null });
  });
});
