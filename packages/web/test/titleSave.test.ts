import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageTitle } from "../src/PageHero.js";
import { useTitleWaits } from "../src/titleSave.js";
import { TinyDocument, TinyNode } from "./tinyPage.js";

/*
 * A typed title was saved only on Enter or when the person left it, so a reload or a closed tab lost it, while the
 * page said "Saved" (27 December 2026). It is now also saved after a pause, and when the page is hidden or closed.
 */

const item = { id: "page_1", kind: "page" as const, name: "Old name", version: 1, createdAt: 1, updatedAt: 1, updatedBy: null };

let win: TinyNode;
let title: TinyNode;
let close: () => Promise<void>;
let refuses: boolean;
let waits: boolean;
let sent: { name: string; keepalive: boolean }[];

/** What React would call for an event on the title. */
async function on(handler: string, event: Record<string, unknown> = {}) {
  const props = Object.entries(title).find(([name]) => name.startsWith("__reactProps"))![1] as Record<string, ((e: unknown) => void) | undefined>;
  await act(async () => props[handler]?.({ preventDefault() {}, nativeEvent: {}, ...event }));
}
const type = async (words: string) => {
  title.textContent = words;
  await on("onInput");
};
const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  vi.useFakeTimers();
  sent = [];
  refuses = false;
  const doc = new TinyDocument();
  win = Object.assign(new TinyNode(null, 0, "window"), { document: doc, HTMLIFrameElement: class {} });
  doc.defaultView = win;
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method === "PATCH") sent.push({ name: JSON.parse(init.body as string).name, keepalive: init.keepalive === true });
    return refuses ? Response.json({ error: "The request was not understood." }, { status: 400 }) : Response.json({});
  });
  const { createRoot } = await import("react-dom/client");
  const place = doc.createElement("div");
  doc.body.appendChild(place);
  const root = createRoot(place as never);
  const Mark = () => ((waits = useTitleWaits(item.id)), null);
  await act(async () => root.render([createElement(PageTitle, { key: 1, page: item, readOnly: false }), createElement(Mark, { key: 2 })]));
  close = () => act(async () => root.unmount());
  title = place.all((node) => node.nodeName === "H1")[0]!;
  Object.assign(title, { blur: () => {} });
});
afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a typed title", () => {
  it("is saved once when the person stops typing, not at each key", async () => {
    await type("N");
    await wait(300);
    await type("Ne");
    await wait(300);
    await type("News");
    expect(sent).toEqual([]);
    await wait(1100);
    expect(sent.map((each) => each.name)).toEqual(["News"]);
  });

  it("is not saved while a character is still being composed", async () => {
    await on("onCompositionStart");
    await type("に");
    await wait(2000);
    expect(sent).toEqual([]);
    await on("onCompositionEnd");
    await wait(1100);
    expect(sent.map((each) => each.name)).toEqual(["に"]);
  });

  it("goes back with Escape to the name from before the typing, also after a save by pause", async () => {
    await type("News");
    await wait(1100);
    await on("onKeyDown", { key: "Escape" });
    await wait(10);
    expect(title.textContent).toBe("Old name");
    expect(sent.at(-1)?.name).toBe("Old name");
  });

  it("does not wait for ever once Catervas refused it and the person left it", async () => {
    refuses = true;
    await type("News");
    expect(waits).toBe(true);
    await on("onBlur");
    await wait(10);
    expect(sent.length).toBeGreaterThan(0);
    expect(waits).toBe(false);
  });

  it("is sent with a request that outlives the page when the page is closed", async () => {
    await type("News");
    await act(async () => win.tell("pagehide"));
    expect(sent).toEqual([{ name: "News", keepalive: true }]);
  });
});
