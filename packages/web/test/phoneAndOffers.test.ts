import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EVERYTHING_OFFERED } from "@catervas/core";
import { placeOffered } from "../src/Shell";

// QA of Catervas Cloud on 7 December 2026: on a phone most places of the places grid did not open, the grid offered
// Settings and other places that the cloud does not have, and the command bar offered Settings, Discord and voice typing.
const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const cloud = { ...EVERYTHING_OFFERED, settings: false, discord: false, voice: false, email: false };

describe("the places a phone offers", () => {
  it("follow the same rule as the rail", () => {
    expect(placeOffered({ place: "jobs", label: "Schedule", icon: null }, { ...cloud, jobs: false }, true)).toBe(false);
    expect(placeOffered({ place: "board", label: "Board", icon: null, workspaceOnly: true }, cloud, true)).toBe(true);
    expect(placeOffered({ place: "board", label: "Board", icon: null, workspaceOnly: true }, cloud, false)).toBe(false);
    expect(source("Shell.tsx")).toMatch(/PLACES\.filter\(\(each\) => placeOffered\(each, state\.offers, inWorkspace\)\)/);
    expect(source("Shell.tsx")).toMatch(/state\.offers\.settings \? \[\{ place: "settings"/);
  });

  it("bring the page forward when a place is chosen, also when it was already open", () => {
    expect(source("Shell.tsx")).toMatch(/openPlace\(each\.place, space\);\s*\/\/[^\n]*\n\s*onShown\?\.\(\);/);
    expect(source("App.tsx")).toMatch(/onShowPage=\{\(\) => setNarrow\("agent"\)\}/);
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
