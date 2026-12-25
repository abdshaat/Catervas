import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

it("starts the device button's spoken name with the computer and its visible status", () => {
  const view = read("dashboard/workspace.tsx");
  const button = view.split("aria-expanded={devices}")[1]?.split("</button>")[0];
  expect(button).toContain("{computer}");
  expect(button).toContain("{connectionLabel}");
  expect(button).toContain('<span className="sr-only">Device status</span>');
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
  expect(read("dashboard/workspace.tsx")).toContain('href="/passkey" target="_blank" rel="noopener noreferrer"');
});
