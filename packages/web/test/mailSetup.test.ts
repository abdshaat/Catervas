import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { MailCard, type MailReview } from "../src/MailApproval";
import { DraftsCard, MailboxCard, addressesIn, draftsDone, type MailDraft } from "../src/MailDrafts";
import { mailAgents, loadMailAccounts } from "../src/PersonalMail";
import { buildTranscript } from "../src/chatLogic";
import { hostOffers } from "../src/hostOffers";
import { store } from "../src/store";

const group = { id: "work", name: "Work" };
const agents = [
  { id: "other", group: { id: "home", name: "Home" } },
  { id: "first", group },
  { id: "job", group, jobsOnly: true },
  { id: "second", group },
  { id: "outside", group: null },
] as AgentView[];
const groups = [
  { ...group, members: ["first", "job", "second"] },
  { id: "home", name: "Home", members: ["other"] },
  { id: "empty", name: "Empty", members: [] },
] as GroupView[];

it("only offers chat agents from the active workspace for personal email", () => {
  const ids = (space: string) => mailAgents({ agents, groups, space }).map((agent) => agent.id);
  expect(ids("work")).toEqual(["first", "second"]);
  expect(ids("home")).toEqual(["other"]);
  expect(ids("empty")).toEqual([]);
  expect(ids("loose")).toEqual([]);
});
const card = (review: Partial<MailReview>) =>
  renderToStaticMarkup(
    createElement(MailCard, { agentName: "Sam", service: "outlook", review: { idOfReview: "r1", address: "me@example.org", action: "search", ...review } as MailReview, busy: false, error: "", answer: () => undefined }),
  );
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

it("asks about a search in one card of the chat, not in a window", () => {
  const html = card({ query: "invoice" });
  expect(html).not.toContain("dialog");
  expect(html).not.toContain("autofocus");
  expect(words(html)).toContain("Sam wants to search your Outlook email");
  expect(words(html)).toContain("invoice");
  expect(words(html)).toContain("me@example.org");
  expect([...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((each) => words(each[1]!))).toEqual(["Allow", "Allow reading in this chat", "Don't allow"]);
});
it("names an email to read by its subject and sender, never by its number", () => {
  const known = words(card({ action: "read", id: "AAMkAGI2=", about: { subject: "Invoice 42", from: "Kim" } }));
  expect(known).toContain("Sam wants to read an email in Outlook");
  expect(known).toContain("Invoice 42");
  expect(known).toContain("Kim");
  const unknown = words(card({ action: "read", id: "AAMkAGI2=" }));
  expect(known + unknown).not.toContain("AAMkAGI2=");
});
const draftsCard = (drafts: Array<Partial<MailDraft>>, more: { canSend?: boolean; address?: string } = {}) =>
  renderToStaticMarkup(
    createElement(DraftsCard, {
      agentName: "Sam",
      service: "outlook",
      batch: { id: "b", thread: "t", discarded: 0, drafts: drafts.map((each, n) => ({ id: `d${n}`, to: [`kim${n}@example.org`], subject: `Subject ${n}`, body: `Text ${n}`, state: "waiting", ...each }) as MailDraft) },
      address: "me@example.org",
      canSend: true,
      busy: false,
      error: "",
      acts: { send: () => undefined, discard: () => undefined, hold: () => undefined, edit: async () => true, allowSending: () => undefined, allowDrafts: () => undefined, save: () => undefined, keepInChat: () => undefined },
      ...more,
    }),
  );
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((each) => words(each[1]!));
it("shows one draft in full, with everything that goes out and no empty copies", () => {
  const html = draftsCard([{ bcc: ["boss@example.org"], body: "First line\nSecond line" }]);
  for (const part of ["1 email is in draft", "me@example.org", "kim0@example.org", "Subject 0", "First line", "Second line", "Bcc", "boss@example.org"]) expect(words(html)).toContain(part);
  expect(words(html)).not.toMatch(/\bCc\b/);
  expect(buttons(html)).toEqual(["Send", "Edit", "Discard"]);
  expect(html).not.toContain("dialog");
});
it("names every receiver of an email in its closed row, hidden copies too, because all can go out unopened", () => {
  const many = Array.from({ length: 12 }, (_, n) => `person${n}@example.org`);
  const html = draftsCard([{ to: many, bcc: ["hidden@example.net"] }, { cc: ["copy@example.net"] }, {}]);
  expect(html).not.toContain('aria-expanded="true"');
  const text = words(html);
  for (const address of many) expect(text).toContain(address);
  expect(text).toContain("Bcc: hidden@example.net");
  expect(text).toContain("Cc: copy@example.net");
  // Only the subject is cut to one line. A receiver is never cut away.
  for (const [, cut] of html.matchAll(/<span class="[^"]*truncate[^"]*">(.*?)<\/span>/g)) expect(cut).not.toMatch(/person|hidden|copy/);
});
it("lists many drafts in one card, with one button that sends them all", () => {
  const html = draftsCard([{}, {}, { state: "sent" }, { state: "failed", problem: "No." }, {}]);
  expect(words(html)).toContain("4 emails are in draft");
  // An email that was not sent needs a look first, so "all" leaves it out.
  expect(buttons(html).at(-1)).toBe("Send all 3");
  expect(words(html)).toContain("Sent");
  expect(words(html)).toContain("Not sent");
  expect(words(html)).not.toContain("Text 1");
});
it("says that a single email is on its way", () => {
  expect(words(draftsCard([{ state: "sending" }]))).toContain("Catervas sends 1 email…");
});
it("gives the provider's page as a link while it waits, for a browser that blocks new tabs", () => {
  expect(draftsCard([{}], { canSend: false, page: "https://login.example/x" })).toContain('href="https://login.example/x"');
  expect(draftsCard([{}], { canSend: false })).not.toContain("Open the page again");
});
it("reads addresses the way people write them", () => {
  expect(addressesIn("kim@example.org, Kim Lee <lee@example.org>; a@example.org b@example.org")).toEqual(["kim@example.org", "lee@example.org", "a@example.org", "b@example.org"]);
  expect(addressesIn(" , ")).toEqual([]);
});
it("asks for the address of an email that has none, and does not offer to send it", () => {
  const one = draftsCard([{ to: [] }]);
  expect(words(one)).toContain("No address yet");
  expect(buttons(one)).toEqual(["Add the address", "Discard"]);
  // "All" holds only the emails that can go out.
  const many = draftsCard([{}, { to: [] }, {}]);
  expect(words(many)).toContain("No address yet");
  expect(buttons(many).at(-1)).toBe("Send all 2");
});
it("offers the permission to send in the card itself", () => {
  const html = draftsCard([{}, {}], { canSend: false });
  expect(buttons(html).at(-1)).toBe("Allow sending…");
  expect(buttons(html).join(" ")).not.toContain("Send all");
});
it("asks one time for the Drafts folder, without a card for each email", () => {
  const html = (more: object = {}, draft: object = {}) =>
    renderToStaticMarkup(createElement(MailboxCard, { service: "outlook", batch: { id: "b", thread: "t", discarded: 0, mailbox: true, drafts: [0, 1, 2].map((n) => ({ id: `d${n}`, to: [`kim${n}@example.org`], subject: `Subject ${n}`, body: "Text", state: "waiting", ...draft }) as MailDraft) }, mayDraft: false, address: "me@example.org", busy: false, error: "", acts: { send: () => undefined, discard: () => undefined, hold: () => undefined, edit: async () => true, allowSending: () => undefined, allowDrafts: () => undefined, save: () => undefined, keepInChat: () => undefined }, ...more }));
  expect(words(html())).toContain("3 emails are ready for your Outlook drafts");
  expect(words(html())).not.toContain("Subject 0");
  expect(buttons(html())).toEqual(["Allow drafts…", "Show them here instead"]);
  const failed = html({ mayDraft: true }, { state: "failed", problem: "The mailbox did not answer." });
  expect(words(failed)).toContain("The mailbox did not answer.");
  expect(buttons(failed)).toEqual(["Try again", "Show them here instead"]);
});
it("says in one line what came of the drafts", () => {
  expect(draftsDone("mailbox 4/4", "Outlook")).toBe("4 drafts are in your Outlook. You can read and send them there.");
  // The emails went from the card to another place, so the card leaves nothing behind.
  expect(draftsDone("0/0", "Outlook")).toBe("");
  expect(draftsDone("1/1", "Outlook")).toBe("You sent 1 email from Outlook.");
  expect(draftsDone("3/4", "Outlook")).toBe("You sent 3 emails from Outlook. You discarded 1.");
  expect(draftsDone("0/2", "Gmail")).toBe("You discarded 2 drafts. Nothing was sent.");
});
it("keeps drafts that wait at the end of the chat", () => {
  const events = [
    { type: "permission.request", id: "catervas-drafts-b", tool: "send email from Outlook", options: [], review: "drafts" },
    { type: "message.delta", role: "assistant", text: "They are in draft." },
    { type: "turn.end", reason: "done" },
  ].map((event, index) => ({ seq: index + 1, sessionId: "s", ts: 1, event }));
  expect(buildTranscript(events as never, "s").items.map((item) => item.kind)).toEqual(["assistant", "permission"]);
});
it("says what came of the drafts where the card stood, and not where it first opened", () => {
  const events = [
    { type: "permission.request", id: "catervas-drafts-b", tool: "send emails from Outlook", options: [], review: "drafts" },
    { type: "message.delta", role: "assistant", text: "They are in draft." },
    { type: "turn.end", reason: "done" },
    { type: "permission.resolved", id: "catervas-drafts-b", choice: "1/1" },
    { type: "message.delta", role: "user", text: "Thank you" },
  ].map((event, index) => ({ seq: index + 1, sessionId: "s", ts: 1, event }));
  expect(buildTranscript(events as never, "s").items.map((item) => item.kind)).toEqual(["assistant", "permission", "user"]);
});
it("shows what Google asks in the same card, with one yes", () => {
  const html = card({ query: "invoice", google: "Allow this app to search?" });
  expect(words(html)).toContain("Allow this app to search?");
  expect([...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((each) => words(each[1]!))).toEqual(["Allow", "Don't allow"]);
});
it("says nothing in the chat about a question that Catervas answered itself", () => {
  const events = [
    { type: "permission.request", id: "perm_1", tool: "Use a Catervas tool", options: [{ id: "allow", label: "Allow", kind: "allow_once" }], auto: true },
    { type: "permission.resolved", id: "perm_1", choice: "allow" },
  ].map((event, index) => ({ seq: index + 1, sessionId: "s", ts: 1, event }));
  expect(buildTranscript(events as never, "s").items).toEqual([]);
});
it("keeps the email question in its place in the chat", () => {
  const events = [{ type: "permission.request", id: "catervas-ask-r1", tool: "search your Outlook email", options: [], review: "email" }].map((event, index) => ({ seq: index + 1, sessionId: "s", ts: 1, event }));
  expect(buildTranscript(events as never, "s").items).toMatchObject([{ kind: "permission", review: "email" }]);
});
it("does not assume that an older service supports personal email", () => {
  expect(hostOffers({ agents: true }).personalMail).toBe(false);
  expect(hostOffers(undefined).personalMail).toBe(false);
  expect(hostOffers(EVERYTHING_OFFERED).personalMail).toBe(true);
});

it("checks the agent directly after a missed startup check and restores chat review", async () => {
  const state = store.snapshot();
  const previous = state.offers;
  state.offers = hostOffers(undefined);
  const account = { send: false, waiting: false };
  const data = { gmail: account, outlook: account };
  const read = vi.fn(async () => Response.json(data));
  vi.stubGlobal("fetch", read);
  try {
    expect(await loadMailAccounts(agents[1]!)).toEqual(data);
    expect(read).toHaveBeenCalledWith("/api/agents/first/personal-mail", expect.objectContaining({ method: "GET" }));
    await loadMailAccounts(agents[1]!, "thread/1");
    expect(read).toHaveBeenLastCalledWith("/api/agents/first/personal-mail?thread=thread%2F1", expect.objectContaining({ method: "GET" }));
  } finally {
    store.snapshot().offers = previous;
    vi.unstubAllGlobals();
  }
});
