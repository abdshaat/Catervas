import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandBar } from "../src/CommandBar.js";
import { itemHits } from "../src/itemSearch.js";
import { pageTrail } from "../src/pageTree.js";
import { store } from "../src/store.js";
import type { WorkspaceItemSummary } from "../src/workspaceItems.js";

// The theme is read in a browser only.
vi.mock("../src/theme.js", async (original) => ({ ...(await original<typeof import("../src/theme.js")>()), useThemeChoice: () => "light" }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the command bar with many pages", () => {
  const page = (at: number, parentId: string | null = null): WorkspaceItemSummary =>
    ({ id: `p${at}`, kind: "page", name: `Page ${at}`, parentId, path: `Page ${at}`, emoji: null, position: at, createdAt: 0, updatedAt: 0, updatedBy: null }) as WorkspaceItemSummary;

  it("lists nothing while it is closed, and everything when it opens", () => {
    const group = { id: "g1", name: "Client", items: Array.from({ length: 50 }, (_, at) => page(at)) };
    vi.spyOn(store, "snapshot").mockReturnValue({ ...store.snapshot(), groups: [group], selectedGroupId: "g1", page: "groups" } as never);
    const bar = (open: boolean) => renderToStaticMarkup(createElement(CommandBar, { open, onClose: () => {} }));
    const closed = bar(false);
    expect(closed).toContain("<dialog");
    expect(closed).not.toContain('role="option"');
    const names = Array.from(bar(true).matchAll(/>(Page \d+)</g), (match) => match[1]);
    expect(names.sort()).toEqual(group.items.map((item) => item.name).sort());
  });

  it("reads each page a few times to say where the pages are, and not once for each other page", () => {
    let read = 0;
    const items = Array.from({ length: 200 }, (_, at) => {
      const { kind, ...rest } = page(at, at > 0 && at % 10 === 0 ? `p${at - 10}` : null);
      return Object.defineProperty(rest, "kind", { enumerable: true, get: () => (read++, kind) }) as WorkspaceItemSummary;
    });
    const hits = itemHits("Client", items);
    expect(read).toBeLessThan(items.length * 10);
    expect(hits[30]!.where).toBe("Client › Page 0 › Page 10 › Page 20");
  });

  it("says where each page is as a walk of its own for each page does, whatever the pages sit inside", () => {
    let seed = 1;
    const below = (most: number) => (seed = (seed * 48271) % 2147483647) % most;
    for (let round = 0; round < 200; round++) {
      // Parents that are missing, that come later in the list, and that go round in a circle.
      const items = Array.from({ length: 1 + below(25) }, (_, at) => page(at, below(3) === 0 ? null : `p${below(30)}`));
      const where = items.map((item) => ["Client", ...pageTrail(items, item.id).map((each) => each.name)].join(" › "));
      expect(itemHits("Client", items).map((hit) => hit.where)).toEqual(where);
    }
  });
});
