import { act, createElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QUESTIONS_AT_FIRST, type QuestionSettings as Settings } from "@catervas/core/question-settings";
import type { PullRequestChanges, ThreadRequest } from "@catervas/daemon";
import { placeAt } from "../src/address.js";
import { MergeBar } from "../src/PullRequestChanges.js";
import { QuestionSettings } from "../src/QuestionSettings.js";
import { store } from "../src/store.js";
import { RequestRow } from "../src/Threads.js";
import { TinyDocument, TinyNode } from "./tinyPage.js";

/** The questions that Catervas asks more than one time are off at first, and the person switches each on in Settings (owner, 29 December 2026). */

let place: TinyNode;
let show: (what: ReactElement, questions?: Partial<Settings>) => Promise<void>;
let close: () => Promise<void>;

beforeEach(async () => {
  const page = new TinyDocument();
  const win = Object.assign(new TinyNode(null, 0, "window"), { document: page, HTMLIFrameElement: class {} });
  page.defaultView = win;
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", page);
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => setTimeout(next, 0));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const state = store.snapshot();
  const now = vi.spyOn(store, "snapshot");
  const { createRoot } = await import("react-dom/client");
  place = page.createElement("div");
  page.body.appendChild(place);
  const root = createRoot(place as never);
  show = (what, questions = {}) => {
    now.mockReturnValue({ ...state, questions: { ...QUESTIONS_AT_FIRST, ...questions } });
    return act(async () => root.render(what));
  };
  close = () => act(async () => root.unmount());
});

afterEach(async () => {
  await close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const buttons = () => place.all((node) => node.nodeName === "BUTTON");
const press = (words: string) => act(async () => buttons().find((node) => node.textContent.trim() === words)!.press());

describe("Close beside a request", () => {
  const row = createElement(RequestRow, { request: { id: "r1", agentId: "ag_1", sessionId: "s1", words: "Add the tax", state: "open", pullRequests: [], result: null } as unknown as ThreadRequest });

  it("closes with one press at first, and asks when the person wants that", async () => {
    const closed = vi.spyOn(store, "closeRequest").mockResolvedValue(undefined as never);
    await show(row);
    await press("Close");
    expect(closed).toHaveBeenCalledTimes(1);
    await show(row, { closeRequest: true });
    await press("Close");
    expect(closed).toHaveBeenCalledTimes(1);
    await press("Close the request");
    expect(closed).toHaveBeenCalledTimes(2);
  });
});

describe("Merge in the changes of a pull request", () => {
  const bar = (onMerge: () => void, failed: string[] = []) =>
    createElement(MergeBar, {
      changes: { number: 1, into: "main", state: "open", merge: { as: "reader", method: "merge", checks: { failed, running: 0, passed: 3 } } } as unknown as PullRequestChanges,
      busy: false, merging: false, problem: null, onMerge,
    });

  it("asks at first, as the owner chose, and merges with one press when the person switches that off", async () => {
    const merged = vi.fn();
    await show(bar(merged));
    await press("Merge");
    expect(merged).not.toHaveBeenCalled();
    await press("Yes, merge");
    expect(merged).toHaveBeenCalledTimes(1);
    await show(bar(merged), { merge: false });
    await press("Merge");
    expect(merged).toHaveBeenCalledTimes(2);
  });

  it("still says on the button that a check failed", async () => {
    const merged = vi.fn();
    await show(bar(merged, ["tests"]), { merge: false });
    await press("Merge all the same");
    expect(merged).toHaveBeenCalledTimes(1);
  });
});

describe("Restart in the middle of work", () => {
  const working = { id: "ag_1", name: "Fern", state: "running", activity: "busy", options: [] };

  it("restarts at once at first, and says what stops when the person wants that", async () => {
    const restarted = vi.spyOn(store, "lifecycle").mockResolvedValue(undefined as never);
    const real = store as unknown as { state: Record<string, unknown> };
    const before = real.state;
    try {
      real.state = { ...before, agents: [working], questions: QUESTIONS_AT_FIRST };
      store.askRestart("ag_1");
      expect(restarted).toHaveBeenCalledWith("ag_1", "restart");
      real.state = { ...before, agents: [working], questions: { ...QUESTIONS_AT_FIRST, restart: true } };
      store.askRestart("ag_1");
      expect(restarted).toHaveBeenCalledTimes(1);
      expect(real.state.askingRestart).toMatchObject([{ agentId: "ag_1" }]);
    } finally {
      real.state = before;
    }
  });
});

describe("the part Questions of Settings", () => {
  it("has an address of its own", () => {
    expect(placeAt("/settings/questions", "")).toMatchObject({ page: "settings", section: "questions" });
  });

  it("shows each question with its switch, and saves one change alone", async () => {
    const saved = vi.spyOn(store, "changeQuestions").mockResolvedValue(undefined as never);
    await show(createElement(QuestionSettings));
    const switches = place.all((node) => node.attributes.get("role") === "switch");
    expect(switches.map((node) => [node.attributes.get("aria-label"), node.attributes.get("aria-checked")])).toEqual([
      ["Ask again each time a dangerous step comes", "false"],
      ["Choose the mode again in each new thread", "false"],
      ["Ask before a restart in the middle of work", "false"],
      ["Ask before a request is closed", "false"],
      ["Ask before a merge", "true"],
      ["Keep a thread open for a pull request that Catervas cannot see", "false"],
    ]);
    await act(async () => switches[2]!.press());
    expect(saved).toHaveBeenCalledWith({ restart: true });
    const runs = place.all((node) => node.attributes.get("role") === "radio");
    expect(runs.map((node) => node.attributes.get("aria-checked"))).toEqual(["true", "false", "false"]);
    await act(async () => runs[1]!.press());
    expect(saved).toHaveBeenLastCalledWith({ runs: "dangerous" });
  });
});
