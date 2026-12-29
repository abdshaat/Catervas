import { describe, expect, it, vi } from "vitest";
import type { WorkspaceItems } from "../src/items.js";
import type { Store } from "../src/store.js";
import { buildExport, exportSourceOf, type ExportParts, type ExportSource } from "../src/workspace-export.js";
import { inside, live, longPage, opened, openedSample, SAMPLES, text, versionRowsRead, workspace } from "./page-histories.js";

/*
 * An export gives every version of every page as Markdown. It reads the versions of a page in one pass, and gives the
 * same as the plain way, which reads each version on its own (`readVersion`).
 */

const partsOf = (store: Store, items: WorkspaceItems) => ({ store, items, threads: () => [], jobBook: { summary: () => ({}) }, files: { list: () => [] }, design: (_group: string, id: string) => ({ id, name: id, sections: {}, entries: [] }) }) as unknown as ExportParts;
const exported = async (store: Store, items: WorkspaceItems, group: string, limit?: number): Promise<ExportSource> => exportSourceOf(partsOf(store, items), group, "Docs", limit);

/** Every version's Markdown as the page history shows it, each read on its own; "" for one that cannot be read. */
function readPlainly(items: WorkspaceItems, group: string, pageId: string): [number, string][] {
  return items.versions(pageId, group).map(({ number }) => {
    try {
      return [number, items.readVersion(pageId, number, group).content.markdown];
    } catch {
      return [number, ""];
    }
  });
}

/** Every version's Markdown as the one pass gives it, before an export looks at it. */
const readInOnePass = (items: WorkspaceItems, group: string, pageId: string): [number, string][] => [...items.history(pageId, group)].map(({ number, markdown }): [number, string] => [number, markdown ?? ""]).reverse();

describe("made-up histories", () => {
  it.each([1, 2, 3, 4])("give the same text as each version read on its own (history %i)", async (seed) => {
    const { store, items } = opened();
    const groups = [workspace(store, "grp_one"), workspace(store, "grp_two")];
    live(store, items, groups, seed, 500, (_group, remove) => remove());
    let versions = 0;
    for (const group of groups) {
      const pages = items.summaries(group);
      const { pages: out } = await exported(store, items, group);
      expect(out.map((page) => page.id)).toEqual(pages.map((page) => page.id));
      for (const page of out) {
        const plainly = readPlainly(items, group, page.id);
        expect(readInOnePass(items, group, page.id)).toEqual(plainly);
        expect(page.versions.map((version) => [version.number, version.markdown])).toEqual(plainly);
        versions += page.versions.length;
      }
    }
    expect(versions).toBeGreaterThan(80);
  });

  it.each(SAMPLES)("hold for the data of an earlier release (%s)", async (sample) => {
    const { store, items } = openedSample(sample);
    let versions = 0;
    for (const { spec } of store.listGroups()) {
      const { pages } = await exported(store, items, spec.id);
      for (const page of pages) {
        const plainly = readPlainly(items, spec.id, page.id);
        expect(readInOnePass(items, spec.id, page.id)).toEqual(plainly);
        expect(page.versions.map((version) => [version.number, version.markdown])).toEqual(plainly);
        versions += page.versions.length;
      }
    }
    expect(versions).toBeGreaterThan(0);
  });
});

describe("a long history", () => {
  it("is read once by an export", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    longPage(store, items, group, "Long", 120);
    // Once for who made each version and when, and once for its text.
    expect(await versionRowsRead(store, () => exported(store, items, group))).toBeLessThanOrEqual(3 * 120);
  });
});

describe("a damaged version", () => {
  /** Two pages, one with a change (version 5 of 60) that cannot be read. */
  const damaged = () => {
    const { store, items } = opened();
    const group = workspace(store);
    const bad = longPage(store, items, group, "Bad", 60);
    longPage(store, items, group, "Good", 3);
    inside(store).db.prepare(`UPDATE page_versions SET list = ? WHERE page_id = ? AND number = 5`).run(Buffer.from("not packed"), bad);
    return { store, items, group, bad };
  };

  it("is given without its text, and so are those that need it, until the next whole list", async () => {
    const { store, items, group, bad } = damaged();
    const page = (await exported(store, items, group)).pages.find((each) => each.id === bad)!;
    expect(page.versions.map((version) => [version.number, version.markdown])).toEqual(readPlainly(items, group, bad));
    expect(page.versions.filter((version) => version.markdown === "").map((version) => version.number)).toEqual(Array.from({ length: 46 }, (_, at) => 50 - at));
  });
});

describe("an export in doubt", () => {
  const plain = (items: WorkspaceItems, group: string, pages: ExportSource["pages"]) =>
    pages.map((page) => expect(page.versions.map((version) => [version.number, version.markdown])).toEqual(readPlainly(items, group, page.id)));

  it("reads each version of a page on its own when the newest is not the page as it is", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    longPage(store, items, group, "Long", 60);
    longPage(store, items, group, "Short", 3);
    const history = store.pages.history.bind(store.pages);
    // A pass that gets each text wrong.
    vi.spyOn(store.pages, "history").mockImplementation(function* (id) {
      for (const version of history(id)) yield { ...version, markdown: `${version.markdown} wrong` };
    });
    plain(items, group, (await exported(store, items, group)).pages);
  });

  it("reads a version on its own when the pass gives no text for it", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    longPage(store, items, group, "Long", 60);
    const history = store.pages.history.bind(store.pages);
    vi.spyOn(store.pages, "history").mockImplementation(function* (id) {
      for (const version of history(id)) yield version.number % 7 === 0 ? { ...version, markdown: null } : version;
    });
    plain(items, group, (await exported(store, items, group)).pages);
  });

  it("keeps what the pass gave when the page is removed for good meanwhile", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    const id = longPage(store, items, group, "Long", 5);
    const texts = readPlainly(items, group, id);
    // The page as it is and its newest version differ, as with a link to a page whose name changed since.
    vi.spyOn(items, "textOf").mockReturnValue("Another text.");
    const history = store.pages.history.bind(store.pages);
    vi.spyOn(store.pages, "history").mockImplementation(function* (page) {
      yield* history(page);
      items.remove(id);
      items.removeForGood(id);
    });
    const { pages } = await exported(store, items, group);
    expect(pages[0]!.versions.map((version) => [version.number, version.markdown])).toEqual(texts);
  });
});

/** How many turns other work gets while `work` runs. */
async function turnsDuring(work: () => Promise<unknown>): Promise<number> {
  let turns = 0;
  let done = false;
  const other = () => {
    turns += 1;
    if (!done) setImmediate(other);
  };
  setImmediate(other);
  await work();
  done = true;
  return turns;
}

describe("an export", () => {
  it("gives other work a turn between pages", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    for (let at = 0; at < 8; at++) items.createPage(group, `Page ${at}`, "alice", "Words.");
    const source = await exported(store, items, group);
    expect(await turnsDuring(() => exported(store, items, group))).toBeGreaterThanOrEqual(8);
    // Its files are written in the same way, and the history is one list whatever the number of pages.
    let built: Awaited<ReturnType<typeof buildExport>> | undefined;
    expect(await turnsDuring(async () => (built = await buildExport(source, new Date(0))))).toBeGreaterThanOrEqual(8);
    const historyOf = (files: Map<string, Uint8Array>) => Buffer.from(files.get("pages/history.json")!).toString("utf8");
    const listed = source.pages.map(({ id, path, versions }) => ({ id, path, versions }));
    expect(historyOf(built!.files)).toBe(`${JSON.stringify(listed, null, 2)}\n`);
    expect(historyOf((await buildExport({ ...source, pages: [] }, new Date(0))).files)).toBe("[]\n");
  });

  /** Makes every look at the clock a long time after the last, so that an export gives others a turn after each version. */
  const slowClock = () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  };

  it("holds each page as it was at one moment, when pages change and go while it runs", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    const [first, second, third] = ["A", "B", "C"].map((name) => longPage(store, items, group, name, 20));
    const texts = new Map([first!, second!].map((id) => [id, readPlainly(items, group, id)]));
    slowClock();
    const making = exported(store, items, group);
    // After a few turns the first page's versions are half made. It goes for good, the second changes and the third goes.
    for (let at = 0; at < 5; at++) await new Promise((resolve) => setImmediate(resolve));
    for (const id of [first!, third!]) {
      items.remove(id);
      items.removeForGood(id);
    }
    store.pages.save(second!, [{ type: "paragraph", content: [text("Changed meanwhile.")] }], "B", "bob", Date.now(), true);
    const { pages } = await making;
    expect(pages.map((page) => page.id)).toEqual([first, second]);
    const given = (id: string) => pages.find((page) => page.id === id)!.versions.map((version) => [version.number, version.markdown]);
    expect(given(first!)).toEqual(texts.get(first!));
    expect(given(second!)).toEqual([[21, "Changed meanwhile."], ...texts.get(second!)!]);
    expect(pages[1]!.markdown).toBe("Changed meanwhile.");
  });

  it("fails when its workspace is deleted while it runs, so that no empty export takes the place of a full one", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    for (const name of ["A", "B", "C"]) items.createPage(group, name, "alice", "Words.");
    const making = exported(store, items, group);
    store.deleteGroup(group);
    await expect(making).rejects.toMatchObject({ status: 404 });
  });

  it("stops at the page that makes it too large, and does not read the rest", async () => {
    const { store, items } = opened();
    const group = workspace(store);
    for (let at = 0; at < 10; at++) items.createPage(group, `Page ${at}`, "alice", "x".repeat(1000));
    const read = vi.spyOn(items, "history");
    await expect(exported(store, items, group, 7000)).rejects.toMatchObject({ status: 413, message: expect.stringContaining("too much text") });
    expect(read).toHaveBeenCalledTimes(3);
  });
});
