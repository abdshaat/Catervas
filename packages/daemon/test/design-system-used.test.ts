import { describe, expect, it } from "vitest";
import { designCss, slugOf, type DesignEntry } from "../src/design-system.js";
import { withoutUnusedFiles } from "../src/design-system-used.js";

const item = (section: DesignEntry["section"], name: string, data: Record<string, unknown>): DesignEntry => ({
  id: `${section}-${name}`, section, name, slug: slugOf(name), position: 0, data, changedAt: 0, changedBy: null,
});
const picture = (name: string) => item("assets", name, { kind: "picture", dataUrl: `data:image/png;base64,${slugOf(name)}` });
const font = (family: string) => item("assets", `Font ${family}`, { kind: "font", family, dataUrl: `data:font/woff2;base64,${slugOf(family)}` });

const system: DesignEntry[] = [
  item("colours", "Ink", { light: "#111", dark: "#eee" }),
  item("typography", "Body", { family: "'Inter', sans-serif", size: "14px" }),
  item("typography", "Title", { family: "Fraunces, serif", size: "24px" }),
  picture("Logo"), picture("Logo mark"), picture("Hero"),
  font("'Inter'"), font("Fraunces"), font("'Space Mono'"),
];
const PICTURES = ["Logo", "Logo mark", "Hero"];
const FONTS = ["Font 'Inter'", "Font Fraunces", "Font 'Space Mono'"];

/** The names of the assets that a preview with this code holds. */
const held = (code: string, entries = system) => withoutUnusedFiles(entries, code).filter((entry) => entry.section === "assets").map((entry) => entry.name);

describe("the pictures and fonts that a preview of a design system holds", () => {
  it("are none when the item uses none", () => {
    expect(held('<button style="color:var(--ds-color-ink)">Save</button>')).toEqual([]);
  });

  it("leave every other value as it is", () => {
    const kept = withoutUnusedFiles(system, "<p>Hello</p>");
    expect(kept).toEqual(system.filter((entry) => entry.section !== "assets"));
    expect(designCss(kept)).toContain(".ds-text-body");
  });

  it.each([
    ["a picture in a style", '<p style="background:var(--ds-asset-hero)">', ["Hero"]],
    ["a picture whose name begins as another one", "background: var(--ds-asset-logo)", ["Logo", "Logo mark"]],
    ["a picture with an end that a script adds", '"--ds-asset-logo-" + kind', ["Logo mark"]],
    ["a type style", '<p class="ds-text-body">', ["Font 'Inter'"]],
    ["the variable of a type style", "font-family: var(--ds-font-title-family)", ["Font Fraunces"]],
    ["the name of a font", 'context.font = "16px Space Mono"', ["Font 'Space Mono'"]],
    ["the first word of the name of a font", '"16px Space " + kind', ["Font 'Space Mono'"]],
    ["the name of a font in other capitals", "font-family: INTER", ["Font 'Inter'"]],
  ])("are those that it uses: %s", (_, code, names) => {
    expect(held(code)).toEqual(names);
  });

  it.each([
    ["a picture's name from a script", '"--ds-asset-" + name', [...PICTURES]],
    ["a type style's name from a script", '`ds-text-${name}`', ["Font 'Inter'", "Font Fraunces"]],
    ["the kind of value from a script", '"--ds-" + kind + "-" + name', [...PICTURES, "Font 'Inter'", "Font Fraunces"]],
    ["the start of a name alone", '["--ds", kind, name].join("-")', [...PICTURES, ...FONTS]],
    ["a script that reads the rules of the page", "document.styleSheets[0].cssRules", [...PICTURES, ...FONTS]],
    ["a script that reads the text of the rules", 'document.querySelector("style").textContent', [...PICTURES, ...FONTS]],
    ["a script that finds the rules inside the head", 'document.querySelector("head > style").textContent', [...PICTURES, ...FONTS]],
    ["a letter written as a number in a script", '"--\\u0064s-asset-logo"', [...PICTURES, ...FONTS]],
    ["a letter written as a number in HTML", '<p style="background:var(--&#100;s-asset-logo)">', [...PICTURES, ...FONTS]],
    ["a script that reads the fonts of the page", "document.fonts.forEach(show)", [...PICTURES, ...FONTS]],
    ["the start of a name in a value of its own", 'const start = "ds"; `--${start}-asset-hero`', [...PICTURES, ...FONTS]],
    ["a name that a script puts together from its first sign", '"--" + name', [...PICTURES, ...FONTS]],
    ["the name of a font with a sign written as a number", ".a{font-family:Fraunce\\73}", [...PICTURES, ...FONTS]],
    ["the name of a font with a sign written as a number, in short", '.a{font:18px "\\49 nter"}', [...PICTURES, ...FONTS]],
    ["a sign written as a number in CSS", ".a{background:var(--ds-\\61sset-logo)}", [...PICTURES, ...FONTS]],
  ])("are all that it can use, with %s", (_, code, names) => {
    expect(held(code)).toEqual(names);
  });

  it.each([
    ["names of values", "ds-"],
    ["the word font", "font "],
    ["signs written as a number", "\\1 "],
  ])("are found quickly in a long text of %s", (_, piece) => {
    const started = performance.now();
    held(piece.repeat(400_000 / piece.length));
    // Reading on to the end of the text for each piece took more than a minute.
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("are all fonts when a type style takes its font from another value", () => {
    expect(held("<p>", [...system, item("typography", "Note", { family: "var(--ds-font-body-family)", size: "12px" })])).toEqual(FONTS);
  });

  it("are those that another value uses", () => {
    expect(held("<p>", [...system, item("colours", "Ground", { light: "var(--ds-asset-hero)" })])).toEqual(["Hero"]);
  });

  it("are not the other fonts of a family with the same first word", () => {
    const more = [...system, font("Inter Display"), font("Inter Tight")];
    expect(held('<p class="ds-text-body">', more)).toEqual(["Font 'Inter'"]);
    expect(held("font-family: 'Inter Tight'", more)).toEqual(["Font 'Inter'", "Font Inter Tight"]);
    expect(held('font = "Inter " + kind', more)).toEqual(["Font 'Inter'", "Font Inter Display", "Font Inter Tight"]);
  });

  it("are the font whose name two values make", () => {
    expect(held('const base = "Inter"; const kind = "Display"; use(`${base} ${kind}`);', [...system, font("Inter Display")])).toEqual(["Font 'Inter'", "Font Inter Display"]);
  });

  it.each(["'Avenir-Next'", "Fira_Code"])("are found by a name such as %s", (family) => {
    expect(held("<p>", [...system, font(family)])).toEqual([]);
    expect(held(`<p style="font-family:${family.replaceAll("'", "")}">`, [...system, font(family)])).toEqual([`Font ${family}`]);
  });

  it.each(["\"Tom's Hand\"", "C&C", "Ünï", "日本 フォント", "\\33 270 Nerd", "A.B (C) [D] $1 *"])("hold a font with a name that code can write in several ways, such as %s", (family) => {
    expect(held("<p>", [...system, font(family)])).toEqual([`Font ${family}`]);
  });

  it("hold a font that a browser gives a button by itself", () => {
    expect(held("<button>Save</button>", [...system, font("Arial"), font("'Times New Roman'")])).toEqual(["Font Arial", "Font 'Times New Roman'"]);
  });

  it("hold a font whose name cannot be read", () => {
    expect(held("<p>", [...system, font("serif".repeat(30))])).toEqual([`Font ${"serif".repeat(30)}`]);
  });
});
