import { describe, expect, it } from "vitest";
import type { StoredEvent } from "@catervas/core";
import type { PhoneArtifact } from "@catervas/remote";
import { buildTranscript } from "../src/chatLogic";
import { aroundArtifact, artifactRows, changedWords, coverOf, kindsIn, madeWords, recentArtifacts } from "../src/phoneArtifacts";

const artifact = (id: string, more: Partial<PhoneArtifact> = {}): PhoneArtifact => ({ id, kind: "page", name: `Page ${id}`, emoji: null, parentId: null, updatedAt: 1, ...more });
const none = new Set<string>();
const words = (rows: ReturnType<typeof artifactRows>) => rows.map(({ artifact: each, depth }) => `${depth}${each.id}`);

describe("the artifacts on a phone", () => {
  const list = [artifact("a"), artifact("b", { kind: "sheet", updatedAt: 5 }), artifact("a1", { parentId: "a", updatedAt: 9 }), artifact("a2", { parentId: "a" }), artifact("deep", { parentId: "a1" })];

  it("shows the top ones first, and what sits in one after the person opened it", () => {
    expect(words(artifactRows(list, { opened: none }))).toEqual(["0a", "0b"]);
    expect(artifactRows(list, { opened: none }).map((row) => row.inside)).toEqual([2, 0]);
    expect(words(artifactRows(list, { opened: new Set(["a"]) }))).toEqual(["0a", "1a1", "1a2", "0b"]);
    expect(words(artifactRows(list, { opened: new Set(["a", "a1"]) }))).toEqual(["0a", "1a1", "2deep", "1a2", "0b"]);
  });

  it("leaves nothing out when the place of one is gone", () => {
    expect(words(artifactRows([artifact("a", { parentId: "gone" })], { opened: none }))).toEqual(["0a"]);
    expect(words(artifactRows([artifact("a", { parentId: "a" })], { opened: none }))).toEqual(["0a"]);
  });

  it("finds one that is not opened, by its name or its kind, and says where it sits", () => {
    const found = artifactRows(list, { words: " page A ", opened: none });
    expect(words(found)).toEqual(["0a1", "0a", "0a2"]);
    expect(found[0]!.within).toBe("Page a");
    expect(words(artifactRows(list, { kind: "sheet", opened: none }))).toEqual(["0b"]);
  });

  it("offers a choice of kinds only where there is more than one", () => {
    expect(kindsIn(list).map((each) => each.words)).toEqual(["Documents", "Sheets"]);
    expect(kindsIn([artifact("a")])).toEqual([]);
  });

  it("names the newest ones only in a long list", () => {
    expect(recentArtifacts(list)).toEqual([]);
    const long = Array.from({ length: 12 }, (_, at) => artifact(`p${at}`, { updatedAt: at }));
    expect(recentArtifacts(long).map((each) => each.id)).toEqual(["p11", "p10", "p9", "p8"]);
  });

  it("knows what one sits in and what is inside it", () => {
    expect(aroundArtifact(list, "a1")).toMatchObject({ parent: { id: "a" }, inside: [{ id: "deep" }] });
    expect(aroundArtifact(list, "a").parent).toBeNull();
    expect(aroundArtifact(list, "gone")).toEqual({ parent: null, inside: [] });
  });

  it("says when one changed, and has a drawing for a kind that it does not know", () => {
    const now = new Date(2026, 11, 30, 12).getTime();
    expect([10_000, 5 * 60_000, 3 * 3_600_000].map((past) => changedWords(now - past, now))).toEqual(["just now", "5 min ago", "3 h ago"]);
    expect(changedWords(new Date(2026, 11, 2).getTime(), now)).toBe("2 Dec");
    expect(coverOf("slides")).toBe(coverOf("page"));
  });

  it("says on the card of a thread what the agent did", () => {
    expect(madeWords({ itemKind: "page", made: true })).toBe("New document");
    expect(madeWords({ itemKind: "sheet", made: false })).toBe("Sheet changed");
    expect(madeWords({ itemKind: "whiteboard", made: false, shown: true })).toBe("Whiteboard");
    expect(madeWords({ itemKind: "slides", made: true })).toBe("New artifact");
  });
});

describe("an artifact in a thread", () => {
  const events = (...all: StoredEvent["event"][]): StoredEvent[] => all.map((event, at) => ({ seq: at + 1, ts: at, sessionId: "s", event }) as StoredEvent);
  const made: StoredEvent["event"] = { type: "item.changed", groupId: "g", itemId: "page_1", name: "Plan", kind: "page", made: true };

  it("has its card while the agent still works, and the same one after that", () => {
    const cards = (all: StoredEvent[]) => buildTranscript(all, "s").items.filter((item) => item.kind === "item");
    const working = cards(events({ type: "turn.start" }, made));
    expect(working).toMatchObject([{ itemId: "page_1", groupId: "g", name: "Plan", made: true }]);
    expect(cards(events({ type: "turn.start" }, made, { type: "turn.end", reason: "done" }))).toEqual(working);
  });
});
