import type { GroupView, WorkspaceItemSummary } from "@catervas/daemon";
import { EVERYTHING_OFFERED } from "@catervas/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addressOf, placeAt } from "../src/address";
import { buildTranscript } from "../src/chatLogic";
import { ChangedItemCard } from "../src/ChangedItemCard";
import { newThingTitle } from "../src/commandActions";
import { asksForName, workspaceLoss } from "../src/deleteWords";
import { DeletedList } from "../src/DeletedPages";
import { itemHits, matchesQuery } from "../src/itemSearch";
import { PagesDashboard } from "../src/PagesDashboard";
import { artifactsDashboard } from "../src/pagesDashboardLogic";
import { cannotMoveInto } from "../src/pageTree";
import { placeToOpen } from "../src/place";
import { WorkspaceItemView } from "../src/WorkspaceItem";
import { store } from "../src/store";
import { artifactsOf } from "../src/workspaceItems";

const groupId = "grp_a";
const plan: WorkspaceItemSummary = { id: "page_a", name: "Plan", kind: "page", createdAt: 1, updatedAt: 1, updatedBy: null };
const sheet: WorkspaceItemSummary = { ...plan, id: "sheet_a", name: "Budget", kind: "sheet", parentId: plan.id, path: "Plan/Budget", updatedAt: 3 };
const group = { id: groupId, name: "Studio", items: [plan, sheet], skills: [], github: null } as unknown as GroupView;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("sheets in the Artifacts place", () => {
  it("offers a direct return and restores only the originating list", () => {
    const header = renderToStaticMarkup(createElement(WorkspaceItemView, { groupId, item: sheet }));
    expect(header).toContain('aria-label="Back to Artifacts"');
    store.showItem(groupId, sheet.id);
    store.sheetReturn = { groupId, itemId: sheet.id, kind: "sheet", query: "Bud", top: 480 };
    store.showArtifacts(groupId);
    const list = renderToStaticMarkup(createElement(PagesDashboard, { group, items: artifactsOf(group) }));
    expect(list).toContain('value="Bud"');
    expect(store.sheetReturn?.top).toBe(480);
    store.showArtifacts("grp_other");
    expect(store.sheetReturn).toBeUndefined();
    store.showArtifacts(groupId);
  });

  it("includes sheets in counts, pins, recent changes, paths, moves and search", () => {
    const items = artifactsOf(group);
    const options = { pins: [{ kind: "item" as const, id: sheet.id }], kind: "sheet" as const, query: "", agentNames: new Map(), myPersonId: null };
    const view = artifactsDashboard(items, options);
    expect(view.counts).toEqual({ all: 2, page: 1, sheet: 1, design_system: 0 });
    for (const list of [view.all, view.recent, view.pinned]) expect(list.map((entry) => entry.page)).toEqual([sheet]);
    expect(artifactsDashboard(items, { ...options, query: "plan / budget" }).counts.sheet).toBe(1);
    expect(cannotMoveInto(items, plan.id).has(sheet.id)).toBe(true);
    expect(itemHits(group.name, items).filter((hit) => matchesQuery(hit, "sheet plan"))).toMatchObject([
      { itemId: sheet.id, section: "Artifacts", where: "Studio › Plan · Sheet" },
    ]);
    expect(newThingTitle("New sheet: Budget")).toBe("Budget");
  });

  it("draws the Sheets filter, recent card and row in the same place as other artifacts", () => {
    const html = renderToStaticMarkup(createElement(PagesDashboard, { group, items: artifactsOf(group) }));
    expect(html).toContain("Sheets");
    expect(html).toContain("Sheet · You");
    expect(html.match(/More for Budget/g)).toHaveLength(2);
    // Symbols are plain lines since 20 December 2026, so the sheet mark has no green of its own.
    expect(html).not.toContain("kind-sheet");
  });

  it("opens a sheet from its address only in the workspace that holds it", () => {
    const url = addressOf({ page: "item", groupId, itemId: sheet.id });
    expect(url).toBe("/workspaces/grp_a/items/sheet_a");
    const known = { agents: [], groups: [group], offers: EVERYTHING_OFFERED };
    expect(placeToOpen(placeAt(url), known)).toMatchObject({ page: "item", selectedItem: { groupId, itemId: sheet.id } });
    expect(placeToOpen(placeAt(url.replace(groupId, "grp_b")), known)).toBeNull();
  });

  it("shows the sheet in Deleted without a link to the page editor and warns before workspace deletion", () => {
    const deletedPages = [{ ...sheet, rootId: sheet.id, pagesInside: 0, deletedBy: null, deletedAt: 1, wasInside: plan, isNew: false, emoji: null }];
    const html = renderToStaticMarkup(createElement(DeletedList, { group: { ...group, items: [plan], deletedPages }, onBack: () => {} }));
    expect(html).toContain("Sheet · Was inside Plan");
    expect(html).toContain("Bring back");
    expect(html).not.toContain("Open it to read it");
    expect(asksForName({ ...group, items: [sheet] })).toBe(true);
    expect(workspaceLoss(group)).toContain("1 page and 1 sheet");
  });

  it("creates a sheet, opens it before the live update, and uses the shared rename, delete and restore actions", async () => {
    vi.useFakeTimers();
    const created = { id: "sheet_b", name: "Orders", revision: 1, version: 1, content: { rows: [], columns: [] } };
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json(created))
      .mockResolvedValueOnce(Response.json({ ...created, name: "Sales" }))
      .mockResolvedValueOnce(Response.json({ inside: 0 }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", request);
    store.snapshot().groups.push(group);
    expect(await store.createItem(groupId, "sheet", created.name)).toBe(true);
    expect(store.snapshot().selectedItem).toEqual({ groupId, itemId: created.id });
    const items = artifactsOf(store.snapshot().groups[0]!);
    expect(items.filter((item) => item.id === sheet.id)).toHaveLength(1);
    const entry = items.find((item) => item.id === created.id);
    expect(entry).toMatchObject({ kind: "sheet", name: "Orders", version: 1 });
    expect(entry).not.toHaveProperty("content");
    const event = { type: "item.shown", groupId, itemId: created.id, name: "Old", kind: "sheet" } as const;
    const transcript = buildTranscript([{ seq: 1, ts: 0, sessionId: "s", event }], "s");
    expect(transcript.items).toContainEqual(expect.objectContaining({ kind: "item", itemKind: "sheet", shown: true }));
    const card = renderToStaticMarkup(createElement(ChangedItemCard, { ...event, made: false, shown: true }));
    expect(card).toContain("Sheet from the agent: Orders");
    // A guide of the Context center shows no card in an older conversation, unless the person asked to see it.
    const guide = { ...sheet, id: "page_guide", kind: "page" as const, name: "Runbook", guide: true };
    store.snapshot().groups[0]!.items!.push(guide as never);
    const ofGuide = { groupId, itemId: guide.id, name: "Runbook", kind: "page" as const, made: false };
    expect(renderToStaticMarkup(createElement(ChangedItemCard, ofGuide))).toBe("");
    expect(renderToStaticMarkup(createElement(ChangedItemCard, { ...ofGuide, shown: true }))).toContain("Runbook");
    expect(card).toContain("Open");
    await store.renameItem(created.id, "Sales");
    expect(await store.deletePages([created.id], ["Sales"])).toBe(true);
    expect(await store.undeletePages([created.id])).toBe(true);
    expect(request.mock.calls.map(([url, init]) => [url, init.method, init.body])).toEqual([
      ["/api/groups/grp_a/sheets", "POST", JSON.stringify({ name: "Orders" })],
      ["/api/items/sheet_b", "PATCH", JSON.stringify({ name: "Sales" })],
      ["/api/items/sheet_b", "DELETE", undefined],
      ["/api/items/sheet_b/undelete", "POST", undefined],
    ]);
  });
});
