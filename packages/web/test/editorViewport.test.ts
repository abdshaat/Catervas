import { useVirtualKeyboard } from "@blocknote/react";
import { act, createElement as h } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useViewportForEditor } from "../src/editorViewport";
import { TinyDocument } from "./tinyPage";

/**
 * The page editor's library keeps the place and the size of the visible part of the page in five variables on the
 * root of the page. Each new value makes the browser work out every element's look again, and each question about the
 * visible part makes it do that at once. Between the five values the library asks five times, so a document with
 * 12,000 elements stood still for 300 ms longer when it opened. This page counts how often the browser has to.
 */
function standInPage() {
  const values = new Map<string, string>();
  const heard = new Map<string, Set<() => void>>();
  const size = { offsetTop: 0, offsetLeft: 0, width: 1440, height: 900, scale: 1 };
  let stale = false;
  const seen = { worked: 0 };
  const workOut = () => {
    if (stale) seen.worked += 1;
    stale = false;
  };
  const change = (name: string, value: string | undefined) => {
    if (values.get(name) === value) return;
    stale = true;
    if (value === undefined) values.delete(name);
    else values.set(name, value);
  };
  const listen = {
    addEventListener: (type: string, call: () => void) => void heard.set(type, (heard.get(type) ?? new Set()).add(call)),
    removeEventListener: (type: string, call: () => void) => void heard.get(type)?.delete(call),
  };
  const visualViewport = { ...listen };
  for (const name of Object.keys(size) as (keyof typeof size)[]) {
    Object.defineProperty(visualViewport, name, { get: () => (workOut(), size[name]) });
  }
  const root = {
    style: { setProperty: (name: string, value: string) => change(name, value), removeProperty: (name: string) => change(name, undefined) },
    get clientWidth() {
      workOut();
      return size.width;
    },
  };
  return { values, size, seen, root, visualViewport, workOut, listeners: () => [...heard.values()].reduce((sum, calls) => sum + calls.size, 0), tell: (type: string) => heard.get(type)?.forEach((call) => call()) };
}

let page: ReturnType<typeof standInPage>;
let react: Root;
let created: typeof import("react-dom/client");
/** The editor as it is drawn: the library's own hook sits deep inside it. */
const Library = () => (useVirtualKeyboard(), null);
const Editor = () => (useViewportForEditor(), h("div", null, h(Library)));

beforeEach(async () => {
  page = standInPage();
  const document = Object.assign(new TinyDocument(), { documentElement: page.root, querySelectorAll: () => [] });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, visualViewport: page.visualViewport, innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, removeEventListener: () => {}, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  created = await import("react-dom/client");
  const box = document.createElement("div");
  react = created.createRoot(box as unknown as Element);
});
afterEach(async () => {
  await act(async () => react.unmount());
  vi.unstubAllGlobals();
});

const now = () => Object.fromEntries(page.values);
const FIRST = { "--bn-vv-top": "0px", "--bn-vv-left": "0px", "--bn-vv-width": "1440px", "--bn-vv-height": "900px", "--bn-vv-scale": "1" };

describe("the visible part of the page while a document is open", () => {
  it("is worked out one time when a document opens", async () => {
    await act(async () => react.render(h(Editor)));
    page.workOut();
    expect(now()).toEqual(FIRST);
    expect(page.seen.worked).toBe(1);
  });

  it("is worked out one time when another document takes its place", async () => {
    await act(async () => react.render(h(Editor, { key: "one" })));
    page.workOut();
    page.seen.worked = 0;
    await act(async () => react.render(h(Editor, { key: "two" })));
    page.workOut();
    expect(now()).toEqual(FIRST);
    expect(page.seen.worked).toBe(1);
  });

  it("is worked out one time when the keyboard of a phone opens, and the library has the new values", async () => {
    await act(async () => react.render(h(Editor)));
    page.workOut();
    page.seen.worked = 0;
    Object.assign(page.size, { offsetTop: 120, offsetLeft: 4, height: 500, scale: 1.5 });
    await act(async () => page.tell("resize"));
    page.workOut();
    expect(now()).toEqual({ ...FIRST, "--bn-vv-top": "120px", "--bn-vv-left": "4px", "--bn-vv-height": "500px", "--bn-vv-scale": "1.5" });
    expect(page.seen.worked).toBe(1);
  });

  it("leaves nothing behind when the document closes", async () => {
    await act(async () => react.render(h(Editor)));
    await act(async () => react.render(null));
    expect(now()).toEqual({});
    expect(page.listeners()).toBe(0);
  });
});
