import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageTitle } from "../src/PageHero.js";
import { store } from "../src/store.js";
import { TinyDocument, TinyNode } from "./tinyPage.js";

/*
 * After "New page" the focus stayed on the button, so each space the person typed pressed it again and made another
 * empty page: one title of five words made five pages (27 December 2026). A click in the title also kept the word
 * "Untitled", which the typed words were then joined to.
 */

const page = (id: string, name: string) => ({ id, kind: "page" as const, name, version: 1, createdAt: 1, updatedAt: 1, updatedBy: null });

let doc: TinyDocument;
let close: () => Promise<void>;

async function titleOf(item: ReturnType<typeof page>): Promise<TinyNode> {
  const { createRoot } = await import("react-dom/client");
  const place = doc.createElement("div");
  doc.body.appendChild(place);
  const root = createRoot(place as never);
  await act(async () => root.render(createElement(PageTitle, { page: item, readOnly: false })));
  close = () => act(async () => root.unmount());
  return place.all((node) => node.nodeName === "H1")[0]!;
}

beforeEach(() => {
  doc = new TinyDocument();
  const win = Object.assign(new TinyNode(null, 0, "window"), { document: doc, HTMLIFrameElement: class {} });
  doc.defaultView = win;
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the title of a page", () => {
  it("is empty for a page with no name yet, so that typed words are not joined to \"Untitled\"", async () => {
    const title = await titleOf(page("page_1", "Untitled"));
    expect(title.textContent).toBe("");
    expect(title.attributes.has("data-empty")).toBe(true);
    expect(doc.activeElement).toBe(doc.body);
  });

  it("shows the name of a page that has one, and takes no focus when the page is only opened", async () => {
    const title = await titleOf(page("page_1", "Bakery news"));
    expect(title.textContent).toBe("Bakery news");
    expect(title.attributes.has("data-empty")).toBe(false);
    expect(doc.activeElement).toBe(doc.body);
  });

  it("has the cursor when the person just made the page", async () => {
    vi.stubGlobal("fetch", async () => Response.json(page("page_2", "Untitled")));
    await store.createItem("g1", "page", "Untitled");
    const title = await titleOf(page("page_2", "Untitled"));
    expect(doc.activeElement).toBe(title);
    expect(title.textContent).toBe("");
  });
});
