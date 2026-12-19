import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

// The owner said yes on 19 December 2026: an agent's settings opened in three places (the Customize tab, and a panel
// from the menu's Settings and Details). Only the Customize tab stays, and the menu items open it.
describe("an agent's settings in one place", () => {
  it("opens the Customize tab on the section asked for, instead of a panel over the page", () => {
    const store = read("store.ts");
    expect(store).toMatch(/openSettings\(agentId: string[\s\S]*?this\.set\(\{ settingsPanel: [\s\S]*?void this\.selectAgent\(agentId, "customize"\)/);
    const app = read("App.tsx");
    expect(app).not.toMatch(/function SettingsPanel\(/);
    expect(app).not.toMatch(/<SettingsPanel/);
  });

  it("lets the Customize tab take the section and the delete question, and ask again for the same section", () => {
    const app = read("App.tsx");
    const page = app.slice(app.indexOf("function CustomizePage"));
    expect(page).toMatch(/setAsk\(\(before\) => \(\{ section: asked\.section, confirmDelete: asked\.confirmDelete === true, n: before\.n \+ 1 \}\)\)/);
    expect(page).toMatch(/startSection=\{ask\.section\}\s*askedAt=\{ask\.n\}\s*confirmDelete=\{ask\.confirmDelete\}/);
    const settings = read("Settings.tsx");
    expect(settings).toMatch(/useEffect\(\(\) => setSection\(startSection\), \[startSection, askedAt\]\)/);
    expect(settings).toMatch(/useEffect\(\(\) => setConfirming\(confirmDelete\), \[agent\.id, confirmDelete, askedAt\]\)/);
  });
});
