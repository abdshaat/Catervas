import { describe, expect, it } from "vitest";
import { fitInside, keepableLogo, LOGO_TEXT_LIMIT, logoFileProblem } from "../src/workspaceLogo";
import { LOGO_LIMIT } from "@catervas/core";

describe("a workspace's logo", () => {
  it("fits a picture inside the square, keeping its shape, in the middle", () => {
    expect(fitInside(1000, 500)).toEqual({ x: 0, y: 32, width: 128, height: 64 });
    expect(fitInside(300, 600)).toEqual({ x: 32, y: 0, width: 64, height: 128 });
    expect(fitInside(128, 128)).toEqual({ x: 0, y: 0, width: 128, height: 128 });
    // A small picture grows to at most twice its size, so it stays sharp.
    expect(fitInside(16, 16)).toEqual({ x: 48, y: 48, width: 32, height: 32 });
    // An SVG without a size of its own fills the square.
    expect(fitInside(0, 0)).toEqual({ x: 0, y: 0, width: 128, height: 128 });
  });

  it("keeps only what the daemon keeps", () => {
    expect(LOGO_TEXT_LIMIT).toBe(LOGO_LIMIT);
    expect(keepableLogo("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(keepableLogo("data:image/webp;base64,UklGRg==")).toBe(true);
    expect(keepableLogo("data:image/svg+xml;base64,PHN2Zy8+")).toBe(false);
    expect(keepableLogo(`data:image/png;base64,${"A".repeat(LOGO_LIMIT)}`)).toBe(false);
  });

  it("says why a chosen file cannot be a logo", () => {
    expect(logoFileProblem({ type: "image/svg+xml", size: 2_000 })).toBeNull();
    expect(logoFileProblem({ type: "application/pdf", size: 2_000 })).toBe("Choose a PNG, JPEG, WebP, GIF or SVG picture.");
    expect(logoFileProblem({ type: "image/png", size: 11 * 1024 * 1024 })).toMatch(/larger than 10 MB/);
  });
});
