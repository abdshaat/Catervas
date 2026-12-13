import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WORKSPACE_CONNECTOR, type AgentView, type GroupView, type KanbanBoard, type KanbanCardDetail, type MailboxView, type StoredEvent } from "../src/index.js";
import { StandInPeople } from "../src/sockets.js";
import { FakeMicrosoft } from "./fakes.js";
import { Client, boot, tempHome } from "./helpers.js";

/*
 * The workspace's Outlook mailbox (owner, 26 November 2026): an Owner signs the workspace in to Outlook, and the
 * workspace's agents read it, write drafts and ask to send, within what the Owner allows. An agent's request to send
 * waits for the person's yes on Waiting on you. Since 13 December 2026 the Email tab is gone: the sign-in and what
 * agents may do are set in the Email section of Settings, and a person reads and writes no mail in Catervas.
 */

let home: string;
let client: Client;
let microsoft: FakeMicrosoft;
let group: GroupView;
let ada: AgentView;
let bo: AgentView;

const bootOptions = () => ({
  microsoft: { ...microsoft.endpoints, serviceOrigin: microsoft.origin, app: { clientId: microsoft.clientId } },
  sockets: { identity: new StandInPeople({ mia: { email: "mia@example.com", name: "Mia" } }) },
});

const mailbox = (groupId: string) => client.call<MailboxView>("GET", `/api/groups/${groupId}/email`);
const board = (groupId: string) => client.call<KanbanBoard>("GET", `/api/groups/${groupId}/kanban`);
const asks = async (groupId: string) => (await board(groupId)).cards.filter((card) => card.ask?.kind === "yes-no" && !card.ask.answer);
const answer = (groupId: string, cardId: string, choice: "Yes" | "No") =>
  client.call<KanbanCardDetail & { outcome?: { done: boolean; words: string } }>("POST", `/api/groups/${groupId}/kanban/cards/${cardId}/answer`, { choices: [choice] });

async function signIn(groupId: string, as: string): Promise<void> {
  const { url } = await client.call<{ url: string }>("POST", `/api/groups/${groupId}/email/sign-in`);
  const approve = await fetch(`${url}&login=${as}`, { redirect: "manual" });
  const location = approve.headers.get("location");
  if (!location) throw new Error(`Microsoft's stand-in refused: ${await approve.text()}`);
  expect(await (await fetch(location)).text()).toContain("Connected");
}

async function tool(agent: AgentView, name: string, args: Record<string, unknown> = {}, conversation?: string) {
  const servers = (await client.connectors(agent.id)) as Array<{ name: string; url: string; headers: { name: string; value: string }[] }>;
  const server = servers.find((each) => each.name === WORKSPACE_CONNECTOR)!;
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: server.headers.find((each) => each.name === "Authorization")!.value,
      ...(conversation && { "x-catervas-conversation": conversation }),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = (await response.json()) as any;
  const text = body.result.content[0].text as string;
  return body.result.isError ? { error: text } : JSON.parse(text);
}

function received(events: StoredEvent[]): string[] {
  const out: string[] = [];
  let open = false;
  for (const { event } of events) {
    if (event.type === "message.delta" && event.role === "user") {
      if (open) out[out.length - 1] += event.text;
      else out.push(event.text);
      open = true;
    } else open = false;
  }
  return out;
}

beforeAll(async () => {
  microsoft = new FakeMicrosoft();
  await microsoft.start();
  home = tempHome();
  client = await boot(home, undefined, bootOptions());
  group = await client.call<GroupView>("POST", "/api/groups", { name: "mail" });
  // A workspace holds one agent that chats (owner, 26 November 2026): Bo only runs jobs, so it is made first.
  bo = await client.jobsAgent({ name: "Bo", groupId: group.id });
  ada = await client.createAgent({ name: "Ada", groupId: group.id });
  microsoft.profiles.set("olga", { displayName: "Olga", mail: "olga@contoso.com", userPrincipalName: "olga@contoso.com" });
  microsoft.setMailbox("olga", {
    folders: ["Invoices"],
    messages: [
      { id: "m-maria", folder: "inbox", subject: "Can we move Thursday's call?", from: { name: "Maria Lopez", email: "maria@example.com" }, to: [{ name: "Olga", email: "olga@contoso.com" }], text: "Could we do Friday at 11 instead?" },
      { id: "m-invoice", folder: "inbox", subject: "Invoice 2041", from: { name: "Northwind", email: "billing@northwind.example" }, to: [{ name: "Olga", email: "olga@contoso.com" }], text: "Amount due is $1,240.", html: "<p>Amount due is <b>$1,240</b>.</p>", attachments: [{ name: "invoice-2041.pdf", size: 120_000 }] },
      { id: "m-old", folder: "inbox", subject: "Welcome", from: { name: "Microsoft", email: "no-reply@microsoft.com" }, to: [], text: "Welcome to Outlook.", isRead: true },
      { id: "m-private", folder: "Invoices", subject: "Private invoice", from: { name: "Bank", email: "bank@example.com" }, to: [], text: "Statement." },
    ],
  });
});

afterAll(async () => {
  await client.destroyAll();
  await client.daemon.close();
  await microsoft.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("the workspace's mailbox", () => {
  it("is offered but not connected at first, and the agents' tools say so", async () => {
    const view = await mailbox(group.id);
    expect(view).toMatchObject({ offered: true, signedIn: false, folders: [] });
    expect((await tool(ada, "list_emails")).error).toMatch(/no mailbox connected/);
  });

  it("signs in once for the whole workspace, asking Microsoft to read, write drafts and send", async () => {
    await signIn(group.id, "olga");
    const scope = microsoft.lastAsked?.get("scope") ?? "";
    expect(scope).toContain("https://graph.microsoft.com/Mail.ReadWrite");
    expect(scope).toContain("https://graph.microsoft.com/Mail.Send");
    const view = await mailbox(group.id);
    expect(view).toMatchObject({ signedIn: true, canSend: true, account: { name: "Olga", email: "olga@contoso.com" }, settings: { level: "draft", folders: "main", off: [] } });
    expect(view.folders.map((each) => each.name)).toEqual(["Inbox", "Drafts", "Sent Items", "Archive", "Deleted Items", "Junk Email", "Invoices"]);
    expect(view.folders.find((each) => each.wellKnown === "inbox")).toMatchObject({ unread: 2, total: 3 });
  });

  it("offers no route for a person to read, write, archive or mark mail any more", async () => {
    // The Email tab left on 13 December 2026, with the routes only it used.
    const gone: [string, string, unknown?][] = [
      ["GET", `/api/groups/${group.id}/email/messages?box=inbox`],
      ["POST", `/api/groups/${group.id}/email/message`, { id: "m-maria" }],
      ["POST", `/api/groups/${group.id}/email/compose`, { to: ["x@example.com"], body: "x", send: true }],
      ["PATCH", `/api/groups/${group.id}/email/drafts`, { id: "m-maria" }],
      ["POST", `/api/groups/${group.id}/email/drafts/send`, { id: "m-maria" }],
      ["POST", `/api/groups/${group.id}/email/drafts/delete`, { id: "m-maria" }],
      ["POST", `/api/groups/${group.id}/email/archive`, { id: "m-maria" }],
      ["POST", `/api/groups/${group.id}/email/mark`, { id: "m-maria", read: true }],
    ];
    for (const [method, path, body] of gone) await expect(client.call(method, path, body)).rejects.toMatchObject({ status: 404 });
    expect(microsoft.sent).toEqual([]);
  });

  it("keeps the folders' counts a short while, and reads them from Microsoft again when the person checks for new email", async () => {
    const inbox = async (fresh: boolean) =>
      (await client.call<MailboxView>("GET", `/api/groups/${group.id}/email${fresh ? "?fresh=1" : ""}`)).folders.find((each) => each.wellKnown === "inbox")!;
    const before = (await inbox(false)).unread;
    const messages = microsoft.mailboxes.get("olga")!.messages;
    messages.push({ ...messages[0]!, id: "m-new", subject: "Just came in", isRead: false });
    try {
      expect((await inbox(false)).unread).toBe(before);
      expect((await inbox(true)).unread).toBe(before + 1);
    } finally {
      messages.splice(messages.findIndex((each) => each.id === "m-new"), 1);
      await inbox(true);
    }
  });

  it("lets agents read only the main folders, as plain text, and notes who read what", async () => {
    const folders = await tool(ada, "list_email_folders");
    expect(folders.folders.map((each: { name: string }) => each.name)).toEqual(["Inbox", "Drafts", "Sent Items", "Archive"]);
    const listed = await tool(ada, "list_emails", { unread: true });
    expect(listed.emails.map((each: { id: string }) => each.id)).toEqual(["m-maria", "m-invoice"]);
    const read = await tool(ada, "read_email", { email: "m-invoice" });
    expect(read).toMatchObject({ subject: "Invoice 2041", text: "Amount due is $1,240.", attachments: [{ name: "invoice-2041.pdf", size: 120_000 }] });
    expect((await tool(ada, "read_email", { email: "m-private" })).error).toMatch(/folder an Owner has not let agents read/);
    expect((await tool(ada, "list_emails", { folder: "Invoices" })).error).toMatch(/no folder named "Invoices"/);
  });

  it("lets agents read every folder once an Owner allows it", async () => {
    await client.call("PUT", `/api/groups/${group.id}/email/settings`, { folders: "all" });
    expect((await tool(ada, "read_email", { email: "m-private" })).subject).toBe("Private invoice");
    await client.call("PUT", `/api/groups/${group.id}/email/settings`, { folders: "main" });
  });

  it("has an agent's reply wait as a real draft under the email it answers, and sends nothing", async () => {
    const reply = await tool(ada, "reply_to_email", { email: "m-maria", body: "Friday at 11 is perfect." });
    expect(reply.message).toMatch(/Nothing was sent/);
    const draft = microsoft.mailMessage("olga", reply.draft)!;
    expect(draft).toMatchObject({ isDraft: true, subject: "RE: Can we move Thursday's call?", to: [expect.objectContaining({ email: "maria@example.com" })] });
    expect(microsoft.sent).toEqual([]);
    expect(`${draft.text} ${draft.html ?? ""}`).toContain("Friday at 11 is perfect.");
    expect((await mailbox(group.id)).counts).toMatchObject({ agentDrafts: 1, waiting: 0 });
  });

  it("asks the person before an agent's email goes out, and sends it on their yes", async () => {
    const written = await tool(ada, "write_email", { to: ["kim@example.com"], subject: "Hello Kim", body: "Shall we meet?" });
    const asked = await tool(ada, "send_email", { draft: written.draft });
    expect(asked).toMatchObject({ sent: false, waiting: true });
    expect(asked.question).toBe('Ada wants to send "Hello Kim" to kim@example.com. Allow?');
    expect(microsoft.sent).toEqual([]);
    // Asking again is refused while the question waits.
    expect((await tool(ada, "send_email", { draft: written.draft })).error).toMatch(/already waits/);
    expect((await mailbox(group.id)).counts.waiting).toBe(1);
    const card = (await asks(group.id)).find((each) => each.id === asked.card)!;
    expect(card.description ?? card.ask?.details ?? "").toContain("Shall we meet?");
    const answered = await answer(group.id, asked.card, "Yes");
    expect(answered.outcome).toEqual({ done: true, words: "You allowed it, and Outlook sent the email." });
    expect(microsoft.sent.map((each) => each.subject)).toEqual(["Hello Kim"]);
    const events = await client.waitForEvents(ada.id, (all) => received(all).some((text) => text.includes("Outlook sent the email")), 10_000);
    expect(received(events).some((text) => text.includes("Outlook sent the email"))).toBe(true);
    expect((await mailbox(group.id)).counts.waiting).toBe(0);
  });

  it("shows the question in the chat the agent asked from too, answerable there", async () => {
    const session = await client.newSession(ada.id);
    const written = await tool(ada, "write_email", { to: ["max@example.com"], subject: "From the chat", body: "Hi Max." }, session.id);
    const asked = await tool(ada, "send_email", { draft: written.draft }, session.id);
    expect(asked.message).toMatch(/on Waiting on you and in this chat/);
    const marks = (await client.events(ada.id)).filter((stored) => stored.event.type === "card.asked");
    expect(marks.map((stored) => ({ sessionId: stored.sessionId, event: stored.event }))).toContainEqual({
      sessionId: session.id,
      event: { type: "card.asked", groupId: group.id, cardId: asked.card },
    });
    expect((await answer(group.id, asked.card, "Yes")).outcome?.done).toBe(true);
    expect(microsoft.sent.map((each) => each.subject)).toContain("From the chat");
  });

  it("leaves the draft in Drafts when the person answers no", async () => {
    const written = await tool(ada, "write_email", { to: ["lee@example.com"], subject: "No thanks", body: "Not this time." });
    const asked = await tool(ada, "send_email", { draft: written.draft });
    const answered = await answer(group.id, asked.card, "No");
    expect(answered.outcome?.done).toBe(false);
    expect(microsoft.mailMessage("olga", written.draft)?.isDraft).toBe(true);
    expect(microsoft.sent.map((each) => each.subject)).not.toContain("No thanks");
  });

  it("sends at once where an Owner lets agents send on their own", async () => {
    await client.call("PUT", `/api/groups/${group.id}/email/settings`, { level: "send" });
    const written = await tool(ada, "write_email", { to: ["sam@example.com"], subject: "Straight out", body: "Hi Sam." });
    expect(await tool(ada, "send_email", { draft: written.draft })).toMatchObject({ sent: true });
    expect(microsoft.sent.map((each) => each.subject)).toContain("Straight out");
    await client.call("PUT", `/api/groups/${group.id}/email/settings`, { level: "draft" });
  });

  it("keeps out an agent an Owner switched off, and stops writing where agents may only read", async () => {
    await client.call("PUT", `/api/groups/${group.id}/email/settings`, { off: [bo.id] });
    expect((await tool(bo, "list_emails")).error).toMatch(/has not let you use/);
    expect((await tool(ada, "list_emails")).emails.length).toBeGreaterThan(0);
    await client.call("PUT", `/api/groups/${group.id}/email/settings`, { off: [], level: "read" });
    expect((await tool(bo, "write_email", { to: ["x@example.com"], subject: "x", body: "x" })).error).toMatch(/only read/);
    await client.call("PUT", `/api/groups/${group.id}/email/settings`, { level: "draft" });
  });

  it("lets an agent change and delete only drafts agents wrote", async () => {
    expect((await tool(ada, "delete_email_draft", { draft: "m-maria" })).error).toMatch(/only change, delete or send drafts/);
    const written = await tool(bo, "write_email", { to: ["pat@example.com"], subject: "First", body: "One." });
    expect((await tool(bo, "change_email_draft", { draft: written.draft, subject: "Second" })).subject).toBe("Second");
    expect(await tool(bo, "delete_email_draft", { draft: written.draft })).toMatchObject({ deleted: true });
    expect(microsoft.mailMessage("olga", written.draft)?.folder).toBe("folder-deleteditems");
  });

  // The workspace owns the mailbox, and a person cannot connect a private one (owner, 5 December 2026).
  it("belongs to the workspace: a Member sees only whether one is connected, and cannot connect, change or disconnect it", async () => {
    await client.call("POST", `/api/groups/${group.id}/invitations`, { email: "mia@example.com", role: "member" });
    const mia = client.as("mia");
    expect((await mia.call<MailboxView>("GET", `/api/groups/${group.id}/email`)).signedIn).toBe(true);
    await expect(mia.call("POST", `/api/groups/${group.id}/email/sign-in`)).rejects.toThrow(/Only an Owner/);
    await expect(mia.call("DELETE", `/api/groups/${group.id}/email/sign-in`)).rejects.toThrow(/Only an Owner/);
    await expect(mia.call("PUT", `/api/groups/${group.id}/email/settings`, { level: "send" })).rejects.toThrow(/Only an Owner/);
    // The mailbox is still the Owner's connection, untouched.
    expect((await client.call<MailboxView>("GET", `/api/groups/${group.id}/email`)).signedIn).toBe(true);
  });

  it("forgets the sign-in and what agents did when an Owner disconnects", async () => {
    const view = await client.call<MailboxView>("DELETE", `/api/groups/${group.id}/email/sign-in`);
    expect(view.signedIn).toBe(false);
    expect((await tool(ada, "list_emails")).error).toMatch(/no mailbox connected/);
  });

  it("never asks the person to sign in again while Microsoft still accepts the sign-in: not on each visit, not when its short key runs out, not after a restart", async () => {
    // Signed out by the test before, the Owner signs in once more.
    await signIn(group.id, "olga");
    const asked = microsoft.lastAsked;
    const agentReads = async () => ((await tool(ada, "list_emails")).emails as unknown[]).length;
    // Opening Settings again and again, and the agent's reads, use the sign-in it has.
    for (let visit = 0; visit < 5; visit++) {
      const view = await mailbox(group.id);
      expect(view).toMatchObject({ signedIn: true, ended: false, note: null });
      expect(await agentReads()).toBeGreaterThan(0);
    }
    // Microsoft's short-lived key runs out, as it does after about an hour: Catervas renews it by itself.
    const renewals = microsoft.renewals;
    microsoft.expireAccess();
    expect((await client.call<MailboxView>("GET", `/api/groups/${group.id}/email?fresh=1`))).toMatchObject({ signedIn: true, ended: false, note: null });
    expect(await agentReads()).toBeGreaterThan(0);
    expect(microsoft.renewals).toBe(renewals + 1);
    // Catervas restarts, as when the computer starts again: the sign-in is still there.
    await client.daemon.close();
    client = await boot(home, undefined, bootOptions());
    expect(await mailbox(group.id)).toMatchObject({ signedIn: true, ended: false, note: null, account: { email: "olga@contoso.com" } });
    expect((await mailbox(group.id)).folders.length).toBeGreaterThan(0);
    // Not once was the person sent to Microsoft's page to sign in again.
    expect(microsoft.lastAsked).toBe(asked);
  });
});
