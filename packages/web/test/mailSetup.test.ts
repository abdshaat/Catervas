import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { ChatMail, mailAgents, loadMailAccounts } from "../src/PersonalMail";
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
it("keeps mail review separate from the message box buttons", () => {
  expect(renderToStaticMarkup(createElement(ChatMail, { agent: agents[1]!, thread: "t", busy: false }))).toBe("");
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
