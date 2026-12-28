import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

it("starts the device button's spoken name with the computer and its visible status", () => {
  const foot = read("dashboard/side.tsx").split('className="d-side-foot"')[1]?.split("</footer>")[0];
  expect(foot).toContain("aria-label={`${computer}, ${words}. Devices and account`}");
  expect(foot).toContain("<span>{computer}</span>");
  expect(foot).toMatch(/<small>[\s\S]*\{words\}[\s\S]*<\/small>/);
});

// Fixes from the dashboard audit of 18 December 2026.
describe("small accessibility fixes from the audit of 18 December 2026", () => {
  it("starts the workspace switcher's spoken name with the words on it, so that voice control finds it", () => {
    expect(read("Sidebar.tsx")).toContain("aria-label={`${name}. Switch workspace`}");
  });

  it("shows a menu symbol, not a back arrow, on the phone's button that opens the sidebar", () => {
    for (const file of ["App.tsx", "Groups.tsx", "DeletedPages.tsx"]) {
      const source = read(file);
      const buttons = source.split('aria-label="Show the sidebar"').slice(1).map((part) => part.slice(0, 200));
      expect(buttons.length).toBeGreaterThan(0);
      for (const button of buttons) expect(button).toMatch(/<MenuIcon size=\{16\} aria-hidden \/>/);
    }
  });

  it("makes the small ⓘ buttons at least 24 pixels square", () => {
    const settings = read("Settings.tsx");
    const tip = settings.slice(settings.indexOf("export function InfoTip"));
    expect(tip).toMatch(/inline-flex size-6 items-center/);
  });
});

it("opens passkey protection on the account service without handing it the dashboard tab", () => {
  expect(read("dashboard/places.tsx")).toContain('href="/passkey" target="_blank" rel="noopener noreferrer"');
});
