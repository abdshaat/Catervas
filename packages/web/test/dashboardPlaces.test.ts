import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addressOf, readRoute, type Route } from "../src/dashboard/route";
import { awayWords, momentWords } from "../src/dashboard/say";

describe("the addresses of the browser dashboard", () => {
  const places: Route[] = [
    { at: "home" },
    { at: "search" },
    { at: "waiting" },
    { at: "settled" },
    { at: "artifacts" },
    { at: "artifact", id: "page_1a2b" },
    { at: "artifact", id: "page_1a2b", group: "grp_1" },
    { at: "schedule" },
    { at: "devices" },
    { at: "agent", agent: "ag_1" },
    { at: "thread", agent: "ag_1", session: "ses_1" },
  ];

  it("reads each address that it writes", () => {
    for (const place of places) expect(readRoute(addressOf(place))).toEqual(place);
  });

  it("opens a new thread for an address that it does not know", () => {
    for (const hash of ["", "#", "#/", "#/nothing", "#/thread", "#/thread/ag_1", "#/thread/ag_1/ses_1/more", "#/agent", "#/agent/ag_1/ses_1", "#/waiting/ag_1"]) expect(readRoute(hash)).toEqual({ at: "home" });
  });

  it("asks the computer for nothing but an id", () => {
    for (const bad of ["..", "a%2Fb", "a?b=c", "a b", "-a", "a".repeat(101)]) {
      expect(readRoute(`#/agent/${bad}`)).toEqual({ at: "home" });
      expect(readRoute(`#/artifact/${bad}`)).toEqual({ at: "home" });
      expect(readRoute(`#/artifact/page_1/${bad}`)).toEqual({ at: "home" });
      expect(readRoute(`#/thread/ag_1/${bad}`)).toEqual({ at: "home" });
    }
  });
});

describe("the steps of the browser's Back", () => {
  /** A stand-in for the history and the address of a page. */
  function page(hash = "") {
    const steps: { state: unknown; hash: string }[] = [{ state: null, hash }];
    const listeners = new Set<() => void>();
    let at = 0;
    vi.stubGlobal("location", { get hash() { return steps[at]!.hash; } });
    vi.stubGlobal("history", {
      get state() { return steps[at]!.state; },
      pushState: (state: unknown, _title: string, to: string) => { steps.splice(at + 1); steps.push({ state, hash: to || steps[at]!.hash }); at += 1; },
      replaceState: (state: unknown, _title: string, to: string) => { steps[at] = { state, hash: to || steps[at]!.hash }; },
      back: () => { if (at > 0) at -= 1; for (const listener of listeners) listener(); },
    });
    vi.stubGlobal("addEventListener", (_name: string, listener: () => void) => listeners.add(listener));
    vi.stubGlobal("removeEventListener", (_name: string, listener: () => void) => listeners.delete(listener));
    return { steps, at: () => steps[at]! };
  }
  beforeEach(() => void vi.resetModules());
  afterEach(() => void vi.unstubAllGlobals());

  it("goes back from a thread to the list that opened it", async () => {
    const { at } = page();
    const { open, push, goBack } = await import("../src/dashboard/route");
    open({ at: "waiting" });
    push({ at: "thread", agent: "ag_1", session: "ses_1" });
    expect(at()).toEqual({ state: { back: true }, hash: "#/thread/ag_1/ses_1" });
    goBack();
    expect(at().hash).toBe("#/waiting");
  });

  it("gives the open sidebar a step, which the place that it opens takes over", async () => {
    const { steps, at } = page("#/waiting");
    const { open, showSide, hideSide } = await import("../src/dashboard/route");
    showSide();
    expect(at()).toEqual({ state: { back: false, side: true }, hash: "#/waiting" });
    hideSide();
    expect(at().state).toBeNull();
    showSide();
    open({ at: "settled" });
    expect(steps.map((step) => step.hash)).toEqual(["#/waiting", "#/settled"]);
  });

  it("closes the sidebar when the person presses the place under it, whose Back stays", async () => {
    const { steps, at } = page("#/waiting");
    const { open, push, showSide } = await import("../src/dashboard/route");
    push({ at: "agent", agent: "ag_1" });
    showSide();
    open({ at: "agent", agent: "ag_1" });
    expect(at()).toEqual({ state: { back: true }, hash: "#/agent/ag_1" });
    expect(steps.slice(0, 2).map((step) => step.hash)).toEqual(["#/waiting", "#/agent/ag_1"]);
  });

  it("finds the place where the person read again, but a place from the sidebar begins at its top", async () => {
    page("#/settled");
    const { keepTop, open, topOf } = await import("../src/dashboard/route");
    keepTop("#/settled", 640);
    // The browser leads to it, as after Back.
    expect(topOf("#/settled")).toBe(640);
    open({ at: "settled" });
    expect(topOf("#/settled")).toBeUndefined();
  });

  it("closes the upper of two sheets first, and stays at the place", async () => {
    const { at } = page("#/thread/ag_1/ses_1");
    const { coverPlace, goBack } = await import("../src/dashboard/route");
    const gone: string[] = [];
    coverPlace(() => gone.push("lower"));
    const close = coverPlace(() => gone.push("upper"));
    goBack();
    expect(gone).toEqual(["upper"]);
    // Its own button after that takes no step from the sheet under it.
    close();
    expect(at()).toEqual({ state: { back: false, over: 1 }, hash: "#/thread/ag_1/ses_1" });
    goBack();
    expect(gone).toEqual(["upper", "lower"]);
    expect(at().hash).toBe("#/thread/ag_1/ses_1");
  });

  it("gives the step of a sheet to the place that the sheet opens", async () => {
    const { steps } = page("#/thread/ag_1/ses_1");
    const { coverPlace, push } = await import("../src/dashboard/route");
    const close = coverPlace(() => {});
    push({ at: "artifact", id: "page_1" });
    close();
    expect(steps.map((step) => step.hash)).toEqual(["#/thread/ag_1/ses_1", "#/artifact/page_1"]);
  });

  it("adds no step for the place that is on the screen already", async () => {
    const { steps } = page();
    const { open } = await import("../src/dashboard/route");
    open({ at: "home" });
    open({ at: "schedule" });
    open({ at: "schedule" });
    expect(steps).toHaveLength(2);
  });
});

describe("what a screen says while the main computer cannot be used", () => {
  it("says nothing while it is connected or connects", () => {
    expect(awayWords("online", "Home PC", "12 34", null, "")).toBeNull();
    expect(awayWords("connecting", "Home PC", "12 34", null, "")).toBeNull();
  });

  it("names the computer and the next step", () => {
    expect(awayWords("computer-away", "Home PC", "12 34", null, "")).toMatchObject({ title: "Home PC is away", retry: true });
    expect(awayWords("waiting", "Home PC", "12 34", null, "")!.detail).toContain("only if the computer shows all of this code: 12 34.");
    expect(awayWords("removed", "Home PC", "12 34", null, "")).toMatchObject({ retry: false });
  });

  it("keeps an open connection usable while the account service does not answer", () => {
    expect(awayWords("online", "Home PC", "12 34", null, "Catervas cannot check access.")).toBeNull();
    expect(awayWords("computer-away", "Home PC", "12 34", null, "Catervas cannot check access.")).toMatchObject({ detail: "Catervas cannot check access." });
  });

  it("writes a moment as a person says it", () => {
    const now = new Date(2026, 11, 27, 12, 0).getTime();
    expect(momentWords(new Date(2026, 11, 27, 9, 5).getTime(), now)).toBe("today, 09:05");
    expect(momentWords(new Date(2026, 11, 26, 23, 59).getTime(), now)).toBe("yesterday, 23:59");
    expect(momentWords(new Date(2026, 11, 3, 14, 5).getTime(), now)).toBe("3 Dec, 14:05");
    expect(momentWords(new Date(2025, 11, 3, 14, 5).getTime(), now)).toBe("3 Dec 2025, 14:05");
  });
});
