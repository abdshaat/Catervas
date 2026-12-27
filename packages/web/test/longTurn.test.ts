import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import { Chat } from "../src/Chat.js";
import { historyKey } from "../src/history.js";
import { store } from "../src/store.js";
import { TinyDocument, TinyNode } from "./tinyPage.js";

/** A thread whose one reply has thousands of steps: which rows are drawn, and that the reader keeps their place. */

const ROW_PX = 30;
const SCREEN_PX = 600;

/** Steps `from` up to `to` of one long reply. The number of a step is its row's key too. */
const steps = (from: number, to: number): StoredEvent[] =>
  Array.from({ length: to - from }, (_, at) => ({ seq: from + at, sessionId: "s1", ts: 0, event: { type: "tool.call", id: `t${from + at}`, name: `step-${from + at}.`, kind: "execute", input: {} } as AgentEvent }));

const agent = { id: "ag_1", name: "alice", state: "running", retired: { why: "Old." }, pendingPermissions: [] as { id: string }[], chatQuestions: [] };
let page: TinyDocument;
let win: TinyNode;
let place: TinyNode;
let more: boolean;
/** The height of what the reader opened inside the last row, such as the output of a step. */
let openedPx: number;
let show: (events: StoredEvent[], sessionId?: string) => Promise<void>;
let showNow: (events: StoredEvent[], sessionId?: string) => void;
let close: () => Promise<void>;

const log = () => place.all((node) => node.attributes.get("role") === "log")[0]!;
const rows = () => log().childNodes.filter((node) => node.textContent.includes("step-"));
const numberOf = (row: TinyNode) => Number(/step-(\d+)\./.exec(row.textContent)![1]);
/** The first and the last step drawn, and how many. */
const drawn = () => [numberOf(rows()[0]!), numberOf(rows().at(-1)!), rows().length];
const scroller = () => log().parentNode as TinyNode & { scrollTop: number; scrollHeight: number };
/** The step at the upper edge of the screen. */
const atTop = () => numberOf(rows()[Math.floor(scroller().scrollTop / ROW_PX)]!);
const scroll = () => {
  const element = scroller();
  const props = Object.entries(element).find(([name]) => name.startsWith("__reactProps"))![1] as { onScroll: (event: unknown) => void };
  props.onScroll({ currentTarget: element });
};
const scrollTo = (top: number) =>
  act(async () => {
    scroller().scrollTop = top;
    scroll();
  });
const earlierButton = () => place.all((node) => node.nodeName === "BUTTON" && node.textContent === "Show earlier messages")[0];

beforeEach(async () => {
  page = new TinyDocument();
  win = Object.assign(new TinyNode(null, 0, "window"), { document: page, HTMLIFrameElement: class {} });
  page.defaultView = win;
  // A page where every row has the same height, so that the place of the reader can be followed.
  const make = page.createElement.bind(page);
  page.createElement = (name) => {
    let top = 0;
    const element: TinyNode = make(name);
    return Object.defineProperties(element, {
      firstElementChild: { get: () => element.childNodes[0] ?? null },
      isConnected: { get: () => page.contains(element) },
      offsetTop: { get: () => rows().indexOf(element) * ROW_PX },
      clientHeight: { get: () => SCREEN_PX },
      scrollHeight: { get: () => rows().length * ROW_PX + openedPx },
      scrollTop: { get: () => top, set: (next: number) => (top = Math.max(0, Math.min(next, rows().length * ROW_PX + openedPx - SCREEN_PX))) },
    });
  };
  const kept = new Map<string, string>();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", page);
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(store, "loadHistory").mockResolvedValue(undefined as never);
  vi.spyOn(store, "loadEarlier").mockResolvedValue(undefined as never);
  vi.spyOn(store, "subscribe").mockImplementation(() => () => {});
  more = false;
  openedPx = 0;
  agent.pendingPermissions = [];
  let state = store.snapshot();
  vi.spyOn(store, "snapshot").mockImplementation(() => state);
  const { createRoot } = await import("react-dom/client");
  place = page.createElement("div");
  page.body.appendChild(place);
  const root = createRoot(place as never);
  showNow = (events, sessionId = "s1") => {
    state = { ...state, history: { [historyKey("ag_1", sessionId)]: { loading: false, more, oldest: 1 } as never } };
    root.render(createElement(Chat, { agent: { ...agent } as never, sessions: [], sessionId, events: events.map((event) => ({ ...event, sessionId })), embedded: true }));
  };
  show = (events, sessionId) => act(async () => showNow(events, sessionId));
  close = () => act(async () => root.unmount());
});

afterEach(async () => {
  await close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a reply with thousands of steps", () => {
  it("draws the newest rows when the thread opens, and says that there are earlier ones", async () => {
    await show(steps(0, 5000));
    expect(drawn()).toEqual([4800, 4999, 200]);
    expect(atTop()).toBe(4980);
    expect(earlierButton()).toBeDefined();
  });

  it("draws a usual thread whole", async () => {
    await show(steps(0, 300));
    expect(drawn()).toEqual([0, 299, 300]);
    expect(earlierButton()).toBeUndefined();
  });

  it("draws more rows when the reader goes up, and keeps the step they look at in its place", async () => {
    await show(steps(0, 5000));
    await scrollTo(150);
    expect(drawn()).toEqual([4600, 4999, 400]);
    expect(atTop()).toBe(4805);
    expect(store.loadEarlier).not.toHaveBeenCalled();
  });

  it("keeps the reader's place also after they opened a step, which made its row higher", async () => {
    await show(steps(0, 5000));
    openedPx = 300;
    await scrollTo(150);
    expect(drawn()).toEqual([4600, 4999, 400]);
    expect(atTop()).toBe(4805);
  });

  it("keeps the reader's place also when new steps arrive in the same moment as the older rows", async () => {
    await show(steps(0, 5000));
    await act(async () => {
      scroller().scrollTop = 150;
      scroll();
      showNow(steps(0, 5005));
    });
    expect(drawn()).toEqual([4600, 5004, 405]);
    expect(atTop()).toBe(4805);
  });

  it("draws the question that waits for the person, however far up it is", async () => {
    const ask = { type: "permission.request", id: "p1", tool: "rm", options: [{ id: "yes", label: "Yes", kind: "allow_once" }] } as AgentEvent;
    const events = steps(0, 5000).map((each) => (each.seq === 4500 ? { ...each, event: ask } : each));
    await show(events);
    expect(drawn()[0]).toBe(4800);
    agent.pendingPermissions = [{ id: "p1" }];
    await show(events, "s2");
    expect(drawn()).toEqual([4501, 4999, 499]);
    expect(place.all((node) => node.attributes.get("data-question") === "p1")).toHaveLength(1);
  });

  it("draws more rows when the reader presses the button", async () => {
    await show(steps(0, 5000));
    await scrollTo(3000);
    await act(async () => earlierButton()!.press());
    expect(drawn()).toEqual([4600, 4999, 400]);
    expect(atTop()).toBe(4900);
  });

  it("reaches the first step, and only then asks Catervas for the part before it", async () => {
    more = true;
    await show(steps(5000, 5700));
    for (const first of [5300, 5000]) {
      expect(store.loadEarlier).not.toHaveBeenCalled();
      await scrollTo(150);
      expect(drawn()[0]).toBe(first);
    }
    await scrollTo(150);
    expect(store.loadEarlier).toHaveBeenCalledTimes(1);
  });

  it("draws only the end of a long earlier part when it comes, and keeps the reader's place", async () => {
    more = true;
    await show(steps(5000, 5100));
    await scrollTo(150);
    expect(store.loadEarlier).toHaveBeenCalledTimes(1);
    await show(steps(0, 5100));
    expect(drawn()).toEqual([4800, 5099, 300]);
    expect(atTop()).toBe(5005);
  });

  it("draws a short earlier part whole", async () => {
    more = true;
    await show(steps(5000, 5100));
    await scrollTo(150);
    await show(steps(4750, 5100));
    expect(drawn()).toEqual([4750, 5099, 350]);
    expect(atTop()).toBe(5005);
  });

  it("keeps every row of a reader who went up while new steps arrive", async () => {
    await show(steps(0, 5000));
    await scrollTo(3000);
    await show(steps(0, 6000));
    expect(drawn()).toEqual([4800, 5999, 1200]);
    expect(atTop()).toBe(4900);
  });

  it("lets go of the oldest rows of a reader who follows a reply that goes on", async () => {
    await show(steps(0, 250));
    for (let to = 260; to <= 1500; to += 10) {
      await show(steps(0, to));
      expect(rows().length).toBeLessThanOrEqual(400);
      expect(rows().length).toBeGreaterThanOrEqual(200);
      expect(atTop()).toBe(to - 20);
    }
  });

  it("starts at the newest rows again in another thread", async () => {
    await show(steps(0, 5000));
    await scrollTo(150);
    await show(steps(0, 5000), "s2");
    expect(drawn()).toEqual([4800, 4999, 200]);
    expect(atTop()).toBe(4980);
  });

  it.each<[string, string, Record<string, unknown>]>([
    ["prints", "beforeprint", {}],
    ["looks for words with Ctrl+F", "keydown", { key: "f", ctrlKey: true }],
    ["selects everything with Ctrl+A", "keydown", { key: "a", ctrlKey: true }],
  ])("draws every row at once when the person %s, and keeps their place", async (_, name, event) => {
    await show(steps(0, 1000));
    await scrollTo(3000);
    expect(atTop()).toBe(900);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    win.tell(name, event);
    expect(drawn()).toEqual([0, 999, 1000]);
    expect(atTop()).toBe(900);
    expect(earlierButton()).toBeUndefined();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    // The next thread opens at its newest rows again.
    await show(steps(0, 1000), "s2");
    expect(drawn()).toEqual([800, 999, 200]);
  });

  it("stays as it is when the person selects the words in the message box", async () => {
    await show(steps(0, 1000));
    win.tell("keydown", { key: "a", ctrlKey: true, target: { closest: () => ({}) } });
    expect(rows()).toHaveLength(200);
  });
});
