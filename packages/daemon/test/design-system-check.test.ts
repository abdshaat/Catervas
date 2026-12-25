import { describe, expect, it } from "vitest";
import { checksOf, namesOutside, unknownNames } from "../src/design-system-check.js";
import { designCss, slugOf, type DesignEntry } from "../src/design-system.js";

/*
 * What the Design System looks for by itself: a font that is named but not there, a name in code that the design
 * system does not have, and a colour or a font written in code that is not one of its own (25 December 2026).
 */

const entry = (section: DesignEntry["section"], name: string, data: Record<string, unknown>): DesignEntry => ({ id: `${section}-${slugOf(name)}`, section, name, slug: slugOf(name), position: 1, data, changedAt: 0, changedBy: null });
const code = (html: string, css = "", js = "") => entry("components", "Part", { html, css, js });

const tokens = [
  entry("colours", "Ink", { light: "#14161A", dark: "#f7f4ee" }),
  entry("colours", "Hover", { light: "rgb(20 22 26 / 0.05)" }),
  entry("spacing", "Small", { value: "8px" }),
  entry("typography", "Body", { family: "'Inter', sans-serif", size: "15px" }),
  entry("animations", "Fast", { kind: "speed", value: "120ms" }),
  entry("assets", "Logo", { kind: "logo", svg: "<svg/>" }),
];

describe("names in code that the design system does not have", () => {
  it("are found in the CSS, the HTML and the script, each once", () => {
    const found = unknownNames(
      code(
        `<p class="big ds-text-title ds-text-body" style="color: var(--ds-color-run)">Hi</p><img src="asset:photo"><img src="asset:logo"><img src='asset:Logo'>`,
        ".a { color: var(--ds-color-run); padding: var( --ds-space-small ); margin: var(--ds-space-huge) }",
        "el.style.color = 'var(--ds-color-wait)'",
      ),
      tokens,
    );
    expect(found).toEqual(["--ds-color-run", "--ds-space-huge", "--ds-color-wait", "ds-text-title", "asset:photo"]);
  });

  it("leave out a name with a value to use in its place, and a name the code makes itself", () => {
    expect(unknownNames(code("", ".a { --ds-color-mine: red; color: var(--ds-color-mine); background: var(--ds-color-gone, #fff) }"), tokens)).toEqual([]);
  });
});

describe("variables of the project's own", () => {
  const rule = code("<p style='gap: var(--space-2)'>Hi</p>", ".a { padding: var(--space-3); color: var(--ink, #111); margin: var(--mine) } .b { --mine: 1px }");

  it("are named when nothing sets them, because the project's style sheet is not there or lacks them", () => {
    expect(unknownNames(rule, tokens)).toEqual(["--space-3", "--space-2"]);
    expect(unknownNames(rule, tokens, ":root { --space-2: 8px }")).toEqual(["--space-3"]);
    expect(checksOf([...tokens, rule], ":root { --space-2: 8px; }").names).toEqual({ [rule.id]: ["--space-3"] });
  });

  it("are left out when the style sheet, the code of another item, a script or a package sets them", () => {
    expect(unknownNames(rule, [...tokens, entry("components", "Base", { html: "<i></i>", css: ":root{--space-3:16px}" })], "@property --space-2 { syntax: '*'; inherits: true }")).toEqual([]);
    expect(unknownNames(code("", ".a { height: var(--tall); width: var(--radix-select-width) }", "el.style.setProperty('--tall', '3px')"), tokens)).toEqual([]);
    expect(unknownNames(code("", ".a { color: var(--color-red-500); gap: var(--gap) }"), tokens, '@import "tailwindcss";')).toEqual(["--gap"]);
  });
});

describe("values in code that are not from the design system", () => {
  it("are the colours and the fonts written out, with how often each stands there", () => {
    const outside = namesOutside(
      code(`<b style="color:#FF0000">x</b><svg fill="#ff0000"></svg>`, ".a { color: #14161a; background: rgb(20 22 26 / 0.05); border: 1px solid #f00; font-family: 'Lobster', serif; } .b { font-family: Inter, monospace; font: inherit }"),
      tokens,
    );
    expect(outside).toEqual({ colours: [{ value: "#ff0000", count: 3 }], fonts: ["Lobster"] });
  });

  it("leave out black and white, a shadow's colours, an address and a link to a part of the page", () => {
    expect(namesOutside(code(`<a href="#abc">x</a>`, ".a { color: #fff; background: #000 url('data:image/svg+xml,%23ff0000#aaa'); box-shadow: 0 1px 2px rgb(1 2 3 / 0.2) } #bad { top: 0 }"), tokens)).toEqual({ colours: [], fonts: [] });
  });
});

describe("what the screen and the agent are told about a design system", () => {
  it("names the fonts that no file of the design system gives, once each, and leaves out those of every computer", () => {
    const entries = [
      ...tokens,
      entry("typography", "Title", { family: '"Inter", serif', size: "20px" }),
      entry("typography", "Code", { family: "ui-monospace, monospace", size: "13px" }),
      entry("typography", "Plain", { family: "Arial, sans-serif", size: "13px" }),
      entry("typography", "Brand", { family: "Geist, sans-serif", size: "13px" }),
      entry("assets", "Geist file", { kind: "font", family: '"Geist"', dataUrl: "data:font/woff2;base64,AAAA" }),
    ];
    expect(checksOf(entries).fonts).toEqual(["Inter"]);
  });

  it("names the items of code with names that are not there, by the id of the item", () => {
    const broken = code("", ".a { color: var(--ds-color-run) }");
    expect(checksOf([...tokens, broken, entry("mockups", "Fine", { html: "<p>Hi</p>" })]).names).toEqual({ [broken.id]: ["--ds-color-run"] });
  });
});

describe("a stroke in the dark look", () => {
  it("takes its own colour there, and a stroke without one stays as it is", () => {
    const css = designCss([entry("strokes", "Line", { width: "1px", colour: "#dddddd", dark: "#333333" }), entry("strokes", "Focus", { width: "2px", style: "dashed", colour: "#2450c8" })]);
    expect(css).toContain("--ds-stroke-line: 1px solid #dddddd;");
    expect(css).toMatch(/\[data-theme="dark"\] \{\n {2}--ds-stroke-line: 1px solid #333333;\n\}/);
  });
});
