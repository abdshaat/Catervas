import { describe, expect, it } from "vitest";
import { NEW_JOB_CLOSING, NEW_JOB_OPENING, NEW_LOOP_OPENING, ownWordsTitle, shownTitle, titleOfMessage, WORKSPACE_NOTE_END, WORKSPACE_NOTE_START } from "../src/index.js";

// A thread's name comes from the person's words, and never from the text that Catervas adds for the agent (user test
// of 28 December 2026: "Catervas workspace context" four times in one list).

const newJob = `${NEW_JOB_OPENING}, for what I describe below.\n- When: every day at 07:00\n${NEW_JOB_CLOSING}\n\nCheck the open pull requests\nand tell me the oldest.`;

describe("the name of a thread from before", () => {
  it("shows without the note, and without the words that New job adds", () => {
    expect(shownTitle(`Which sheets are here? ${WORKSPACE_NOTE_START} What is…`)).toBe("Which sheets are here?");
    expect(shownTitle(`${NEW_JOB_OPENING}, for what I desc…`)).toBe("New job");
    expect(shownTitle(`${NEW_LOOP_OPENING}, which they described on your…`)).toBe("New loop");
    expect(shownTitle("Tax for France")).toBe("Tax for France");
  });

  it("is none when only Catervas's words were in it", () => {
    expect(shownTitle(`${WORKSPACE_NOTE_START} What is…`)).toBeNull();
    expect(shownTitle(null)).toBeNull();
  });
});

describe("the name from the first message", () => {
  it("is the person's words, also for a message of New job", () => {
    expect(titleOfMessage("Fix the footer")).toBe("Fix the footer");
    expect(titleOfMessage(newJob)).toBe("New job: Check the open pull requests\nand tell me the oldest.");
    expect(titleOfMessage(`Fix the footer\n\n${WORKSPACE_NOTE_START}\nGoal\n${WORKSPACE_NOTE_END}`)).toBe("Fix the footer");
  });
});

describe("a name that the agent's program made", () => {
  it("is refused when it comes from Catervas's text and not from the person's words", () => {
    expect(ownWordsTitle("Catervas workspace context", ["Which sheets are here?"])).toBe(false);
    expect(ownWordsTitle("manage Catervas automatic messaging system", ["From ada: check the totals", null])).toBe(false);
    expect(ownWordsTitle(`${NEW_JOB_OPENING}, for what I desc…`, [newJob])).toBe(false);
    expect(ownWordsTitle(`${NEW_LOOP_OPENING}, which they described on your…`, ["New loop: fix the tests"])).toBe(false);
  });

  it("is taken when the person spoke of Catervas, or when it does not name Catervas", () => {
    expect(ownWordsTitle("How Catervas saves pages", ["how does catervas save my pages?"])).toBe(true);
    expect(ownWordsTitle("Dog dating app job", [newJob])).toBe(true);
  });
});
