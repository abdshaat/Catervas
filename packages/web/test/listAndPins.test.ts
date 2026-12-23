import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newestPin, parsePins, pinnableUrl, pinsOf, shownPins } from "../src/pins";
import { artifactsOf, itemsOf } from "../src/workspaceItems";
import type { GroupView } from "@catervas/daemon";


describe("pins", () => {
  it("only pins web addresses, adding https:// when it is left out", () => {
    expect(pinnableUrl("catervas.com")).toBe("https://catervas.com/");
    expect(pinnableUrl("http://example.org/a")).toBe("http://example.org/a");
    expect(pinnableUrl("javascript:alert(1)")).toBeNull();
    expect(pinnableUrl("file:///etc/passwd")).toBeNull();
  });

  it("keeps only well-formed pins from what was saved", () => {
    expect(parsePins('[{"kind":"item","id":"page_1"},{"kind":"link","url":"javascript:x","label":"x"},{"kind":"other"}]')).toEqual([{ kind: "item", id: "page_1" }]);
    expect(parsePins("not json")).toEqual([]);
    expect(parsePins(null)).toEqual([]);
  });

  it("passes over a pinned spreadsheet, from before spreadsheets left Catervas, and a deleted page, without a word", () => {
    const group = { items: [{ id: "page_1", kind: "page", name: "Plan" }, { id: "sht_1", kind: "spreadsheet", name: "Budget" }] } as unknown as GroupView;
    const saved = parsePins('[{"kind":"item","id":"sht_1"},{"kind":"item","id":"page_1"},{"kind":"item","id":"page_gone"},{"kind":"link","url":"https://catervas.com/","label":"Site"}]');
    expect(shownPins(saved, itemsOf(group) ?? [])).toEqual([
      { kind: "item", id: "page_1" },
      { kind: "link", url: "https://catervas.com/", label: "Site" },
    ]);
  });

  it("shows a pinned design system beside pinned pages, from the artifacts of the workspace (19 December 2026)", () => {
    const group = { items: [{ id: "page_1", kind: "page", name: "Plan" }, { id: "dsy_1", kind: "design_system", name: "Brand" }, { id: "sht_1", kind: "spreadsheet", name: "Budget" }] } as unknown as GroupView;
    const saved = parsePins('[{"kind":"item","id":"dsy_1"},{"kind":"item","id":"page_1"},{"kind":"item","id":"sht_1"}]');
    expect(shownPins(saved, artifactsOf(group))).toEqual([
      { kind: "item", id: "dsy_1" },
      { kind: "item", id: "page_1" },
    ]);
  });
});

/*
 * Since 22 December 2026 the workspace keeps which artifacts are pinned, so that an agent can pin one. This browser
 * keeps the pinned links, and the artifacts pinned here before, until the workspace has them.
 */
describe("the pins the workspace keeps", () => {
  const group = (items: object[]) => ({ id: "g", items }) as unknown as GroupView;

  it("lists the workspace's pinned artifacts in the order they were pinned, then the ones only this browser has, then links", () => {
    const west = group([
      { id: "page_1", kind: "page", name: "Plan", pinned: 20 },
      { id: "sht_1", kind: "sheet", name: "Costs", pinned: 10 },
      { id: "page_2", kind: "page", name: "Notes" },
    ]);
    const saved = parsePins('[{"kind":"link","url":"https://catervas.com/","label":"Site"},{"kind":"item","id":"page_1"},{"kind":"item","id":"page_2"}]');
    expect(pinsOf(west, saved)).toEqual([
      { kind: "item", id: "sht_1" },
      { kind: "item", id: "page_1" },
      { kind: "item", id: "page_2" },
      { kind: "link", url: "https://catervas.com/", label: "Site" },
    ]);
  });

  it("gives the time of the newest pin, so that Home shows its Pinned card for a pin an agent made", () => {
    expect(newestPin(group([{ id: "a", pinned: 5 }, { id: "b" }, { id: "c", pinned: 9 }]))).toBe(9);
    expect(newestPin(group([{ id: "b" }]))).toBeNull();
  });
});

describe("pinning on the dashboard", () => {
  let saved: Record<string, string>;
  let calls: { url: string; body: unknown }[];
  let refuse: boolean;
  let store: typeof import("../src/store").store;
  let pins: typeof import("../src/pins");

  beforeEach(async () => {
    vi.resetModules();
    saved = {};
    calls = [];
    refuse = false;
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved[key] ?? null, setItem: (key: string, value: string) => void (saved[key] = value), removeItem: (key: string) => void delete saved[key] });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body as string) : undefined });
      return refuse ? Response.json({ error: "No." }, { status: 500 }) : Response.json({ id: "page_1", pinned: 50 });
    });
    store = (await import("../src/store")).store;
    pins = await import("../src/pins");
    Object.assign(store.snapshot(), { groups: [{ id: "g", name: "West", items: [{ id: "page_1", kind: "page", name: "Plan" }, { id: "page_2", kind: "page", name: "Notes", pinned: 7 }] }] });
  });
  afterEach(() => vi.unstubAllGlobals());

  const item = (id: string) => store.snapshot().groups[0]!.items!.find((each) => each.id === id)!;

  it("pins and unpins through the workspace, and shows it at once", async () => {
    const pinning = store.setPinned("g", "page_1", true);
    expect(item("page_1").pinned).toBeGreaterThan(7);
    await pinning;
    await store.setPinned("g", "page_2", false);
    expect(item("page_2").pinned).toBeUndefined();
    expect(calls).toEqual([
      { url: "/api/items/page_1", body: { pinned: true } },
      { url: "/api/items/page_2", body: { pinned: false } },
    ]);
  });

  it("moves this browser's pinned artifacts to the workspace once, and leaves its links and the pins of gone artifacts", async () => {
    saved["catervas.pins.g"] = JSON.stringify([{ kind: "item", id: "page_1" }, { kind: "item", id: "page_2" }, { kind: "item", id: "page_gone" }, { kind: "link", url: "https://catervas.com/", label: "Site" }]);
    // Two at once, as when a page draws twice, still ask once.
    await Promise.all([store.moveOldPins("g"), store.moveOldPins("g")]);
    await store.moveOldPins("g");
    expect(calls).toEqual([{ url: "/api/items/page_1", body: { pinned: true } }]);
    expect(pins.readPins("g")).toEqual([{ kind: "item", id: "page_gone" }, { kind: "link", url: "https://catervas.com/", label: "Site" }]);
  });

  it("keeps a pin in this browser when the workspace does not take it", async () => {
    refuse = true;
    saved["catervas.pins.g"] = JSON.stringify([{ kind: "item", id: "page_1" }]);
    await store.moveOldPins("g");
    expect(pins.readPins("g")).toEqual([{ kind: "item", id: "page_1" }]);
  });
});
