import { describe, expect, it } from "vitest";
import type { AccessCategoryView, AccessConnectorView, AccessLevel } from "@catervas/core";
import {
  FIRST_DAY_KEY,
  FIRST_DAY_TITLE,
  FIRST_DAY_WORDS,
  accessNeedWords,
  accessSentence,
  firstDayShown,
  markFirstDayShown,
  showsFirstDayNote,
  countsWords,
  differentWords,
  loosenedBy,
  looseningQuestion,
  sharedLevel,
} from "../src/connectorAccessLogic.js";

const category = (name: string, level: AccessLevel, more: Partial<AccessCategoryView> = {}): AccessCategoryView => ({
  name,
  kind: "other",
  starts: "ask",
  level,
  from: "start",
  workspaceLevel: null,
  agentsWithOwn: 0,
  tools: [],
  ...more,
});

const gmail = (...categories: AccessCategoryView[]): AccessConnectorView => ({
  connector: "gmail",
  title: "Gmail",
  inherited: false,
  movesHere: true,
  categories,
  newTools: 0,
});

describe("the words of the Access screen", () => {
  it("says what the agent may do, written from the levels", () => {
    const connector = gmail(category("Read mail", "allow"), category("Send mail", "ask"), category("Delete mail", "denied"));
    expect(accessSentence(connector)).toBe("Goes ahead by itself with Read mail. Asks before Send mail. Never allowed: Delete mail.");
    expect(countsWords(connector)).toBe("3 categories: 1 at Always allow, 1 at Ask, 1 Denied");
  });

  it("says that Ask runs without asking for an agent set to Allow everything, and Denied still refuses", () => {
    const connector = gmail(category("Read mail", "allow"), category("Send mail", "ask"), category("Delete mail", "denied"));
    expect(accessSentence(connector, true)).toBe("Goes ahead by itself with Read mail and Send mail. Never allowed: Delete mail.");
  });

  it("says when Catervas has seen no tools yet", () => {
    expect(accessSentence(gmail())).toMatch(/has not seen this connector's tools yet/);
    expect(countsWords(gmail())).toBe("No categories yet");
  });

  it("shows one level for the whole connector only when every category has it", () => {
    expect(sharedLevel(gmail(category("A", "ask"), category("B", "ask")))).toBe("ask");
    expect(sharedLevel(gmail(category("A", "ask"), category("B", "allow")))).toBeNull();
  });

  it("asks before making a connector looser, naming only what would change, and never before making it stricter", () => {
    const connector = gmail(category("Read mail", "allow"), category("Send mail", "ask"), category("Delete mail", "denied"));
    expect(loosenedBy(connector, "denied")).toEqual([]);
    expect(loosenedBy(connector, "allow").map((each) => each.name)).toEqual(["Send mail", "Delete mail"]);
    expect(looseningQuestion(connector, "allow", "Marketing-SEO")).toBe(
      "Set every category of Gmail to Always allow? Marketing-SEO will then use Send mail and Delete mail with no question.",
    );
  });

  it("marks an agent's own level that differs from the workspace's", () => {
    expect(differentWords(category("Send mail", "allow", { from: "agent", workspaceLevel: "ask" }))).toBe(
      "Different from the workspace, which says Ask.",
    );
    expect(differentWords(category("Send mail", "ask", { from: "workspace", workspaceLevel: "ask" }))).toBeNull();
  });
});

describe("the first-day note", () => {
  const memory = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), kept };
  };

  it("uses the words of the screen design", () => {
    expect(`${FIRST_DAY_TITLE} ${FIRST_DAY_WORDS}`).toBe(
      // A new person never knew another behaviour, so nothing here is "new" (launch check, 23 December 2026).
      "Your agents ask first. They ask before they send, change or delete with a connector. Reading goes ahead without a question. Set a category to Always allow where you want no question.",
    );
  });

  it("shows once in a browser: not shown before, shown after it is marked", () => {
    const storage = memory();
    expect(firstDayShown(storage)).toBe(false);
    markFirstDayShown(storage, 1000);
    expect(firstDayShown(storage)).toBe(true);
    expect(storage.kept.get(FIRST_DAY_KEY)).toBe("1000");
  });

  it("counts as shown where storage is closed, so that it never comes back on every visit", () => {
    expect(firstDayShown(null)).toBe(true);
    const broken = { getItem: () => { throw new Error("closed"); }, setItem: () => { throw new Error("closed"); } };
    expect(firstDayShown(broken)).toBe(true);
    expect(() => markFirstDayShown(broken)).not.toThrow();
  });

  it("shows only where levels of access are offered, once there is a connector, and only until it was shown", () => {
    expect(showsFirstDayNote({ offered: true, connectors: 2, shown: false })).toBe(true);
    // The cloud offers no levels of access yet.
    expect(showsFirstDayNote({ offered: false, connectors: 2, shown: false })).toBe(false);
    // With no connector, no level changed, so there is nothing to say.
    expect(showsFirstDayNote({ offered: true, connectors: 0, shown: false })).toBe(false);
    expect(showsFirstDayNote({ offered: true, connectors: 2, shown: true })).toBe(false);
  });
});

describe("the line on a job's screen", () => {
  it("names the category, the connector and the level, as the screen design says", () => {
    expect(accessNeedWords({ title: "Gmail", category: "Send mail" })).toBe(
      "This job needs Send mail in Gmail, which is at Ask, so a run waits for you there.",
    );
  });
});
