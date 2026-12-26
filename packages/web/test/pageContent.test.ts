import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceItem } from "@catervas/daemon";
import { useItemSync } from "../src/itemSync.js";
import { pageContent } from "../src/pageContent.js";
import { HttpError, store } from "../src/store.js";
import { TinyDocument, TinyNode } from "./tinyPage.js";

/*
 * Each save of a page wrote the whole page as Markdown in the browser, 134 ms for a page of 400 KB, and Catervas threw
 * it away, because it keeps the blocks (26 December 2026). A save now leaves it out. Who shows the text still gets it.
 */

const BLOCKS = [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "What I typed", styles: {} }] }];
const editorWith = (blocks: unknown[]) => ({ document: blocks, blocksToMarkdownLossy: vi.fn(() => "What I typed\n") });

describe("what the page editor holds", () => {
  it("is its blocks alone for a save, and has the Markdown for everyone else", () => {
    const editor = editorWith(BLOCKS);
    expect(pageContent(editor, true)).toEqual({ markdown: "", blocks: BLOCKS });
    expect(editor.blocksToMarkdownLossy).not.toHaveBeenCalled();
    expect(pageContent(editor)).toEqual({ markdown: "What I typed\n", blocks: BLOCKS });
  });

  it("has the Markdown for a save too when there are no blocks, which is what Catervas then reads", () => {
    expect(pageContent(editorWith([]), true)).toEqual({ markdown: "What I typed\n", blocks: [] });
  });
});

describe("an open page that is saved", () => {
  let sync: ReturnType<typeof useItemSync>;
  let close: () => Promise<void>;
  let arrive: (item: WorkspaceItem) => void = () => {};
  const page = (revision: number) => ({ id: "page_1", kind: "page", groupId: "g1", name: "Plan", revision, updatedBy: "Fern", content: { markdown: "Newer", blocks: null } }) as unknown as WorkspaceItem;

  beforeEach(async () => {
    vi.useFakeTimers();
    const doc = new TinyDocument();
    const win = Object.assign(new TinyNode(null, 0, "window"), { document: doc, HTMLIFrameElement: class {} });
    doc.defaultView = win;
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(store, "loadItem").mockResolvedValue(page(1));
    vi.spyOn(store, "onItem").mockImplementation((_id, heard) => ((arrive = heard as typeof arrive), () => {}));
    const { createRoot } = await import("react-dom/client");
    const place = doc.createElement("div");
    doc.body.appendChild(place);
    const root = createRoot(place as never);
    const Page = () => ((sync = useItemSync("page_1")), null);
    await act(async () => root.render(createElement(Page)));
    close = () => act(async () => root.unmount());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends the blocks without writing the Markdown", async () => {
    const save = vi.spyOn(store, "saveItem").mockResolvedValue(page(2));
    const editor = editorWith(BLOCKS);
    await act(async () => sync.changed((forSaving) => pageContent(editor, forSaving)));
    await act(async () => vi.advanceTimersByTimeAsync(800));
    expect(save).toHaveBeenCalledExactlyOnceWith("page_1", { markdown: "", blocks: BLOCKS }, 1);
    expect(editor.blocksToMarkdownLossy).not.toHaveBeenCalled();
    await close();
  });

  it("still has the person's own text to show and copy when the save is refused for a newer version", async () => {
    vi.spyOn(store, "saveItem").mockRejectedValue(new HttpError(409, "Someone saved a newer version."));
    vi.mocked(store.loadItem).mockResolvedValue(page(5));
    await act(async () => sync.changed((forSaving) => pageContent(editorWith(BLOCKS), forSaving)));
    await act(async () => vi.advanceTimersByTimeAsync(800));
    expect(sync.notice).toEqual({ kind: "conflict", by: "Fern" });
    expect(sync.mine()).toEqual({ markdown: "What I typed\n", blocks: BLOCKS });
    const kept = vi.spyOn(store, "keepCopy").mockResolvedValue(undefined);
    await close();
    expect(kept).toHaveBeenCalledWith(expect.objectContaining({ revision: 5 }), { markdown: "What I typed\n", blocks: BLOCKS });
  });

  it("still has it when a newer version arrives while the person types", async () => {
    const save = vi.spyOn(store, "saveItem");
    await act(async () => sync.changed((forSaving) => pageContent(editorWith(BLOCKS), forSaving)));
    await act(async () => arrive(page(3)));
    expect(sync.mine()).toEqual({ markdown: "What I typed\n", blocks: BLOCKS });
    expect(save).not.toHaveBeenCalled();
    vi.spyOn(store, "keepCopy").mockResolvedValue(undefined);
    await close();
  });
});
