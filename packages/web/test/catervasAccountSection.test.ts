import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CatervasAccountSection } from "../src/CatervasAccount";
import type { AccountView } from "../src/catervasAccountLogic";
import { store } from "../src/store";

const none: AccountView = { offered: true, linked: false, email: null, name: null, computer: null, tester: false, page: "https://accounts.catervas.example", problem: null };
const linked: AccountView = { ...none, linked: true, email: "sam@example.com", computer: "Sam's laptop" };

/** A stand-in for the daemon: it answers each address as told and keeps what was asked. */
function daemon(answers: Record<string, unknown>) {
  const asked: string[] = [];
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    asked.push(key);
    if (!(key in answers)) return Response.json({ error: "There is nothing at this address." }, { status: 404 });
    const answer = answers[key];
    return answer instanceof Response ? answer : Response.json(answer);
  });
  vi.stubGlobal("fetch", send);
  return asked;
}

afterEach(() => {
  store.snapshot().account = null;
  vi.unstubAllGlobals();
});

const section = () => renderToStaticMarkup(createElement(CatervasAccountSection));

describe("reading the Catervas account", () => {
  it("asks only this computer when no account is linked", async () => {
    const asked = daemon({ "GET /api/account": none });
    await store.loadAccount();
    expect(asked).toEqual(["GET /api/account"]);
    expect(store.snapshot().account).toEqual(none);
  });

  it("also asks the account service for a linked computer, and shows what it said", async () => {
    const removed = { ...none, problem: "This computer is no longer linked to your Catervas account. Sign in again." };
    const asked = daemon({ "GET /api/account": linked, "POST /api/account/refresh": removed });
    await store.loadAccount();
    expect(asked).toEqual(["GET /api/account", "POST /api/account/refresh"]);
    expect(store.snapshot().account).toEqual(removed);
  });

  it("keeps what it knows when the daemon cannot be asked", async () => {
    store.snapshot().account = linked;
    daemon({});
    await store.loadAccount();
    expect(store.snapshot().account).toEqual(linked);
  });
});

describe("signing in and out", () => {
  it("opens a tab at once, while the press still counts, and sends it to the account service", async () => {
    const tab = { location: { href: "about:blank" }, close: vi.fn() };
    const open = vi.fn(() => tab);
    vi.stubGlobal("window", { open, location: { href: "" } });
    daemon({ "POST /api/account/sign-in": { url: "https://accounts.catervas.example/link?state=x" } });
    const started = store.signInAccount();
    // The tab is open before the daemon answered.
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    await started;
    expect(tab.location.href).toBe("https://accounts.catervas.example/link?state=x");
    expect(tab.close).not.toHaveBeenCalled();
  });

  it("watches this computer while the sign-in is under way, and stops once the computer is linked", async () => {
    vi.useFakeTimers();
    try {
      const tab = { location: { href: "about:blank" }, close: vi.fn() };
      vi.stubGlobal("window", { open: () => tab, location: { href: "" } });
      const answers: Record<string, unknown> = { "POST /api/account/sign-in": { url: "https://accounts.catervas.example/link?state=x" }, "GET /api/account": none };
      const asked: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const key = `${init?.method ?? "GET"} ${String(input)}`;
          asked.push(key);
          return Response.json(answers[key] ?? { error: "none" }, { status: key in answers ? 200 : 404 });
        }),
      );
      await store.signInAccount();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(asked.filter((each) => each === "GET /api/account")).toHaveLength(1);
      expect(store.snapshot().account).toEqual(none);
      // The person confirmed in the other tab: the next look finds the link, and the watch ends.
      answers["GET /api/account"] = linked;
      answers["POST /api/account/refresh"] = linked;
      await vi.advanceTimersByTimeAsync(2_000);
      expect(store.snapshot().account).toEqual(linked);
      const looks = asked.filter((each) => each === "GET /api/account").length;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(asked.filter((each) => each === "GET /api/account")).toHaveLength(looks);
      // Only this computer was asked while the watch ran; the account service was asked once, after the link.
      expect(asked.filter((each) => each === "POST /api/account/refresh")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops watching after half an hour when the person never confirmed", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("window", { open: () => ({ location: { href: "" }, close: vi.fn() }), location: { href: "" } });
      const asked = daemon({ "POST /api/account/sign-in": { url: "https://accounts.catervas.example/link?state=x" }, "GET /api/account": none });
      await store.signInAccount();
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      const looks = asked.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(asked).toHaveLength(looks);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes the tab again when the sign-in cannot start", async () => {
    const tab = { location: { href: "about:blank" }, close: vi.fn() };
    vi.stubGlobal("window", { open: () => tab, location: { href: "" } });
    daemon({});
    await store.signInAccount();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe("about:blank");
  });

  it("signs out and shows that no account is linked", async () => {
    store.snapshot().account = linked;
    const asked = daemon({ "POST /api/account/sign-out": none });
    await store.signOutAccount();
    expect(asked).toEqual(["POST /api/account/sign-out"]);
    expect(store.snapshot().account).toEqual(none);
  });
});

describe("the section in Settings", () => {
  it("shows nothing until the account is read, and nothing where no account is offered", () => {
    expect(section()).toBe("");
    store.snapshot().account = { ...none, offered: false, page: null };
    expect(section()).toBe("");
  });

  it("says that the account is optional and offers Sign in", () => {
    store.snapshot().account = none;
    const html = section();
    expect(html).toContain("Catervas account");
    expect(html).toContain("Not signed in");
    // The section's hint says "Optional" once; the line under the state does not say it again.
    expect(html.match(/Optional/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*>Sign in<\/button>/);
    expect(html).not.toContain("Account page");
  });

  it("names the account, links to the account page and offers Sign out", () => {
    store.snapshot().account = linked;
    const html = section();
    expect(html).toContain("sam@example.com");
    expect(html).toContain("Sam&#x27;s laptop");
    expect(html).toMatch(/<a[^>]*href="https:\/\/accounts\.catervas\.example"[^>]*>Account page<\/a>/);
    expect(html).toContain("Sign out…");
    expect(html).not.toMatch(/>Sign in<\/button>/);
  });

  it("says aloud what the person should know", () => {
    store.snapshot().account = { ...none, problem: "This computer is no longer linked to your Catervas account. Sign in again." };
    expect(section()).toMatch(/role="alert"[^>]*>This computer is no longer linked to your Catervas account\. Sign in again\.</);
  });

  it("is the first section of Settings, Accounts", () => {
    const settings = readFileSync(new URL("../src/GlobalSettings.tsx", import.meta.url), "utf8");
    expect(settings).toMatch(/<CatervasAccountSection \/>\s*<PhonesSection \/>\s*<Section\s*title="GitHub accounts"/);
  });
});
