import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The window of the desktop app has no tabs. It takes each address that the dashboard "opens" and hands it to the
// person's own browser, and it never opens "about:blank".
const agent = { id: "a", name: "Alex", state: "running", group: { id: "g" }, connectors: [{ name: "linear", signedIn: false }] };
const page = "https://linear.app/oauth/authorize?state=1";
let opened: string[];
let moved: string[];
let tab: { location: { href: string }; close: () => void };

function browser(userAgent: string) {
  opened = [];
  moved = [];
  tab = { location: { href: "" }, close: vi.fn() };
  vi.stubGlobal("navigator", { userAgent });
  vi.stubGlobal("window", {
    open: (address: string) => {
      opened.push(address);
      return userAgent.includes("CatervasDesktop") ? null : tab;
    },
    location: { set href(address: string) { moved.push(address); } },
  });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal("fetch", async () => Response.json({ url: page }));
}
async function signIn() {
  vi.resetModules();
  const { store } = await import("../src/store");
  Object.assign(store.snapshot(), { agents: [agent], connectors: [], ownApps: [] });
  await store.signIn("a", "linear");
}
beforeEach(() => void vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe("a sign-in to a service", () => {
  it("opens one page in the person's browser from the desktop app, and leaves the dashboard where it is", async () => {
    browser("Mozilla/5.0 CatervasDesktop/0.1.13");
    await signIn();
    expect(opened).toEqual([page]);
    expect(moved).toEqual([]);
  });

  it("opens in a tab of its own in a browser", async () => {
    browser("Mozilla/5.0");
    await signIn();
    expect(opened).toEqual(["about:blank"]);
    expect(tab.location.href).toBe(page);
  });

  it("asks only the desktop app to come back to the front", async () => {
    browser("Mozilla/5.0");
    (await import("../src/desktopApp")).comeBackToApp();
    expect(opened).toEqual([]);
    browser("Mozilla/5.0 CatervasDesktop/0.1.13");
    (await import("../src/desktopApp")).comeBackToApp();
    expect(opened).toEqual(["https://front.desktop.catervas.invalid/"]);
  });
});
