import { createElement, Fragment, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as places from "../src/placeSymbols";
import * as projects from "../src/projectSymbols";

/**
 * Every symbol of the dashboard is a plain line drawing in the colour of the words beside it (owner, 20 December
 * 2026: "Option B: all plain grey", from the mockups "Proposal: All symbols plain" and "Proposal: All symbols
 * coloured" in the design system "Catervas dashboard"). Until then the places, connectors, skills, the sections of an
 * agent's settings and the kinds of project were solid coloured shapes, while Search, New thread, Chat, Loops,
 * Customize and Settings were grey lines, and the mix looked odd.
 */

type Symbol = ComponentType<{ size?: number; className?: string }>;

const SYMBOLS: [string, Symbol][] = [
  ...Object.entries(places).filter(([name]) => /^[A-Z]\w*Symbol$/.test(name)),
  ...Object.entries(projects).filter(([name]) => /^[A-Z]\w*Symbol$/.test(name)),
] as [string, Symbol][];

describe("the symbols of the dashboard", () => {
  it("are all here to check", () => {
    const names = SYMBOLS.map(([name]) => name);
    for (const name of ["HomeSymbol", "WaitingSymbol", "SettledSymbol", "ArtifactsSymbol", "ScheduleSymbol", "LibrarySymbol", "ConnectorsSymbol", "SkillsSymbol", "GeneralSymbol", "SoftwareSymbol", "OtherSymbol"]) {
      expect(names).toContain(name);
    }
  });

  it("draws every symbol as a line in the colour of its words, with no colour of its own", () => {
    for (const [name, each] of SYMBOLS) {
      const html = renderToStaticMarkup(createElement(each));
      expect(html, name).toContain('stroke="currentColor"');
      expect(html, name).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(html, name).not.toContain("<mask");
    }
  });

  it("draws at the size asked for and is hidden from screen readers, which read the place's name instead", () => {
    for (const [name, each] of SYMBOLS) {
      const html = renderToStaticMarkup(createElement(each, { size: 15, className: "mark" }));
      expect(html, name).toContain('width="15"');
      expect(html, name).toContain('height="15"');
      expect(html, name).toContain('aria-hidden="true"');
      expect(html, name).toMatch(/class="[^"]*\bmark\b/);
    }
  });

  it("draws the same symbol twice with nothing shared between the copies, as on the sidebar and the phone's list at once", () => {
    const html = renderToStaticMarkup(createElement(Fragment, null, ...SYMBOLS.flatMap(([, each], at) => [createElement(each, { key: `a${at}` }), createElement(each, { key: `b${at}` })])));
    expect(html).not.toMatch(/\bid="/);
  });

  it("keeps no table of symbol colours", () => {
    expect(Object.keys(places)).not.toContain("COLOURS");
  });
});
