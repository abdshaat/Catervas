import { describe, expect, it } from "vitest";
import type { Store } from "../src/store.js";
import { inside, live, longPage, opened, openedSample, SAMPLES, versionRowsRead, workspace } from "./page-histories.js";

/*
 * After a page is removed for good, the stored content that nothing uses any more goes. Content that a version of
 * another page still uses must never go. The content that is in use is held against the plain way, which builds the
 * list of each version again.
 */

/** The content that the pages of a workspace use, with each version's list built again from the whole list before it. */
function usedPlainly(store: Store, group: string): Set<string> {
  const { db } = inside(store);
  const used = new Set((db.prepare(`SELECT b.hash FROM page_blocks b JOIN workspace_items i ON i.id = b.page_id WHERE i.group_id = ?`).all(group) as { hash: string }[]).map((row) => row.hash));
  for (const { id, number } of db.prepare(`SELECT v.page_id AS id, v.number FROM page_versions v JOIN workspace_items i ON i.id = v.page_id WHERE i.group_id = ?`).all(group) as { id: string; number: number }[]) {
    for (const entry of inside(store).listOf(id, number) ?? []) used.add(entry.slice(entry.indexOf(":") + 1));
  }
  return used;
}

const storedIn = (store: Store, group: string) => (inside(store).db.prepare(`SELECT hash FROM page_objects WHERE group_id = ?`).all(group) as { hash: string }[]).map((row) => row.hash).sort();

/** Runs `work`, which removes unused content, and checks that exactly the content goes that the plain way finds unused. */
function removesOnlyUnused(store: Store, group: string, work: () => void): void {
  const before = storedIn(store, group);
  work();
  const used = usedPlainly(store, group);
  expect(storedIn(store, group)).toEqual(before.filter((hash) => used.has(hash)));
}

describe("the removal of stored content", () => {
  it.each([1, 2, 3, 4])("takes only what no page and no version uses (made-up history %i)", (seed) => {
    const { store, items } = opened();
    const groups = [workspace(store, "grp_one"), workspace(store, "grp_two")];
    let removals = 0;
    live(store, items, groups, seed, 500, (group, remove) => {
      removals += 1;
      removesOnlyUnused(store, group, remove);
    });
    expect(removals).toBeGreaterThan(0);
    for (const group of groups) removesOnlyUnused(store, group, () => store.pages.sweep(group));
  });

  it.each(SAMPLES)("takes only what no page and no version uses (data of the release %s)", (sample) => {
    const { store } = openedSample(sample);
    for (const { spec } of store.listGroups()) removesOnlyUnused(store, spec.id, () => store.pages.sweep(spec.id));
  });

  it("reads each version once", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    longPage(store, items, group, "Long", 120);
    const gone = items.createPage(group, "Gone", "alice", "Only here.");
    items.remove(gone.id);
    expect(await versionRowsRead(store, () => items.removeForGood(gone.id))).toBeLessThanOrEqual(2 * 120);
  });

  it.each([
    ["cannot be unpacked", Buffer.from("not packed")],
    ["is empty", Buffer.alloc(0)],
  ])("takes nothing when a version %s, as what it uses is not known", (_what, list) => {
    const { store, items } = opened();
    const group = workspace(store);
    const bad = longPage(store, items, group, "Bad", 60);
    const gone = items.createPage(group, "Gone", "alice", "Only here.");
    items.remove(gone.id);
    inside(store).db.prepare(`UPDATE page_versions SET list = ? WHERE page_id = ? AND number = 5`).run(list, bad);
    const before = storedIn(store, group);
    expect(() => items.removeForGood(gone.id)).toThrow();
    expect(storedIn(store, group)).toEqual(before);
  });
});
