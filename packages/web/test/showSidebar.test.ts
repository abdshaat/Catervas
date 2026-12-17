import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

describe("bringing a hidden sidebar back", () => {
  it("shows a button at the top left while the sidebar is hidden on a wide screen", () => {
    // The owner hid the sidebar on 2026-11-25 and found nothing on screen that brought it back. Since the redesign
    // of 16 December 2026 there is no top bar, so the button sits at the top left of the page by itself.
    const app = read("App.tsx");
    expect(app).toMatch(/\{!noRail && railHidden && <ShowSidebarButton onShow=\{\(\) => setRailHidden\(false\)\} \/>\}/);
    const sidebar = read("Sidebar.tsx");
    expect(sidebar).toMatch(/export function ShowSidebarButton[\s\S]*?onClick=\{onShow\}[\s\S]*?aria-label="Show the sidebar"/);
  });
});
