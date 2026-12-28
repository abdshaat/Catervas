import { describe, expect, it } from "vitest";
import type { SessionView, WorkspaceItemSummary } from "@catervas/daemon";
import { hasNewPin, hiddenCardsFrom, homeCardsFor } from "../src/HomeCards";
import { recentActivity } from "../src/overview";

describe("the cards on a workspace's Home", () => {
  it("shows every card, in the owner's order", () => {
    expect(homeCardsFor(true)).toEqual(["waiting", "brief", "recent", "pages", "jobs", "agents", "access", "pinned"]);
  });

  it("leaves out Artifacts and Pinned where the workspace's items cannot be read", () => {
    expect(homeCardsFor(false)).toEqual(["waiting", "brief", "recent", "jobs", "agents", "access"]);
  });

  it("keeps only Waiting on you and Recent on Home at first", () => {
    expect(hiddenCardsFrom(null)).toEqual(["brief", "pages", "jobs", "agents", "access", "pinned"]);
    expect(hiddenCardsFrom("not a list")).toEqual(["brief", "pages", "jobs", "agents", "access", "pinned"]);
  });

  it("preserves old choices without opting anyone into Brief", () => {
    expect(hiddenCardsFrom(null, "[]")).toEqual(["brief"]);
    expect(hiddenCardsFrom(null, '["waiting","gone","jobs"]')).toEqual(["brief", "waiting", "jobs"]);
    expect(hiddenCardsFrom("[]", '["jobs"]')).toEqual([]);
    expect(hiddenCardsFrom(null, "invalid")).toEqual(hiddenCardsFrom(null));
  });

  it("keeps what the person chose with Customise, and forgets cards that no longer exist", () => {
    expect(hiddenCardsFrom("[]")).toEqual([]);
    expect(hiddenCardsFrom('["jobs","gone"]')).toEqual(["jobs"]);
  });
});

describe("Home's Recent list", () => {
  const page = (id: string, updatedAt: number) => ({ id, kind: "page", name: id, createdAt: 0, updatedAt }) as unknown as WorkspaceItemSummary;
  const chat = (id: string, lastActiveAt: number) => ({ agent: { id: "ag_1", name: "Rae" }, session: { id, title: id, createdAt: 0, lastActiveAt } as unknown as SessionView });

  it("mixes pages and conversations, newest change first, and keeps the newest few", () => {
    const entries = recentActivity([page("plan", 30), page("old", 5)], [chat("menu", 40), chat("older", 10)], 3);
    expect(entries.map((entry) => (entry.kind === "item" ? entry.item.id : entry.session.id))).toEqual(["menu", "plan", "older"]);
    expect(entries[0]!.at).toBe(40);
  });

  it("is empty when nothing happened yet", () => {
    expect(recentActivity([], [], 5)).toEqual([]);
  });
});

describe("the Pinned card and a pin made by an agent", () => {
  it("goes back on Home for a pin newer than the newest one noted, and stays off otherwise", () => {
    expect(hasNewPin(50, null)).toBe(true);
    expect(hasNewPin(50, "40")).toBe(true);
    expect(hasNewPin(50, "50")).toBe(false);
    expect(hasNewPin(40, "50")).toBe(false);
    expect(hasNewPin(null, null)).toBe(false);
    expect(hasNewPin(50, "not a number")).toBe(true);
  });
});
