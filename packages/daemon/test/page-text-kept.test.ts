import fs from "node:fs";
import path from "node:path";
import type { GroupSpec } from "@catervas/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WorkspaceItems } from "../src/items.js";
import { addKnowledge } from "../src/knowledge-base.js";
import { Store } from "../src/store.js";
import { tempHome } from "./helpers.js";

/*
 * A search wrote the Markdown of every page that could hold its words again each time, which took 1.5 seconds in a
 * workspace with a few hundred pages and held up every other call meanwhile (25 December 2026). The Markdown is now
 * kept until the page's blocks change.
 */

const group = "grp_kept";
let home: string;
let store: Store;
let items: WorkspaceItems;

beforeAll(() => {
  home = tempHome();
  store = new Store(path.join(home, "catervas.db"));
  store.saveGroup({ id: group, ownerId: "owner", name: "Catervas website" } as GroupSpec);
  items = new WorkspaceItems(store);
});

afterAll(() => {
  store.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const make = (name: string, markdown: string, guide = false) => items.createPage(group, name, "agent", markdown, null, null, guide).id;
const names = (words: string) => items.searchPages(group, words).found.map((page) => page.name);

describe("the text of a page, kept in memory", () => {
  it("is written once for many searches, whatever their words", () => {
    make("Refunds", "The refund goes out in March.");
    make("Parking", "Leave the van behind the shop.");
    expect(names("refund van")).toEqual(["Refunds", "Parking"]);
    const blocks = vi.spyOn(store.pages, "blocks");
    try {
      expect(names("refund")).toEqual(["Refunds"]);
      expect(names("march")).toEqual(["Refunds"]);
      expect(names("shop")).toEqual(["Parking"]);
      expect(blocks).not.toHaveBeenCalled();
    } finally {
      blocks.mockRestore();
    }
  });

  it("is unpacked once for the pages that hold none of the words, too", () => {
    const id = make("Garden", "Water the plants on Monday.");
    expect(names("nothingholdsthis")).toEqual([]);
    const read = vi.spyOn(store.pages, "storedTextIn");
    try {
      expect(names("neitherthis")).toEqual([]);
      expect(names("norperhapsthis")).toEqual([]);
      expect(read).not.toHaveBeenCalled();
      // Only the page that changed is read again.
      items.editPage(group, id, "Monday", "Tuesday", "agent");
      expect(names("orthat")).toEqual([]);
      expect(read.mock.calls.every(([, pages]) => pages.length === 1 && pages[0] === id)).toBe(true);
    } finally {
      read.mockRestore();
    }
    expect(names("tuesday")).toEqual(["Garden"]);
    expect(names("monday")).toEqual([]);
  });

  it("is never kept for blocks it was not made of, when a page is saved in the middle of a search", () => {
    const id = make("Middle", "The earlytext is here.");
    const search = items.searchSteps(group, "wordofnopage");
    search.next();
    items.writePage(group, id, "The latetext is here.", "agent");
    while (!search.next().done);
    // The page goes back to the blocks that the search began with.
    items.writePage(group, id, "The earlytext is here.", "agent");
    expect(names("earlytext")).toEqual(["Middle"]);
    expect(names("latetext")).toEqual([]);
  });

  it("still finds everything when there is no place to keep more", () => {
    const before = store.pages.keptStoredText;
    store.pages.keptStoredText = 0;
    try {
      make("Roof", "The ladder is in the shed.");
      expect(names("nowhereatall")).toEqual([]);
      expect(names("ladder")).toEqual(["Roof"]);
    } finally {
      store.pages.keptStoredText = before;
    }
  });

  it("makes room for the workspace that is searched now, and keeps a part of one that is too large", () => {
    const before = store.pages.keptStoredText;
    const read = vi.spyOn(store.pages, "storedTextIn");
    const reads = (workspace: string) => {
      read.mockClear();
      items.searchPages(workspace, "wordofnopageatall");
      return read.mock.calls.length;
    };
    try {
      for (const each of ["grp_one", "grp_two"]) {
        store.saveGroup({ id: each, ownerId: "owner", name: each } as GroupSpec);
        for (let at = 0; at < 4; at++) items.createPage(each, `Page ${at}`, "agent", `Some words, page ${at}.`);
      }
      reads("grp_one");
      const [size] = [...store.pages.storedTextIn("grp_one", [items.summaries("grp_one")[0]!.id]).values()].map((text) => text.length);
      // Room for four such pages and a half, so not for both workspaces.
      store.pages.keptStoredText = size! * 4.5;
      expect([reads("grp_two"), reads("grp_two")]).toEqual([4, 0]);
      expect([reads("grp_one"), reads("grp_one")]).toEqual([4, 0]);
      // Room for two of the four: these two stay, and do not push each other out at each search.
      store.pages.keptStoredText = size! * 2.5;
      reads("grp_two");
      expect([reads("grp_two"), reads("grp_two")]).toEqual([2, 2]);
      // A new page that comes first in the list pushes none of them out either.
      items.createPage("grp_two", "A new page", "agent", "Some words, page 9.");
      expect([reads("grp_two"), reads("grp_two")]).toEqual([3, 3]);
    } finally {
      read.mockRestore();
      store.pages.keptStoredText = before;
    }
  });

  it("writes no errors when the workspace is deleted in the middle of a search", async () => {
    store.saveGroup({ id: "grp_gone", ownerId: "owner", name: "Gone" } as GroupSpec);
    for (let at = 0; at < 4; at++) items.createPage("grp_gone", `Page ${at}`, "agent", "Some words of a page that goes.");
    // The key of a page is remembered only once the work that wrote it ended.
    await null;
    items.searchPages("grp_gone", "wordofnopageatall");
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const search = items.searchSteps("grp_gone", "words");
      search.next();
      store.account.deleteGroup("grp_gone");
      let step = search.next();
      while (!step.done) step = search.next();
      expect(step.value.found.length).toBeLessThan(4);
      expect(said).not.toHaveBeenCalled();
    } finally {
      said.mockRestore();
    }
  });

  it("follows every change of the page: an edit and a page emptied", () => {
    const id = make("Prices", "The oldword price is 10.");
    expect(names("oldword")).toEqual(["Prices"]);
    items.editPage(group, id, "oldword", "newword", "agent");
    expect(names("oldword")).toEqual([]);
    expect(names("newword")).toEqual(["Prices"]);
    expect(items.readPage(group, id).markdown).toBe("The newword price is 10.");
    items.writePage(group, id, "", "agent");
    expect(names("newword")).toEqual([]);
    expect(items.readPage(group, id).markdown).toBe("");
  });

  it("follows a save that was undone, also when the page was read in between", () => {
    const id = make("Undone", "The firsttext stays.");
    expect(() =>
      store.inTransaction(() => {
        items.writePage(group, id, "The secondtext goes.", "agent");
        expect(items.readPage(group, id).markdown).toBe("The secondtext goes.");
        throw new Error("undo");
      }),
    ).toThrow("undo");
    expect(items.readPage(group, id).markdown).toBe("The firsttext stays.");
    expect(names("secondtext")).toEqual([]);
    expect(names("firsttext")).toEqual(["Undone"]);
  });

  it("finds a close line in another guide when a lesson is written", () => {
    make("Billing", "Use when: billing a client.\n\n- Invoices for the client go out on the first day of the month.", true);
    const other = make("Mail", "Use when: writing to a client.", true);
    const answer = addKnowledge(items, { groupId: group, agentName: "agent", inRun: false }, { lesson: "Invoices for the client go out on the last day of the month.", source: "work", page: other });
    expect(answer.similar).toMatchObject([{ page: "Billing" }]);
  });
});
