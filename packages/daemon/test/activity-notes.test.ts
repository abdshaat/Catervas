import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import { ActivityNotes } from "../src/activity-notes.js";

/*
 * The reading of an agent's events for the workspace's record. The manager notes pushes to GitHub itself
 * (workspace-activity.test.ts).
 */
let seq = 0;
const stored = (event: AgentEvent): StoredEvent => ({ seq: ++seq, sessionId: "ses_1", ts: Date.now(), event });

describe("the reading of an agent's events for the workspace's record", () => {
  it("notes an outside service's tool at its end, with the name and input from its start", () => {
    const notes = new ActivityNotes();
    expect(notes.read(stored({ type: "tool.call", id: "c1", name: "mcp__notion__create-pages", kind: "other", input: { title: "x" } }))).toBeNull();
    expect(notes.read(stored({ type: "tool.update", id: "c1", status: "ok" }))).toEqual({
      kind: "service",
      what: "Used notion: create pages",
      service: "notion",
    });
  });

  it("leaves out failed calls and Catervas's tools that only read, and keeps a program's titled names", () => {
    const notes = new ActivityNotes();
    notes.read(stored({ type: "tool.call", id: "c1", name: "mcp__notion__create-pages", kind: "other", input: {} }));
    expect(notes.read(stored({ type: "tool.update", id: "c1", status: "failed" }))).toBeNull();
    notes.read(stored({ type: "tool.call", id: "c2", name: "mcp__catervas-workspace__read_page", kind: "other", input: { page: "x" } }));
    expect(notes.read(stored({ type: "tool.update", id: "c2", status: "ok" }))).toBeNull();
    // The board's tools left with threads (19 December 2026), so a titled name is shown with a job's tool.
    notes.read(stored({ type: "tool.call", id: "c3", name: "catervas-workspace: update job", kind: "other", input: { job: "Nightly build" } }));
    expect(notes.read(stored({ type: "tool.update", id: "c3", status: "ok" }))).toEqual({ kind: "job", what: 'Changed the job "Nightly build"' });
  });

  it("notes a page the agent changed with the version before the change", () => {
    const notes = new ActivityNotes();
    expect(
      notes.read(stored({ type: "item.changed", itemId: "itm_1", groupId: "grp_1", kind: "page", name: "Plan", made: false, versionBefore: 3 } as AgentEvent)),
    ).toEqual({ kind: "item", what: 'Changed the page "Plan"', itemId: "itm_1", versionBefore: 3 });
  });
});
