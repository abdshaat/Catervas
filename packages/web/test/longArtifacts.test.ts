import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceItemSummary } from "@catervas/daemon";
import { FIRST_ROWS, PagesDashboard } from "../src/PagesDashboard.js";
import { store } from "../src/store.js";
import * as workspaceItems from "../src/workspaceItems.js";
import { TinyDocument, TinyNode } from "./tinyPage.js";

/** The Artifacts place of a workspace with many artifacts: which rows are drawn whole, and what a change elsewhere costs. */

/** Document number `at`, the newest first, half of them inside another one. */
const document = (at: number, more: Partial<WorkspaceItemSummary> = {}): WorkspaceItemSummary =>
  ({ id: `page_${at}`, kind: "page", name: `Document ${at}.`, path: at % 2 ? `Plan/Document ${at}.` : `Document ${at}.`, createdAt: 0, updatedAt: 1_000_000 - at, updatedBy: null, ...more }) as WorkspaceItemSummary;
const many = Array.from({ length: 300 }, (_, at) => document(at));

let page: TinyDocument;
let win: TinyNode;
let place: TinyNode;
let show: (items: WorkspaceItemSummary[]) => Promise<void>;
let showNow: (items: WorkspaceItemSummary[]) => void;
let close: () => Promise<void>;
let near: (row: TinyNode) => Promise<void>;
/** Something changes in Catervas that is not an artifact, such as an agent that starts to work. */
let changeElsewhere: () => Promise<void>;

beforeEach(async () => {
  page = new TinyDocument();
  win = Object.assign(new TinyNode(null, 0, "window"), { document: page, HTMLIFrameElement: class {} });
  page.defaultView = win;
  let say: (entries: { target: TinyNode; isIntersecting: boolean }[]) => void = () => {};
  const kept = new Map<string, string>();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", page);
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(heard: typeof say) {
      say = heard;
    }
    observe() {}
    unobserve() {}
  });
  // The colours of the design systems never arrive, so nothing but the test changes the place.
  vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
  vi.spyOn(store, "loadItem").mockResolvedValue({ content: { markdown: "" } } as never);
  const listeners = new Set<() => void>();
  vi.spyOn(store, "subscribe").mockImplementation((hear) => {
    listeners.add(hear);
    return () => listeners.delete(hear);
  });
  let state = store.snapshot();
  vi.spyOn(store, "snapshot").mockImplementation(() => state);
  const { createRoot } = await import("react-dom/client");
  place = page.createElement("div");
  page.body.appendChild(place);
  const root = createRoot(place as never);
  showNow = (items) => {
    const group = { id: "g1", name: "Client", items } as never;
    state = { ...state, groups: [group] };
    root.render(createElement(PagesDashboard, { group, items }));
  };
  show = (items) => act(async () => showNow(items));
  close = () => act(async () => root.unmount());
  near = (row) => act(async () => say([{ target: row, isIntersecting: true }]));
  changeElsewhere = () =>
    act(async () => {
      state = { ...state };
      for (const hear of listeners) hear();
    });
});

afterEach(async () => {
  await close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const isWhole = (row: TinyNode) => row.all((node) => (node.attributes.get("aria-label") ?? "").startsWith("More for")).length > 0;
/** The rows of the full list, without the cards of the recent ones above it. */
const rows = () => place.all((node) => node.nodeName === "UL").at(-1)!.childNodes;
const whole = () => rows().filter(isWhole).length;
const row = (at: number) => rows().find((node) => node.textContent.includes(`Document ${at}.`))!;

describe("the list of many artifacts", () => {
  it("draws every row, and the two buttons at its end only in the first ones", async () => {
    await show(many);
    expect(rows().length).toBe(300);
    expect(whole()).toBe(FIRST_ROWS);
    expect(row(299).textContent).toContain("Document 299.In PlanDocumentYou");
  });

  it("shows the first rows at once, and the others right after them", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    const { flushSync } = await import("react-dom");
    flushSync(() => showNow(many));
    expect(rows().length).toBe(FIRST_ROWS);
    await vi.waitFor(() => expect(rows().length).toBe(300));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });

  it("shows every row at once when the person comes back from a sheet to a place far down", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    store.sheetReturn = { groupId: "g1", itemId: "page_250", kind: "all", query: "", top: 9_000 };
    const { flushSync } = await import("react-dom");
    flushSync(() => showNow(many));
    expect(rows().length).toBe(300);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });

  // A row that is higher or lower than before its buttons came would move the list under the person. The browser rounds
  // sizes to the pixels of the screen, so only the same parts with the same classes have the same height everywhere.
  it("keeps the parts and the sizes of a row when its buttons come", async () => {
    await show(many);
    const classesOf = (node: TinyNode) => (node.attributes.get("class") ?? "").split(" ");
    const before = row(200);
    const [button, pin, menu] = before.childNodes;
    const [pinPlace, sizes] = [pin!.childNodes[0]!, [pin!.childNodes[0]!, menu!].map(classesOf)];
    const name = button!.all((node) => node.nodeType === 3 && node.nodeValue === "Document 200.")[0]!;
    const own = [before, button!, pin!].map(classesOf);
    await near(before);
    const [buttonNow, pinNow, menuNow] = row(200).childNodes;
    expect(isWhole(row(200))).toBe(true);
    // The very same elements and words, so that a word found in the page and the focus stay.
    expect([row(200) === before, buttonNow === button, pinNow === pin]).toEqual([true, true, true]);
    expect(button!.contains(name)).toBe(true);
    expect([before, button!, pin!].map(classesOf)).toEqual(own);
    // The places had the sizes of the buttons that took them.
    expect(pinNow!.childNodes[0] === pinPlace).toBe(false);
    expect(classesOf(pinNow!.childNodes[0]!)).toEqual(expect.arrayContaining(sizes[0]!));
    expect(classesOf(menuNow!)).toEqual(expect.arrayContaining(sizes[1]!));
  });

  it("draws a short list whole", async () => {
    await show(many.slice(0, 5));
    expect(whole()).toBe(5);
  });

  it("draws a row whole when the person comes near it, and keeps it so when newer ones push it down", async () => {
    await show(many);
    await near(row(200));
    const before = row(200);
    expect(isWhole(before)).toBe(true);
    const button = before.all((node) => node.nodeName === "BUTTON")[0]!;
    button.focus();
    await show([document(1000, { updatedAt: 2_000_000 }), ...many]);
    expect(row(200) === before).toBe(true);
    expect(page.activeElement === button).toBe(true);
    expect(isWhole(before)).toBe(true);
  });

  it.each<[string, string, Record<string, unknown>]>([
    ["prints", "beforeprint", {}],
    ["looks for words with Ctrl+F", "keydown", { key: "f", ctrlKey: true }],
  ])("is whole at once when the person %s", async (_, name, event) => {
    await show(many);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    win.tell(name, event);
    expect(whole()).toBe(300);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });

  it("does not go through the artifacts for each closed menu when something else in Catervas changes", async () => {
    await show(many);
    const went = vi.spyOn(workspaceItems, "artifactsOf");
    await changeElsewhere();
    expect(went.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("shows a change of an artifact in its row", async () => {
    await show(many);
    await show(many.map((item, at) => (at === 3 || at === 250 ? { ...item, name: `New name ${at}.`, path: `New name ${at}.` } : item)));
    expect(rows()[3]!.textContent).toContain("New name 3.");
    expect(rows()[250]!.textContent).toContain("New name 250.");
  });
});
