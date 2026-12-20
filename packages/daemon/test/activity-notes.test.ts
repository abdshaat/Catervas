import { describe, expect, it } from "vitest";
import type { AgentEvent, StoredEvent } from "@catervas/core";
import { ActivityNotes } from "../src/activity-notes.js";

/*
 * The reading of an agent's events for the workspace's record, which the daemon and the cloud's agent objects share
 * (cards kcard_0ccf1ad774 and kcard_d62c7a2659).
 */
let seq = 0;
const stored = (event: AgentEvent): StoredEvent => ({ seq: ++seq, sessionId: "ses_1", ts: Date.now(), event });

describe("the reading of an agent's events for the workspace's record", () => {
  it("notes an outside service's tool at its end, with the name and input from its start, and names the connector for its account", () => {
    const notes = new ActivityNotes();
    expect(notes.read(stored({ type: "tool.call", id: "c1", name: "mcp__notion__create-pages", kind: "other", input: { title: "x" } }))).toBeNull();
    expect(notes.read(stored({ type: "tool.update", id: "c1", status: "ok" }))).toEqual({
      kind: "service",
      what: "Used notion: create pages",
      service: "notion",
      connector: "notion",
    });
  });

  it("leaves out failed calls and Catervas's tools that only read, and keeps Goose's titled names", () => {
    const notes = new ActivityNotes();
    notes.read(stored({ type: "tool.call", id: "c1", name: "mcp__notion__create-pages", kind: "other", input: {} }));
    expect(notes.read(stored({ type: "tool.update", id: "c1", status: "failed" }))).toBeNull();
    notes.read(stored({ type: "tool.call", id: "c2", name: "mcp__catervas-workspace__read_page", kind: "other", input: { page: "x" } }));
    expect(notes.read(stored({ type: "tool.update", id: "c2", status: "ok" }))).toBeNull();
    // The board's tools left with threads (19 December 2026), so Goose's titled name is shown with a job's tool.
    notes.read(stored({ type: "tool.call", id: "c3", name: "catervas-workspace: update job", kind: "other", input: { job: "Nightly build" } }));
    expect(notes.read(stored({ type: "tool.update", id: "c3", status: "ok" }))).toEqual({ kind: "job", what: 'Changed the job "Nightly build"' });
  });

  it("notes a page the agent changed with the version before the change", () => {
    const notes = new ActivityNotes();
    expect(
      notes.read(stored({ type: "item.changed", itemId: "itm_1", groupId: "grp_1", kind: "page", name: "Plan", made: false, versionBefore: 3 } as AgentEvent)),
    ).toEqual({ kind: "item", what: 'Changed the page "Plan"', itemId: "itm_1", versionBefore: 3 });
  });

  it("reads a call's start from the kept events when it is not in memory, as after a cloud agent's object was put away", () => {
    const notes = new ActivityNotes((callId) => (callId === "c9" ? { name: "mcp__catervas-workspace__create_job", input: { name: "Ship" } } : null));
    expect(notes.read(stored({ type: "tool.update", id: "c9", status: "ok" }))).toEqual({ kind: "job", what: 'Made the job "Ship"' });
  });

  it("notes a push and a pull request opened only when asked to, as the cloud's agent objects do (card kcard_35795d81b2)", () => {
    const plain = new ActivityNotes();
    plain.read(stored({ type: "tool.call", id: "p0", name: "Terminal", kind: "execute", input: { command: "git push origin main" } }));
    expect(plain.read(stored({ type: "tool.update", id: "p0", status: "ok" }))).toBeNull();

    const notes = new ActivityNotes(undefined, { gitHub: true });
    notes.read(stored({ type: "tool.call", id: "p1", name: "Terminal", kind: "execute", input: { command: "git push -u origin fix" } }));
    expect(notes.read(stored({ type: "tool.update", id: "p1", status: "ok" }))).toEqual({ kind: "github", what: "Pushed commits to GitHub", service: "GitHub", link: null });
    notes.read(stored({ type: "tool.call", id: "p2", name: "Terminal", kind: "execute", input: { command: "gh pr create --fill" } }));
    expect(notes.read(stored({ type: "tool.update", id: "p2", status: "ok", output: "https://github.com/catervas/site/pull/7\n" }))).toEqual({
      kind: "github",
      what: "Opened a pull request on GitHub",
      service: "GitHub",
      link: "https://github.com/catervas/site/pull/7",
    });
    // A refused push, "git stash push" and a command that only reads are left out.
    notes.read(stored({ type: "tool.call", id: "p3", name: "Terminal", kind: "execute", input: { command: "git push" } }));
    expect(notes.read(stored({ type: "tool.update", id: "p3", status: "failed" }))).toBeNull();
    notes.read(stored({ type: "tool.call", id: "p4", name: "Terminal", kind: "execute", input: { command: "git stash push -m x" } }));
    expect(notes.read(stored({ type: "tool.update", id: "p4", status: "ok" }))).toBeNull();
    notes.read(stored({ type: "tool.call", id: "p5", name: "Terminal", kind: "read", input: { command: "git push" } }));
    expect(notes.read(stored({ type: "tool.update", id: "p5", status: "ok" }))).toBeNull();
  });
});
