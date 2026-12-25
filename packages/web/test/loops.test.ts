import { describe, expect, it } from "vitest";
import type { LoopView } from "@catervas/daemon";
import { agentTabsFor } from "../src/agentTabs";
import { answered, draftFromTemplate, fillTemplate, templateAnswers, draftOfLoop, emptyLoop, hoursText, limitsOf, loopRunLine, loopStateWords, loopToSave, roundLinks, sameLoopDraft, workedWords } from "../src/loops";

const loop = (more: Partial<LoopView> = {}): LoopView => ({
  id: "w_1",
  agentId: "ag_1",
  name: "Clear the board",
  work: "Do the most urgent card.",
  goOn: "Are there still cards in To do?",
  rounds: null,
  minutes: null,
  limits: { rounds: 20, minutes: 120, words: "20 rounds or 2 hours" },
  conversations: "each",
  effort: "agent",
  efforts: null,
  state: "stopped",
  run: null,
  last: null,
  version: 1,
  ...more,
});

const run = (more: Partial<NonNullable<LoopView["run"]>> = {}): NonNullable<LoopView["run"]> => ({
  id: "run_1",
  state: "running",
  reason: null,
  round: 3,
  workedMs: 25 * 60_000,
  startedAt: 1,
  endedAt: null,
  stopAfterRound: false,
  waitingFor: null,
  lastSummary: "Moved card 12 to Done.",
  sessionId: "ses_1",
  rounds: [],
  ...more,
});

describe("the Loops tab", () => {
  it("sits beside Skills where the host offers loops, and nowhere else", () => {
    expect(agentTabsFor({ group: { id: "g" } }, { loops: true })).toEqual(["chat", "skills", "loops", "terminal", "customize"]);
    expect(agentTabsFor({ group: null }, { loops: true }).at(-1)).toBe("jobs");
    expect(agentTabsFor({ group: { id: "g" } }, { loops: false })).not.toContain("loops");
    expect(agentTabsFor({ group: { id: "g" } })).not.toContain("loops");
  });

  it("saves a loop's words, and its own limits only when it has them", () => {
    const draft = { ...emptyLoop({ rounds: 20, minutes: 120 }), name: " Board ", work: "Do a card.", goOn: "More?" };
    expect(loopToSave(draft)).toEqual({ save: { name: "Board", work: "Do a card.", goOn: "More?", rounds: null, minutes: null, effort: "agent", conversations: "each" } });
    expect(loopToSave({ ...draft, ownLimits: true, rounds: "5", hours: "1,5" })).toMatchObject({ save: { rounds: 5, minutes: 90 } });
    expect(loopToSave({ ...draft, goOn: " " })).toEqual({ problem: "Write the yes-or-no question the agent answers after each round." });
    expect(loopToSave({ ...draft, ownLimits: true, rounds: "0" })).toEqual({ problem: "Rounds must be a whole number from 1 to 500." });
    expect(limitsOf("3", "25")).toMatchObject({ problem: expect.stringContaining("at most 24") });
  });

  it("shows a loop's own limits, or those of Settings, and notices a change", () => {
    const own = draftOfLoop(loop({ rounds: 5, minutes: 90, limits: { rounds: 5, minutes: 90, words: "5 rounds or 90 minutes" } }));
    expect(own).toMatchObject({ ownLimits: true, rounds: "5", hours: "1.5" });
    const follows = draftOfLoop(loop());
    expect(follows).toMatchObject({ ownLimits: false, rounds: "20", hours: "2" });
    expect(sameLoopDraft(follows, { ...follows })).toBe(true);
    expect(sameLoopDraft(follows, { ...follows, goOn: "Any cards left?" })).toBe(false);
    expect(hoursText(100)).toBe("1.67");
  });

  it("starts a new loop with a new conversation for each round, and keeps a saved loop's choice", () => {
    expect(emptyLoop({ rounds: 20, minutes: 120 }).conversations).toBe("each");
    const one = draftOfLoop(loop({ conversations: "one" }));
    expect(one.conversations).toBe("one");
    expect(sameLoopDraft(one, { ...one, conversations: "each" })).toBe(false);
  });

  it("links the newest rounds to their conversations, and none when every round shared one", () => {
    expect(roundLinks(run())).toEqual({ shown: [], hidden: 0 });
    expect(roundLinks(null)).toEqual({ shown: [], hidden: 0 });
    const rounds = Array.from({ length: 10 }, (_, index) => ({ round: index + 1, sessionId: `ses_${index + 1}` }));
    const links = roundLinks(run({ rounds }));
    expect(links.hidden).toBe(2);
    expect(links.shown.map((each) => each.round)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("says in words how a loop stands", () => {
    expect(loopStateWords(loop())).toEqual({ words: "Stopped", tone: "idle" });
    expect(loopRunLine(loop())).toBe("Not run yet. It asks you whether to go on after 20 rounds or 2 hours.");
    expect(loopRunLine(loop({ state: "running", run: run() }))).toBe("Round 3, 25 minutes of work so far.");
    expect(loopStateWords(loop({ state: "running", run: run({ stopAfterRound: true }) })).words).toBe("Stopping after this round");
    const asking = loop({ state: "asking", run: run({ state: "asking", round: 20, waitingFor: "limit" }) });
    expect(loopStateWords(asking).words).toBe("Waiting for you");
    expect(loopRunLine(asking)).toContain("It reached its limit after 20 rounds.");
    const finished = loop({ last: run({ state: "done", round: 4, workedMs: 75 * 60_000, endedAt: 2 }) });
    expect(loopStateWords(finished)).toEqual({ words: "Finished", tone: "done" });
    expect(loopRunLine(finished)).toBe("Finished after 4 rounds and 1 hour 15 minutes of work.");
    expect(workedWords(20_000)).toBe("less than a minute");
  });

  it("fills a template in from its setup answers, keeping its own limits only when it has some", () => {
    const template = {
      id: "builtin-clear-the-board",
      kind: "built-in" as const,
      name: "Clear the board",
      symbol: "board" as const,
      description: "",
      work: 'Take the most urgent card in "{column}".',
      goOn: 'Is there still a card in "{column}"?',
      rounds: null,
      minutes: null,
      effort: "agent",
      questions: [{ key: "column", label: "Which column?", answer: "To do" }],
      needs: "",
    };
    expect(templateAnswers(template)).toEqual({ column: "To do" });
    expect(fillTemplate(template.work, { column: " Backlog " })).toBe('Take the most urgent card in "Backlog".');
    // An empty answer keeps the key, so the person sees what is missing.
    expect(fillTemplate(template.goOn, { column: "" })).toBe('Is there still a card in "{column}"?');
    expect(answered(template, { column: " " })).toBe(false);
    expect(draftFromTemplate(template, { column: "Backlog" }, { rounds: 20, minutes: 120 })).toEqual({
      name: "Clear the board",
      work: 'Take the most urgent card in "Backlog".',
      goOn: 'Is there still a card in "Backlog"?',
      ownLimits: false,
      rounds: "20",
      hours: "2",
      effort: "agent",
      conversations: "each",
    });
    expect(draftFromTemplate({ ...template, rounds: 30 }, {}, { rounds: 20, minutes: 120 })).toMatchObject({ ownLimits: true, rounds: "30", hours: "2" });
  });
});
