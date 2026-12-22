import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { MailCard, type MailReview } from "../src/MailApproval";
import { mailAgents, loadMailAccounts } from "../src/PersonalMail";
import { buildTranscript } from "../src/chat";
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
it("shows the whole email before it is sent, and leaves out empty copies", () => {
  const html = card({ action: "send", to: ["kim@example.org"], subject: "Hello", body: "First line\nSecond line", bcc: ["boss@example.org"] });
  const text = words(html);
  for (const part of ["Sam wants to send this email", "me@example.org", "kim@example.org", "Hello", "First line", "Second line", "Bcc", "boss@example.org"]) expect(text).toContain(part);
  expect(text).not.toMatch(/\bCc\b/);
  expect(text).not.toContain("None");
  expect([...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((each) => words(each[1]!))).toEqual(["Send", "Don't send"]);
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
