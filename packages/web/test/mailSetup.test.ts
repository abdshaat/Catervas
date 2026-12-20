import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import type { AgentView, GroupView } from "@catervas/daemon";
import { ChatMail, mailAgents } from "../src/PersonalMail";
import { hostOffers } from "../src/hostOffers";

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
