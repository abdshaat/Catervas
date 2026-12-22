import { readdirSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Chooser } from "../src/Chooser";

it("uses the dashboard list instead of an operating system menu on every screen", () => {
  const src = new URL("../src/", import.meta.url);
  const screens = readdirSync(src, { recursive: true }).filter((file) => file.endsWith(".tsx"));
  expect(screens.filter((file) => /<select\b/.test(readFileSync(new URL(file, src), "utf8")))).toEqual([]);
});

it("shows the program symbol in the field even when two programs have the same label", () => {
  const choices = ["claude-code", "codex"].map((value) => ({ name: "Writer", value, program: value }));
  for (const [value, program] of [["claude-code", "claude"], ["codex", "codex"]] as const) {
    const html = renderToStaticMarkup(createElement(Chooser, {
      label: "Program", value, choices, look: "field", onChange: () => {},
    }));
    expect(html).toContain('data-program="' + program + '"');
    expect(html).toContain('width="18"');
  }
});
