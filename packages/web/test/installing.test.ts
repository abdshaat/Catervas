import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InstallFailed, clock } from "../src/Installing";
import { store } from "../src/store";

/* What a person sees when an agent program cannot be installed (customer review, 22 December 2026). */
const problem = { words: "Claude Code is not installed yet. The disk of this computer is full.", output: "tar: write error", answered: true };

describe("an installation that failed", () => {
  it("says why, offers one press and the command, and hides the installer's own words", () => {
    const page = renderToStaticMarkup(createElement(InstallFailed, { problem, command: "curl x | bash", onRetry: vi.fn() }));
    expect(page).toContain("The disk of this computer is full.");
    expect(page).toContain("Try again");
    expect(page).toContain("curl x | bash");
    expect(page).toContain("Copy command");
    expect(page).toMatch(/<details(?![^>]*open)[^>]*>.*tar: write error/s);
  });

  it("shows nothing that is not there", () => {
    const page = renderToStaticMarkup(createElement(InstallFailed, { problem: { ...problem, output: null }, command: null }));
    expect(page).not.toContain("terminal");
    expect(page).not.toContain("What the installer said");
    expect(page).not.toContain("Try again");
  });

  it("shows no command when Catervas itself does not answer", () => {
    const page = renderToStaticMarkup(createElement(InstallFailed, { problem: { words: "Catervas is not answering.", output: null, answered: false }, command: "curl x | bash" }));
    expect(page).not.toContain("curl");
  });

  it("counts the time as a clock does", () => {
    expect([0, 9, 65, 600].map(clock)).toEqual(["0:00", "0:09", "1:05", "10:00"]);
  });
});

describe("asking Catervas to install a program", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("asks again when the browser gave up on the answer, because the installation goes on", async () => {
    vi.useFakeTimers();
    let asks = 0;
    vi.stubGlobal("fetch", async (route: string) => {
      if (!route.includes("/install")) return new Response("[]");
      if (++asks === 1) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ error: problem.words, output: problem.output }), { status: 502 });
    });
    const answer = store.installHarness("claude-code");
    await vi.advanceTimersByTimeAsync(2000);
    expect(await answer).toEqual(problem);
    expect(asks).toBe(2);
  });
});
