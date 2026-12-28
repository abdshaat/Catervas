import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sidebarPlaces } from "../src/Sidebar";

// QA of 7 December 2026: on a phone most places of the places grid did not open.
const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

describe("the places the sidebar lists", () => {
  it("are the same on a wide screen and on a phone", () => {
    // Since 16 December 2026 one sidebar lists the places on every screen; a phone shows the same sidebar over the page.
    // Artifacts took the place of Pages and Design System, and Settled the place of the Board, on 19 December 2026.
    expect(sidebarPlaces(true, true)).toEqual(["home", "waiting", "settled", "artifacts", "jobs"]);
    expect(sidebarPlaces(true, false)).not.toContain("artifacts");
    // The agents in no workspace keep only Home and Waiting on you.
    expect(sidebarPlaces(false, false)).toEqual(["home", "waiting"]);
  });

  it("bring the page forward when a place is chosen, also when it was already open", () => {
    expect(source("Sidebar.tsx")).toMatch(/openPlace\(place, space\);\s*onShown\(\);/);
    expect(source("App.tsx")).toMatch(/onShown=\{\(\) => setNarrow\("agent"\)\}/);
  });
});
