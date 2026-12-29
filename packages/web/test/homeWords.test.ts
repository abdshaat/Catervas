import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AccountStart } from "../src/AccountStart";
import { Checkpoints } from "../src/Checkpoints";

// What a person met in the user test of 28 December 2026 on the first screens and the pages of a workspace.

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");

describe("the first screen", () => {
  it("says what Catervas is before it asks for an account, and that the account is optional", () => {
    const html = renderToStaticMarkup(createElement(AccountStart, { onDone: () => undefined }));
    const said = html.indexOf("Catervas runs AI agents on your computer.");
    expect(said).toBeGreaterThan(0);
    expect(said).toBeLessThan(html.indexOf("Sign in or create an account"));
    expect(html).toContain("An account is optional.");
  });
});

describe("the words of a workspace's places", () => {
  it("names no cards on Activity, because the board left Catervas", () => {
    expect(read("Activity.tsx")).not.toMatch(/\bcards?\b/);
  });

  it("says that the name on a design system is its own name, and not the project's", () => {
    expect(read("DesignSystem.tsx")).not.toContain('label: "Project name"');
    expect(read("DesignSystem.tsx")).toContain('{ key: "name", label: "Name of this design system", kind: "text"');
  });
});

describe("screens for everybody", () => {
  it("writes the hours of the schedule in a tone that is dark enough to read", () => {
    expect(read("ScheduleList.tsx")).not.toContain("text-ink-3/75");
  });

  it("lets the keyboard reach the requests of a settled thread, which scroll", () => {
    expect(read("Threads.tsx")).toMatch(/<ul key=\{current\.id\} tabIndex=\{0\} aria-label="Requests"/);
  });

  it("keeps the line of the step under way an entry of its list", () => {
    const html = renderToStaticMarkup(createElement(Checkpoints, { checkpoints: [], running: true, activity: "Reading" } as never));
    expect(html).toContain("Reading");
    expect(html).not.toMatch(/<li[^>]*role=/);
  });
});
