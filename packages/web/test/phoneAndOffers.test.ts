import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import { sidebarPlaces } from "../src/Sidebar";

// QA of Catervas Cloud on 7 December 2026: on a phone most places of the places grid did not open, the grid offered
// Settings and other places that the cloud does not have, and the command bar offered Settings, Discord and voice typing.
const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const cloud = { ...EVERYTHING_OFFERED, settings: false, discord: false, voice: false };

describe("the places the sidebar offers", () => {
  it("follow what this host offers, on a wide screen and on a phone alike", () => {
    // Since 16 December 2026 one sidebar lists the places on every screen; a phone shows the same sidebar over the page.
    // Artifacts took the place of Pages and Design System on 19 December 2026.
    expect(sidebarPlaces(cloud, true, true)).toEqual(["home", "waiting", "board", "artifacts", "jobs"]);
    expect(sidebarPlaces({ ...cloud, jobs: false }, true, true)).not.toContain("jobs");
    // A host without design systems still lists its pages under Artifacts.
    expect(sidebarPlaces({ ...cloud, designSystem: false }, true, true)).toContain("artifacts");
    expect(sidebarPlaces(cloud, true, false)).not.toContain("artifacts");
    // The agents in no workspace keep only Home and Waiting on you.
    expect(sidebarPlaces(cloud, false, false)).toEqual(["home", "waiting"]);
    // Where agents are not offered, nothing waits on the person.
    expect(sidebarPlaces({ ...cloud, agents: false }, true, true)).not.toContain("waiting");
    // Settings show only where this host has them (the cloud has none, 7 December 2026), or for a workspace.
    expect(source("Sidebar.tsx")).toMatch(/\{\(offers\.settings \|\| group\) && \(/);
  });

  it("bring the page forward when a place is chosen, also when it was already open", () => {
    expect(source("Sidebar.tsx")).toMatch(/openPlace\(place, space\);\s*onShown\(\);/);
    expect(source("App.tsx")).toMatch(/onShown=\{\(\) => setNarrow\("agent"\)\}/);
  });

  it("let a card's details and its timeline scroll together on a phone", () => {
    expect(source("CardWindow.tsx")).toContain("max-md:block max-md:overflow-y-auto md:grid");
  });
});

describe("the command bar", () => {
  it("lists only the places this host offers", () => {
    const bar = source("CommandBar.tsx");
    expect(bar).toMatch(/state\.offers\.settings \? \[\] : \["settings", "settings-accounts", "settings-backups", "settings-check"\]/);
    expect(bar).toMatch(/state\.offers\.discord \? \[\] : \["discord"\]/);
    expect(bar).toMatch(/state\.offers\.voice \? \[\] : \["voice"\]/);
  });
});
