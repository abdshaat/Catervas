import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHAT_MIN, clampPanelWidth, PANEL_DEFAULT, PANEL_MAX, PANEL_MIN, rememberedPanelWidth, roomForPanel, savePanelWidth } from "../src/chatPanelWidth";

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

// The owner asked on 19 December 2026 that the Progress panel beside the chat can be made wider or narrower.
describe("the width of the Progress panel", () => {
  it("stays between the narrowest and the widest, in whole pixels", () => {
    expect(clampPanelWidth(100)).toBe(PANEL_MIN);
    expect(clampPanelWidth(5000)).toBe(PANEL_MAX);
    expect(clampPanelWidth(450.6)).toBe(451);
    expect(clampPanelWidth(Number.NaN)).toBe(PANEL_DEFAULT);
  });

  it("leaves the chat its least width beside the panel, and a strip of the chat in sight over it", () => {
    // 1280 px of chat area beside the panel: the chat keeps 420 px, so the panel grows to 720 at most.
    expect(roomForPanel(1280, true)).toBe(PANEL_MAX);
    expect(roomForPanel(900, true)).toBe(900 - CHAT_MIN);
    expect(clampPanelWidth(700, roomForPanel(900, true))).toBe(480);
    // A small area still shows the panel whole.
    expect(roomForPanel(500, true)).toBe(PANEL_MIN);
    // Over the chat, on a narrower screen, 48 px of the chat stay in sight.
    expect(roomForPanel(600, false)).toBe(552);
  });

  it("starts at the old width of 24rem when nothing was saved, and survives a browser that keeps nothing", () => {
    expect(PANEL_DEFAULT).toBe(384);
    expect(rememberedPanelWidth()).toBe(PANEL_DEFAULT);
    expect(() => savePanelWidth(500)).not.toThrow();
  });

  it("has an edge that the pointer drags and the keyboard moves, and a double press that gives back the first width", () => {
    const panel = read("ChatPanel.tsx");
    expect(panel).toContain("style={{ width: size.width }}");
    expect(panel).not.toContain("w-[24rem]");
    expect(panel).toMatch(/role="separator"\s+aria-orientation="vertical"\s+aria-label="Width of the progress panel"/);
    expect(panel).toMatch(/aria-valuenow=\{size\.width\}\s+tabIndex=\{0\}/);
    expect(panel).toContain("target.setPointerCapture(event.pointerId);");
    expect(panel).toMatch(/event\.key === "ArrowLeft" \? size\.width \+ step/);
    expect(panel).toContain("onDoubleClick={() => size.set(PANEL_DEFAULT, true)}");
    // The width is kept in the panel, not the chat, so that a drag does not draw the whole chat again.
    expect(read("Chat.tsx")).not.toContain("usePanelWidth");
  });
});
