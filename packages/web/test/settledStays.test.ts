import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceThread } from "@catervas/daemon";
import { FIRST_CARDS, SettledView } from "../src/Settled.js";
import { store } from "../src/store.js";
import { TinyDocument, TinyNode } from "./tinyPage.js";

/** What stays on the page of Settled while it is open and its threads change. */

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 24, 12).getTime();
/** A thread with two requests, settled `at` hours ago. */
const settled = (at: number): WorkspaceThread =>
  ({
    agentId: "ag_1",
    agentName: "Fern",
    sessionId: `ses_${at}`,
    title: `Thread ${at}.`,
    state: { settled: true },
    requests: [1, 2].map((each) => ({ id: `r${at}-${each}`, words: `Request ${each}`, state: "settled", result: "Done.", createdAt: NOW - at * HOUR, endedAt: NOW - at * HOUR })),
    otherPullRequests: [],
    lastActiveAt: NOW - at * HOUR,
  }) as unknown as WorkspaceThread;
const threads = Array.from({ length: 100 }, (_, at) => settled(at + 10));

let page: TinyDocument;
let win: TinyNode;
let place: TinyNode;
let show: (list: WorkspaceThread[]) => Promise<void>;
let close: () => Promise<void>;
let near: (card: TinyNode) => Promise<void>;

beforeEach(async () => {
  page = new TinyDocument();
  win = Object.assign(new TinyNode(null, 0, "window"), { document: page, HTMLIFrameElement: class {} });
  page.defaultView = win;
  let say: (entries: { target: TinyNode; isIntersecting: boolean }[]) => void = () => {};
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", page);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(heard: typeof say) {
      say = heard;
    }
    observe() {}
    unobserve() {}
  });
  vi.spyOn(store, "loadThreads").mockResolvedValue(undefined as never);
  const state = store.snapshot();
  const now = vi.spyOn(store, "snapshot");
  const { createRoot } = await import("react-dom/client");
  place = page.createElement("div");
  page.body.appendChild(place);
  const root = createRoot(place as never);
  show = (list) => {
    now.mockReturnValue({ ...state, threads: { g1: list } });
    return act(async () => root.render(createElement(SettledView, { group: { id: "g1", name: "Client" } as never })));
  };
  close = () => act(async () => root.unmount());
  near = (card) => act(async () => say([{ target: card, isIntersecting: true }]));
});

afterEach(async () => {
  await close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const card = (thread: WorkspaceThread) => place.all((node) => node.nodeName === "LI" && node.textContent.startsWith(thread.title!))[0]!;
const button = (from: TinyNode, words: string) => from.all((node) => node.nodeName === "BUTTON" && node.textContent.trim() === words)[0]!;
const whole = () => place.all((node) => node.attributes.get("aria-label") === "Requests").length;

/** Turns a card to its second request and puts the focus on its title, as a person who reads it does. */
async function read(thread: WorkspaceThread) {
  await act(async () => button(card(thread), "Show more").press());
  button(card(thread), thread.title!).focus();
  expect(card(thread).textContent).toContain("2 of 2");
  return card(thread);
}
/** The same card is there, on the same request, with the focus still in it. */
function stays(thread: WorkspaceThread, before: TinyNode) {
  expect(card(thread) === before).toBe(true);
  expect(card(thread).textContent).toContain("2 of 2");
  expect(before.contains(page.activeElement)).toBe(true);
}

describe("a card of Settled the person reads", () => {
  const last = threads[FIRST_CARDS - 1]!;

  it.each([1, 2, 60])("stays when %i more threads settle and push it down", async (more) => {
    await show(threads);
    const before = await read(last);
    await show([...Array.from({ length: more }, (_, at) => settled(at / 100)), ...threads]);
    stays(last, before);
  });

  it("stays when it came to the first cards after another left, and is then pushed down again", async () => {
    const next = threads[FIRST_CARDS]!;
    await show(threads);
    expect(button(card(next), "Show more")).toBeUndefined();
    // The first thread is opened again, or deleted.
    await show(threads.slice(1));
    const before = await read(next);
    await show(threads);
    stays(next, before);
  });

  it("stays far down the page, where it was drawn because the person came near it", async () => {
    const far = threads[70]!;
    await show(threads);
    await near(card(far));
    const before = await read(far);
    await show([settled(1), settled(2), ...threads.slice(5)]);
    stays(far, before);
    await show(threads);
    stays(far, before);
  });
});

describe("every card of Settled", () => {
  it.each<[string, string, Record<string, unknown>]>([
    ["prints", "beforeprint", {}],
    ["looks for words with Ctrl+F", "keydown", { key: "f", ctrlKey: true }],
    ["looks for words with ⌘F", "keydown", { key: "F", metaKey: true }],
    ["looks for words with F3", "keydown", { key: "F3" }],
  ])("is whole at once when the person %s", async (_, name, event) => {
    await show(threads);
    expect(whole()).toBe(FIRST_CARDS);
    // The browser reads the page right after this, so nothing may wait for later.
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    win.tell(name, event);
    expect(whole()).toBe(threads.length);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    await show([settled(1), ...threads]);
    expect(whole()).toBe(threads.length + 1);
  });

  it("is not drawn for another key", async () => {
    await show(threads);
    await act(async () => win.tell("keydown", { key: "f" }));
    expect(whole()).toBe(FIRST_CARDS);
  });
});
