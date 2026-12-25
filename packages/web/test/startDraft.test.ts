import { afterEach, describe, expect, it, vi } from "vitest";
import { readStartField, writeStartField, clearStartDraft } from "../src/startDraft";

describe("the first project in one browser tab", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the name, message and chosen plan together until the project exists", () => {
    const values = new Map([["catervas.start-message", "Draft the welcome page"], ["other", "keep"]]);
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key),
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    writeStartField("name", "Catervas website");
    writeStartField("program", "codex");
    expect(readStartField("message")).toBe("Draft the welcome page");
    expect(readStartField("name")).toBe("Catervas website");
    expect(readStartField("program")).toBe("codex");
    writeStartField("name", "");
    expect(readStartField("name")).toBe("");
    clearStartDraft();
    expect([...values]).toEqual([["other", "keep"]]);
  });

  it("still allows setup when browser storage is unavailable", () => {
    vi.stubGlobal("sessionStorage", null);
    writeStartField("name", "Catervas");
    expect(readStartField("name")).toBe("");
    clearStartDraft();
  });
});
