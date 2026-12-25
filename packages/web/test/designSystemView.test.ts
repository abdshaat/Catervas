import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DidNotRun } from "../src/DesignSystemPreview";
import { changeWords, groundOf, seenWidth, valueWords,
  barOf,
  colourGroups,
  contrast,
  contrastGrade,
  copyName,
  findEntries,
  mockupState,
  pageColours,
  previewScale,
  usersOf,
  withShownAt,
  type DesignEntry,
  type DesignSystemView,
} from "../src/designSystemApi";
import { designTokens } from "../src/designTokens";

const entry = (section: DesignEntry["section"], name: string, data: Record<string, unknown> = {}): DesignEntry => ({
  id: `${section}-${name}`,
  section,
  name,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  position: 1,
  data,
  changedAt: 0,
  changedBy: null,
});
const view = (entries: DesignEntry[]) => ({ system: { id: "dsy_1", name: "Bakery" }, entries, comments: [], sections: {} }) as unknown as DesignSystemView;

describe("the card of a screen that did not run", () => {
  it("says so in words that can be read, with the reason", () => {
    const card = renderToStaticMarkup(createElement(DidNotRun, { words: "plans is not defined" }));
    expect(card).toContain("This screen did not run");
    expect(card).toContain(">plans is not defined<");
  });
});

describe("a preview in the room it has", () => {
  it("shrinks a wide screen to the room, and never makes a small one larger", () => {
    expect(previewScale({ width: 1440, height: 900, room: 720 })).toBe(0.5);
    expect(previewScale({ width: 390, height: 844, room: 720 })).toBe(1);
  });

  it("also keeps to a height, where one is given, and shows full size when asked", () => {
    expect(previewScale({ width: 390, height: 844, room: 720, maxHeight: 211 })).toBe(0.25);
    expect(previewScale({ width: 1440, height: 900, room: 720, full: true })).toBe(1);
    expect(previewScale({ width: 1440, height: 900, room: null })).toBe(1);
  });
});

describe("the colours in their groups", () => {
  it("keeps the order in which the groups first come, and puts colours without a group last", () => {
    const groups = colourGroups([entry("colours", "Ink", { group: "Neutral" }), entry("colours", "Odd"), entry("colours", "Mint", { group: "Brand" }), entry("colours", "Paper", { group: "neutral" })]);
    expect(groups.map((group) => [group.name, group.entries.map((each) => each.name)])).toEqual([
      ["Neutral", ["Ink", "Paper"]],
      ["Brand", ["Mint"]],
      ["Other", ["Odd"]],
    ]);
  });

  it("has no headings when no colour names a group", () => {
    expect(colourGroups([entry("colours", "Ink"), entry("colours", "Paper")]).map((group) => group.name)).toEqual([null]);
  });
});

describe("the page colour that a see-through colour is drawn on", () => {
  it("is the colour most others sit on, else one named after a page, else white and near black", () => {
    const paper = entry("colours", "Card", { light: "#fffdf8", dark: "#1b1e23" });
    expect(pageColours([paper, entry("colours", "Ink", { on: "card" }), entry("colours", "Muted", { on: "Card" }), entry("colours", "Label", { on: "Ink" })])).toEqual({ light: "#fffdf8", dark: "#1b1e23" });
    expect(pageColours([entry("colours", "Canvas", { light: "#fafafa" })])).toEqual({ light: "#fafafa", dark: "#fafafa" });
    expect(pageColours([entry("colours", "Mint", { light: "#0f0" })])).toEqual({ light: "#ffffff", dark: "#14161a" });
  });
});

describe("contrast", () => {
  it("counts a see-through colour as it looks on the page", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 1);
    // Half black on white is a middle grey, which is far less than black.
    expect(contrast("rgb(0 0 0 / 0.5)", "#ffffff")).toBeLessThan(6);
    // Ink on a nearly clear hover colour is still ink on the page under it.
    expect(contrast("#14161a", "rgb(20 22 26 / 0.05)", "#ffffff")).toBeGreaterThan(14);
  });

  it("is told in plain words", () => {
    expect(contrastGrade(8).label).toBe("Easy to read");
    expect(contrastGrade(4.6).label).toBe("Easy to read");
    expect(contrastGrade(3.2)).toEqual({ label: "Large text only", good: false });
    expect(contrastGrade(2)).toEqual({ label: "Hard to read", good: false });
  });
});

describe("finding an item", () => {
  const all = [
    entry("components", "Buttons", { description: "Primary and quiet" }),
    entry("colours", "Button blue", { light: "#1f6feb", usage: "The main action" }),
    entry("mockups", "Home", { description: "A big button in the middle" }),
    entry("spacing", "Small", { value: "8px" }),
  ];
  const found = (words: string) => findEntries(view(all), words).map((each) => each.name);

  it("looks at the name first, then at what the item says about itself, in the order of the sections", () => {
    expect(found("button")).toEqual(["Button blue", "Buttons", "Home"]);
    expect(found("main blue")).toEqual(["Button blue"]);
  });

  it("finds a value and the name that code uses", () => {
    expect(found("#1F6FEB")).toEqual(["Button blue"]);
    expect(found("--ds-space-small")).toEqual(["Small"]);
    expect(found("  ")).toEqual([]);
  });
});

describe("the name that code uses for an item", () => {
  it("is there for every value", () => {
    expect(copyName(entry("colours", "Ink"))).toBe("var(--ds-color-ink)");
    expect(copyName(entry("typography", "Body"))).toBe("ds-text-body");
    expect(copyName(entry("spacing", "Small"))).toBe("var(--ds-space-small)");
    expect(copyName(entry("radius", "Card"))).toBe("var(--ds-radius-card)");
    expect(copyName(entry("shadows", "Pop"))).toBe("var(--ds-shadow-pop)");
    expect(copyName(entry("strokes", "Line"))).toBe("var(--ds-stroke-line)");
    expect(copyName(entry("animations", "Fast", { kind: "speed", value: "1s" }))).toBe("var(--ds-motion-fast)");
    expect(copyName(entry("components", "Buttons"))).toBeNull();
  });
});

describe("a space as a bar", () => {
  it("is drawn at its size, and says when it is longer than the row", () => {
    expect(barOf("8px")).toEqual({ width: "8px", cut: false });
    expect(barOf("1.5rem")).toEqual({ width: "1.5rem", cut: false });
    expect(barOf("720px")).toEqual({ width: "240px", cut: true });
    expect(barOf("clamp(1rem, 4vw, 3rem)")).toEqual({ width: "clamp(1rem, 4vw, 3rem)", cut: false });
  });
});

describe("the state of a mockup", () => {
  it("is what it says, and none when it says nothing that Catervas knows", () => {
    expect(mockupState(entry("mockups", "Home", { state: "approved" }))).toBe("approved");
    expect(mockupState(entry("mockups", "Home", { state: "lost" }))).toBeNull();
    expect(mockupState(entry("components", "Home", { state: "approved" }))).toBeNull();
  });
});

describe("the values as a file of design tokens", () => {
  const { file, left } = designTokens(
    view([
      entry("colours", "Ink", { light: "#14161a", dark: "#f7f4ee", usage: "Text" }),
      entry("colours", "Hover", { light: "rgb(20 22 26 / 0.5)" }),
      entry("spacing", "Small", { value: "8px" }),
      entry("spacing", "Fluid", { value: "clamp(1rem, 4vw, 3rem)" }),
      entry("radius", "Card", { value: "12px" }),
      entry("animations", "Fast", { kind: "speed", value: "0.12s" }),
      entry("animations", "Out", { kind: "easing", value: "cubic-bezier(0.2, 0, 0, 1)" }),
      entry("typography", "Body", { family: "'Inter', sans-serif", size: "15px", weight: "600", lineHeight: "1.5" }),
      entry("shadows", "Pop", { value: "0 8px 24px rgb(20 22 26 / 0.12), 0 1px 3px #000000" }),
    ]),
  );
  const tokens = file as Record<string, Record<string, { $type: string; $value: unknown; $description?: string; $extensions?: Record<string, unknown> }>>;

  it("writes each value in the form of the Design Tokens format, with the dark look beside it", () => {
    expect(tokens.color!.ink).toEqual({
      $type: "color",
      $value: { colorSpace: "srgb", components: [0.078, 0.086, 0.102], alpha: 1, hex: "#14161a" },
      $description: "Text",
      $extensions: { "com.catervas.dark": { colorSpace: "srgb", components: [0.969, 0.957, 0.933], alpha: 1, hex: "#f7f4ee" } },
    });
    expect((tokens.color!.hover!.$value as { alpha: number }).alpha).toBe(0.5);
    expect(tokens.space!.small).toEqual({ $type: "dimension", $value: { value: 8, unit: "px" } });
    expect(tokens.radius!.card!.$value).toEqual({ value: 12, unit: "px" });
    expect(tokens.motion!.fast).toEqual({ $type: "duration", $value: { value: 0.12, unit: "s" } });
    expect(tokens.ease!.out).toEqual({ $type: "cubicBezier", $value: [0.2, 0, 0, 1] });
    expect(tokens.text!.body).toEqual({ $type: "typography", $value: { fontFamily: ["Inter", "sans-serif"], fontSize: { value: 15, unit: "px" }, fontWeight: 600, letterSpacing: { value: 0, unit: "px" }, lineHeight: 1.5 } });
    expect(tokens.shadow!.pop!.$value).toHaveLength(2);
    expect((tokens.shadow!.pop!.$value as unknown[])[0]).toMatchObject({ offsetX: { value: 0, unit: "px" }, offsetY: { value: 8, unit: "px" }, blur: { value: 24, unit: "px" }, spread: { value: 0, unit: "px" }, color: { alpha: 0.12 } });
  });

  it("says which values the format cannot hold", () => {
    expect(left).toEqual(["Fluid"]);
    expect(tokens.space).not.toHaveProperty("fluid");
  });
});

describe("items made of other items", () => {
  const react = (section: DesignEntry["section"], name: string, uses: string[], changedAt: number): DesignEntry => ({ ...entry(section, name, { react: "x", parts: { exports: [], uses } }), changedAt });
  const icon = react("components", "Icon", [], 5);
  const button = react("components", "Button", [icon.id], 2);
  const home = react("mockups", "Home", [button.id], 1);
  const laid = { ...entry("mockups", "Laid", { canvas: { width: 1, height: 1, placed: [{ entry: button.id }] } }), changedAt: 1 };
  const ink = { ...entry("colours", "Ink", { light: "#000" }), changedAt: 3 };

  it("show again when something they are made of changes, or a value of the design", () => {
    const shown = Object.fromEntries(withShownAt([icon, button, home, ink]).map((each) => [each.name, each.shownAt]));
    expect(shown).toMatchObject({ Icon: 5, Button: 5, Home: 5 });
    expect(withShownAt([button, home, ink]).find((each) => each.name === "Home")!.shownAt).toBe(3);
    // Two components that use each other do not go round for ever.
    const ring = [react("components", "A", ["components-B"], 1), react("components", "B", ["components-A"], 7)];
    expect(withShownAt(ring).map((each) => each.shownAt)).toEqual([7, 7]);
  });

  it("say where an item is used", () => {
    expect(usersOf(button, [icon, button, home, laid]).map((each) => each.name)).toEqual(["Home", "Laid"]);
    expect(usersOf(icon, [icon, button, home, laid]).map((each) => each.name)).toEqual(["Button"]);
  });
});

describe("the history of an item", () => {
  it("says what a version changed, in the words of the form", () => {
    expect(changeWords(["html", "css"])).toBe("Changed the HTML and the CSS");
    expect(changeWords(["name", "light", "lineHeight"])).toBe("Changed the name, the light value and the line height");
    expect(changeWords(["dataUrl"])).toBe("Changed the file");
    expect(changeWords([], 1)).toBe("First version");
    // Only the newest versions stay, so the last one of a long list is not the first there was.
    expect(changeWords([], 4)).toBe("Oldest version kept");
  });

  it("shows a value in short, and nothing for code", () => {
    expect(valueWords({ light: "#fff", dark: "#000", usage: "Page" })).toBe("#fff, dark #000");
    expect(valueWords({ value: "8px" })).toBe("8px");
    expect(valueWords({ notes: "Round\n\neverything." })).toBe("Round everything.");
    expect(valueWords({ family: "Inter, sans-serif", size: "15px", weight: "600" })).toBe("Inter, 15px, 600");
    expect(valueWords({ width: "1px", style: "solid", colour: "#eee" })).toBe("1px solid #eee");
    expect(valueWords(undefined)).toBeNull();
    // The size of a mockup of an earlier version is for the preview, not for the list.
    expect(valueWords({ width: 390, height: 800 })).toBeNull();
  });
});

describe("the colour of a preview's page", () => {
  it("is taken only when it is a colour that a browser gives", () => {
    expect(groundOf("rgb(20, 22, 26)")).toBe("rgb(20, 22, 26)");
    expect(groundOf("oklch(0.145 0 0 / 0.5)")).toBe("oklch(0.145 0 0 / 0.5)");
    for (const none of ["rgba(0, 0, 0, 0)", "url(https://example.com/a.png)", "red; position: fixed", "var(--x)", 12, null]) expect(groundOf(none)).toBeNull();
  });
});

describe("the width of a preview", () => {
  it("gives a component its own width beside the room of the frame, and a mockup the width of its screen", () => {
    expect(seenWidth({ section: "components", data: { width: 120 } })).toBe(168);
    expect(seenWidth({ section: "components", data: {} })).toBeNull();
    expect(seenWidth({ section: "mockups", data: { width: 390 } })).toBe(390);
    expect(seenWidth({ section: "mockups", data: {} })).toBe(1280);
  });
});
