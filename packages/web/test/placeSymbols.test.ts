import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AppsSymbol,
  BoardSymbol,
  EmailSymbol,
  HomeSymbol,
  LibrarySymbol,
  PagesSymbol,
  ScheduleSymbol,
  SheetsAndSlidesSymbol,
  WaitingSymbol,
  WhiteboardsSymbol,
  DetailsSymbol,
  GeneralSymbol,
  InstructionsSymbol,
  AgentProgramSymbol,
  SafetySymbol,
  ManageSymbol,
  ConnectorsSymbol,
} from "../src/placeSymbols";

const CUT = [
  HomeSymbol,
  WaitingSymbol,
  PagesSymbol,
  SheetsAndSlidesSymbol,
  LibrarySymbol,
  WhiteboardsSymbol,
  BoardSymbol,
  EmailSymbol,
  ScheduleSymbol,
];

/** The symbols of the sections of an agent's settings, top to bottom, Access among them. */
const SECTIONS = [DetailsSymbol, GeneralSymbol, InstructionsSymbol, ConnectorsSymbol, AgentProgramSymbol, SafetySymbol, ManageSymbol];

describe("the coloured symbols of the rail's places", () => {
  it("gives every symbol on screen a cut-out of its own, so a hidden copy never blanks the one that shows", () => {
    // The same symbols twice, as on the rail and in the phone's list of places at once.
    const html = renderToStaticMarkup(createElement(Fragment, null, ...[...CUT, ...CUT].map((each, at) => createElement(each, { key: at }))));
    const made = [...html.matchAll(/<mask id="([^"]+)"/g)].map((match) => match[1]);
    const used = [...html.matchAll(/mask="url\(#([^)]+)\)"/g)].map((match) => match[1]);
    expect(made).toHaveLength(CUT.length * 2);
    expect(new Set(made).size).toBe(made.length);
    expect(used).toEqual(made);
    for (const id of made) expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  it("draws at the size asked for and is hidden from screen readers, which read the place's name instead", () => {
    for (const each of [...CUT, ...SECTIONS, AppsSymbol]) {
      const html = renderToStaticMarkup(createElement(each, { size: 15 }));
      expect(html).toContain('width="15"');
      expect(html).toContain('height="15"');
      expect(html).toContain('aria-hidden="true"');
    }
  });

  it("colours Apps with the yellow, pink, blue and green of the places it holds", () => {
    const html = renderToStaticMarkup(createElement(AppsSymbol));
    for (const colour of ["#ffc23d", "#ff5c8a", "#4d9bff", "#2ecf9a"]) expect(html).toContain(colour);
  });

  it("colours every section of an agent's settings, and never two neighbours alike", () => {
    // Owner, 7 December 2026: only Access had a colour, and the other sections were grey.
    const main = SECTIONS.map((each) => {
      const html = renderToStaticMarkup(createElement(each));
      expect(html).not.toContain("currentColor");
      return [...html.matchAll(/fill="(#[0-9a-f]{6})"/g)].map((match) => match[1]).find((colour) => colour !== "#ffffff");
    });
    for (const colour of main) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
    for (let at = 1; at < main.length; at++) expect(main[at]).not.toBe(main[at - 1]);
  });
});
